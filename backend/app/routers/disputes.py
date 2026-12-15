"""Disputes register: raised / accepted / rejected / credited, notes, follow-ups, credited amounts, history per AWB."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Form, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import func, or_, select
from sqlalchemy.orm import selectinload

from app.deps import DB, CurrentUser
from app.models import Courier, Dispute, DisputeFollowUp, ReconRow, ReconRun
from app.models.base import utcnow
from app.services.audit import audit
from app.templating import templates

router = APIRouter(prefix="/disputes", tags=["disputes"])
STATUSES = ["raised", "accepted", "rejected", "credited"]
PER_PAGE = 50


def _filters(request: Request) -> dict[str, Any]:
    q = request.query_params
    return {
        "status": q.get("status") or "", "courier": q.get("courier") or "", "run_id": int(q["run_id"]) if (q.get("run_id") or "").isdigit() else None,
        "provisional": q.get("provisional") or "", "dispute_type": q.get("dispute_type") or "", "q": (q.get("q") or "").strip(), "page": max(1, int(q["page"])) if (q.get("page") or "").isdigit() else 1,
        "due": q.get("due") == "1",
    }


def _query(f: dict[str, Any]):
    stmt = select(Dispute)
    if f["status"]:
        stmt = stmt.where(Dispute.status == f["status"])
    if f["courier"]:
        stmt = stmt.where(Dispute.courier_code == f["courier"])
    if f["run_id"]:
        stmt = stmt.where(Dispute.run_id == f["run_id"])
    if f["provisional"] == "1":
        stmt = stmt.where(Dispute.is_provisional.is_(True))
    elif f["provisional"] == "0":
        stmt = stmt.where(Dispute.is_provisional.is_(False))
    if f["dispute_type"]:
        stmt = stmt.where(Dispute.dispute_type == f["dispute_type"])
    if f["due"]:
        stmt = stmt.where(Dispute.next_follow_up.is_not(None), Dispute.next_follow_up <= utcnow(), Dispute.status.in_(["raised", "accepted"]))
    if f["q"]:
        like = f"%{f['q']}%"
        stmt = stmt.where(or_(Dispute.awb.like(like), Dispute.courier_reference.like(like), Dispute.invoice_no.like(like), Dispute.notes.like(like)))
    return stmt


def _qs(f: dict[str, Any]) -> str:
    return "&".join(f"{k}={v}" for k, v in f.items() if v not in ("", None, False) and k != "page")


@router.get("", response_class=HTMLResponse)
def disputes_page(request: Request, db: DB, user: CurrentUser):
    f = _filters(request)
    stmt = _query(f)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    disputes = db.scalars(stmt.options(selectinload(Dispute.recon_row)).order_by(Dispute.disputed_amount.desc(), Dispute.id).offset((f["page"] - 1) * PER_PAGE).limit(PER_PAGE)).all()
    pages = max(1, (total + PER_PAGE - 1) // PER_PAGE)
    counts = {s: (n, float(a or 0)) for s, n, a in db.execute(select(Dispute.status, func.count(Dispute.id), func.sum(Dispute.disputed_amount)).group_by(Dispute.status))}
    credited_total = float(db.scalar(select(func.coalesce(func.sum(Dispute.credited_amount), 0))) or 0)
    provisional_open = db.scalar(select(func.count(Dispute.id)).where(Dispute.is_provisional.is_(True), Dispute.status.in_(["raised", "accepted"]))) or 0
    couriers = {c.code: c.name for c in db.scalars(select(Courier))}
    runs = db.scalars(select(ReconRun).order_by(ReconRun.id.desc()).limit(50)).all()
    return templates.TemplateResponse(request, "disputes.html", {
        "user": user, "title": "Disputes", "active": "/disputes", "f": f, "qs": _qs(f), "disputes": disputes, "total": total, "pages": pages, "counts": counts,
        "credited_total": credited_total, "provisional_open": provisional_open, "couriers": couriers, "runs": runs, "statuses": STATUSES,
    })


@router.post("/bulk")
def bulk_status(request: Request, db: DB, user: CurrentUser, status: str = Form(...), ids: list[int] = Form([]), note: str = Form("")):
    if status not in STATUSES or not ids or len(ids) > 1000:
        return RedirectResponse("/disputes?err=1&msg=Pick a status and at least one dispute", status_code=303)
    for d in db.scalars(select(Dispute).where(Dispute.id.in_(ids))):
        _apply_status(db, d, status, note or f"bulk set to {status}", user)
    audit(db, "dispute_bulk_status", user=user, entity_type="dispute", entity_id=",".join(map(str, ids[:50])), detail={"status": status, "count": len(ids)}, request=request)
    db.commit()
    return RedirectResponse(f"/disputes?msg={len(ids)} dispute(s) set to {status}", status_code=303)


def _apply_status(db, d: Dispute, status: str, note: str, user) -> None:
    changed = d.status != status
    d.status = status
    if note or changed:
        db.add(DisputeFollowUp(dispute_id=d.id, user_id=user.id, note=note or f"status -> {status}", status_after=status if changed else None))


@router.get("/{dispute_id}", response_class=HTMLResponse)
def dispute_detail(request: Request, db: DB, user: CurrentUser, dispute_id: int):
    d = db.get(Dispute, dispute_id)
    if d is None:
        return RedirectResponse("/disputes?err=1&msg=Dispute not found", status_code=303)
    history = db.scalars(select(Dispute).where(Dispute.courier_code == d.courier_code, Dispute.awb == d.awb).order_by(Dispute.id)).all()
    rows = db.scalars(select(ReconRow).where(ReconRow.awb == d.awb, ReconRow.courier_code == d.courier_code).order_by(ReconRow.run_id)).all()
    return templates.TemplateResponse(request, "dispute_detail.html", {"user": user, "title": f"Dispute #{d.id}", "active": "/disputes", "d": d, "history": history, "rows": rows, "statuses": STATUSES})


@router.post("/{dispute_id}")
def dispute_update(request: Request, db: DB, user: CurrentUser, dispute_id: int, status: str = Form(...), courier_reference: str = Form(""), credited_amount: str = Form(""),
                   notes: str = Form(""), next_follow_up: str = Form(""), followup_note: str = Form("")):
    d = db.get(Dispute, dispute_id)
    if d is None or status not in STATUSES:
        return RedirectResponse("/disputes?err=1&msg=Invalid dispute or status", status_code=303)
    before = {"status": d.status, "credited_amount": float(d.credited_amount) if d.credited_amount is not None else None, "courier_reference": d.courier_reference}
    d.courier_reference = courier_reference.strip() or None
    d.notes = notes.strip() or None
    try:
        d.credited_amount = float(credited_amount) if credited_amount.strip() else None
    except ValueError:
        return RedirectResponse(f"/disputes/{d.id}?err=1&msg=Credited amount must be a number", status_code=303)
    try:
        d.next_follow_up = datetime.fromisoformat(next_follow_up) if next_follow_up.strip() else None
    except ValueError:
        return RedirectResponse(f"/disputes/{d.id}?err=1&msg=Follow-up date is not valid", status_code=303)
    _apply_status(db, d, status, followup_note.strip(), user)
    audit(db, "edit_dispute", user=user, entity_type="dispute", entity_id=d.id, detail={"before": before, "after": {"status": d.status, "credited_amount": float(d.credited_amount) if d.credited_amount is not None else None, "courier_reference": d.courier_reference}}, request=request)
    db.commit()
    return RedirectResponse(f"/disputes/{d.id}?msg=Saved", status_code=303)
