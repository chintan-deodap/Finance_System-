"""Courier dispute emails: build (subject/body from per-courier templates + xlsx attachment), send (aiosmtplib),
log (EmailLog). Nothing is sent unless EMAIL_SENDING_ENABLED=true AND the caller asked for a real send.

Template variables: period, courier_name, courier_code, contact_name, dispute_count, total_disputed_amount,
top_disputes_table (HTML), attachment_name, run_id, run_label, provisional_count, provisional_note.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from pathlib import Path
from typing import Any

from jinja2.sandbox import SandboxedEnvironment
from markupsafe import Markup, escape
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.models import Courier, EmailConfig, EmailLog, ReconRow, ReconRun, User
from app.models.base import utcnow
from app.services.audit import audit
from app.services.pipeline import group_disputes_by_courier
from app.services.reports import PROVISIONAL_NOTE, build_dispute_workbook

log = logging.getLogger(__name__)
_env = SandboxedEnvironment(autoescape=True)
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
# Reserved, never-real domains (RFC 2606 / 6761): example.com/.net/.org and any subdomain, and the .example,
# .test, .invalid and .localhost top-level names. Such an address is never accepted as a recipient or sender.
_PLACEHOLDER_DOMAINS = ("example.com", "example.net", "example.org")
_PLACEHOLDER_TLDS = ("example", "test", "invalid", "localhost")
READY_STATUS = "ready_to_dispute"
# A run approved for emails ("ready to dispute") stays sendable after the first courier's email went out
# (status "disputed"): the other couriers can still be sent, and already-emailed disputes are never sent twice.
SENDABLE_RUN_STATUSES = (READY_STATUS, "disputed")
CONFIRM_WORD = "SEND"


def is_placeholder_email(address: str) -> bool:
    domain = str(address).strip().rsplit("@", 1)[-1].lower().rstrip(".")
    return any(domain == d or domain.endswith("." + d) for d in _PLACEHOLDER_DOMAINS) or domain.rsplit(".", 1)[-1] in _PLACEHOLDER_TLDS


def placeholder_emails(values: list[Any]) -> list[str]:
    return [a for a in valid_emails(values) if is_placeholder_email(a)]


@dataclass
class EmailDraft:
    run_id: int
    run_label: str
    courier_id: int | None
    courier_code: str
    courier_name: str
    config_id: int | None
    to: list[str]
    cc: list[str]
    reply_to: str | None
    subject: str
    body_html: str
    attachment_name: str
    attachment_bytes: bytes
    dispute_count: int
    total_disputed: float
    provisional_count: int
    problems: list[str] = field(default_factory=list)
    row_ids: list[int] = field(default_factory=list)  # recon rows included in this email  # why this draft cannot be sent (no recipients, config disabled...)

    @property
    def sendable(self) -> bool:
        return not self.problems


def _inr(v: float) -> str:
    s = f"{abs(v):,.2f}"
    whole, frac = s.split(".")
    digits = whole.replace(",", "")
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        whole = ",".join(parts + [tail])
    return ("-" if v < 0 else "") + f"{whole}.{frac}"


def top_disputes_table(rows: list[ReconRow], n: int) -> Markup:
    head = "<tr>" + "".join(f"<th style='text-align:left;padding:4px 8px;border-bottom:1px solid #ccc'>{h}</th>" for h in ("AWB", "Type", "Booked kg", "Billed kg", "Zone (billed → expected)", "Billed ₹", "Expected ₹", "Overcharge ₹")) + "</tr>"
    body = ""
    for r in rows[:n]:
        cells = (r.awb, r.dispute_type, f"{float(r.expected_slab_kg or 0):g}", f"{float(r.billed_slab_kg or 0):g}", f"{r.billed_zone or '-'} → {r.zone_override or r.expected_zone or '-'}",
                 _inr(float(r.billed_amount)), _inr(float(r.expected_amount)), _inr(float(r.amount_overbilled)))
        body += "<tr>" + "".join(f"<td style='padding:3px 8px;border-bottom:1px solid #eee'>{escape(c)}</td>" for c in cells) + "</tr>"
    more = f"<p style='font-size:12px;color:#555'>… and {len(rows) - n} more in the attachment.</p>" if len(rows) > n else ""
    return Markup(f"<table style='border-collapse:collapse;font-size:13px'>{head}{body}</table>{more}")


def render(template_text: str, ctx: dict[str, Any]) -> str:
    return _env.from_string(template_text or "").render(**ctx)


TEMPLATE_FIELDS = ("courier_name", "courier_code", "contact_name", "period", "dispute_count", "total_disputed_amount", "top_disputes_table",
                   "attachment_name", "run_id", "run_label", "provisional_count", "provisional_note")


def preview_template(db: Session, courier: Courier, subject: str, body: str, top_n: int = 25, contact_name: str = "") -> dict[str, Any]:
    """Render a (possibly unsaved) dispute email template with the latest real run's disputes of this courier, the way
    build_courier_email does. Nothing is saved or sent. Sample figures are used when there is no run for the courier."""
    from sqlalchemy import String, cast
    from sqlalchemy import func as _f

    base = select(ReconRow).join(ReconRun, ReconRow.run_id == ReconRun.id).where(
        ReconRun.is_test_data.is_(False), ReconRow.courier_code == courier.code, ReconRow.dispute_type != "none")
    run = db.scalar(select(ReconRun).where(ReconRun.id.in_(base.with_only_columns(ReconRow.run_id))).order_by(ReconRun.id.desc()).limit(1))
    if run is not None:
        q = base.where(ReconRow.run_id == run.id)
        n_rows, total = db.execute(q.with_only_columns(_f.count(ReconRow.id), _f.coalesce(_f.sum(ReconRow.amount_overbilled), 0))).one()
        rows = list(db.scalars(q.order_by(ReconRow.amount_overbilled.desc()).limit(max(1, min(top_n, 200)))))
        prov = db.scalar(q.with_only_columns(_f.count(ReconRow.id)).where(cast(ReconRow.flags, String).like("%PROVISIONAL_RATE%"))) or 0
        period, run_id, label, sample = run.period, run.id, run.label, f"Run #{run.id} · {run.period} (all its disputes of this courier, before the email checks)"
    else:
        n_rows, total, rows, prov, period, run_id, label, sample = 0, 0, [], 0, "2026-09", 0, "", "no reconciliation run for this courier yet: sample figures"
    ctx = {"period": period, "courier_name": courier.name, "courier_code": courier.code, "contact_name": contact_name or "", "dispute_count": n_rows,
           "total_disputed_amount": _inr(float(total)), "top_disputes_table": top_disputes_table(rows, len(rows)) if rows else Markup("<p><i>(table of the top disputes)</i></p>"),
           "attachment_name": f"dispute_{courier.code}_{period}_run{run_id}.xlsx", "run_id": run_id, "run_label": label, "provisional_count": prov,
           "provisional_note": PROVISIONAL_NOTE if prov else ""}
    try:
        return {"ok": True, "subject": " ".join(render(subject or "Freight dispute {{ courier_name }} {{ period }}", ctx).split()), "body_html": render(body, ctx), "sample": sample, "error": ""}
    except Exception as e:  # noqa: BLE001  (a template typo: show it instead of failing)
        return {"ok": False, "subject": "", "body_html": "", "sample": sample, "error": f"Template error: {e}"}


def valid_emails(values: list[Any]) -> list[str]:
    out = []
    for v in values or []:
        for part in str(v).replace(";", ",").split(","):
            p = part.strip()
            if p and _EMAIL_RE.match(p):
                out.append(p)
    return out


def build_courier_email(run: ReconRun, courier: Courier, config: EmailConfig | None, rows: list[ReconRow]) -> EmailDraft:
    provisional = sum("PROVISIONAL_RATE" in (r.flags or []) for r in rows)
    total = round(sum(float(r.amount_overbilled or 0) for r in rows), 2)
    attachment_name = f"dispute_{courier.code}_{run.period}_run{run.id}{'_PROVISIONAL' if provisional else ''}.xlsx"
    top_n = config.top_n_in_body if config else 25
    ctx = {
        "period": run.period, "courier_name": courier.name, "courier_code": courier.code, "contact_name": (config.contact_name if config else "") or "",
        "dispute_count": len(rows), "total_disputed_amount": _inr(total), "top_disputes_table": top_disputes_table(rows, top_n), "attachment_name": attachment_name,
        "run_id": run.id, "run_label": run.label, "provisional_count": provisional, "provisional_note": PROVISIONAL_NOTE if provisional else "",
    }
    problems: list[str] = []
    if config is None:
        problems.append("no email configuration for this courier")
    elif not config.is_enabled:
        problems.append("email configuration disabled for this courier")
    fake = placeholder_emails((config.to_addresses or []) + (config.cc_addresses or []) + [config.reply_to or ""]) if config else []
    if fake:
        problems.append("placeholder address blocked: " + ", ".join(fake))
    to = [a for a in valid_emails(config.to_addresses) if not is_placeholder_email(a)] if config else []
    cc = [a for a in valid_emails(config.cc_addresses) if not is_placeholder_email(a)] if config else []
    reply_to = (config.reply_to or "").strip() if config else ""
    reply_to = reply_to if reply_to and not is_placeholder_email(reply_to) else ""
    if not to:
        problems.append("no valid To address")
    if not rows:
        problems.append("no disputes for this courier in this run")
    if run.status not in SENDABLE_RUN_STATUSES:
        problems.append(f"run is not marked ready to dispute (status: {run.status.replace('_', ' ')})")
    subject = " ".join(render(config.subject_template if config else "Freight dispute {{ courier_name }} {{ period }}", ctx).split())  # no CR/LF header injection
    body = render(config.body_template if config else "", ctx)
    if provisional:
        body += f"<p style='font-size:12px;color:#9a3412'><b>Note:</b> {escape(PROVISIONAL_NOTE)}</p>"
    if run.is_test_data:
        body = "<p style='color:#86198f'><b>TEST DATA: this run uses synthetic bookings.</b></p>" + body
        problems.append("run is TEST DATA (synthetic bookings): real sending blocked")
    return EmailDraft(run_id=run.id, run_label=run.label, courier_id=courier.id, courier_code=courier.code, courier_name=courier.name, config_id=config.id if config else None,
                      to=to, cc=cc, reply_to=reply_to or None, subject=subject, body_html=body, attachment_name=attachment_name,
                      attachment_bytes=build_dispute_workbook(courier.code, run, rows), dispute_count=len(rows), total_disputed=total, provisional_count=provisional, problems=problems,
                      row_ids=[r.id for r in rows])


def drafts_for_run(db: Session, run: ReconRun) -> list[EmailDraft]:
    """One draft per courier with emailable disputes. Provisional, on-hold (HOLD_*), already emailed and
    non-open disputes are never included: see pipeline.email_exclusion_reason."""
    grouped, _ = group_disputes_by_courier(db, run.id)
    couriers = {c.code: c for c in db.scalars(select(Courier))}
    drafts = []
    for code, rows in grouped.items():
        courier = couriers.get(code)
        if courier is None:
            continue
        drafts.append(build_courier_email(run, courier, courier.email_config, rows))
    return drafts


def _message(draft: EmailDraft, settings: Settings) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = formataddr((settings.email_from_name, settings.email_from))
    msg["To"] = ", ".join(draft.to)
    if draft.cc:
        msg["Cc"] = ", ".join(draft.cc)
    if draft.reply_to:
        msg["Reply-To"] = draft.reply_to
    msg["Subject"] = draft.subject
    msg["Message-ID"] = make_msgid()
    msg.set_content("This email contains an HTML dispute summary and an Excel attachment.")
    msg.add_alternative(draft.body_html, subtype="html")
    msg.add_attachment(draft.attachment_bytes, maintype="application", subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet", filename=draft.attachment_name)
    return msg


async def send_draft(draft: EmailDraft, settings: Settings | None = None) -> str:
    """Actually send over SMTP (aiosmtplib). Returns the Message-ID. Caller must have checked the kill-switch."""
    import aiosmtplib

    settings = settings or get_settings()
    msg = _message(draft, settings)
    await aiosmtplib.send(
        msg, hostname=settings.smtp_host, port=settings.smtp_port, username=settings.smtp_user or None, password=settings.smtp_pass or None,
        start_tls=settings.smtp_use_tls and settings.smtp_port != 465, use_tls=settings.smtp_port == 465, timeout=60,
    )
    return str(msg["Message-ID"])


def _store_attachment(draft: EmailDraft, settings: Settings) -> str:
    d = Path(settings.export_dir) / "emails" / str(draft.run_id)
    d.mkdir(parents=True, exist_ok=True)
    p = d / draft.attachment_name
    p.write_bytes(draft.attachment_bytes)
    return str(p)


async def dispatch(db: Session, draft: EmailDraft, *, dry_run: bool, trigger: str, user: User | None = None, settings: Settings | None = None) -> EmailLog:
    """Dry run: render + log only. Real send: only if the kill-switch is on and the draft is sendable; else logged as skipped."""
    settings = settings or get_settings()
    entry = EmailLog(created_at=utcnow(), courier_id=draft.courier_id, courier_code=draft.courier_code, run_id=draft.run_id, triggered_by=trigger,
                     triggered_by_user_id=user.id if user else None, dry_run=dry_run, recipients=draft.to, cc=draft.cc, subject=draft.subject, body_html=draft.body_html,
                     attachment_name=draft.attachment_name, dispute_count=draft.dispute_count, disputed_amount=draft.total_disputed, status="dry_run")
    entry.attachment_path = _store_attachment(draft, settings)
    if dry_run:
        entry.status = "dry_run"
        entry.error = "; ".join(draft.problems) or None
    elif not settings.email_sending_enabled:
        entry.status = "skipped"
        entry.error = "EMAIL_SENDING_ENABLED is false (global kill-switch)"
    elif not draft.sendable:
        entry.status = "skipped"
        entry.error = "; ".join(draft.problems)
    elif (run := db.get(ReconRun, draft.run_id)) is None or run.status not in SENDABLE_RUN_STATUSES:
        entry.status = "skipped"
        entry.error = f"run is not marked ready to dispute (status: {run.status if run else 'missing'})"
    elif not settings.email_from or not _EMAIL_RE.match(settings.email_from) or is_placeholder_email(settings.email_from):
        entry.status = "skipped"
        entry.error = "EMAIL_FROM is not set to a real address"
    else:
        try:
            entry.smtp_message_id = await send_draft(draft, settings)
            entry.status = "sent"
            for r in db.scalars(select(ReconRow).where(ReconRow.id.in_(draft.row_ids or [-1]))):
                if r.dispute is not None and r.dispute.emailed_at is None:
                    r.dispute.emailed_at = entry.created_at
        except Exception as e:  # SMTP failure is logged, never raised to the scheduler
            log.exception("email send failed for %s", draft.courier_code)
            entry.status = "failed"
            entry.error = f"{type(e).__name__}: {e}"
    db.add(entry)
    audit(db, "email_" + entry.status, user=user, entity_type="recon_run", entity_id=draft.run_id,
          detail={"courier": draft.courier_code, "to": draft.to, "cc": draft.cc, "subject": draft.subject, "attachment": draft.attachment_name, "trigger": trigger, "dry_run": dry_run, "error": entry.error})
    db.flush()
    return entry


async def send_for_run(db: Session, run: ReconRun, *, courier_code: str = "", dry_run: bool, trigger: str, user: User | None = None,
                       settings: Settings | None = None) -> list[tuple[EmailDraft, EmailLog]]:
    """Dry-run or send the courier emails of a run (one courier, or all when courier_code is empty).
    Every attempt is logged. After a real send the run becomes "disputed"; the other couriers stay sendable."""
    out = []
    for d in drafts_for_run(db, run):
        if courier_code and d.courier_code != courier_code:
            continue
        out.append((d, await dispatch(db, d, dry_run=dry_run, trigger=trigger, user=user, settings=settings)))
    if any(e.status == "sent" for _, e in out) and run.status == READY_STATUS:
        run.status = "disputed"
    return out


def mask_email(address: str) -> str:
    name, _, domain = (address or "").partition("@")
    return (name[:1] + "***@" + domain) if domain else ""


def smtp_summary(settings: Settings | None = None) -> dict[str, Any]:
    """What the SMTP settings are, never the password itself."""
    s = settings or get_settings()
    configured = bool(s.smtp_host and s.smtp_host != "localhost" and s.smtp_user and s.smtp_pass and s.email_from and not is_placeholder_email(s.email_from))
    return {"host": s.smtp_host, "port": s.smtp_port, "tls": s.smtp_use_tls, "user": mask_email(s.smtp_user), "password_set": bool(s.smtp_pass),
            "from": s.email_from, "from_name": s.email_from_name, "configured": configured, "sending_enabled": s.email_sending_enabled}


async def smtp_check(settings: Settings | None = None) -> tuple[bool, str]:
    """Connect, start TLS and sign in to the SMTP server, then quit. Sends no email. Never returns the password."""
    import aiosmtplib

    s = settings or get_settings()
    if not s.smtp_host or s.smtp_host == "localhost":
        return False, "SMTP is not set up: SMTP_HOST is missing in backend/.env."
    if not s.smtp_user or not s.smtp_pass:
        return False, "SMTP is not set up: SMTP_USER or SMTP_PASS is missing in backend/.env."
    client = aiosmtplib.SMTP(hostname=s.smtp_host, port=s.smtp_port, username=s.smtp_user, password=s.smtp_pass,
                             use_tls=s.smtp_port == 465, start_tls=bool(s.smtp_use_tls) and s.smtp_port != 465, timeout=20)
    try:
        await client.connect()  # TLS + sign-in happen here
        return True, f"Connected to {s.smtp_host}:{s.smtp_port} and signed in as {mask_email(s.smtp_user)}. No email was sent."
    except aiosmtplib.SMTPAuthenticationError:
        return False, f"{s.smtp_host} refused the sign-in for {mask_email(s.smtp_user)}. Check SMTP_USER and the app password in backend/.env."
    except Exception as e:  # noqa: BLE001  connection, TLS or timeout problems
        msg = str(e).replace(s.smtp_pass, "***") if s.smtp_pass else str(e)
        return False, f"Could not connect to {s.smtp_host}:{s.smtp_port}: {type(e).__name__}: {msg}"
    finally:
        try:
            if client.is_connected:
                await client.quit()
        except Exception:  # noqa: BLE001
            pass
