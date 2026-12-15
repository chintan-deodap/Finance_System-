"""Upload Log, Audit Log, Vendor Payments, Settings."""
from __future__ import annotations

import platform
from datetime import date
from typing import Any

from fastapi import APIRouter, Form, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import func, or_, select

from app.config import get_settings
from app.db import engine
from app.deps import DB, CurrentUser
from app.models import AuditLog, Courier, Dispute, ReconRun, Shipment, UploadBatch, User, VendorPayment
from app.services.audit import audit
from app.services.scheduler import get_schedule, next_run_times
from app.templating import templates

router = APIRouter(tags=["ops"])
PER_PAGE = 50


# ------------------------------------------------------------------ logs


@router.get("/logs", response_class=HTMLResponse)
def logs(request: Request, db: DB, user: CurrentUser, tab: str = "uploads", action: str = "", q: str = "", page: int = 1):
    page = max(1, page)
    if tab == "audit":
        stmt = select(AuditLog)
        if action:
            stmt = stmt.where(AuditLog.action == action)
        if q:
            like = f"%{q}%"
            stmt = stmt.where(or_(AuditLog.user_email.like(like), AuditLog.entity_id.like(like), AuditLog.entity_type.like(like)))
        total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
        items = db.scalars(stmt.order_by(AuditLog.id.desc()).offset((page - 1) * PER_PAGE).limit(PER_PAGE)).all()
        actions = [a for (a,) in db.execute(select(AuditLog.action).distinct().order_by(AuditLog.action))]
    else:
        stmt = select(UploadBatch)
        if q:
            stmt = stmt.where(UploadBatch.filename.like(f"%{q}%"))
        total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
        items = db.scalars(stmt.order_by(UploadBatch.id.desc()).offset((page - 1) * PER_PAGE).limit(PER_PAGE)).all()
        actions = []
    users = {u.id: u.email for u in db.scalars(select(User))}
    return templates.TemplateResponse(request, "logs.html", {"user": user, "title": "Logs", "active": "/logs", "tab": tab, "items": items, "total": total, "page": page,
                                                             "pages": max(1, (total + PER_PAGE - 1) // PER_PAGE), "action": action, "q": q, "actions": actions, "users": users})


# ------------------------------------------------------------------ vendor payments


def _payment_summary(db) -> dict[str, float]:
    inv, cn, paid = db.execute(select(func.coalesce(func.sum(VendorPayment.invoice_amount), 0), func.coalesce(func.sum(VendorPayment.credit_note_amount), 0), func.coalesce(func.sum(VendorPayment.paid_amount), 0))).one()
    return {"invoiced": float(inv), "credit_notes": float(cn), "paid": float(paid), "outstanding": float(inv) - float(cn) - float(paid)}


@router.get("/payments", response_class=HTMLResponse)
def payments(request: Request, db: DB, user: CurrentUser, courier_id: int | None = None, status: str = ""):
    stmt = select(VendorPayment)
    if courier_id:
        stmt = stmt.where(VendorPayment.courier_id == courier_id)
    if status:
        stmt = stmt.where(VendorPayment.status == status)
    items = db.scalars(stmt.order_by(VendorPayment.invoice_date.desc().nullslast(), VendorPayment.id.desc())).all()
    couriers = {c.id: c for c in db.scalars(select(Courier).order_by(Courier.name))}
    return templates.TemplateResponse(request, "payments.html", {"user": user, "title": "Vendor Payments", "active": "/payments", "items": items, "couriers": couriers, "summary": _payment_summary(db),
                                                                 "courier_id": courier_id, "status": status})


@router.get("/payments/new", response_class=HTMLResponse)
def payment_new(request: Request, db: DB, user: CurrentUser):
    return _payment_form(request, db, user, VendorPayment(courier_id=0, invoice_no="", invoice_amount=0, status="pending"))


@router.get("/payments/{payment_id}", response_class=HTMLResponse)
def payment_edit(request: Request, db: DB, user: CurrentUser, payment_id: int):
    p = db.get(VendorPayment, payment_id)
    if p is None:
        return RedirectResponse("/payments?err=1&msg=Payment not found", status_code=303)
    return _payment_form(request, db, user, p)


def _payment_form(request, db, user, p: VendorPayment):
    couriers = db.scalars(select(Courier).order_by(Courier.name)).all()
    runs = db.scalars(select(ReconRun).order_by(ReconRun.id.desc()).limit(50)).all()
    # disputed amount for the courier/period from the register, to suggest a credit note value
    suggested = None
    if p.courier_id and p.period:
        suggested = float(db.scalar(select(func.coalesce(func.sum(Dispute.disputed_amount), 0)).join(ReconRun, ReconRun.id == Dispute.run_id).where(Dispute.courier_id == p.courier_id, ReconRun.period == p.period, Dispute.status.in_(["raised", "accepted"]))) or 0)
    return templates.TemplateResponse(request, "payment_edit.html", {"user": user, "title": "Vendor payment", "active": "/payments", "p": p, "couriers": couriers, "runs": runs, "suggested": suggested})


@router.post("/payments/save")
def payment_save(request: Request, db: DB, user: CurrentUser, payment_id: int = Form(0), courier_id: int = Form(...), invoice_no: str = Form(...), invoice_date: str = Form(""), period: str = Form(""),
                 invoice_amount: float = Form(0), disputed_amount: float = Form(0), credit_note_amount: float = Form(0), paid_amount: float = Form(0), paid_on: str = Form(""), run_id: str = Form(""), notes: str = Form("")):
    if db.get(Courier, courier_id) is None:
        return RedirectResponse("/payments?err=1&msg=Unknown courier", status_code=303)
    try:
        inv_date = date.fromisoformat(invoice_date) if invoice_date else None
        paid_date = date.fromisoformat(paid_on) if paid_on else None
    except ValueError:
        return RedirectResponse("/payments?err=1&msg=Invalid date", status_code=303)
    if min(invoice_amount, disputed_amount, credit_note_amount, paid_amount) < 0:
        return RedirectResponse("/payments?err=1&msg=Amounts cannot be negative", status_code=303)
    p = db.get(VendorPayment, payment_id) if payment_id else None
    if p is None:
        p = VendorPayment(courier_id=courier_id)
        db.add(p)
    p.courier_id, p.invoice_no, p.period, p.notes = courier_id, invoice_no.strip(), period.strip() or None, notes.strip() or None
    p.invoice_date, p.paid_on = inv_date, paid_date
    p.invoice_amount, p.disputed_amount, p.credit_note_amount, p.paid_amount = invoice_amount, disputed_amount, credit_note_amount, paid_amount
    p.run_id = int(run_id) if run_id.strip().isdigit() else None
    payable = float(invoice_amount) - float(credit_note_amount)
    p.status = "paid" if paid_amount >= payable - 0.005 and payable > 0 else "partial" if paid_amount > 0 else "pending"
    db.flush()
    audit(db, "edit_vendor_payment", user=user, entity_type="vendor_payment", entity_id=p.id, detail={"invoice_no": p.invoice_no, "invoice_amount": float(invoice_amount), "paid": float(paid_amount), "credit_note": float(credit_note_amount), "status": p.status}, request=request)
    db.commit()
    return RedirectResponse(f"/payments?msg=Saved invoice {p.invoice_no}", status_code=303)


# ------------------------------------------------------------------ settings


def _mask_url(url: str) -> str:
    import re

    return re.sub(r"(://[^:/]+:)[^@]*@", r"\1***@", url)


@router.get("/settings", response_class=HTMLResponse)
def settings_page(request: Request, db: DB, user: CurrentUser):
    s = get_settings()
    sched = get_schedule(db)
    db.commit()
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    try:
        head = ScriptDirectory.from_config(Config("alembic.ini")).get_current_head()
    except Exception:
        head = "?"
    with engine.connect() as conn:
        try:
            current = conn.exec_driver_sql("select version_num from alembic_version").scalar()
        except Exception:
            current = "?"
    info: dict[str, Any] = {
        "Database": _mask_url(s.database_url), "DB dialect": engine.dialect.name, "Alembic head / current": f"{head} / {current}",
        "Email sending (kill-switch)": "ENABLED" if s.email_sending_enabled else "OFF", "SMTP": f"{s.smtp_host}:{s.smtp_port} user={'set' if s.smtp_user else 'none'} tls={s.smtp_use_tls}",
        "From": f"{s.email_from_name} <{s.email_from}>", "Scheduler process": "on" if s.scheduler_enabled else "off", "Schedule": f"{'enabled' if sched.enabled else 'disabled'} · day {sched.day_of_month} {sched.hour:02d}:{sched.minute:02d} {sched.timezone} · on-ready {sched.send_on_ready}",
        "Next scheduled runs": ", ".join(f"{k} {v:%d %b %H:%M}" for k, v in next_run_times().items() if v) or "none",
        "Thresholds": f"green ≤ {s.overcharge_green_max_pct}% · orange ≤ {s.overcharge_orange_max_pct}% · min dispute ₹{s.min_dispute_amount}",
        "Origin pincode": s.origin_pincode, "Upload / export dirs": f"{s.upload_dir} · {s.export_dir}", "Python": platform.python_version(),
    }
    counts = {"shipments": db.scalar(select(func.count(Shipment.id))) or 0, "synthetic": db.scalar(select(func.count(Shipment.id)).where(Shipment.source == "synthetic")) or 0,
              "runs": db.scalar(select(func.count(ReconRun.id))) or 0, "users": db.scalar(select(func.count(User.id))) or 0}
    users = db.scalars(select(User).order_by(User.email)).all()
    return templates.TemplateResponse(request, "settings.html", {"user": user, "title": "Settings", "active": "/settings", "info": info, "counts": counts, "users": users})


@router.post("/settings/users")
def user_save(request: Request, db: DB, user: CurrentUser, email: str = Form(...), name: str = Form(""), password: str = Form(""), role: str = Form("finance"), is_active: str | None = Form(None)):
    """Add a user, or update one by email. The same rules as the React Users page (app/services/users.py).
    The form has no active field: an existing account keeps its active / switched-off state unless one is sent."""
    from urllib.parse import quote

    from app.services import users as us

    if user.role != "admin":
        return RedirectResponse("/settings?err=1&msg=Only an admin can manage users", status_code=303)
    email = us.normalise_email(email)
    role = role if role in us.ROLES else "finance"
    u = db.scalar(select(User).where(User.email == email))
    try:
        if u is None:
            u = us.create_user(db, user, email=email, name=name, password=password, role=role, request=request)
        else:
            us.update_user(db, user, u, name=name, role=role, password=password or None, is_active=None if is_active is None else is_active == "on", request=request)
    except us.UserError as e:
        db.rollback()
        return RedirectResponse("/settings?err=1&msg=" + quote(str(e)), status_code=303)
    db.commit()
    return RedirectResponse(f"/settings?msg=Saved user {email}", status_code=303)
