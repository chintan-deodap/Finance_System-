"""Read-only views of reconciliation runs, their rows and the disputes register, for the React app.
Nothing here changes data. 'Real' runs are runs with is_test_data False (no synthetic bookings) that finished."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any

from sqlalchemy import String, and_, case, cast, func, not_, or_, select
from sqlalchemy.orm import Session

from app.models import Dispute, ReconRow, ReconRun, Shipment

VIEWS = ("all", "matched", "unmatched", "weight", "rate", "disputed", "provisional", "duplicate")


def _flag(name: str):
    return cast(ReconRow.flags, String).like(f'%"{name}"%')


def _f(v: Any) -> float:
    return round(float(v or 0), 2)


def run_row(r: ReconRun) -> dict[str, Any]:
    return {"id": r.id, "label": r.label, "period": r.period, "created": r.created_at.isoformat() if r.created_at else None, "status": r.status,
            "is_test_data": bool(r.is_test_data), "failed": "[FAILED]" in (r.label or ""), "rows": r.total_rows, "billed": _f(r.total_billed),
            "expected": _f(r.total_expected), "overbilled": _f(r.total_overbilled), "weight_disputes": r.weight_disputes, "rate_disputes": r.rate_disputes,
            "provisional_rows": r.provisional_rows, "unmatched_rows": r.unmatched_rows, "duplicate_rows": r.duplicate_rows}


def latest_real_run(db: Session, courier: str | None = None) -> ReconRun | None:
    """Newest finished run without synthetic bookings; with a courier, the newest one that has lines of that courier."""
    cond = [ReconRun.is_test_data.is_(False), ReconRun.total_rows > 0, not_(ReconRun.label.like("%[FAILED]%"))]
    if courier:
        cond.append(ReconRun.id.in_(select(ReconRow.run_id).where(ReconRow.courier_code == courier).distinct()))
    return db.scalar(select(ReconRun).where(*cond).order_by(ReconRun.id.desc()).limit(1))


def pick_run(db: Session, run_id: int | None, courier: str | None = None) -> ReconRun | None:
    return db.get(ReconRun, run_id) if run_id else latest_real_run(db, courier)


def upload_rows(db: Session, courier: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
    """Invoice files uploaded for reconciliation (newest first); with a courier, the files in which it was detected."""
    from app.models import UploadBatch, User

    cond = [UploadBatch.kind == "invoice"]
    if courier:
        cond.append(cast(UploadBatch.couriers_detected, String).like(f'%"{courier}"%'))
    ups = db.scalars(select(UploadBatch).where(*cond).order_by(UploadBatch.id.desc()).limit(max(1, min(limit, 500)))).all()
    names = {u.id: (u.name or u.email) for u in db.scalars(select(User).where(User.id.in_({x.uploaded_by_id for x in ups if x.uploaded_by_id})))}
    runs = {r.id: r for r in db.scalars(select(ReconRun).where(ReconRun.id.in_({x.run_id for x in ups if x.run_id})))}
    out = []
    for u in ups:
        r = runs.get(u.run_id or 0)
        out.append({"id": u.id, "uploaded": u.created_at.isoformat() if u.created_at else None, "file": u.filename, "rows": u.row_count,
                    "size": u.size_bytes or 0, "by": names.get(u.uploaded_by_id or 0) or ("local user" if u.run_id else ""), "status": u.status,
                    "couriers": u.couriers_detected or {}, "run_id": u.run_id, "run_test_data": bool(r.is_test_data) if r else None,
                    "duplicate_of": u.duplicate_of_id, "error": u.error, "has_file": bool(u.stored_path)})
    return out


def summary(db: Session, run: ReconRun) -> dict[str, Any]:
    """Per-courier and total counts for a run: lines, matched / unmatched bookings, weight and rate disputes, money."""
    not_dup = not_(or_(_flag("DUPLICATE_AWB"), _flag("DUPLICATE_DISPUTE")))
    disputed = and_(ReconRow.dispute_type != "none", not_dup)
    one = lambda cond: func.sum(case((cond, 1), else_=0))  # noqa: E731
    money = lambda col, cond: func.sum(case((cond, col), else_=0))  # noqa: E731
    q = (select(ReconRow.courier_code, func.count(), one(not_(_flag("SHIPMENT_NOT_FOUND"))), one(_flag("SHIPMENT_NOT_FOUND")),
                func.count(func.distinct(ReconRow.awb)),
                one(and_(disputed, ReconRow.dispute_type.in_(("weight", "both")))), one(and_(disputed, ReconRow.dispute_type.in_(("rate", "both")))),
                one(disputed), one(_flag("PROVISIONAL_RATE")), one(not_(not_dup)), one(ReconRow.leg == "rto"),
                one(and_(not_(_flag("SHIPMENT_NOT_FOUND")), ReconRow.weight_overbilled_kg > 0)), money(ReconRow.weight_overbilled_kg, ReconRow.weight_overbilled_kg > 0),
                func.sum(ReconRow.billed_amount), func.sum(ReconRow.expected_amount), money(ReconRow.amount_overbilled, disputed),
                one(_flag("NO_BOOKED_WEIGHT")))
         .where(ReconRow.run_id == run.id).group_by(ReconRow.courier_code))
    keys = ("rows", "matched", "unmatched", "awbs", "weight_disputes", "rate_disputes", "disputed_rows", "provisional_rows", "duplicate_rows", "rto_rows",
            "heavier_billed", "weight_over_kg", "billed", "expected", "overbilled", "no_booked_weight")
    per: dict[str, dict[str, Any]] = {}
    for code, *vals in db.execute(q).all():
        per[code] = {k: (round(float(v or 0), 3) if k == "weight_over_kg" else _f(v) if k in ("billed", "expected", "overbilled") else int(v or 0)) for k, v in zip(keys, vals)}
    for code, n, amt in db.execute(select(Dispute.courier_code, func.count(), func.sum(Dispute.disputed_amount))
                                   .where(Dispute.run_id == run.id, Dispute.is_provisional.is_(True)).group_by(Dispute.courier_code)).all():
        per.setdefault(code, {k: 0 for k in keys}).update({"provisional_disputes": int(n), "provisional_amount": _f(amt)})
    for code, n, amt in db.execute(select(Dispute.courier_code, func.count(), func.sum(Dispute.disputed_amount))
                                   .where(Dispute.run_id == run.id).group_by(Dispute.courier_code)).all():
        per.setdefault(code, {k: 0 for k in keys}).update({"disputes": int(n), "disputed_amount": _f(amt)})
    total: dict[str, Any] = {}
    for c in per.values():
        c.setdefault("provisional_disputes", 0); c.setdefault("provisional_amount", 0.0); c.setdefault("disputes", 0); c.setdefault("disputed_amount", 0.0)
        for k, v in c.items():
            total[k] = round(total.get(k, 0) + v, 3 if k == "weight_over_kg" else 2)
    return {"run": run_row(run), "couriers": dict(sorted(per.items())), "total": total}


def _row(r: ReconRow) -> dict[str, Any]:
    fl = list(r.flags or [])
    return {"id": r.id, "courier": r.courier_code, "awb": r.awb, "invoice_no": r.invoice_no, "leg": r.leg, "service": r.service,
            "matched": "SHIPMENT_NOT_FOUND" not in fl, "booked_kg": None if r.booked_weight_kg is None else float(r.booked_weight_kg),
            "volumetric_kg": None if r.volumetric_kg is None else float(r.volumetric_kg), "billed_kg": None if r.billed_weight_kg is None else float(r.billed_weight_kg),
            "billed_slab_kg": None if r.billed_slab_kg is None else float(r.billed_slab_kg), "expected_slab_kg": None if r.expected_slab_kg is None else float(r.expected_slab_kg),
            "weight_over_kg": float(r.weight_overbilled_kg or 0), "billed_zone": r.billed_zone, "expected_zone": r.expected_zone, "pincode": r.dest_pincode,
            "billed": _f(r.billed_amount), "expected": _f(r.expected_amount), "overbilled": _f(r.amount_overbilled), "dispute_type": r.dispute_type,
            "severity": r.severity, "provisional": "PROVISIONAL_RATE" in fl, "flags": fl}


def shipped_between(date_from: date | None, date_to: date | None):
    """Reconciliation rows whose Ship Portal booking was shipped on these days (both ends included).

    None when no date is given. Lines with no booking have no shipped date, so a date filter leaves them out.
    """
    if date_from is None and date_to is None:
        return None
    cond = []
    if date_from is not None:
        cond.append(Shipment.shipped_at >= datetime.combine(date_from, time.min))
    if date_to is not None:
        cond.append(Shipment.shipped_at < datetime.combine(date_to + timedelta(days=1), time.min))
    return ReconRow.shipment_id.in_(select(Shipment.id).where(*cond))


def rows(db: Session, run: ReconRun, courier: str | None = None, view: str = "all", q: str = "", offset: int = 0, limit: int = 100,
         date_from: date | None = None, date_to: date | None = None) -> dict[str, Any]:
    cond = [ReconRow.run_id == run.id]
    shipped = shipped_between(date_from, date_to)
    if shipped is not None:
        cond.append(shipped)
    if courier:
        cond.append(ReconRow.courier_code == courier)
    not_dup = not_(or_(_flag("DUPLICATE_AWB"), _flag("DUPLICATE_DISPUTE")))
    cond.append({"all": True, "matched": not_(_flag("SHIPMENT_NOT_FOUND")), "unmatched": _flag("SHIPMENT_NOT_FOUND"),
                 "weight": and_(ReconRow.dispute_type.in_(("weight", "both")), not_dup), "rate": and_(ReconRow.dispute_type.in_(("rate", "both")), not_dup),
                 "disputed": and_(ReconRow.dispute_type != "none", not_dup), "provisional": and_(ReconRow.dispute_type != "none", not_dup, _flag("PROVISIONAL_RATE")),
                 "duplicate": not_(not_dup)}.get(view, True))
    if q.strip():
        like = f"%{q.strip()}%"
        cond.append(or_(ReconRow.awb.like(like), ReconRow.invoice_no.like(like)))
    total = db.scalar(select(func.count()).select_from(ReconRow).where(*cond)) or 0
    order = [ReconRow.amount_overbilled.desc(), ReconRow.id] if view in ("weight", "rate", "disputed", "provisional") else [ReconRow.id]
    found = db.scalars(select(ReconRow).where(*cond).order_by(*order).offset(max(0, offset)).limit(max(1, min(limit, 500)))).all()
    return {"total": total, "offset": offset, "rows": [_row(r) for r in found]}


def disputes(db: Session, run_id: int | None = None, courier: str | None = None, dtype: str | None = None, status: str | None = None,
             provisional: bool | None = None, q: str = "", offset: int = 0, limit: int = 100,
             date_from: date | None = None, date_to: date | None = None) -> dict[str, Any]:
    cond = []
    if run_id:
        cond.append(Dispute.run_id == run_id)
    else:  # the register: disputes from real runs only (test runs are kept apart)
        cond.append(Dispute.run_id.in_(select(ReconRun.id).where(ReconRun.is_test_data.is_(False))))
    if courier:
        cond.append(Dispute.courier_code == courier)
    if dtype:
        cond.append(Dispute.dispute_type == dtype)
    if status:
        cond.append(Dispute.status == status)
    if provisional is not None:
        cond.append(Dispute.is_provisional.is_(provisional))
    shipped = shipped_between(date_from, date_to)
    if shipped is not None:
        cond.append(Dispute.recon_row_id.in_(select(ReconRow.id).where(shipped)))
    if q.strip():
        like = f"%{q.strip()}%"
        cond.append(or_(Dispute.awb.like(like), Dispute.invoice_no.like(like)))
    total, amount = db.execute(select(func.count(), func.sum(Dispute.disputed_amount)).where(*cond)).one()
    by = [{"courier": c, "disputes": int(n), "amount": _f(a), "provisional": int(p or 0)} for c, n, a, p in db.execute(
        select(Dispute.courier_code, func.count(), func.sum(Dispute.disputed_amount), func.sum(case((Dispute.is_provisional.is_(True), 1), else_=0)))
        .where(*cond).group_by(Dispute.courier_code).order_by(Dispute.courier_code)).all()]
    found = db.execute(select(Dispute, ReconRow).join(ReconRow, ReconRow.id == Dispute.recon_row_id).where(*cond)
                       .order_by(Dispute.disputed_amount.desc(), Dispute.id).offset(max(0, offset)).limit(max(1, min(limit, 500)))).all()
    out = [{"id": d.id, "run_id": d.run_id, "courier": d.courier_code, "awb": d.awb, "leg": d.leg, "type": d.dispute_type, "amount": _f(d.disputed_amount),
            "status": d.status, "provisional": d.is_provisional, "invoice_no": d.invoice_no, "billed": _f(d.billed_amount), "expected": _f(r.expected_amount),
            "billed_kg": None if r.billed_weight_kg is None else float(r.billed_weight_kg), "booked_kg": None if r.booked_weight_kg is None else float(r.booked_weight_kg),
            "weight_over_kg": float(r.weight_overbilled_kg or 0), "emailed": d.emailed_at.isoformat() if d.emailed_at else None,
            "created": d.created_at.isoformat() if d.created_at else None} for d, r in found]
    return {"total": int(total or 0), "amount": _f(amount), "by_courier": by, "offset": offset, "rows": out}
