"""Read-only views over finished extraction jobs, for the Upload History and Courier Invoices tables.

Nothing here writes files or changes extraction results: it only flattens the summary.json of each job
(app.services.extract.list_jobs) into table rows, then searches, filters, sorts and paginates them.
"""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from app.services import extract as ex

PER_PAGE_CHOICES = (25, 50, 100)
# file+sheet status in summary.json -> status shown in the history table ("not recognised" sheets are already in files[])
FILE_STATUS = {"ok": "ok", "partial": "failed rows", "failed": "failed", "not recognised": "unrecognised"}


@dataclass
class TablePage:
    rows: list[dict[str, Any]]
    total: int
    page: int
    pages: int
    per: int
    sort: str
    direction: str


def _int(v: Any) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def history_rows(jobs: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """One row per uploaded file + sheet of every extraction run (plus files skipped as already extracted)."""
    jobs = ex.list_jobs(limit=None) if jobs is None else jobs
    rows: list[dict[str, Any]] = []
    for j in jobs:
        avail = j.get("files_available", set())
        by_code = {c.get("code"): c for c in j.get("couriers", [])}
        base = {"job_id": j["job_id"], "created": j.get("created", ""), "created_ts": j.get("created_ts") or 0, "job_status": j.get("status", ""),
                "inputs_unchanged": j.get("inputs_unchanged") is True, "reextraction": bool(j.get("reextraction_of"))}
        if j.get("status") != "done":
            for name in j.get("inputs", []):
                rows.append({**base, "file": name, "sheet": "", "courier": "", "courier_name": "", "rows": 0, "successful": 0, "ignored": 0, "failed": 0,
                             "duplicates": 0, "status": "failed" if j.get("status") == "failed" else "processing", "note": j.get("error", ""), "download": None})
            continue
        for f in j.get("files", []):
            c = by_code.get(f.get("courier"))
            failed = _int(f.get("failed"))
            status = FILE_STATUS.get(f.get("status", ""), f.get("status") or "failed")
            if status == "ok" and failed:
                status = "failed rows"
            rows.append({**base, "file": f.get("file", ""), "sheet": f.get("sheet", ""), "courier": f.get("courier", ""), "courier_name": f.get("courier_name", ""),
                         "rows": _int(f.get("rows_in_sheet")), "successful": _int(f.get("successful", f.get("records"))), "ignored": _int(f.get("ignored")),
                         "failed": failed, "duplicates": _int(f.get("duplicates")), "status": status, "note": f.get("note", ""),
                         "download": c["file"] if c and c.get("file") in avail else None})
        for d in j.get("skipped_already_extracted", []):
            rows.append({**base, "file": d.get("file", ""), "sheet": "", "courier": "", "courier_name": "", "rows": 0, "successful": 0, "ignored": 0, "failed": 0,
                         "duplicates": 0, "status": "skipped", "note": f"identical file already extracted in {d.get('job_id')}", "skipped_job": d.get("job_id"), "download": None})
    return rows


def courier_invoice_rows(jobs: list[dict[str, Any]] | None = None, latest_only: bool = True) -> list[dict[str, Any]]:
    """One row per courier per extraction run. latest_only keeps the newest run of each courier + source-file set."""
    jobs = ex.list_jobs(limit=None) if jobs is None else jobs  # newest first
    rows: list[dict[str, Any]] = []
    seen: set[tuple[str, tuple[str, ...]]] = set()
    for j in jobs:
        if j.get("status") != "done":
            continue
        avail = j.get("files_available", set())
        hashes = j.get("input_hashes", {})
        for c in j.get("couriers", []):
            sources = tuple(sorted(c.get("source_files", [])))
            key = (c.get("code", ""), tuple(hashes.get(s, s) for s in sources))
            superseded = key in seen
            seen.add(key)
            if latest_only and superseded:
                continue
            rows.append({"job_id": j["job_id"], "created": j.get("created", ""), "created_ts": j.get("created_ts") or 0, "courier": c.get("code", ""),
                         "courier_name": c.get("name", ""), "source_files": list(sources), "invoice_nos": c.get("invoice_nos", []),
                         "records": _int(c.get("records")), "failed": _int(c.get("failed")), "ignored": _int(c.get("ignored")),
                         "billed_total": float(c.get("billed_total") or 0), "gst_total": float(c.get("gst_total") or 0),
                         "control_ok": bool(c.get("control_ok")), "control_original_total": float(c.get("control_original_total") or 0),
                         "file": c.get("file") if c.get("file") in avail else None, "superseded": superseded})
    return rows


def paginate(rows: list[dict[str, Any]], *, q: str = "", search_keys: tuple[str, ...] = (), filters: dict[str, Callable[[dict[str, Any]], bool]] | None = None,
             sort: str = "", direction: str = "desc", sortable: dict[str, Callable[[dict[str, Any]], Any]] | None = None, default_sort: str = "",
             page: str | int = 1, per: str | int = 25) -> TablePage:
    """Search (case-insensitive substring over search_keys), filter, sort and paginate in memory."""
    q = (q or "").strip().lower()
    if q:
        def text(v: Any) -> str:
            return " ".join(map(str, v)).lower() if isinstance(v, list) else str(v or "").lower()

        rows = [r for r in rows if any(q in text(r.get(k)) for k in search_keys)]
    for pred in (filters or {}).values():
        rows = [r for r in rows if pred(r)]
    sortable = sortable or {}
    sort = sort if sort in sortable else default_sort
    direction = "asc" if direction == "asc" else "desc"
    if sort in sortable:
        rows = sorted(rows, key=sortable[sort], reverse=direction == "desc")
    per_n = _int(per) if _int(per) in PER_PAGE_CHOICES else PER_PAGE_CHOICES[0]
    total = len(rows)
    pages = max(1, (total + per_n - 1) // per_n)
    pg = min(max(1, _int(page) or 1), pages)
    return TablePage(rows=rows[(pg - 1) * per_n: pg * per_n], total=total, page=pg, pages=pages, per=per_n, sort=sort, direction=direction)
