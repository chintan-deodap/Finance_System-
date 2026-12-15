"""JSON API for the React frontend (frontend/). Thin wrappers around the existing services: the extraction,
duplicate protection, history and courier-invoice logic are the same functions the HTML pages use.

Auth is the same signed session cookie as the HTML pages; the frontend reaches this API through the Vite
dev proxy, so the cookie stays same-origin. No reconciliation, disputes or emails are started from here.
User accounts (/api/users) are admin only and use the same rules as the Settings page (app/services/users.py).
"""
from __future__ import annotations

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel
from sqlalchemy import String, case, cast, func, select

from app.config import get_settings
from app.deps import DB, Config, CurrentUser, LocalOrUser, UsersAdmin, get_optional_user, is_local_request
from app.models import User
from app.routers.extract import accept_extract_upload
from app.services import extract as ex
from app.services import extract_views as xv
from app.services import invoice_index as ix
from app.services import users as us
from app.services.audit import audit
from app.services.login_guard import LoginRefused, check_login
from app.services.security import sign_session

router = APIRouter(prefix="/api", tags=["api"])
API_VERSION = 1


def _user(u: User) -> dict[str, Any]:
    """role = backend access level; app_role = the role picked on the Users page (it sets the app's permissions)."""
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "app_role": us.app_role_of(u)}


def _job(s: dict[str, Any]) -> dict[str, Any]:
    """A job summary as JSON: sets become sorted lists; the live progress is attached while it runs."""
    out = {k: (sorted(v) if isinstance(v, set) else v) for k, v in s.items()}
    out["progress"] = ex.PROGRESS.get(s["job_id"]) or ({"pct": 100, "msg": "Done", "done": True} if s.get("status") in ("done", "failed") else {"pct": 0, "msg": "Queued"})
    return out


@router.get("/health")
def health():
    """Public: lets the frontend show whether the backend is reachable. No data."""
    s = get_settings()
    return {"ok": True, "api_version": API_VERSION, "app": s.app_name, "email_sending_enabled": s.email_sending_enabled}


class LoginBody(BaseModel):
    email: str
    password: str


@router.post("/auth/login")
def login(request: Request, body: LoginBody, db: DB, settings: Config):
    """Same checks and audit entries as the HTML login (app/routers/auth.py), JSON in and out."""
    try:
        user = check_login(db, request, body.email, body.password)
    except LoginRefused as e:
        return JSONResponse({"detail": str(e)}, status_code=e.status)
    resp = JSONResponse({"user": _user(user)})
    resp.set_cookie(settings.session_cookie_name, sign_session(user.id), max_age=settings.session_max_age_seconds, httponly=True, samesite="lax", secure=settings.cookie_secure_effective)
    return resp


@router.post("/auth/logout")
def logout(settings: Config):
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(settings.session_cookie_name)
    return resp


@router.get("/access")
def access(request: Request, user: Annotated[User | None, Depends(get_optional_user)]):
    """Public. local = this request comes from this PC, where the app's pages need no sign-in; user = who is signed in."""
    return {"local": is_local_request(request), "user": _user(user) if user else None}


@router.get("/auth/me")
def me(user: CurrentUser):
    return {"user": _user(user)}


@router.get("/extract/jobs")
def jobs(user: LocalOrUser, limit: int = 20):
    """Extraction runs, newest first (limit 0 = all)."""
    return {"jobs": [_job(s) for s in ex.list_jobs(limit=None if limit <= 0 else limit)]}


@router.get("/extract/jobs/{job_id}")
def job(user: LocalOrUser, job_id: str):
    try:
        s = ex.load_summary(job_id)
    except ValueError:
        s = None
    if s is None:
        return JSONResponse({"detail": "Extraction job not found"}, status_code=404)
    d = ex.job_dir(job_id) / "out"
    s["files_available"] = {p.name for p in d.iterdir()} if d.exists() else set()
    return {"job": _job(s)}


@router.post("/extract")
async def extract(request: Request, db: DB, user: LocalOrUser, background: BackgroundTasks, files: list[UploadFile] = File(...), force: str = Form("")):
    """Upload and extract: the same handling as POST /extract. job_id is null when nothing new was extracted."""
    out = accept_extract_upload(request, db, user, files, force in ("on", "true", "1"))
    if out.job is None:
        return JSONResponse({"detail": "No .xlsx / .xls / .csv files received", "rejected": out.rejected}, status_code=400)
    job = out.job
    if job.job_id:
        background.add_task(ex.run_extraction, job.job_id)
    return {"job_id": job.job_id, "notes": out.notes, "rejected": out.rejected, "already_extracted": job.already_extracted,
            "same_upload_duplicates": job.same_upload_duplicates, "reextraction_of": job.reextraction_of}


@router.get("/extract/jobs/{job_id}/download/{filename}")
def download(db: DB, user: LocalOrUser, request: Request, job_id: str, filename: str):
    """Same rules as the HTML download: only files the job's summary lists, audited as an export."""
    try:
        s = ex.load_summary(job_id)
    except ValueError:
        s = None
    allowed = {c["file"] for c in (s or {}).get("couriers", [])} | {(s or {}).get("combined_file"), (s or {}).get("zip_file")}
    if not s or filename not in allowed:
        return JSONResponse({"detail": "File not available"}, status_code=404)
    path = ex.job_dir(job_id) / "out" / filename
    if not path.exists():
        return JSONResponse({"detail": "File no longer on disk"}, status_code=404)
    audit(db, "export", user=user, entity_type="extraction", entity_id=job_id, detail={"file": filename, **({} if user else {"by": "local user"})}, request=request)
    db.commit()
    media = "application/zip" if filename.endswith(".zip") else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return FileResponse(path, filename=filename, media_type=media)


@router.get("/extract/history")
def history(user: LocalOrUser):
    """One row per uploaded file + sheet of every run (the Upload History page's rows); the frontend filters."""
    return {"rows": xv.history_rows()}


@router.get("/courier-invoices")
def courier_invoices(user: LocalOrUser, all_runs: bool = False):
    """One row per courier per run; by default only the newest run of each courier + source-file set."""
    return {"rows": xv.courier_invoice_rows(latest_only=not all_runs)}


# ---------- Users: the React Users page. Same rules as the Settings page form. ----------
# No sign-in needed from this PC; from anywhere else only a signed-in admin (app/deps.py users_admin).

class NewUserBody(BaseModel):
    """app_role = one of the five app roles (it sets the access level); role = an access level directly."""
    email: str
    name: str = ""
    password: str
    role: str = "finance"
    app_role: str | None = None


class UserChangeBody(BaseModel):
    """Only the fields sent are changed. password = a new password (reset); it is never returned or logged."""
    email: str | None = None
    name: str | None = None
    role: str | None = None
    app_role: str | None = None
    password: str | None = None
    is_active: bool | None = None


@router.get("/users")
def users_list(db: DB, user: UsersAdmin):
    return {"users": us.user_rows(db), "roles": list(us.ROLES), "app_roles": us.APP_ROLES, "min_password": us.MIN_PASSWORD, "me": user.id if user else None}


@router.post("/users")
def users_create(request: Request, db: DB, user: UsersAdmin, body: NewUserBody):
    try:
        u = us.create_user(db, user, email=body.email, name=body.name, password=body.password, role=body.role, app_role=body.app_role, request=request)
    except us.UserError as e:
        db.rollback()
        return JSONResponse({"detail": str(e)}, status_code=e.status)
    db.commit()
    return {"user": next(r for r in us.user_rows(db) if r["id"] == u.id)}


@router.patch("/users/{user_id}")
def users_update(request: Request, db: DB, user: UsersAdmin, user_id: int, body: UserChangeBody):
    target = db.get(User, user_id)
    if target is None:
        return JSONResponse({"detail": "No such user"}, status_code=404)
    try:
        us.update_user(db, user, target, name=body.name, role=body.role, password=body.password, is_active=body.is_active, email=body.email, app_role=body.app_role, request=request)
    except us.UserError as e:
        db.rollback()
        return JSONResponse({"detail": str(e)}, status_code=e.status)
    db.commit()
    return {"user": next(r for r in us.user_rows(db) if r["id"] == target.id)}


# ---------- Real data for the React app's invoice pages and Audit Log (read only) ----------

@router.get("/invoices")
def invoices(user: LocalOrUser):
    """One row per invoice in the latest extraction of each courier (app/services/invoice_index.py)."""
    from app.services.invoice_index import invoice_rows

    return {"rows": invoice_rows()}


@router.get("/audit")
def audit_log(db: DB, user: UsersAdmin, limit: int = 500):
    """Newest first. Same access as the Users page: this PC, or a signed-in admin elsewhere."""
    from app.models import AuditLog

    rows = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(max(1, min(limit, 5000)))).all()
    return {"rows": [{"id": a.id, "at": a.created_at.isoformat() if a.created_at else None, "by": a.user_email or (a.detail or {}).get("by") or "",
                      "action": a.action, "entity_type": a.entity_type or "", "entity_id": a.entity_id or "",
                      "detail": {k: v for k, v in (a.detail or {}).items() if "password" not in k.lower()}} for a in rows]}


# ---------- Data sync (Ship Portal; Shopify and Wukusy listed with why they are not connected yet) ----------

from app.models import ReconRun, Shipment, SyncRun  # noqa: E402
from app.services import sync_ship_portal as ship_sync  # noqa: E402

SYNC_SOURCES = [
    {"key": "ship_portal", "name": "Ship Portal (ship.deodap.in)", "gives": "Bookings: AWB, courier, order and pickup dates, status, payment type, COD, order value, pincode, line weights"},
    {"key": "shopify_deodap", "name": "Shopify: Deodap store", "gives": "Orders: value, payment gateway, refunds, AWB, courier, weight, SKU",
     "note": "Not connected yet. This token only sees the last 60 days (no September); it needs the read_all_orders permission from Shopify."},
    {"key": "shopify_natation", "name": "Shopify: Natation store", "gives": "Orders: value, payment gateway, refunds, AWB, courier, weight, SKU, product cost",
     "note": "Not connected yet. Same 60-day limit as Deodap."},
    {"key": "wukusy", "name": "Wukusy", "gives": "Unknown until its API answers",
     "note": "Not connected. Its login address answers 'API endpoint not found'; we need Wukusy's current API address or documentation."},
]


class SyncBody(BaseModel):
    month: str | None = None
    date_from: str | None = None
    date_to: str | None = None
    mode: str = "update"  # update | new_only (leave saved bookings exactly as they are)


def _sync_user(user: User | None) -> User | None:
    if user is not None and user.role == "viewer":
        raise HTTPException(403, "Read-only account")
    return user


@router.get("/sync")
def sync_status(db: DB, user: LocalOrUser, limit: int = 50):
    ship_sync.recover_stale(db)
    runs = db.scalars(select(SyncRun).order_by(SyncRun.id.desc()).limit(max(1, min(limit, 500)))).all()
    names = {u.id: (u.name or u.email) for u in db.scalars(select(User).where(User.id.in_({r.started_by_id for r in runs if r.started_by_id})))}
    by_source = dict(db.execute(select(Shipment.source, func.count()).group_by(Shipment.source)).all())
    month = func.substr(cast(Shipment.order_date, String), 1, 7)  # works on SQLite and PostgreSQL
    portal = [{"month": m, "courier": c or "", "bookings": n, "rto": int(rto or 0), "cod": int(cod or 0)} for m, c, n, rto, cod in db.execute(
        select(month, Shipment.courier_code, func.count(), func.sum(case((Shipment.is_rto.is_(True), 1), else_=0)), func.sum(case((Shipment.payment_mode == "COD", 1), else_=0)))
        .where(Shipment.source == ship_sync.SOURCE).group_by(month, Shipment.courier_code).order_by(month.desc(), Shipment.courier_code)).all()]
    sources = [{**s, "configured": ship_sync.configured() if s["key"] == "ship_portal" else False, "can_sync": s["key"] == "ship_portal" and ship_sync.configured()} for s in SYNC_SOURCES]
    return {"sources": sources, "runs": [ship_sync.run_row(r, names) for r in runs], "bookings": {"by_source": by_source, "ship_portal": portal}}


@router.post("/sync/ship-portal")
def sync_ship_portal_start(request: Request, db: DB, user: LocalOrUser, background: BackgroundTasks, body: SyncBody):
    user = _sync_user(user)
    try:
        start_d, end_d = ship_sync.parse_range(body.month, body.date_from, body.date_to)
        run = ship_sync.start(db, user, start_d, end_d, mode=body.mode)
    except ship_sync.SyncError as e:
        raise HTTPException(400, str(e)) from None
    background.add_task(ship_sync.run, run.id)
    return {"run": ship_sync.run_row(run)}


@router.post("/sync/{run_id}/resume")
def sync_resume(db: DB, user: LocalOrUser, background: BackgroundTasks, run_id: int):
    """Continue a failed or stopped Ship Portal sync from the last page it saved (read only on the portal side)."""
    user = _sync_user(user)
    try:
        run = ship_sync.resume(db, user, run_id)
    except ship_sync.SyncError as e:
        raise HTTPException(400, str(e)) from None
    background.add_task(ship_sync.run, run.id)
    return {"run": ship_sync.run_row(run)}


@router.post("/sync/{run_id}/stop")
def sync_stop(db: DB, user: LocalOrUser, run_id: int):
    _sync_user(user)
    if not ship_sync.request_stop(db, run_id):
        raise HTTPException(409, "That sync is not running")
    return {"ok": True}


# ---------- Reconciliation results and disputes register (read only) ----------

from app.services import recon_views as rv  # noqa: E402


@router.get("/recon/runs")
def recon_runs(db: DB, user: LocalOrUser):
    runs = db.scalars(select(ReconRun).order_by(ReconRun.id.desc()).limit(50)).all()
    latest = rv.latest_real_run(db)
    return {"runs": [rv.run_row(r) for r in runs], "latest_real": latest.id if latest else None}


@router.get("/recon/summary")
def recon_summary(db: DB, user: LocalOrUser, run_id: int | None = None, courier: str | None = None):
    run = rv.pick_run(db, run_id, courier)
    if run is None:
        return {"run": None, "couriers": {}, "total": {}}
    return rv.summary(db, run)


def _check_dates(date_from: date | None, date_to: date | None) -> None:
    if date_from and date_to and date_from > date_to:
        raise HTTPException(400, "date_from must be on or before date_to")


@router.get("/recon/rows")
def recon_rows(db: DB, user: LocalOrUser, run_id: int | None = None, courier: str | None = None, view: str = "all", q: str = "", offset: int = 0, limit: int = 100,
               date_from: date | None = None, date_to: date | None = None):
    _check_dates(date_from, date_to)
    run = rv.pick_run(db, run_id, courier)
    if view not in rv.VIEWS:
        raise HTTPException(400, f"view must be one of {', '.join(rv.VIEWS)}")
    if run is None:
        return {"total": 0, "offset": 0, "rows": []}
    return rv.rows(db, run, courier, view, q, offset, limit, date_from, date_to)


@router.get("/disputes")
def disputes_list(db: DB, user: LocalOrUser, run_id: int | None = None, courier: str | None = None, type: str | None = None, status: str | None = None,
                  provisional: bool | None = None, q: str = "", offset: int = 0, limit: int = 100,
                  date_from: date | None = None, date_to: date | None = None):
    _check_dates(date_from, date_to)
    return rv.disputes(db, run_id, courier, type, status, provisional, q, offset, limit, date_from, date_to)



# ---------- Reconciliation upload (one courier page at a time) ----------

import re  # noqa: E402
import shutil  # noqa: E402
import tempfile  # noqa: E402
from pathlib import Path  # noqa: E402

from app.models import UploadBatch  # noqa: E402
from app.services.pipeline import create_run_from_files, get_progress, run_pipeline  # noqa: E402

RECON_FILES = {".xlsx", ".xls", ".csv"}


def _safe(name: str) -> str:
    name = Path(name or "upload").name
    return re.sub(r"[^A-Za-z0-9._ ()-]+", "_", name)[:120] or "upload"


@router.post("/recon/upload")
async def recon_upload(request: Request, db: DB, user: LocalOrUser, background: BackgroundTasks, files: list[UploadFile] = File(...),
                       courier: str = Form(""), period: str = Form("")):
    """Upload courier invoice file(s) and reconcile them against the bookings in the database (a new run).
    The files are kept as uploaded; nothing else is changed. No email is sent."""
    user = _sync_user(user)
    period = period.strip()
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", period):
        raise HTTPException(400, "Pick the invoice month (YYYY-MM)")
    tmp = Path(tempfile.mkdtemp(prefix="crf-recon-"))
    try:
        paths, rejected = [], []
        for f in files:
            name = _safe(f.filename or "")
            if Path(name).suffix.lower() not in RECON_FILES:
                rejected.append(name)
                continue
            dest = tmp / name
            with dest.open("wb") as out:
                shutil.copyfileobj(f.file, out)
            paths.append(dest)
        if not paths:
            raise HTTPException(400, "No .xlsx / .xls / .csv file received")
        label = f"{courier.strip()[:24] or 'Upload'}: " + ", ".join(p.name for p in paths)
        run = create_run_from_files(db, paths, period=period, label=label[:120], user=user)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if user is None:
        audit(db, "recon_upload", entity_type="recon_run", entity_id=run.id, detail={"files": [p.name for p in paths], "courier_page": courier, "by": "local user"}, request=request)
        db.commit()
    background.add_task(run_pipeline, run.id)
    return {"run": rv.run_row(run), "rejected": rejected}


@router.get("/recon/runs/{run_id}/progress")
def recon_progress(db: DB, user: LocalOrUser, run_id: int):
    run = db.get(ReconRun, run_id)
    if run is None:
        raise HTTPException(404, "Run not found")
    db.refresh(run)
    prog = get_progress(run_id)
    if prog is None:  # the app restarted, or the run finished in another process
        ups = db.scalars(select(UploadBatch).where(UploadBatch.run_id == run_id)).all()
        done = run.total_rows > 0 or "[FAILED]" in (run.label or "") or (bool(ups) and all(u.status in ("done", "failed") for u in ups))
        prog = {"pct": 100 if done else 0, "msg": "Done" if done else "Waiting", "done": done}
    return {"progress": prog, "run": rv.run_row(run)}


@router.get("/recon/uploads")
def recon_uploads(db: DB, user: LocalOrUser, courier: str | None = None, limit: int = 100):
    return {"rows": rv.upload_rows(db, courier, limit)}


@router.get("/recon/uploads/{upload_id}/download")
def recon_upload_download(request: Request, db: DB, user: LocalOrUser, upload_id: int):
    up = db.get(UploadBatch, upload_id)
    if up is None or up.kind != "invoice" or not up.stored_path:
        raise HTTPException(404, "File not available")
    path = Path(up.stored_path).resolve()
    root = Path(get_settings().upload_dir).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(404, "File no longer on disk")
    audit(db, "export", user=user, entity_type="upload", entity_id=up.id, detail={"file": up.filename, **({} if user else {"by": "local user"})}, request=request)
    db.commit()
    return FileResponse(path, filename=up.filename)


# ---------- Login page summary (public: counts only, no money, no customer or account data) ----------

@router.get("/public/summary")
def public_summary(db: DB):
    from collections import Counter

    try:
        inv = ix.invoice_rows()
    except Exception:  # the login page must never fail because a file is missing
        inv = []
    months = Counter(r.get("month") for r in inv if r.get("month"))
    latest = max(months, key=lambda m: (m[-4:], ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].index(m[:3]) if m[:3] in
                                        ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] else 0)) if months else None
    last = db.scalar(select(SyncRun).where(SyncRun.status == "done").order_by(SyncRun.finished_at.desc()).limit(1))
    run = rv.latest_real_run(db)
    return {
        "couriers": sorted({r.get("courier_name") or r.get("courier") for r in inv}),
        "invoices": len(inv), "invoice_lines": sum(int(r.get("lines") or 0) for r in inv), "latest_month": latest,
        "bookings": db.scalar(select(func.count()).select_from(Shipment).where(Shipment.source == ship_sync.SOURCE)) or 0,
        "last_sync": last.finished_at.isoformat() if last and last.finished_at else None,
        "last_reconciliation": run.created_at.isoformat() if run and run.created_at else None,
    }
