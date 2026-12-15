"""Ship Portal sync: read orders from ship.deodap.in and keep them as bookings (the shipments table).

Read only by design:
  * only GET requests, only to https://ship.deodap.in (fixed here, not taken from settings or the reply);
  * keys come from Settings (backend/.env) and are only ever put in request headers: never logged, stored or shown;
  * customer name, email, phone and the courier's credential settings in each order are dropped, never stored;
  * nothing is ever written back to the portal.

Duplicates: a booking is keyed by AWB (shipments.awb is unique). A second sync of the same month updates the
same rows instead of adding new ones, and file imports keep working the same way.
Test data: a synthetic (TEST) booking with the same AWB is replaced by the real one and counted in meta.replaced_test.
"""
from __future__ import annotations

import logging
import threading
import time
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import SessionLocal
from app.models import Shipment, SyncRun, User
from app.models.base import utcnow
from app.services.audit import audit
from app.services.shipments import ShipmentRecord, upsert_shipments

log = logging.getLogger(__name__)

SOURCE = "ship_portal"
HOST = "ship.deodap.in"
ORDERS_PATH = "/api/internal/orders"
PAGE_SIZE = 50  # the portal sends at most 50 per page
PAUSE_S = 0.35  # between pages, to stay gentle on the portal
RETRY_WAITS = (2, 5, 10, 20, 40)  # seconds to wait before each retry of a page that failed (network or 429/5xx)
MAX_DAYS = 62
LOCAL_USER = "local user"

# Ship Portal courier slug -> our courier code (the codes the courier invoices use)
COURIERS = {"amazon_ats": "AMAZON_ATS", "delhivery": "DELHIVERY", "dtdc": "DTDC", "ekart": "EKART", "maruti": "SHREE_MARUTI",
            "trackon": "TRACKON", "blue_dart": "BLUEDART", "shiprocket": "SHIPROCKET", "ship_rocket": "SHIPROCKET"}

_ACTIVE: set[int] = set()  # runs with a live worker in this process
_STOP: set[int] = set()
_lock = threading.Lock()


class SyncError(Exception):
    """A message that is safe to show and store: never contains a key, a header or customer data."""


# ---------- client ----------

class ShipPortalClient:
    def __init__(self, api_key: str, app_secret: str, base: str | None = None, transport: httpx.BaseTransport | None = None, pause: float = PAUSE_S):
        base = base or f"https://{HOST}"
        u = urlparse(base)
        if u.scheme != "https" or u.hostname != HOST:
            raise SyncError(f"Ship Portal address must be https://{HOST}")
        if not api_key:
            raise SyncError("Ship Portal key is not set in backend/.env (SHIP_PORTAL_API_KEY)")
        self.pause = pause
        self._http = httpx.Client(base_url=f"https://{HOST}", timeout=40, follow_redirects=False, transport=transport,
                                  headers={"x-api-key": api_key, "app-secret": app_secret or api_key, "Accept": "application/json"})

    def close(self) -> None:
        self._http.close()

    def orders_page(self, date_from: date, date_to: date, page: int) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        params = {"date_from": date_from.isoformat(), "date_to": date_to.isoformat(), "limit": PAGE_SIZE, "page": page}
        waits = RETRY_WAITS
        for attempt in range(len(waits) + 1):
            last = attempt == len(waits)
            try:
                r = self._http.get(ORDERS_PATH, params=params)
            except httpx.HTTPError as e:
                if last:
                    raise SyncError(f"Ship Portal did not answer (page {page}) after {len(waits) + 1} tries: {type(e).__name__}. Use Resume to continue from this page.") from None
                time.sleep(waits[attempt])
                continue
            if r.status_code in (429, 500, 502, 503, 504) and not last:
                time.sleep(waits[attempt])
                continue
            if r.status_code in (401, 403):
                raise SyncError(f"Ship Portal refused the key (HTTP {r.status_code}). Check SHIP_PORTAL_API_KEY in backend/.env")
            if r.status_code != 200:
                raise SyncError(f"Ship Portal answered HTTP {r.status_code} on page {page}")
            try:
                body = r.json()
            except ValueError:
                raise SyncError(f"Ship Portal sent something that is not JSON on page {page}") from None
            data = body.get("data") if isinstance(body, dict) else None
            if not isinstance(data, dict):
                raise SyncError(f"Ship Portal reply has an unexpected shape on page {page}")
            return list(data.get("orders") or []), dict(data.get("pagination") or {})
        raise SyncError(f"Ship Portal kept failing on page {page}")


def client_from_settings(transport: httpx.BaseTransport | None = None, pause: float = PAUSE_S) -> ShipPortalClient:
    s = get_settings()
    return ShipPortalClient(s.ship_portal_api_key.get_secret_value(), s.ship_portal_app_secret.get_secret_value(), s.ship_portal_api_base, transport, pause)


def configured() -> bool:
    return bool(get_settings().ship_portal_api_key.get_secret_value())


# ---------- mapping (keeps only what finance needs: no customer name, email, phone or credentials) ----------

def _dt(v: Any) -> datetime | None:
    if not v:
        return None
    s = str(v).strip().replace("Z", "+00:00")
    try:
        d = datetime.fromisoformat(s)
    except ValueError:
        try:
            d = datetime.strptime(s[:10], "%Y-%m-%d")
        except ValueError:
            return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _num(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f


def _text(v: Any, n: int) -> str | None:
    s = str(v).strip() if v is not None else ""
    return s[:n] or None


def to_record(o: dict[str, Any], now: datetime | None = None) -> ShipmentRecord | None:
    """One portal order -> one booking, or None when it has no AWB."""
    awb = _text(o.get("awb"), 64)
    if not awb:
        return None
    slug = str(o.get("courier_slug") or "").strip().lower()
    lines = o.get("order_lines") or []
    # weight_kg is the weight of the whole line (checked against courier invoices: not per unit)
    weight = round(sum(_num(l.get("weight_kg")) or 0.0 for l in lines if isinstance(l, dict)), 3)
    status = _text(o.get("order_status"), 32)
    cod = str(o.get("payment_type") or "").strip().lower() == "cod"
    flags = [] if weight > 0 else ["NO_WEIGHT"]
    return ShipmentRecord(
        awb=awb, booked_weight_kg=weight, order_no=_text(o.get("order_no"), 64),
        courier_code=COURIERS.get(slug, slug.upper() or None),
        dest_pincode=_text(o.get("pincode"), 10), dest_city=_text(o.get("customer_city"), 64), dest_state=_text(o.get("customer_state"), 64),
        payment_mode="COD" if cod else ("PREPAID" if o.get("payment_type") else None),
        cod_amount=_num(o.get("cod_total")) if cod else None,
        is_rto=(status or "").upper().startswith("RTO"),
        shipped_at=_dt(o.get("pickup_date")) or _dt(o.get("dispatched_at")) or _dt(o.get("order_date")),
        source=SOURCE, flags=flags,
        order_date=_dt(o.get("order_date")), status=status, order_value=_num(o.get("order_total")),
        external_id=_text(o.get("id"), 32), synced_at=now or utcnow(),
    )


# ---------- runs ----------

def parse_range(month: str | None = None, date_from: str | None = None, date_to: str | None = None) -> tuple[date, date]:
    try:
        if month:
            y, m = (int(x) for x in month.split("-"))
            start = date(y, m, 1)
            end = (date(y + (m == 12), m % 12 + 1, 1)) - timedelta(days=1)
        else:
            start, end = date.fromisoformat(date_from or ""), date.fromisoformat(date_to or "")
    except (ValueError, TypeError):
        raise SyncError("Pick a month (YYYY-MM) or a from and to date (YYYY-MM-DD)") from None
    if end < start:
        raise SyncError("The to date is before the from date")
    if (end - start).days + 1 > MAX_DAYS:
        raise SyncError(f"Sync at most {MAX_DAYS} days at a time")
    if start > date.today():
        raise SyncError("That date is in the future")
    return start, end


STALE_AFTER = timedelta(minutes=10)  # a worker saves every page (seconds apart); this long silent means it is gone


def _aware(d: datetime | None) -> datetime | None:
    return d if d is None or d.tzinfo else d.replace(tzinfo=timezone.utc)


def recover_stale(db: Session) -> None:
    """A run left 'running' whose worker is gone (the app was restarted mid-sync) is closed as stopped.
    Gone = not running in this process AND nothing saved for STALE_AFTER: a sync started by another process
    (a script, another app worker) keeps saving every page, so it is left alone."""
    with _lock:
        active = set(_ACTIVE)
    now = utcnow()
    changed = False
    for r in db.scalars(select(SyncRun).where(SyncRun.status == "running")).all():
        last = _aware(r.updated_at) or _aware(r.created_at)
        if r.id in active or (last is not None and now - last < STALE_AFTER):
            continue
        r.status, r.finished_at = "stopped", now
        r.error = "Stopped: the sync stopped saving (the app was restarted). Run it again; it updates what is already saved."
        changed = True
    if changed:
        db.commit()


MODES = ("update", "new_only")


def start(db: Session, user: User | None, start_d: date, end_d: date, mode: str = "update", start_page: int = 1, resumed_from: int | None = None) -> SyncRun:
    """mode "update": new bookings are added and saved ones refreshed from the portal (the normal sync).
    mode "new_only": only bookings not saved yet are added; saved bookings are left exactly as they are.
    start_page > 1 continues an earlier run that stopped (see resume)."""
    if mode not in MODES:
        raise SyncError("Unknown sync mode")
    if not configured():
        raise SyncError("Ship Portal key is not set in backend/.env (SHIP_PORTAL_API_KEY)")
    recover_stale(db)
    if db.scalar(select(SyncRun).where(SyncRun.source == SOURCE, SyncRun.status == "running")):
        raise SyncError("A Ship Portal sync is already running. Wait for it or stop it first.")
    meta = {"mode": mode, "start_page": max(1, int(start_page))}
    if resumed_from:
        meta["resumed_from"] = resumed_from
    run = SyncRun(source=SOURCE, status="running", date_from=start_d, date_to=end_d, started_by_id=user.id if user else None,
                  started_by_label=None if user else LOCAL_USER, meta=meta)
    db.add(run)
    db.flush()
    audit(db, "sync_start", user=user, entity_type="sync", entity_id=str(run.id),
          detail={"source": SOURCE, "from": start_d.isoformat(), "to": end_d.isoformat(), **meta, **({} if user else {"by": LOCAL_USER})})
    db.commit()
    with _lock:
        _ACTIVE.add(run.id)
    return run


def resume(db: Session, user: User | None, run_id: int) -> SyncRun:
    """Continue a sync that failed or was stopped: same dates and mode, starting again at the last page it saved
    (that page is fetched again, so nothing in between is missed). Saved bookings are never duplicated: the
    portal's AWB is the key."""
    old = db.get(SyncRun, run_id)
    if old is None or old.source != SOURCE:
        raise SyncError("That sync was not found")
    if old.status not in ("failed", "stopped"):
        raise SyncError("Only a failed or stopped sync can be resumed")
    if old.date_from is None or old.date_to is None:
        raise SyncError("That sync has no dates")
    mode = (old.meta or {}).get("mode") or "update"
    first = int((old.meta or {}).get("start_page") or 1)
    return start(db, user, old.date_from, old.date_to, mode=mode, start_page=max(first, old.pages or 1), resumed_from=old.id)


def request_stop(db: Session, run_id: int) -> bool:
    run = db.get(SyncRun, run_id)
    if run is None or run.status != "running":
        return False
    with _lock:
        alive = run_id in _ACTIVE
        _STOP.add(run_id)
    if not alive:
        recover_stale(db)
    return True


def run(run_id: int, client: ShipPortalClient | None = None) -> None:
    """The worker: page through the portal for the run's dates and upsert each page. Commits page by page."""
    db = SessionLocal()
    own = client is None
    try:
        r = db.get(SyncRun, run_id)
        if r is None:
            return
        couriers: Counter[str] = Counter()
        statuses: Counter[str] = Counter()
        skips: Counter[str] = Counter()
        replaced_test = 0
        base_meta = {k: v for k, v in (r.meta or {}).items() if k in ("mode", "start_page", "resumed_from")}
        new_only = base_meta.get("mode") == "new_only"
        try:
            client = client or client_from_settings()
            page = int(base_meta.get("start_page") or 1)
            while True:
                with _lock:
                    stop = run_id in _STOP
                if stop:
                    r.status, r.error = "stopped", f"Stopped by hand after {r.pages} pages"
                    break
                orders, pg = client.orders_page(r.date_from, r.date_to, page)
                r.total_records = pg.get("total_records", r.total_records)
                r.total_pages = pg.get("last_page", r.total_pages)
                now = utcnow()
                recs: dict[str, ShipmentRecord] = {}
                for o in orders:
                    rec = to_record(o, now) if isinstance(o, dict) else None
                    if rec is None:
                        skips["no AWB"] += 1
                        continue
                    if rec.awb in recs:
                        skips["same AWB twice"] += 1
                    recs[rec.awb] = rec  # last one wins inside a page
                    couriers[rec.courier_code or "unknown"] += 1
                    statuses[rec.status or "unknown"] += 1
                if recs:
                    replaced_test += len(db.scalars(select(Shipment.awb).where(Shipment.awb.in_(list(recs)), Shipment.source == "synthetic")).all())
                    kept: list[str] = []
                    ins, upd = upsert_shipments(db, recs.values(), source=SOURCE, insert_only=new_only, kept=kept)
                    r.inserted += ins
                    r.updated += upd
                    if kept:
                        skips["already saved"] += len(kept)
                r.fetched += len(orders)
                r.skipped = sum(skips.values())
                r.pages = page
                r.meta = {**base_meta, "couriers": dict(couriers), "statuses": dict(statuses), "skipped": dict(skips), "replaced_test": replaced_test}
                db.commit()
                if not orders or not pg.get("has_next_page") or (r.total_pages and page >= r.total_pages):
                    r.status, r.error = "done", None
                    break
                page += 1
                time.sleep(client.pause)
        except SyncError as e:
            db.rollback()
            r = db.get(SyncRun, run_id)
            r.status, r.error = "failed", str(e)
        except Exception as e:  # unexpected: keep the message short and free of request details
            log.exception("Ship Portal sync %s failed", run_id)
            db.rollback()
            r = db.get(SyncRun, run_id)
            r.status, r.error = "failed", f"Unexpected error: {type(e).__name__}"
        r.finished_at = utcnow()
        user = db.get(User, r.started_by_id) if r.started_by_id else None
        audit(db, "sync_finish", user=user, entity_type="sync", entity_id=str(run_id),
              detail={"source": SOURCE, "status": r.status, "pages": r.pages, "fetched": r.fetched, "inserted": r.inserted, "updated": r.updated,
                      "skipped": r.skipped, **({"error": r.error} if r.error else {}), **({} if user else {"by": LOCAL_USER})})
        db.commit()
    finally:
        if own and client is not None:
            client.close()
        with _lock:
            _ACTIVE.discard(run_id)
            _STOP.discard(run_id)
        db.close()


def run_row(r: SyncRun, names: dict[int, str] | None = None) -> dict[str, Any]:
    return {"id": r.id, "source": r.source, "status": r.status, "from": r.date_from.isoformat() if r.date_from else None,
            "to": r.date_to.isoformat() if r.date_to else None, "started": r.created_at.isoformat() if r.created_at else None,
            "finished": r.finished_at.isoformat() if r.finished_at else None,
            "by": (names or {}).get(r.started_by_id or 0) or r.started_by_label or "",
            "pages": r.pages, "total_pages": r.total_pages, "total_records": r.total_records, "fetched": r.fetched,
            "inserted": r.inserted, "updated": r.updated, "skipped": r.skipped, "error": r.error, "meta": r.meta or {}}
