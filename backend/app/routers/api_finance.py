"""JSON API for the React finance pages that used to keep their data only in the browser:
payments, payment requests, manual weight disputes, refund claims, the CN register and reminders (all part of the
dispute records), invoice payment state and the settings lists; plus their files, the rate cards, marking a
reconciliation run ready to dispute, and database backups.

Reading needs a signed-in account (viewers included). Saving needs finance or admin (viewers are refused by
app/main.py before they get here); app/services/records.py checks each record. Nothing here sends email.
"""
from __future__ import annotations

import hashlib
import re
import secrets
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel
from sqlalchemy import func, select

from app.config import get_settings
from app.deps import DB, AdminUser, FinanceUser, LocalOrUser
from app.models import Attachment, Courier, Dispute, RateCard, ReconRun
from app.models.base import utcnow
from app.services import backup as bk
from app.services import records as rec
from app.services.audit import audit

router = APIRouter(prefix="/api", tags=["api-finance"])

# ---------- records ----------


class SaveBody(BaseModel):
    changes: list[dict[str, Any]]


@router.get("/records")
def records_list(db: DB, user: LocalOrUser):
    return {"records": rec.list_records(db), "default_perm": rec.DEFAULT_MATRIX}


@router.put("/records")
def records_save(request: Request, db: DB, user: FinanceUser, body: SaveBody):
    try:
        saved = rec.save_changes(db, user, body.changes, request=request)
    except rec.RecordError as e:
        db.rollback()
        return JSONResponse({"detail": str(e), "conflicts": e.conflicts}, status_code=e.status)
    db.commit()
    return {"records": saved}


# ---------- files attached to records ----------

PURPOSES: dict[str, set[str]] = {
    "dispute_file": {".xlsx", ".xls", ".csv"},
    "proof": {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".xlsx", ".xls", ".csv", ".eml", ".msg", ".zip"},
    "reply": {".pdf", ".eml", ".msg", ".png", ".jpg", ".jpeg", ".txt"},
    "cn_pdf": {".pdf"},
    "cn_xls": {".xlsx", ".xls", ".csv"},
    "pay_shot": {".png", ".jpg", ".jpeg", ".webp", ".pdf"},
    "pay_advice": {".pdf", ".xlsx", ".xls", ".csv"},
}
MAX_FILE = 25 * 1024 * 1024


def _safe_name(name: str) -> str:
    name = Path(name or "file").name
    return re.sub(r"[^A-Za-z0-9._ ()-]+", "_", name)[:150] or "file"


def _file_row(a: Attachment) -> dict[str, Any]:
    return {"uid": a.uid, "name": a.name, "size": a.size, "purpose": a.purpose, "by": a.uploaded_by, "at": a.created_at.isoformat() if a.created_at else None}


@router.post("/files")
async def file_upload(request: Request, db: DB, user: FinanceUser, file: UploadFile = File(...), purpose: str = Form(...)):
    if purpose not in PURPOSES:
        raise HTTPException(400, "Unknown file purpose")
    name = _safe_name(file.filename or "")
    ext = Path(name).suffix.lower()
    if ext not in PURPOSES[purpose]:
        raise HTTPException(400, f"This file type is not accepted here ({', '.join(sorted(PURPOSES[purpose]))})")
    uid = secrets.token_hex(12)
    now = datetime.now()
    folder = Path(get_settings().attachment_dir) / f"{now:%Y}" / f"{now:%m}"
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / f"{uid}_{name}"
    h, size = hashlib.sha256(), 0
    with dest.open("wb") as out:
        while chunk := await file.read(1 << 20):
            size += len(chunk)
            if size > MAX_FILE:
                out.close()
                dest.unlink(missing_ok=True)
                raise HTTPException(413, "The file is larger than 25 MB")
            h.update(chunk)
            out.write(chunk)
    if size == 0:
        dest.unlink(missing_ok=True)
        raise HTTPException(400, "The file is empty")
    a = Attachment(uid=uid, name=name, size=size, sha256=h.hexdigest(), path=str(dest), purpose=purpose, uploaded_by_id=user.id, uploaded_by=user.email, created_at=utcnow())
    db.add(a)
    audit(db, "file_upload", user=user, entity_type="attachment", entity_id=uid, detail={"file": name, "size": size, "purpose": purpose}, request=request)
    db.commit()
    return {"file": _file_row(a)}


def _attachment(db, uid: str) -> Attachment:
    a = db.scalar(select(Attachment).where(Attachment.uid == uid)) if re.fullmatch(r"[0-9a-f]{24}", uid or "") else None
    if a is None:
        raise HTTPException(404, "File not found")
    p = Path(a.path).resolve()
    root = Path(get_settings().attachment_dir).resolve()
    if root not in p.parents or not p.is_file():
        raise HTTPException(404, "File no longer on disk")
    return a


@router.get("/files/{uid}")
def file_download(request: Request, db: DB, user: LocalOrUser, uid: str):
    a = _attachment(db, uid)
    audit(db, "export", user=user, entity_type="attachment", entity_id=uid, detail={"file": a.name, **({} if user else {"by": "local user"})}, request=request)
    db.commit()
    return FileResponse(a.path, filename=a.name)


@router.post("/files/{uid}/read-dispute")
def file_read_dispute(db: DB, user: FinanceUser, uid: str):
    """AWBs and column totals per sheet of an uploaded dispute / refund Excel file (app/services/dispute_files.py)."""
    from app.services.dispute_files import read_dispute_file

    a = _attachment(db, uid)
    if a.purpose != "dispute_file":
        raise HTTPException(400, "Only a dispute or refund Excel file can be read here")
    try:
        return read_dispute_file(Path(a.path))
    except Exception as e:  # a damaged or password-protected file
        raise HTTPException(422, f"Could not read this file: {type(e).__name__}") from None


# ---------- rate cards (what reconciliation uses) ----------

def _card(c: RateCard) -> dict[str, Any]:
    return {"id": c.id, "courier": c.courier.code if c.courier else None, "courier_name": c.courier.name if c.courier else None, "name": c.name,
            "price_model": c.price_model, "service_pattern": c.service_pattern, "is_active": c.is_active, "is_verified": c.is_verified,
            "verified_by": c.verified_by, "verified_at": c.verified_at.isoformat() if c.verified_at else None, "source_note": c.source_note,
            "effective_from": c.effective_from.isoformat() if c.effective_from else None, "effective_to": c.effective_to.isoformat() if c.effective_to else None,
            "config": c.config, "extras": c.extras, "updated_at": c.updated_at.isoformat() if c.updated_at else None}


@router.get("/ratecards")
def ratecards(db: DB, user: LocalOrUser):
    cards = db.scalars(select(RateCard).join(Courier).order_by(Courier.code, RateCard.id)).all()
    couriers = [{"code": c.code, "name": c.name, "is_active": c.is_active} for c in db.scalars(select(Courier).order_by(Courier.code))]
    return {"cards": [_card(c) for c in cards], "couriers": couriers}


class VerifyBody(BaseModel):
    action: str  # verify | unverify
    confirm: str = ""
    note: str = ""


@router.post("/ratecards/{card_id}/verify")
def ratecard_verify(request: Request, db: DB, user: AdminUser, card_id: int, body: VerifyBody):
    """An admin confirms (typing VERIFIED) that the card matches the signed contract, or marks it provisional again.
    The prices themselves are not changed here."""
    from datetime import date

    card = db.get(RateCard, card_id)
    if card is None:
        raise HTTPException(404, "Rate card not found")
    if body.action == "verify":
        if body.confirm.strip() != "VERIFIED":
            raise HTTPException(400, "Type VERIFIED to confirm this card matches the signed contract")
        card.is_verified, card.verified_by, card.verified_at = True, user.email, date.today()
        card.source_note = (body.note.strip() or "verified against contract") + f" | previously: {card.source_note or ''}"
    elif body.action == "unverify":
        card.is_verified, card.verified_by, card.verified_at = False, None, None
        card.source_note = f"PROVISIONAL again ({body.note.strip() or 'unverified by ' + user.email}) | {card.source_note or ''}"
    else:
        raise HTTPException(400, "action must be verify or unverify")
    audit(db, "verify_rate_card" if body.action == "verify" else "unverify_rate_card", user=user, entity_type="rate_card", entity_id=card.id, detail={"note": body.note}, request=request)
    db.commit()
    return {"card": _card(card)}


# ---------- reconciliation run: mark ready to dispute ----------

class RunStatusBody(BaseModel):
    status: str  # ready_to_dispute | draft
    confirm: str = ""


@router.get("/recon/runs/{run_id}/readiness")
def run_readiness(db: DB, user: LocalOrUser, run_id: int):
    """What marking the run ready to dispute would mean: how many disputes could be emailed and how many stay out."""
    from app.services.pipeline import email_exclusion_reason

    run = db.get(ReconRun, run_id)
    if run is None:
        raise HTTPException(404, "Run not found")
    counts: dict[str, int] = {}
    amounts: dict[str, float] = {}
    from sqlalchemy.orm import selectinload

    from app.models import ReconRow

    rows = db.scalars(select(ReconRow).join(Dispute, Dispute.recon_row_id == ReconRow.id).where(Dispute.run_id == run_id)
                      .options(selectinload(ReconRow.dispute))).all()
    for r in rows:
        why = email_exclusion_reason(r) or "sendable"
        counts[why] = counts.get(why, 0) + 1
        amounts[why] = round(amounts.get(why, 0.0) + float(r.dispute.disputed_amount or 0), 2)
    return {"run": {"id": run.id, "status": run.status, "period": run.period, "label": run.label, "is_test_data": run.is_test_data},
            "counts": counts, "amounts": amounts, "email_sending_enabled": get_settings().email_sending_enabled}


@router.post("/recon/runs/{run_id}/status")
def run_status(request: Request, db: DB, user: FinanceUser, run_id: int, body: RunStatusBody):
    """Admin or finance: draft -> ready_to_dispute (type READY), or back to draft. Nothing is emailed by this:
    emails still need the Dispute Emails page, the email switch in backend/.env and the typed SEND confirmation."""
    run = db.get(ReconRun, run_id)
    if run is None:
        raise HTTPException(404, "Run not found")
    moves = {("draft", "ready_to_dispute"), ("ready_to_dispute", "draft")}
    if (run.status, body.status) not in moves:
        raise HTTPException(409, f"A run that is {run.status.replace('_', ' ')} cannot be marked {body.status.replace('_', ' ')} here")
    if body.status == "ready_to_dispute":
        if body.confirm.strip() != "READY":
            raise HTTPException(400, "Type READY to confirm")
        if run.is_test_data:
            raise HTTPException(409, "This run used test bookings; it cannot be disputed")
        if run.total_rows <= 0 or "[FAILED]" in (run.label or ""):
            raise HTTPException(409, "This run has no reconciled lines")
    before = run.status
    run.status = body.status
    audit(db, "run_status", user=user, entity_type="recon_run", entity_id=run.id, detail={"from": before, "to": body.status, "via": "React"}, request=request)
    db.commit()
    return {"run": {"id": run.id, "status": run.status}}


# ---------- database backups (admin) ----------

class BackupBody(BaseModel):
    reason: str = ""


def _bk_call(fn, *a):
    try:
        return fn(*a)
    except bk.BackupError as e:
        raise HTTPException(400, str(e)) from None


@router.get("/backups")
def backups_list(user: AdminUser):
    s = get_settings()
    return {"backups": _bk_call(bk.list_backups), "settings": {"enabled": s.backup_enabled, "keep_daily": s.backup_keep_daily, "keep_manual": s.backup_keep_manual,
            "hour": s.backup_hour, "folder": str(bk.backup_root())}, "next_daily_due": bk.daily_due()}


@router.post("/backups")
def backup_now(request: Request, db: DB, user: AdminUser, body: BackupBody):
    b = _bk_call(bk.make_backup, "manual", user.email, body.reason.strip() or "manual backup")
    audit(db, "backup", user=user, entity_type="backup", entity_id=b["name"], detail={"size": b["size"], "rows": b["rows"], "ok": b["ok"]}, request=request)
    db.commit()
    return {"backup": b}


@router.post("/backups/{name}/test")
def backup_test(request: Request, db: DB, user: AdminUser, name: str):
    r = _bk_call(bk.test_restore, name)
    audit(db, "backup_restore_test", user=user, entity_type="backup", entity_id=name, detail=r, request=request)
    db.commit()
    return {"result": r}


@router.get("/records/summary")
def records_summary(db: DB, user: LocalOrUser):
    """Counts per kind and status, for checks and the Dashboard."""
    from app.models import FinanceRecord

    rows = db.execute(select(FinanceRecord.kind, FinanceRecord.status, func.count(), func.sum(FinanceRecord.amount))
                      .where(FinanceRecord.deleted.is_(False)).group_by(FinanceRecord.kind, FinanceRecord.status)).all()
    return {"rows": [{"kind": k, "status": s, "count": n, "amount": float(a or 0)} for k, s, n, a in rows]}
