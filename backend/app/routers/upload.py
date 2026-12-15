"""Combined invoice upload (any number of files, any mix of couriers) + ShipPanel booking importer."""
from __future__ import annotations

import re
import shutil
import tempfile
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, File, Form, Request, UploadFile
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import select

from app.deps import DB, CurrentUser
from app.models import ReconRun, UploadBatch
from app.services.audit import audit
from app.services.pipeline import create_run_from_files, get_progress, run_pipeline
from app.services.shipments import import_shipments_file
from app.templating import templates

router = APIRouter(prefix="/upload", tags=["upload"])
ALLOWED = {".xlsx", ".xls", ".csv"}


def _safe_name(name: str) -> str:
    name = Path(name or "upload").name
    return re.sub(r"[^A-Za-z0-9._ ()-]+", "_", name)[:120] or "upload"


@router.get("", response_class=HTMLResponse)
def upload_page(request: Request, db: DB, user: CurrentUser):
    recent = db.scalars(select(UploadBatch).where(UploadBatch.kind == "invoice").order_by(UploadBatch.id.desc()).limit(15)).all()
    runs = db.scalars(select(ReconRun).order_by(ReconRun.id.desc()).limit(10)).all()
    return templates.TemplateResponse(request, "upload.html", {"user": user, "title": "Upload Invoices", "active": "/upload", "recent": recent, "runs": runs})


@router.post("")
async def upload_files(request: Request, db: DB, user: CurrentUser, background: BackgroundTasks, files: list[UploadFile] = File(...), period: str = Form(...), label: str = Form("")):
    period = period.strip()
    if not re.fullmatch(r"\d{4}-\d{2}", period):
        return RedirectResponse("/upload?err=1&msg=Period must be YYYY-MM", status_code=303)
    tmp = Path(tempfile.mkdtemp(prefix="crf-upload-"))
    paths: list[Path] = []
    for f in files:
        name = _safe_name(f.filename or "")
        if Path(name).suffix.lower() not in ALLOWED:
            continue
        dest = tmp / name
        with dest.open("wb") as out:
            shutil.copyfileobj(f.file, out)
        paths.append(dest)
    if not paths:
        return RedirectResponse("/upload?err=1&msg=No .xlsx/.xls/.csv files received", status_code=303)
    run = create_run_from_files(db, paths, period=period, label=label.strip(), user=user)
    shutil.rmtree(tmp, ignore_errors=True)
    background.add_task(run_pipeline, run.id)
    return RedirectResponse(f"/upload/runs/{run.id}", status_code=303)


@router.get("/runs/{run_id}", response_class=HTMLResponse)
def run_page(request: Request, db: DB, user: CurrentUser, run_id: int):
    run = db.get(ReconRun, run_id)
    if run is None:
        return RedirectResponse("/upload?err=1&msg=Run not found", status_code=303)
    return templates.TemplateResponse(request, "run_progress.html", {"user": user, "title": f"Run #{run.id}", "active": "/upload", "run": run})


@router.get("/runs/{run_id}/progress", response_class=HTMLResponse)
def run_progress(request: Request, db: DB, user: CurrentUser, run_id: int):
    run = db.get(ReconRun, run_id)
    if run is None:
        return HTMLResponse("<div class='text-sm text-red-700'>Run not found</div>", status_code=404)
    db.refresh(run)
    uploads = db.scalars(select(UploadBatch).where(UploadBatch.run_id == run_id).order_by(UploadBatch.id)).all()
    prog = get_progress(run_id)
    if prog is None:  # server restarted or never started: infer from persisted state
        done = all(u.status in ("done", "failed") for u in uploads) and run.total_rows > 0
        prog = {"pct": 100 if done else 0, "msg": "Done" if done else "Queued", "done": done}
    return templates.TemplateResponse(request, "partials/run_progress.html", {"run": run, "uploads": uploads, "prog": prog})


@router.get("/shipments", response_class=HTMLResponse)
def shipments_page(request: Request, db: DB, user: CurrentUser):
    recent = db.scalars(select(UploadBatch).where(UploadBatch.kind == "shipments").order_by(UploadBatch.id.desc()).limit(10)).all()
    return templates.TemplateResponse(request, "shipments_import.html", {"user": user, "title": "Import Shipments", "active": "/upload", "recent": recent, "report": None})


@router.post("/shipments", response_class=HTMLResponse)
async def shipments_import(request: Request, db: DB, user: CurrentUser, file: UploadFile = File(...), data_source: str = Form("auto")):
    name = _safe_name(file.filename or "shipments")
    data = await file.read()
    src = None if data_source == "auto" else data_source
    up = UploadBatch(kind="shipments", filename=name, size_bytes=len(data), uploaded_by_id=user.id, status="parsing")
    db.add(up)
    db.flush()
    try:
        rep = import_shipments_file(db, data, name, data_source=src)
        up.status = "done"
        up.row_count = rep.rows_read
        up.meta = {"column_map": rep.column_map, "warnings": rep.warnings, "data_source": rep.data_source, "manual_review": rep.manual_review, "grams_corrected": rep.grams_corrected}
        up.outcome = (f"[{rep.data_source.upper()}] imported {rep.imported}, updated {rep.updated}, skipped {rep.skipped}, manual review {rep.manual_review}"
                      + (f", kept {rep.protected} Ship Portal bookings unchanged" if rep.protected else ""))
        audit(db, "import_shipments", user=user, entity_type="upload", entity_id=up.id,
              detail=up.meta | {"imported": rep.imported, "updated": rep.updated, "protected": rep.protected}, request=request)
        db.commit()
    except Exception as e:
        db.rollback()
        up = db.get(UploadBatch, up.id) or up
        up.status, up.error, up.outcome = "failed", f"{type(e).__name__}: {e}", "failed"
        db.commit()
        rep = None
    recent = db.scalars(select(UploadBatch).where(UploadBatch.kind == "shipments").order_by(UploadBatch.id.desc()).limit(10)).all()
    return templates.TemplateResponse(request, "shipments_import.html", {"user": user, "title": "Import Shipments", "active": "/upload", "recent": recent, "report": rep, "upload": up})
