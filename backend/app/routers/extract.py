"""Combined courier invoice extraction pages (upload -> courier-wise Excel). No reconciliation, no disputes."""
from __future__ import annotations

import re
import shutil
import tempfile
from dataclasses import dataclass
from pathlib import Path

from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, File, Form, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse

from app.deps import DB, CurrentUser
from app.models import UploadBatch
from app.services import extract as ex
from app.services import extract_views as xv
from app.services.audit import audit
from app.templating import templates

router = APIRouter(prefix="/extract", tags=["extract"])
ALLOWED = {".xlsx", ".xls", ".csv"}


def _safe_name(name: str) -> str:
    name = Path(name or "upload").name
    return re.sub(r"[^A-Za-z0-9._ ()-]+", "_", name)[:120] or "upload"


@router.get("", response_class=HTMLResponse)
def extract_page(request: Request, user: CurrentUser):
    jobs = ex.list_jobs(limit=8)
    latest = next((j for j in jobs if j.get("status") == "done"), None)
    return templates.TemplateResponse(request, "extract.html", {"user": user, "title": "Extract Invoices", "jobs": jobs, "latest": latest})


HISTORY_STATUSES = ("ok", "failed rows", "unrecognised", "skipped", "processing", "failed")
HISTORY_SORTS = {
    "date": lambda r: (r["created_ts"], r["job_id"]), "file": lambda r: r["file"].lower(), "courier": lambda r: r["courier_name"].lower(),
    "rows": lambda r: r["rows"], "successful": lambda r: r["successful"], "ignored": lambda r: r["ignored"], "failed": lambda r: r["failed"],
}


@router.get("/history", response_class=HTMLResponse)
def history(request: Request, user: CurrentUser, courier: str = "", q: str = "", status: str = "", date_from: str = "", date_to: str = "",
            sort: str = "date", dir: str = "desc", page: str = "1", per: str = "25", view: str = "files"):
    jobs = ex.list_jobs(limit=None)
    all_codes = sorted({c["code"]: c["name"] for j in jobs for c in j.get("couriers", [])}.items(), key=lambda kv: kv[1])
    params = {"q": q, "courier": courier, "status": status, "date_from": date_from, "date_to": date_to, "sort": sort, "dir": dir, "per": per, "view": view}
    ctx = {"user": user, "title": "Upload History", "couriers": all_codes, "statuses": HISTORY_STATUSES, "params": params, "view": view, "job_count": len(jobs)}
    if view == "runs":  # one card per extraction run
        run_jobs = [j for j in jobs if not courier or courier in {c.get("code") for c in j.get("couriers", [])}]
        tp = xv.paginate(run_jobs, page=page, per=per)
        return templates.TemplateResponse(request, "extract_history.html", {**ctx, "tp": tp, "jobs": tp.rows})
    date_re = re.compile(r"^\d{4}-\d{2}-\d{2}$")
    filters = {}
    if courier:
        filters["courier"] = lambda r: r["courier"] == courier
    if status in HISTORY_STATUSES:
        filters["status"] = lambda r: r["status"] == status
    if date_re.match(date_from):
        filters["from"] = lambda r: r["created"][:10] >= date_from
    if date_re.match(date_to):
        filters["to"] = lambda r: r["created"][:10] <= date_to
    tp = xv.paginate(xv.history_rows(jobs), q=q, search_keys=("file", "sheet", "courier_name", "courier", "job_id", "note"), filters=filters,
                     sort=sort, direction=dir, sortable=HISTORY_SORTS, default_sort="date", page=page, per=per)
    return templates.TemplateResponse(request, "extract_history.html", {**ctx, "tp": tp})


@dataclass
class UploadOutcome:
    """What happened to one upload: shared by the HTML page and the JSON API (app/routers/api.py)."""
    job: ex.NewJob | None  # None when no .xlsx/.xls/.csv file was received
    rejected: list[str]
    notes: list[str]


def accept_extract_upload(request: Request, db, user, files: list[UploadFile], force: bool) -> UploadOutcome:
    """Save the files, apply duplicate protection (prepare_job), record UploadBatch rows and the audit entry."""
    tmp = Path(tempfile.mkdtemp(prefix="crf-extract-"))
    saved: list[tuple[str, Path]] = []
    rejected: list[str] = []
    for f in files:
        raw_name = Path(f.filename or "").name
        name = _safe_name(raw_name)
        if Path(name).suffix.lower() not in ALLOWED or raw_name.startswith("~$"):  # ~$ = Excel's temporary lock file
            rejected.append(name)
            continue
        dest = tmp / f"{len(saved)}_{name}"
        with dest.open("wb") as out:
            shutil.copyfileobj(f.file, out)
        saved.append((name, dest))
    if not saved:
        shutil.rmtree(tmp, ignore_errors=True)
        return UploadOutcome(job=None, rejected=rejected, notes=[])
    job = ex.prepare_job(saved, force=force)
    shutil.rmtree(tmp, ignore_errors=True)
    skipped = {d["file"]: d for d in job.already_extracted}
    for name, _ in saved:
        if name in skipped:
            db.add(UploadBatch(kind="extract", filename=name, uploaded_by_id=user.id if user else None, status="done", outcome=f"duplicate: already extracted in job {skipped[name]['job_id']}", meta={"duplicate_of_job": skipped[name]["job_id"]}))
        elif job.job_id:
            db.add(UploadBatch(kind="extract", filename=name, uploaded_by_id=user.id if user else None, status="done", outcome=f"extraction job {job.job_id}", meta={"job_id": job.job_id}))
    audit(db, "extract_upload", user=user, entity_type="extraction", entity_id=job.job_id or "none",
          detail={"files": [n for n, _ in saved], "rejected": rejected, "already_extracted": job.already_extracted, "same_upload_duplicates": job.same_upload_duplicates,
                  "reextraction_of": job.reextraction_of, "force": force}, request=request)
    db.commit()
    notes = []
    if rejected:
        notes.append(f"Skipped non-spreadsheet files: {', '.join(rejected)}")
    if job.same_upload_duplicates:
        notes.append(f"Selected twice, processed once: {', '.join(job.same_upload_duplicates)}")
    if job.already_extracted:
        notes.append("Already extracted before, not processed again: " + ", ".join(f"{d['file']} (job {d['job_id']})" for d in job.already_extracted))
    return UploadOutcome(job=job, rejected=rejected, notes=notes)


@router.post("")
async def extract_upload(request: Request, db: DB, user: CurrentUser, background: BackgroundTasks, files: list[UploadFile] = File(...), force: str = Form("")):
    out = accept_extract_upload(request, db, user, files, force == "on")
    if out.job is None:
        return RedirectResponse("/extract?err=1&msg=No .xlsx / .xls / .csv files received", status_code=303)
    job, notes = out.job, out.notes
    if job.job_id is None:
        target = job.already_extracted[-1]["job_id"] if job.already_extracted else None
        msg = quote(" · ".join(notes) + ". Tick 'extract again anyway' to create a new run.")
        return RedirectResponse(f"/extract/jobs/{target}?err=1&msg={msg}" if target else f"/extract?err=1&msg={msg}", status_code=303)
    background.add_task(ex.run_extraction, job.job_id)
    return RedirectResponse(f"/extract/jobs/{job.job_id}" + (f"?err=1&msg={quote(' · '.join(notes))}" if notes else ""), status_code=303)


def _summary_or_none(job_id: str):
    try:
        return ex.load_summary(job_id)
    except ValueError:
        return None


@router.get("/jobs/{job_id}", response_class=HTMLResponse)
def job_page(request: Request, user: CurrentUser, job_id: str):
    s = _summary_or_none(job_id)
    if s is None:
        return RedirectResponse("/extract?err=1&msg=Extraction job not found", status_code=303)
    return templates.TemplateResponse(request, "extract_job.html", {"user": user, "title": f"Extraction {job_id}", "job_id": job_id, "s": s})


@router.get("/jobs/{job_id}/status", response_class=HTMLResponse)
def job_status(request: Request, user: CurrentUser, job_id: str):
    s = _summary_or_none(job_id)
    if s is None:
        return HTMLResponse("Job not found", status_code=404)
    prog = ex.PROGRESS.get(job_id) or ({"pct": 100, "msg": "Done", "done": True} if s.get("status") in ("done", "failed") else {"pct": 0, "msg": "Queued"})
    return templates.TemplateResponse(request, "partials/extract_status.html", {"job_id": job_id, "s": s, "prog": prog})


@router.get("/jobs/{job_id}/download/{filename}")
def download(db: DB, user: CurrentUser, request: Request, job_id: str, filename: str):
    s = _summary_or_none(job_id)
    allowed = {c["file"] for c in (s or {}).get("couriers", [])} | {(s or {}).get("combined_file"), (s or {}).get("zip_file")}
    if not s or filename not in allowed:
        return RedirectResponse(f"/extract/jobs/{job_id}?err=1&msg=File not available", status_code=303)
    path = ex.job_dir(job_id) / "out" / filename
    if not path.exists():
        return RedirectResponse(f"/extract/jobs/{job_id}?err=1&msg=File no longer on disk", status_code=303)
    audit(db, "export", user=user, entity_type="extraction", entity_id=job_id, detail={"file": filename}, request=request)
    db.commit()
    media = "application/zip" if filename.endswith(".zip") else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return FileResponse(path, filename=filename, media_type=media)
