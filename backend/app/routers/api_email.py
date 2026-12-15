"""JSON API for the React email pages: courier email settings, SMTP status and test, the dispute email drafts
of a run, dry run / send, the email history and retry of a failed email.

Same rules as the HTML pages under /emails (app/routers/emails.py), because both call app/services/email.py:
- nothing is sent while EMAIL_SENDING_ENABLED is false (the attempt is logged as "skipped");
- only open, non-provisional disputes without a HOLD_* flag that were not emailed before go into an email;
- placeholder (example.com ...) addresses are refused;
- a real send needs the run approved ("ready to dispute", or "disputed" once a first courier was sent).
Reading is allowed like the other data pages (this PC, or any signed-in account). Changing settings, the SMTP
test, sending and retrying need a signed-in Admin or Finance account.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.deps import DB, FinanceUser, LocalOrUser
from app.models import Courier, EmailConfig, EmailLog, ReconRun
from app.services.audit import audit
from app.services.email import (
    CONFIRM_WORD,
    SENDABLE_RUN_STATUSES,
    dispatch,
    drafts_for_run,
    TEMPLATE_FIELDS,
    placeholder_emails,
    preview_template,
    send_for_run,
    smtp_check,
    smtp_summary,
    valid_emails,
)
from app.services.pipeline import group_disputes_by_courier

router = APIRouter(prefix="/api/email", tags=["api-email"])
SEND_ROLES = ("admin", "finance")


def _can_send(user) -> bool:
    return user is not None and user.role in SEND_ROLES


def _run(run: ReconRun) -> dict[str, Any]:
    return {"id": run.id, "period": run.period, "label": run.label, "status": run.status, "is_test_data": run.is_test_data,
            "created": run.created_at.isoformat() if run.created_at else None, "sendable": run.status in SENDABLE_RUN_STATUSES and not run.is_test_data}


def _config(c: Courier) -> dict[str, Any]:
    cfg = c.email_config
    to, cc, reply = (cfg.to_addresses or [], cfg.cc_addresses or [], cfg.reply_to or "") if cfg else ([], [], "")
    problems = []
    if not to:
        problems.append("no billing (To) address yet")
    fake = placeholder_emails(to + cc + [reply])
    if fake:
        problems.append("placeholder address: " + ", ".join(fake))
    if cfg is not None and not cfg.is_enabled:
        problems.append("switched off")
    return {"courier": c.code, "courier_name": c.name, "contact_name": cfg.contact_name if cfg else "", "to": to, "cc": cc, "reply_to": reply,
            "enabled": bool(cfg and cfg.is_enabled), "subject_template": (cfg.subject_template if cfg else "") or "", "body_template": (cfg.body_template if cfg else "") or "",
            "top_n": cfg.top_n_in_body if cfg else 25, "problems": problems}


def _log(e: EmailLog, detail: bool = False) -> dict[str, Any]:
    out = {"id": e.id, "at": e.created_at.isoformat() if e.created_at else None, "courier": e.courier_code, "run_id": e.run_id, "trigger": e.triggered_by, "dry_run": e.dry_run,
           "to": e.recipients or [], "cc": e.cc or [], "subject": e.subject, "attachment": e.attachment_name, "disputes": e.dispute_count,
           "amount": float(e.disputed_amount or 0), "status": e.status, "error": e.error, "has_attachment": bool(e.attachment_path and Path(e.attachment_path).exists())}
    if detail:
        out["body_html"] = e.body_html or ""
    return out


# ---------------------------------------------------------------- status, SMTP


@router.get("/status")
def status(user: LocalOrUser):
    """SMTP settings (never the password), whether sending is switched on, and whether this user may send."""
    return {**smtp_summary(), "can_send": _can_send(user), "signed_in": user is not None, "confirm_word": CONFIRM_WORD}


@router.post("/smtp-test")
async def smtp_test(request: Request, db: DB, user: FinanceUser):
    """Connect and sign in to the SMTP server, then disconnect. No email is sent."""
    ok, message = await smtp_check()
    audit(db, "smtp_test", user=user, detail={"ok": ok, "host": get_settings().smtp_host}, request=request)
    db.commit()
    return {"ok": ok, "message": message}


# ---------------------------------------------------------------- courier email settings


@router.get("/configs")
def configs(db: DB, user: LocalOrUser):
    couriers = db.scalars(select(Courier).options(selectinload(Courier.email_config)).order_by(Courier.name)).all()
    return {"rows": [_config(c) for c in couriers], "can_edit": _can_send(user)}


class ConfigBody(BaseModel):
    contact_name: str = ""
    to: list[str] = []
    cc: list[str] = []
    reply_to: str = ""
    enabled: bool = False
    subject_template: str | None = None
    body_template: str | None = None
    top_n: int | None = None


@router.put("/configs/{courier_code}")
def config_save(request: Request, db: DB, user: FinanceUser, courier_code: str, body: ConfigBody):
    courier = db.scalar(select(Courier).where(Courier.code == courier_code.upper()).options(selectinload(Courier.email_config)))
    if courier is None:
        raise HTTPException(404, "Courier not found")
    entered = [a.strip() for a in body.to + body.cc + [body.reply_to] if a and a.strip()]
    bad = [a for a in entered if a not in valid_emails([a])]
    if bad:
        raise HTTPException(400, "Not a valid email address: " + ", ".join(bad))
    fake = placeholder_emails(entered)
    if fake:
        raise HTTPException(400, "Placeholder address not allowed (use the courier's real address): " + ", ".join(fake))
    to, cc = valid_emails(body.to), valid_emails(body.cc)
    if body.enabled and not to:
        raise HTTPException(400, "Add the courier's billing (To) address before switching emails on.")
    cfg = courier.email_config
    if cfg is None:
        cfg = EmailConfig(courier_id=courier.id, body_template="")
        db.add(cfg)
    before = {"to": cfg.to_addresses, "cc": cfg.cc_addresses, "reply_to": cfg.reply_to, "enabled": cfg.is_enabled}
    cfg.contact_name, cfg.to_addresses, cfg.cc_addresses = body.contact_name.strip(), to, cc
    cfg.reply_to = body.reply_to.strip() or None
    cfg.is_enabled = body.enabled
    if body.subject_template is not None:
        cfg.subject_template = " ".join(body.subject_template.split())
    if body.body_template is not None:
        cfg.body_template = body.body_template
    if body.top_n is not None:
        cfg.top_n_in_body = max(1, min(body.top_n, 200))
    db.flush()
    audit(db, "edit_email_config", user=user, entity_type="courier", entity_id=courier.id,
          detail={"before": before, "after": {"to": to, "cc": cc, "reply_to": cfg.reply_to, "enabled": cfg.is_enabled}}, request=request)
    db.commit()
    db.refresh(courier)
    return {"row": _config(courier)}


@router.get("/configs/{courier_code}/preview")
def config_preview(db: DB, user: LocalOrUser, courier_code: str, subject: str = "", body: str = "", contact_name: str = "", top_n: int = 25):
    """Live preview of a courier's dispute email template (unsaved text allowed), rendered in the backend's sandbox
    with the latest real run's figures. Read only: nothing is saved or sent."""
    courier = db.scalar(select(Courier).where(Courier.code == courier_code.upper()))
    if courier is None:
        raise HTTPException(404, "Courier not found")
    if len(subject) > 500 or len(body) > 20000:
        raise HTTPException(400, "Template too long")
    return {**preview_template(db, courier, subject, body, top_n, contact_name), "fields": list(TEMPLATE_FIELDS)}


# ---------------------------------------------------------------- drafts and sending


@router.get("/runs")
def runs(db: DB, user: LocalOrUser):
    return {"runs": [_run(r) for r in db.scalars(select(ReconRun).order_by(ReconRun.id.desc()).limit(50))]}


def _get_run(db, run_id: int) -> ReconRun:
    run = db.get(ReconRun, run_id)
    if run is None:
        raise HTTPException(404, "Run not found")
    return run


@router.get("/drafts")
def drafts(db: DB, user: LocalOrUser, run_id: int):
    """The courier emails this run would send now, and what is kept out of them (with the reason)."""
    run = _get_run(db, run_id)
    sent = {c for (c,) in db.execute(select(EmailLog.courier_code).where(EmailLog.run_id == run.id, EmailLog.status == "sent").distinct())}
    out = []
    for d in drafts_for_run(db, run):
        out.append({"courier": d.courier_code, "courier_name": d.courier_name, "to": d.to, "cc": d.cc, "reply_to": d.reply_to, "subject": d.subject, "body_html": d.body_html,
                    "attachment": d.attachment_name, "attachment_kb": round(len(d.attachment_bytes) / 1024, 1), "disputes": d.dispute_count, "amount": d.total_disputed,
                    "problems": d.problems, "sendable": d.sendable, "sent_before": d.courier_code in sent})
    return {"run": _run(run), "drafts": out, "excluded": group_disputes_by_courier(db, run.id)[1], "can_send": _can_send(user),
            "sending_enabled": get_settings().email_sending_enabled, "confirm_word": CONFIRM_WORD}


@router.get("/drafts/{run_id}/{courier_code}/attachment")
def draft_attachment(db: DB, user: LocalOrUser, run_id: int, courier_code: str):
    run = _get_run(db, run_id)
    d = next((x for x in drafts_for_run(db, run) if x.courier_code == courier_code.upper()), None)
    if d is None:
        raise HTTPException(404, "No email for this courier in this run")
    return Response(d.attachment_bytes, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{d.attachment_name}"'})


class SendBody(BaseModel):
    run_id: int
    courier: str = ""  # empty = every courier of the run
    mode: str = "dry_run"  # dry_run | send
    confirm: str = ""


@router.post("/send")
async def send(request: Request, db: DB, user: FinanceUser, body: SendBody):
    run = _get_run(db, body.run_id)
    dry = body.mode != "send"
    if not dry and body.confirm.strip() != CONFIRM_WORD:
        raise HTTPException(400, f"Type {CONFIRM_WORD} to confirm a real send.")
    if not dry and run.status not in SENDABLE_RUN_STATUSES:
        raise HTTPException(400, f"Real sending needs the run marked ready to dispute (now: {run.status.replace('_', ' ')}).")
    done = await send_for_run(db, run, courier_code=body.courier.upper(), dry_run=dry, trigger="manual", user=user)
    if not done:
        raise HTTPException(400, "Nothing to send: no courier email for this run" + (f" and courier {body.courier}" if body.courier else "") + ".")
    db.commit()
    return {"results": [{"courier": d.courier_code, "status": e.status, "error": e.error, "log_id": e.id} for d, e in done], "run": _run(run)}


# ---------------------------------------------------------------- history


@router.get("/history")
def history(db: DB, user: LocalOrUser, status: str = "", courier: str = "", run_id: int | None = None, offset: int = 0, limit: int = 100):
    stmt = select(EmailLog)
    if status:
        stmt = stmt.where(EmailLog.status == status)
    if courier:
        stmt = stmt.where(EmailLog.courier_code == courier.upper())
    if run_id:
        stmt = stmt.where(EmailLog.run_id == run_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(EmailLog.id.desc()).offset(max(0, offset)).limit(max(1, min(limit, 500)))).all()
    counts = dict(db.execute(select(EmailLog.status, func.count(EmailLog.id)).group_by(EmailLog.status)).all())
    # Pending: couriers of approved runs with disputes that may be emailed and were not sent yet
    pending = []
    for run in db.scalars(select(ReconRun).where(ReconRun.status.in_(SENDABLE_RUN_STATUSES), ReconRun.is_test_data.is_(False)).order_by(ReconRun.id)):
        grouped, _ = group_disputes_by_courier(db, run.id)
        for code, rws in sorted(grouped.items()):
            pending.append({"run_id": run.id, "period": run.period, "courier": code, "disputes": len(rws), "amount": round(sum(float(r.amount_overbilled or 0) for r in rws), 2)})
    return {"rows": [_log(e) for e in rows], "total": total, "counts": counts, "pending": pending, "can_retry": _can_send(user)}


@router.get("/history/{log_id}")
def history_one(db: DB, user: LocalOrUser, log_id: int):
    e = db.get(EmailLog, log_id)
    if e is None:
        raise HTTPException(404, "Email not found")
    return {"row": _log(e, detail=True)}


@router.get("/history/{log_id}/attachment")
def history_attachment(db: DB, user: LocalOrUser, log_id: int):
    e = db.get(EmailLog, log_id)
    if e is None or not e.attachment_path or not Path(e.attachment_path).exists():
        raise HTTPException(404, "Attachment not found")
    return FileResponse(e.attachment_path, filename=e.attachment_name or "attachment.xlsx")


class RetryBody(BaseModel):
    confirm: str = ""


@router.post("/history/{log_id}/retry")
async def retry(request: Request, db: DB, user: FinanceUser, log_id: int, body: RetryBody):
    """Send a failed email again: it is rebuilt from the run's current disputes (so disputes emailed, closed or put on
    hold since then are left out) and logged as a new attempt."""
    e = db.get(EmailLog, log_id)
    if e is None:
        raise HTTPException(404, "Email not found")
    if e.status != "failed" or e.dry_run:
        raise HTTPException(400, "Only a failed email can be retried.")
    if body.confirm.strip() != CONFIRM_WORD:
        raise HTTPException(400, f"Type {CONFIRM_WORD} to confirm the retry.")
    run = _get_run(db, e.run_id) if e.run_id else None
    if run is None:
        raise HTTPException(400, "The email's reconciliation run no longer exists.")
    d = next((x for x in drafts_for_run(db, run) if x.courier_code == e.courier_code), None)
    if d is None:
        raise HTTPException(400, "Nothing left to send: those disputes were emailed, closed, put on hold or are provisional now.")
    entry = await dispatch(db, d, dry_run=False, trigger="retry", user=user)
    if entry.status == "sent" and run.status == "ready_to_dispute":
        run.status = "disputed"
    audit(db, "email_retry", user=user, entity_type="email_log", entity_id=e.id, detail={"new_log": entry.id, "status": entry.status}, request=request)
    db.commit()
    return {"row": _log(entry), "retried": e.id}
