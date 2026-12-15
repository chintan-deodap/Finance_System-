"""Courier Emails: per-courier config, review & send (explicit confirm), dry-run, schedule settings, sent history."""
from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, Form, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.deps import DB, CurrentUser, FinanceUser
from app.models import Courier, EmailConfig, EmailLog, ReconRun
from app.services.audit import audit
from app.services.email import CONFIRM_WORD, SENDABLE_RUN_STATUSES, drafts_for_run, placeholder_emails, send_for_run, valid_emails
from app.services.pipeline import group_disputes_by_courier
from app.services.scheduler import apply_schedule, get_schedule, next_run_times, run_scheduled_send
from app.templating import templates

router = APIRouter(prefix="/emails", tags=["emails"])


@router.get("", response_class=HTMLResponse)
def emails_home(request: Request, db: DB, user: CurrentUser):
    couriers = db.scalars(select(Courier).options(selectinload(Courier.email_config)).order_by(Courier.name)).all()
    last = {c: (n, t) for c, n, t in db.execute(select(EmailLog.courier_code, func.count(EmailLog.id), func.max(EmailLog.created_at)).where(EmailLog.status == "sent").group_by(EmailLog.courier_code))}
    runs = db.scalars(select(ReconRun).where(ReconRun.status.in_(["draft", "ready_to_dispute"])).order_by(ReconRun.id.desc()).limit(10)).all()
    sched = get_schedule(db)
    db.commit()
    return templates.TemplateResponse(request, "emails.html", {"user": user, "title": "Courier Emails", "active": "/emails", "couriers": couriers, "last": last, "runs": runs, "sched": sched,
                                                               "settings": get_settings(), "next_runs": next_run_times()})


@router.get("/config/{courier_id}", response_class=HTMLResponse)
def config_form(request: Request, db: DB, user: CurrentUser, courier_id: int):
    courier = db.get(Courier, courier_id)
    if courier is None:
        return RedirectResponse("/emails?err=1&msg=Courier not found", status_code=303)
    cfg = courier.email_config or EmailConfig(courier_id=courier.id, contact_name="", to_addresses=[], cc_addresses=[], body_template="")
    return templates.TemplateResponse(request, "email_config.html", {"user": user, "title": f"Email config · {courier.name}", "active": "/emails", "courier": courier, "cfg": cfg})


@router.post("/config/{courier_id}")
def config_save(request: Request, db: DB, user: FinanceUser, courier_id: int, contact_name: str = Form(""), to_addresses: str = Form(""), cc_addresses: str = Form(""),
                reply_to: str = Form(""), subject_template: str = Form(""), body_template: str = Form(""), top_n_in_body: int = Form(25), is_enabled: str = Form("")):
    courier = db.get(Courier, courier_id)
    if courier is None:
        return RedirectResponse("/emails?err=1&msg=Courier not found", status_code=303)
    cfg = courier.email_config
    if cfg is None:
        cfg = EmailConfig(courier_id=courier.id)
        db.add(cfg)
    to = valid_emails([to_addresses])
    bad = [p.strip() for p in to_addresses.replace(";", ",").split(",") if p.strip() and p.strip() not in to]
    if bad:
        return RedirectResponse(f"/emails/config/{courier_id}?err=1&msg=Invalid address: {', '.join(bad)}", status_code=303)
    fake = placeholder_emails([to_addresses, cc_addresses, reply_to])
    if fake:
        return RedirectResponse(f"/emails/config/{courier_id}?err=1&msg=Placeholder address not allowed (use the courier's real address): {', '.join(fake)}", status_code=303)
    cfg.contact_name, cfg.to_addresses, cfg.cc_addresses = contact_name.strip(), to, valid_emails([cc_addresses])
    cfg.reply_to = reply_to.strip() or None
    cfg.subject_template, cfg.body_template, cfg.top_n_in_body, cfg.is_enabled = subject_template.strip(), body_template, max(1, min(top_n_in_body, 200)), is_enabled == "on"
    audit(db, "edit_email_config", user=user, entity_type="courier", entity_id=courier.id, detail={"to": to, "cc": cfg.cc_addresses, "enabled": cfg.is_enabled}, request=request)
    db.commit()
    return RedirectResponse("/emails?msg=Email configuration saved", status_code=303)


@router.get("/review", response_class=HTMLResponse)
def review(request: Request, db: DB, user: CurrentUser, run_id: int | None = None):
    if run_id is None:
        run_id = db.scalar(select(func.max(ReconRun.id)))
    run = db.get(ReconRun, run_id) if run_id else None
    drafts = drafts_for_run(db, run) if run else []
    excluded = group_disputes_by_courier(db, run.id)[1] if run else {}
    runs = db.scalars(select(ReconRun).order_by(ReconRun.id.desc()).limit(50)).all()
    logs = db.scalars(select(EmailLog).where(EmailLog.run_id == run_id).order_by(EmailLog.id.desc()).limit(50)).all() if run else []
    return templates.TemplateResponse(request, "email_review.html", {"user": user, "title": "Review & send", "active": "/emails", "run": run, "runs": runs, "drafts": drafts, "logs": logs,
                                                                     "settings": get_settings(), "confirm_word": CONFIRM_WORD, "excluded": excluded,
                                                                     "sendable_statuses": SENDABLE_RUN_STATUSES, "can_send": user.role in ("admin", "finance")})


@router.get("/preview/{run_id}/{courier_code}", response_class=HTMLResponse)
def preview_body(request: Request, db: DB, user: CurrentUser, run_id: int, courier_code: str):
    run = db.get(ReconRun, run_id)
    draft = next((d for d in drafts_for_run(db, run) if d.courier_code == courier_code), None) if run else None
    if draft is None:
        return HTMLResponse("<p>No draft</p>", status_code=404)
    return HTMLResponse(f"<html><body style='font-family:sans-serif;font-size:14px'><p><b>Subject:</b> {draft.subject}</p><hr>{draft.body_html}</body></html>")


@router.post("/dispatch")
async def dispatch_action(request: Request, db: DB, user: FinanceUser, run_id: int = Form(...), courier_code: str = Form(""), mode: str = Form("dry_run"), confirm: str = Form("")):
    run = db.get(ReconRun, run_id)
    if run is None:
        return RedirectResponse("/emails/review?err=1&msg=Run not found", status_code=303)
    dry = mode != "send"
    if not dry and confirm.strip() != CONFIRM_WORD:
        return RedirectResponse(f"/emails/review?run_id={run_id}&err=1&msg=Type {CONFIRM_WORD} to confirm a real send", status_code=303)
    if not dry and run.status not in SENDABLE_RUN_STATUSES:
        return RedirectResponse(f"/emails/review?run_id={run_id}&err=1&msg=Real sending needs the run marked ready to dispute (now: {run.status.replace('_', ' ')})", status_code=303)
    done = await send_for_run(db, run, courier_code=courier_code, dry_run=dry, trigger="manual", user=user)
    if not done:
        return RedirectResponse(f"/emails/review?run_id={run_id}&err=1&msg=Nothing to send", status_code=303)
    results = [f"{d.courier_code}: {e.status}" + (f" ({e.error})" if e.error else "") for d, e in done]
    db.commit()
    return RedirectResponse(f"/emails/review?run_id={run_id}&msg={'Dry run' if dry else 'Send'} · " + " · ".join(results), status_code=303)


@router.get("/attachment/{log_id}")
def attachment(db: DB, user: CurrentUser, log_id: int):
    entry = db.get(EmailLog, log_id)
    if entry is None or not entry.attachment_path or not Path(entry.attachment_path).exists():
        return RedirectResponse("/emails/history?err=1&msg=Attachment not found", status_code=303)
    return FileResponse(entry.attachment_path, filename=entry.attachment_name or "attachment.xlsx")


@router.get("/history", response_class=HTMLResponse)
def history(request: Request, db: DB, user: CurrentUser, courier: str = "", status: str = "", page: int = 1):
    stmt = select(EmailLog)
    if courier:
        stmt = stmt.where(EmailLog.courier_code == courier)
    if status:
        stmt = stmt.where(EmailLog.status == status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    logs = db.scalars(stmt.order_by(EmailLog.id.desc()).offset((page - 1) * 50).limit(50)).all()
    couriers = {c.code: c.name for c in db.scalars(select(Courier))}
    return templates.TemplateResponse(request, "email_history.html", {"user": user, "title": "Sent history", "active": "/emails", "logs": logs, "total": total, "page": page, "pages": max(1, (total + 49) // 50),
                                                                      "couriers": couriers, "courier": courier, "status": status})


@router.get("/schedule", response_class=HTMLResponse)
def schedule_form(request: Request, db: DB, user: CurrentUser):
    sched = get_schedule(db)
    db.commit()
    return templates.TemplateResponse(request, "email_schedule.html", {"user": user, "title": "Scheduled sending", "active": "/emails", "sched": sched, "settings": get_settings(), "next_runs": next_run_times()})


@router.post("/schedule")
def schedule_save(request: Request, db: DB, user: FinanceUser, enabled: str = Form(""), day_of_month: int = Form(5), hour: int = Form(10), minute: int = Form(0), timezone: str = Form("Asia/Kolkata"),
                  send_on_ready: str = Form(""), confirm: str = Form("")):
    sched = get_schedule(db)
    want_enabled = enabled == "on"
    if want_enabled and not sched.enabled and confirm.strip() != "ENABLE":
        return RedirectResponse("/emails/schedule?err=1&msg=Type ENABLE to switch scheduled sending on", status_code=303)
    before = {"enabled": sched.enabled, "day": sched.day_of_month, "hour": sched.hour, "minute": sched.minute, "send_on_ready": sched.send_on_ready}
    sched.enabled, sched.day_of_month, sched.hour, sched.minute, sched.timezone, sched.send_on_ready = want_enabled, max(1, min(day_of_month, 28)), max(0, min(hour, 23)), max(0, min(minute, 59)), timezone.strip() or "Asia/Kolkata", send_on_ready == "on"
    audit(db, "edit_schedule", user=user, entity_type="schedule", entity_id=1, detail={"before": before, "after": {"enabled": sched.enabled, "day": sched.day_of_month, "hour": sched.hour, "minute": sched.minute, "send_on_ready": sched.send_on_ready}}, request=request)
    db.commit()
    jobs = apply_schedule()
    return RedirectResponse(f"/emails/schedule?msg=Saved · {json.dumps(jobs)}", status_code=303)


@router.post("/schedule/run-now")
def schedule_run_now(request: Request, db: DB, user: FinanceUser):
    audit(db, "schedule_run_now", user=user, entity_type="schedule", entity_id=1, detail={}, request=request)
    db.commit()
    counts = run_scheduled_send(reason="manual run-now")
    return RedirectResponse(f"/emails/schedule?msg=Scheduled job executed · {json.dumps(counts)}", status_code=303)
