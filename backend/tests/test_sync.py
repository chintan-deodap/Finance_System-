"""Ship Portal sync: read-only client, mapping without customer data, de-duplication by AWB, history and API.
Uses a fake portal (httpx.MockTransport): no network."""
from __future__ import annotations

import json

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select

from app.models import AuditLog, Shipment, SyncRun, User
from app.services import sync_ship_portal as sp

KEY = "test-portal-key-1234"


def _order(i, awb=None, **kw):
    o = {"id": 1000 + i, "order_no": f"DD{i}", "awb": awb if awb is not None else f"AWB{i:05d}", "courier_slug": "dtdc",
         "shipping_company": {"id": 3, "name": "DTDC", "credential_fields": {"password": "courier-secret"}},
         "order_status": "Delivered", "payment_type": "Prepaid", "cod_total": "0.00", "order_total": "499.00",
         "order_date": "2026-09-10 11:20:00", "pickup_date": "2026-09-11 09:00:00", "pincode": "380001",
         "customer_name": "Real Person", "customer_email": "person@mail.test", "customer_contact": "9999999999",
         "customer_city": "Ahmedabad", "customer_state": "Gujarat",
         "order_lines": [{"product_sku": "SKU1", "qty": 2, "weight_kg": "0.40", "item_amount": "300"}, {"product_sku": "SKU2", "qty": 1, "weight_kg": "0.15"}]}
    o.update(kw)
    return o


class FakePortal:
    """Serves pages of orders; records every request so tests can check host, method and headers."""

    def __init__(self, pages, status=200):
        self.pages, self.status, self.requests = pages, status, []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.status != 200:
            return httpx.Response(self.status, json={"success": False})
        page = int(request.url.params.get("page", "1"))
        orders = self.pages[page - 1] if page <= len(self.pages) else []
        return httpx.Response(200, json={"success": True, "data": {"orders": orders, "pagination": {
            "page_no": page, "items_per_page": 50, "has_next_page": page < len(self.pages), "total_records": sum(map(len, self.pages)), "last_page": len(self.pages)}}})


def _client(fake):
    return sp.ShipPortalClient(KEY, KEY, transport=httpx.MockTransport(fake), pause=0)


def _run(db, fake, month="2026-09"):
    start, end = sp.parse_range(month)
    run = sp.start(db, None, start, end)
    sp.run(run.id, _client(fake))
    db.expire_all()
    return db.get(SyncRun, run.id)


@pytest.fixture
def portal_key(monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "ship_portal_api_key", SecretStr(KEY))
    monkeypatch.setattr(get_settings(), "ship_portal_app_secret", SecretStr(KEY))


def test_mapping_keeps_finance_fields_and_drops_customer_data():
    r = sp.to_record(_order(1))
    assert r.awb == "AWB00001" and r.courier_code == "DTDC" and r.order_no == "DD1"
    assert r.booked_weight_kg == 0.55  # line weights added up; weight_kg is per line, not per unit
    assert r.payment_mode == "PREPAID" and r.cod_amount is None and r.is_rto is False
    assert r.dest_pincode == "380001" and r.dest_city == "Ahmedabad" and r.order_value == 499.0 and r.status == "Delivered"
    assert r.shipped_at.day == 11 and r.order_date.day == 10 and r.external_id == "1001"
    text = json.dumps(r.__dict__, default=str)
    for secret in ("Real Person", "person@mail.test", "9999999999", "courier-secret"):
        assert secret not in text
    cod = sp.to_record(_order(2, payment_type="COD", cod_total="799.00", order_status="RTO-Delivered", courier_slug="maruti", order_lines=[]))
    assert cod.payment_mode == "COD" and cod.cod_amount == 799.0 and cod.is_rto and cod.courier_code == "SHREE_MARUTI"
    assert cod.booked_weight_kg == 0 and cod.flags == ["NO_WEIGHT"]
    assert sp.to_record(_order(3, awb="  ")) is None


def test_client_only_reads_from_ship_deodap_in():
    with pytest.raises(sp.SyncError):
        sp.ShipPortalClient(KEY, KEY, base="https://evil.example")
    with pytest.raises(sp.SyncError):
        sp.ShipPortalClient(KEY, KEY, base="http://ship.deodap.in")
    with pytest.raises(sp.SyncError):
        sp.ShipPortalClient("", "")


def test_range_rules():
    assert [d.isoformat() for d in sp.parse_range("2026-02")] == ["2026-02-01", "2026-02-28"]
    assert [d.isoformat() for d in sp.parse_range("2026-12")][1] == "2026-12-31"
    for bad in ({"month": "Sept"}, {"date_from": "2026-09-10", "date_to": "2026-09-01"}, {"date_from": "2026-01-01", "date_to": "2026-06-01"}, {"month": "2099-01"}):
        with pytest.raises(sp.SyncError):
            sp.parse_range(**bad)


def test_sync_pages_through_and_never_duplicates(db, portal_key):
    pages = [[_order(i) for i in range(50)], [_order(i) for i in range(50, 70)] + [_order(99, awb="")]]
    fake = FakePortal(pages)
    run = _run(db, fake)
    assert run.status == "done" and run.pages == 2 and run.fetched == 71 and run.inserted == 70 and run.updated == 0 and run.skipped == 1
    assert run.total_records == 71 and run.meta["couriers"] == {"DTDC": 70} and run.meta["skipped"] == {"no AWB": 1}
    # read only, one host, keys only in headers
    assert {r.method for r in fake.requests} == {"GET"} and {r.url.host for r in fake.requests} == {"ship.deodap.in"}
    assert all(r.url.path == "/api/internal/orders" and r.headers["x-api-key"] == KEY and KEY not in str(r.url) for r in fake.requests)
    assert fake.requests[0].url.params["date_from"] == "2026-09-01" and fake.requests[0].url.params["date_to"] == "2026-09-30"
    # the same month again: same rows updated, nothing added
    pages[0][0]["order_status"] = "RTO-Delivered"
    again = _run(db, FakePortal(pages))
    assert again.inserted == 0 and again.updated == 70
    rows = db.scalars(select(Shipment)).all()
    assert len(rows) == 70 and {s.source for s in rows} == {"ship_portal"}
    first = db.scalar(select(Shipment).where(Shipment.awb == "AWB00000"))
    assert first.is_rto and first.status == "RTO-Delivered" and float(first.booked_weight_kg) == 0.55
    # nothing about the customer or the courier's credentials reached the database
    dump = json.dumps([{c.name: getattr(s, c.name) for c in Shipment.__table__.columns} for s in rows], default=str)
    assert "Real Person" not in dump and "9999999999" not in dump and "courier-secret" not in dump
    logs = db.scalars(select(AuditLog).where(AuditLog.action.in_(["sync_start", "sync_finish"]))).all()
    assert len(logs) == 4 and all(l.detail.get("by") == "local user" for l in logs) and KEY not in json.dumps([l.detail for l in logs])


def test_real_booking_replaces_test_booking_with_same_awb(db, portal_key):
    db.add(Shipment(awb="AWB00001", booked_weight_kg=9, source="synthetic", review_flags=[]))
    db.commit()
    run = _run(db, FakePortal([[_order(1), _order(2)]]))
    assert run.inserted == 1 and run.updated == 1 and run.meta["replaced_test"] == 1
    s = db.scalar(select(Shipment).where(Shipment.awb == "AWB00001"))
    assert s.source == "ship_portal" and float(s.booked_weight_kg) == 0.55


def test_refused_key_fails_the_run_with_a_safe_message(db, portal_key):
    run = _run(db, FakePortal([], status=401))
    assert run.status == "failed" and "refused the key" in run.error and KEY not in run.error and run.finished_at


def test_one_sync_at_a_time_and_stale_runs_are_closed(db, portal_key):
    start, end = sp.parse_range("2026-09")
    run = sp.start(db, None, start, end)
    with pytest.raises(sp.SyncError):
        sp.start(db, None, start, end)
    sp._ACTIVE.discard(run.id)  # not in this process: maybe another process is syncing, maybe the app restarted
    sp.recover_stale(db)
    db.refresh(run)
    assert run.status == "running"  # it saved something just now: left alone
    from datetime import timedelta

    from sqlalchemy import update
    db.execute(update(SyncRun).where(SyncRun.id == run.id).values(updated_at=sp.utcnow() - timedelta(minutes=11)))
    db.commit()
    sp.recover_stale(db)
    db.refresh(run)
    assert run.status == "stopped" and "restarted" in run.error
    assert sp.start(db, None, start, end).status == "running"
    sp._ACTIVE.clear()


def test_stop_request_ends_the_run(db, portal_key):
    start, end = sp.parse_range("2026-09")
    run = sp.start(db, None, start, end)
    assert sp.request_stop(db, run.id)
    sp.run(run.id, _client(FakePortal([[_order(1)]])))
    db.expire_all()
    assert db.get(SyncRun, run.id).status == "stopped"


def _local():
    from app.main import app

    return TestClient(app, base_url="http://127.0.0.1:5180", client=("127.0.0.1", 50123))


def test_sync_api_from_this_pc(db, portal_key, monkeypatch):
    fake = FakePortal([[_order(i) for i in range(3)]])
    monkeypatch.setattr(sp, "client_from_settings", lambda transport=None, pause=0: _client(fake))
    c = _local()
    st = c.get("/api/sync").json()
    assert [s["key"] for s in st["sources"]] == ["ship_portal", "shopify_deodap", "shopify_natation", "wukusy"]
    assert st["sources"][0]["can_sync"] is True and not any(s["can_sync"] for s in st["sources"][1:])
    assert KEY not in json.dumps(st)
    assert c.post("/api/sync/ship-portal", json={"month": "Sept"}).status_code == 400
    r = c.post("/api/sync/ship-portal", json={"month": "2026-09"})  # TestClient runs the background sync before returning
    assert r.status_code == 200, r.text
    st = c.get("/api/sync").json()
    run = st["runs"][0]
    assert run["status"] == "done" and run["inserted"] == 3 and run["by"] == "local user" and run["from"] == "2026-09-01"
    assert st["bookings"]["by_source"] == {"ship_portal": 3}
    assert st["bookings"]["ship_portal"] == [{"month": "2026-09", "courier": "DTDC", "bookings": 3, "rto": 0, "cod": 0}]
    assert c.post(f"/api/sync/{run['id']}/stop", json={}).status_code == 409
    assert c.post(f"/api/sync/{run['id']}/stop").status_code == 401  # a write from this PC must be JSON (blocks other websites)


def test_sync_api_needs_sign_in_elsewhere_and_viewers_cannot_start(db, portal_key):
    from app.main import app
    from app.services.security import hash_password

    away = TestClient(app)
    assert away.get("/api/sync").status_code == 401
    assert away.post("/api/sync/ship-portal", json={"month": "2026-09"}).status_code == 401
    db.add(User(email="view@example.com", name="V", password_hash=hash_password("viewer-pass-1"), role="viewer", is_active=True))
    db.commit()
    assert away.post("/api/auth/login", json={"email": "view@example.com", "password": "viewer-pass-1"}).status_code == 200
    assert away.get("/api/sync").status_code == 200
    assert away.post("/api/sync/ship-portal", json={"month": "2026-09"}).status_code == 403
    assert db.scalar(select(SyncRun)) is None


def test_missing_key_is_reported_not_called(db, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "ship_portal_api_key", SecretStr(""))
    r = _local().post("/api/sync/ship-portal", json={"month": "2026-09"})
    assert r.status_code == 400 and "not set" in r.json()["detail"]
