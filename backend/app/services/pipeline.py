"""The combined reconciliation pipeline: uploaded files -> sheets -> courier detection -> normalised rows ->
shipment lookup -> reconciled ReconRow records -> run totals + Dispute records.

Runs synchronously in a worker thread (FastAPI BackgroundTasks, or a CLI). Progress is kept in-process in
PROGRESS so an HTMX poller can show it; the final state is persisted on UploadBatch / ReconRun.

Safeguards required by the business owner:
  * duplicate file  : same SHA-256 uploaded before -> UploadBatch.duplicate_of_id set, still parsed (user decides)
  * duplicate AWB   : (courier, awb, leg) repeated inside a run -> later rows flagged DUPLICATE_AWB, no dispute
  * duplicate import: a Dispute already exists for (courier, awb, leg) from an earlier run AND the line is the
                      same charge (same invoice no + billed amount, or the earlier dispute is still open) -> row
                      flagged DUPLICATE_DISPUTE, no second dispute. A CORRECTED / re-issued invoice line (different
                      invoice no or billed amount) is a legitimate new dispute: flagged REDISPUTE and linked to the
                      earlier dispute via Dispute.previous_dispute_id so history is preserved.
  * test data       : rows matched to SYNTHETIC bookings carry SYNTHETIC_BOOKING and the run is marked is_test_data
  * missing booking : SHIPMENT_NOT_FOUND rows counted separately (run.unmatched_rows) and reported apart
  * provisional     : rows priced with an unverified rate card carry PROVISIONAL_RATE; their disputes are
                      created with is_provisional=True and counted in run.provisional_rows

Celery seam: `run_pipeline(run_id)` is a plain function with no request context. To move to Celery + Redis,
wrap it in a task, call `.delay(run_id)` instead of BackgroundTasks, and keep PROGRESS in Redis.
"""
from __future__ import annotations

import logging
import shutil
import threading
import traceback
from collections import defaultdict
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import get_settings
from app.core.detect import CourierProfile, detect_row_courier, detect_sheet_courier, find_courier_column, summarise_detection, with_generic_fallback
from app.core.normalize import NormalizedRow, normalize_sheet
from app.core.recon import Thresholds, reconcile_row, summarise
from app.db import SessionLocal
from app.models import Courier, Dispute, DisputeFollowUp, ReconRow, ReconRun, Shipment, UploadBatch, User
from app.models.base import utcnow
from app.services.audit import audit
from app.services.excel import TableSheet, find_header_row, read_sheets, to_table
from app.services.seed import COMMON_MAPPING
from app.services.shipments import sha256_of

log = logging.getLogger(__name__)

PROGRESS: dict[int, dict[str, Any]] = {}
_lock = threading.Lock()


def set_progress(run_id: int, pct: int, msg: str, **extra: Any) -> None:
    with _lock:
        PROGRESS[run_id] = {"pct": max(0, min(100, int(pct))), "msg": msg, **extra}


def get_progress(run_id: int) -> dict[str, Any] | None:
    return PROGRESS.get(run_id)


# ----------------------------------------------------------------------------------------------
# Creating a run from files
# ----------------------------------------------------------------------------------------------


def create_run_from_files(db: Session, paths: list[str | Path], *, period: str, label: str = "", user: User | None = None, copy_files: bool = True) -> ReconRun:
    """Create a ReconRun + one UploadBatch per file. Files are copied into UPLOAD_DIR/<run_id>/ and hashed;
    a file whose bytes were uploaded before is marked duplicate_of (it is still processed; the user decides)."""
    settings = get_settings()
    run = ReconRun(period=period, label=label, status="draft", created_by_id=user.id if user else None)
    db.add(run)
    db.flush()
    dest_dir = Path(settings.upload_dir) / str(run.id)
    dest_dir.mkdir(parents=True, exist_ok=True)
    for p in paths:
        p = Path(p)
        stored = dest_dir / p.name
        if copy_files:
            shutil.copyfile(p, stored)
        else:
            stored = p
        digest = sha256_of(stored)
        earlier = db.scalar(select(UploadBatch).where(UploadBatch.file_sha256 == digest).order_by(UploadBatch.id))
        up = UploadBatch(kind="invoice", filename=p.name, stored_path=str(stored), size_bytes=stored.stat().st_size, file_sha256=digest,
                         duplicate_of_id=earlier.id if earlier else None, uploaded_by_id=user.id if user else None, status="pending", run_id=run.id)
        db.add(up)
    audit(db, "upload", user=user, entity_type="recon_run", entity_id=run.id, detail={"files": [Path(p).name for p in paths], "period": period})
    db.commit()
    return run


# ----------------------------------------------------------------------------------------------
# Parsing
# ----------------------------------------------------------------------------------------------


def load_profiles(db: Session) -> tuple[list[CourierProfile], dict[str, Courier]]:
    couriers = db.scalars(select(Courier).where(Courier.is_active).options(selectinload(Courier.rate_cards))).all()
    return [CourierProfile.from_model(c) for c in couriers], {c.code: c for c in couriers}


def header_vocabulary(profiles: list[CourierProfile]) -> set[str]:
    vocab: set[str] = set()
    for p in profiles:
        vocab |= p.header_vocabulary()
    for syns in COMMON_MAPPING.values():
        vocab.update(syns)
    return vocab


def _subset_table(table: TableSheet, mask) -> TableSheet:
    sub = TableSheet(**{**table.__dict__})
    sub.frame = table.frame[mask].reset_index(drop=True)
    return sub


def parse_upload(upload: UploadBatch, profiles: list[CourierProfile], vocab: set[str]) -> tuple[list[NormalizedRow], dict[str, Any]]:
    """Read one uploaded file; return normalised rows (all couriers) + metadata for the upload log."""
    by_code = {p.code: p for p in profiles}
    rows: list[NormalizedRow] = []
    meta: dict[str, Any] = {"sheets": []}
    detected: list[str | None] = []
    unmatched = 0
    for raw in read_sheets(upload.stored_path, upload.filename):
        sheet_meta: dict[str, Any] = {"sheet": raw.sheet_name, "rows": raw.n_rows}
        hdr = find_header_row(raw.frame, vocab)
        if hdr is None:
            sheet_meta["error"] = "no header row found"
            meta["sheets"].append(sheet_meta)
            continue
        table = to_table(raw, hdr)
        sheet_meta.update({"header_row": hdr + 1, "columns": table.columns})
        det = detect_sheet_courier(profiles, table.columns, upload.filename, table.preamble_text)
        courier_col = find_courier_column(table.columns, profiles)
        groups: list[tuple[CourierProfile, TableSheet, str]] = []
        if det is not None and det.strong:
            groups.append((by_code[det.code], table, "sheet signature"))
            sheet_meta["detected"] = {"courier": det.code, "score": det.score, "reasons": det.reasons}
        elif courier_col:
            codes = table.frame[courier_col].map(lambda v: detect_row_courier(v, profiles))
            for code in codes.dropna().unique():
                from app.services.extract import GENERIC_MAPPING

                groups.append((with_generic_fallback(by_code[code], GENERIC_MAPPING), _subset_table(table, codes == code), f"courier column '{courier_col}'"))
            n_unknown = int(codes.isna().sum())
            unmatched += n_unknown
            detected.extend([None] * n_unknown)
            sheet_meta["detected"] = {"courier": "mixed", "column": courier_col, "codes": sorted(codes.dropna().unique().tolist())}
        elif det is not None:
            groups.append((by_code[det.code], table, "weak signature"))
            sheet_meta["detected"] = {"courier": det.code, "score": det.score, "reasons": det.reasons, "weak": True}
        else:
            unmatched += len(table.frame)
            detected.extend([None] * len(table.frame))
            sheet_meta["detected"] = None
        sheet_meta["groups"] = []
        for prof, tbl, how in groups:
            rep = normalize_sheet(tbl, prof)
            rows.extend(rep.rows)
            detected.extend([prof.code] * len(rep.rows))
            sheet_meta["groups"].append({"courier": prof.code, "how": how, "rows": len(rep.rows), "skipped": rep.skipped_rows, "skipped_examples": rep.skipped_examples,
                                         "column_map": rep.column_map, "warnings": rep.warnings, "invoice_no": rep.invoice_no, "period": rep.period})
        meta["sheets"].append(sheet_meta)
    meta["couriers_detected"] = summarise_detection(detected)
    meta["unmatched_rows"] = unmatched
    return rows, meta


def lookup_shipments(db: Session, awbs: set[str]) -> dict[str, Shipment]:
    found: dict[str, Shipment] = {}
    awb_list = list(awbs)
    for i in range(0, len(awb_list), 900):
        for s in db.scalars(select(Shipment).where(Shipment.awb.in_(awb_list[i : i + 900]))):
            found[s.awb] = s
    return found


def existing_dispute_keys(db: Session, rows: list[NormalizedRow], exclude_run_id: int) -> dict[tuple[str, str, str], Dispute]:
    """Latest dispute raised in EARLIER runs for each (courier, awb, leg)."""
    awbs = list({r.awb for r in rows})
    out: dict[tuple[str, str, str], Dispute] = {}
    for i in range(0, len(awbs), 900):
        for d in db.scalars(select(Dispute).where(Dispute.awb.in_(awbs[i : i + 900]), Dispute.run_id != exclude_run_id).order_by(Dispute.id)):
            out[(d.courier_code, d.awb, d.leg)] = d  # later ids overwrite -> latest wins
    return out


def classify_prior(prior: Dispute, nrow: NormalizedRow) -> str:
    """'duplicate' (same charge already disputed) or 'redispute' (corrected / re-issued invoice line)."""
    same_amount = prior.billed_amount is not None and abs(float(prior.billed_amount) - float(nrow.billed_amount)) < 0.005
    same_invoice = (prior.invoice_no or None) == (nrow.invoice_no or None)
    if same_amount and same_invoice:
        return "duplicate"
    if prior.status in ("raised", "accepted") and same_amount:
        return "duplicate"  # same money still open with the courier; do not raise it twice
    return "redispute"


# ----------------------------------------------------------------------------------------------
# The run
# ----------------------------------------------------------------------------------------------


def run_pipeline(run_id: int, db: Session | None = None) -> None:
    settings = get_settings()
    thresholds = Thresholds(settings.overcharge_green_max_pct, settings.overcharge_orange_max_pct, settings.min_dispute_amount)
    own_session = db is None
    db = db or SessionLocal()
    try:
        run = db.get(ReconRun, run_id)
        if run is None:
            return
        uploads = db.scalars(select(UploadBatch).where(UploadBatch.run_id == run_id, UploadBatch.kind == "invoice").order_by(UploadBatch.id)).all()
        try:
            profiles, couriers = load_profiles(db)
            vocab = header_vocabulary(profiles)
            all_rows: list[NormalizedRow] = []
            n = max(len(uploads), 1)
            for i, up in enumerate(uploads):
                set_progress(run_id, 5 + int(40 * i / n), f"Parsing {up.filename}")
                up.status = "parsing"
                db.commit()
                try:
                    rows, meta = parse_upload(up, profiles, vocab)
                    up.row_count = len(rows)
                    up.sheets_parsed = len(meta["sheets"])
                    up.couriers_detected = meta["couriers_detected"]
                    up.unmatched_rows = meta["unmatched_rows"]
                    up.meta = meta
                    up.status = "done"
                    dup = " (DUPLICATE FILE: same bytes as an earlier upload)" if up.duplicate_of_id else ""
                    up.outcome = f"{len(rows)} rows from {len(meta['sheets'])} sheet(s); couriers {meta['couriers_detected']}{dup}"
                    all_rows.extend(rows)
                except Exception as e:  # one bad file must not kill the run
                    log.exception("parse failed for upload %s", up.id)
                    up.status = "failed"
                    up.error = f"{type(e).__name__}: {e}"
                    up.outcome = "failed"
                up.finished_at = utcnow()
                db.commit()

            set_progress(run_id, 50, f"Looking up {len(all_rows):,} shipments")
            shipments = lookup_shipments(db, {r.awb for r in all_rows})
            prior = existing_dispute_keys(db, all_rows, run_id)

            set_progress(run_id, 55, "Reconciling")
            db.query(Dispute).filter(Dispute.run_id == run_id).delete()
            db.query(ReconRow).filter(ReconRow.run_id == run_id).delete()
            results: list[dict[str, Any]] = []
            seen: set[tuple[str, str, str]] = set()
            redispute_prev: dict[tuple[tuple[str, str, str], int], int] = {}
            prev_by_rowkey: dict[tuple[str, str, str, int], int] = {}
            total = max(len(all_rows), 1)
            batch: list[ReconRow] = []
            for i, nrow in enumerate(all_rows):
                d = reconcile_row(nrow, couriers.get(nrow.courier), shipments.get(nrow.awb), thresholds=thresholds)
                key = (nrow.courier, nrow.awb, nrow.leg)
                if key in seen:
                    d["flags"] = [*d["flags"], "DUPLICATE_AWB"]
                    d["notes"] = f"{d.get('notes') or ''} duplicate of an earlier line in this run; no dispute raised".strip()
                seen.add(key)
                if key in prior and d["dispute_type"] != "none":
                    p = prior[key]
                    if classify_prior(p, nrow) == "duplicate":
                        d["flags"] = [*d["flags"], "DUPLICATE_DISPUTE"]
                        d["notes"] = f"{d.get('notes') or ''} already disputed in run #{p.run_id} (dispute #{p.id}, status {p.status}); no new dispute".strip()
                    else:
                        d["flags"] = [*d["flags"], "REDISPUTE"]
                        d["notes"] = f"{d.get('notes') or ''} corrected/re-issued line; earlier dispute #{p.id} in run #{p.run_id} (status {p.status}, billed {p.billed_amount})".strip()
                        redispute_prev[(key, i)] = p.id
                results.append(d)
                if (key, i) in redispute_prev:
                    prev_by_rowkey[(nrow.courier, nrow.awb, nrow.leg, nrow.row_no)] = redispute_prev[(key, i)]
                batch.append(ReconRow(run_id=run_id, **d))
                if len(batch) >= 1000:
                    db.add_all(batch)
                    db.flush()
                    batch = []
                    set_progress(run_id, 55 + int(40 * i / total), f"Reconciled {i + 1:,} / {total:,} rows")
            db.add_all(batch)
            db.flush()

            set_progress(run_id, 96, "Summarising")
            totals, per_courier = summarise(results)
            run.total_rows = totals["rows"]
            run.total_billed = totals["billed"]
            run.total_expected = totals["expected"]
            run.total_overbilled = totals["overbilled"]
            run.weight_disputes = totals["weight_disputes"]
            run.rate_disputes = totals["rate_disputes"]
            run.provisional_rows = totals["provisional_rows"]
            run.unmatched_rows = totals["unmatched_shipments"]
            run.duplicate_rows = totals["duplicate_rows"]
            run.courier_summary = per_courier
            run.is_test_data = any("SYNTHETIC_BOOKING" in (r["flags"] or []) for r in results)
            if run.is_test_data and "[TEST DATA" not in (run.label or ""):
                run.label = f"[TEST DATA: synthetic bookings] {run.label}".strip()
            run.status = "draft"
            db.flush()

            # Disputes register: one per (courier, awb, leg); skip duplicates and credit lines
            disputed = db.scalars(select(ReconRow).where(ReconRow.run_id == run_id, ReconRow.dispute_type != "none")).all()
            new_disputes = [
                Dispute(recon_row_id=r.id, run_id=run_id, courier_id=r.courier_id, courier_code=r.courier_code, awb=r.awb, leg=r.leg,
                        dispute_type=r.dispute_type, disputed_amount=r.amount_overbilled, status="raised", is_provisional="PROVISIONAL_RATE" in (r.flags or []),
                        invoice_no=r.invoice_no, billed_amount=r.billed_amount,
                        previous_dispute_id=prev_by_rowkey.get((r.courier_code, r.awb, r.leg, r.row_no)))
                for r in disputed
                if not ({"DUPLICATE_AWB", "DUPLICATE_DISPUTE"} & set(r.flags or []))
            ]
            db.add_all(new_disputes)
            audit(db, "reconcile", user=None, entity_type="recon_run", entity_id=run_id,
                  detail={"rows": totals["rows"], "overbilled": totals["overbilled"], "disputes": len(new_disputes), "provisional_rows": totals["provisional_rows"],
                          "unmatched": totals["unmatched_shipments"], "duplicates": totals["duplicate_rows"], "uploads": [u.filename for u in uploads]})
            db.commit()
            set_progress(run_id, 100, "Done", done=True)
        except Exception as e:  # pragma: no cover - defensive
            log.error("pipeline failed: %s\n%s", e, traceback.format_exc())
            db.rollback()
            run = db.get(ReconRun, run_id)
            if run is not None:
                run.label = (run.label + " [FAILED]").strip()
                db.commit()
            set_progress(run_id, 100, f"Failed: {type(e).__name__}: {e}", done=True, error=True)
            raise
    finally:
        if own_session:
            db.close()


# ----------------------------------------------------------------------------------------------
# Queries used by exports / emails / UI
# ----------------------------------------------------------------------------------------------


HOLD_FLAG_PREFIX = "HOLD_"  # e.g. HOLD_EKART_POS_COD_FEE: kept aside by a person, never claimed or emailed


def email_exclusion_reason(r: ReconRow) -> str | None:
    """Why a disputed row must stay out of a courier email, or None when it may go out.
    Only open ('raised'), not yet emailed, non-provisional disputes without a HOLD_* flag are emailed."""
    fl = set(r.flags or [])
    if fl & {"DUPLICATE_AWB", "DUPLICATE_DISPUTE"}:
        return "duplicate"
    if any(f.startswith(HOLD_FLAG_PREFIX) for f in fl):
        return "on hold"
    if "PROVISIONAL_RATE" in fl or (r.dispute is not None and r.dispute.is_provisional):
        return "provisional (rate card not verified)"
    if r.dispute is not None and r.dispute.status != "raised":
        return f"dispute {r.dispute.status}"
    if r.dispute is not None and r.dispute.emailed_at is not None:
        return "already emailed"
    return None


def group_disputes_by_courier(db: Session, run_id: int) -> tuple[dict[str, list[ReconRow]], dict[str, dict[str, int]]]:
    """Disputed rows of a run that may be emailed, grouped by courier code, biggest overcharge first, plus
    {courier: {reason: count}} for the rows kept out (see email_exclusion_reason)."""
    rows = db.scalars(select(ReconRow).options(selectinload(ReconRow.dispute)).where(ReconRow.run_id == run_id, ReconRow.dispute_type != "none")
                      .order_by(ReconRow.amount_overbilled.desc())).all()
    out: dict[str, list[ReconRow]] = defaultdict(list)
    excluded: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for r in rows:
        reason = email_exclusion_reason(r)
        if reason:
            excluded[r.courier_code][reason] += 1
        else:
            out[r.courier_code].append(r)
    return dict(out), {c: dict(v) for c, v in excluded.items()}


def unmatched_rows(db: Session, run_id: int) -> list[ReconRow]:
    """Rows whose AWB has no booking record: 'booking data unavailable' report."""
    rows = db.scalars(select(ReconRow).where(ReconRow.run_id == run_id).order_by(ReconRow.courier_code, ReconRow.awb)).all()
    return [r for r in rows if "SHIPMENT_NOT_FOUND" in (r.flags or [])]


def row_to_normalized(row: ReconRow) -> NormalizedRow:
    """Rebuild the normalised input of a stored ReconRow (enough to re-price it, e.g. after a zone override)."""
    fm = row.formula or {}
    dims = None
    wd = fm.get("weight") or {}
    if wd.get("dims_cm") and all(wd["dims_cm"]):
        dims = tuple(float(x) for x in wd["dims_cm"])
    pt = (fm.get("passthrough") or {}).get("fields") or {}
    extra = {k: float(v) for k, v in pt.items() if k not in NormalizedRow.__dataclass_fields__}
    computed = {"SHIPMENT_NOT_FOUND", "NO_BOOKED_WEIGHT", "NO_BILLED_WEIGHT", "UNDERBILLED_WEIGHT", "ZONE_UNVERIFIED", "ZONE_MISMATCH", "NO_ZONE", "NO_RATE_CARD", "RATE_ERROR",
                "PROVISIONAL_RATE", "PASSTHROUGH_SURCHARGE", "SYNTHETIC_BOOKING", "MANUAL_REVIEW", "GRAMS_GUARD", "DUPLICATE_AWB", "DUPLICATE_DISPUTE", "REDISPUTE"}
    cmp = fm.get("compare") or {}
    return NormalizedRow(
        courier=row.courier_code, awb=row.awb, source_file=row.source_file, source_sheet=row.source_sheet, row_no=row.row_no,
        service=row.service, leg=row.leg, order_ref=row.order_ref, invoice_no=row.invoice_no,
        booked_weight=float(row.booked_weight_kg) if (wd.get("source") or "").startswith("invoice") and row.booked_weight_kg is not None else None,
        billed_weight=float(row.billed_weight_kg) if row.billed_weight_kg is not None else None, dims_cm=dims,
        zone_raw=row.zone_raw, zone=row.billed_zone, dest_pincode=row.dest_pincode, dest_city=row.dest_city, dest_state=row.dest_state,
        billed_amount=float(row.billed_amount), freight_amount=float(row.billed_freight) if row.billed_freight is not None else None,
        cod_fee=float(row.billed_cod_fee) if row.billed_cod_fee is not None else None, rto_amount=float(row.billed_rto) if row.billed_rto is not None else None,
        fuel_amount=float(row.billed_fuel) if row.billed_fuel is not None else None, gst_amount=float(row.billed_gst) if row.billed_gst is not None else None,
        amount_ex_gst=float(cmp["billed_value"]) if cmp.get("billed_source") == "amount_ex_gst" else None,
        cod_collect=float(row.cod_amount) if row.cod_amount is not None else None, extra_amounts=extra,
        is_cod=row.is_cod, is_rto=row.is_rto, is_credit=row.is_credit, flags=[f for f in (row.flags or []) if f not in computed], raw=row.raw or {},
    )


def recompute_row(db: Session, row: ReconRow, zone_override: str | None) -> ReconRow:
    """Re-run reconcile_row for one stored row with a manual zone override (or None to clear it)."""
    settings = get_settings()
    thresholds = Thresholds(settings.overcharge_green_max_pct, settings.overcharge_orange_max_pct, settings.min_dispute_amount)
    courier = db.scalar(select(Courier).where(Courier.code == row.courier_code).options(selectinload(Courier.rate_cards)))
    shipment = db.get(Shipment, row.shipment_id) if row.shipment_id else db.scalar(select(Shipment).where(Shipment.awb == row.awb))
    keep = {f for f in (row.flags or []) if f in ("DUPLICATE_AWB", "DUPLICATE_DISPUTE", "REDISPUTE")}
    d = reconcile_row(row_to_normalized(row), courier, shipment, thresholds=thresholds, zone_override=zone_override)
    d["flags"] = [*d["flags"], *sorted(keep)]
    for k, v in d.items():
        if k not in ("raw",):
            setattr(row, k, v)
    row.notes = f"{(row.notes or '').split(' | zone override')[0]} | zone override {zone_override or 'cleared'}".strip(" |")
    # keep the disputes register in step with the row WITHOUT losing history: a dispute is never deleted, and one
    # that a human has already worked on (status changed, emailed, follow-ups) keeps its amount; the recompute is
    # recorded as a follow-up note instead.
    if row.dispute is not None:
        disp = row.dispute
        untouched = disp.status == "raised" and disp.emailed_at is None and not disp.followups
        new_amt = float(row.amount_overbilled) if row.dispute_type != "none" else 0.0
        note = f"recomputed after zone override {zone_override or 'cleared'}: row now {row.dispute_type}, overbilled {new_amt:.2f} (was {float(disp.disputed_amount):.2f})"
        if untouched and row.dispute_type != "none":
            disp.dispute_type, disp.disputed_amount = row.dispute_type, row.amount_overbilled
        elif untouched:
            disp.disputed_amount = 0
            disp.notes = f"{disp.notes or ''} [no longer overbilled after recompute]".strip()
        db.add(DisputeFollowUp(dispute_id=disp.id, note=note, status_after=None))
    elif row.dispute_type != "none" and not (keep & {"DUPLICATE_AWB", "DUPLICATE_DISPUTE"}):
        db.add(Dispute(recon_row_id=row.id, run_id=row.run_id, courier_id=row.courier_id, courier_code=row.courier_code, awb=row.awb, leg=row.leg, dispute_type=row.dispute_type,
                       disputed_amount=row.amount_overbilled, status="raised", is_provisional="PROVISIONAL_RATE" in d["flags"], invoice_no=row.invoice_no, billed_amount=row.billed_amount))
    db.flush()
    return row
