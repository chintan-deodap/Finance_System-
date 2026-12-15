"""Combined reconciliation results: filters, per-courier summary cards, row detail with formula trail,
manual zone override (recompute), run status, Excel exports."""
from __future__ import annotations

import io
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Form, Request
from fastapi.responses import HTMLResponse, RedirectResponse, StreamingResponse
from sqlalchemy import func, or_, select
from sqlalchemy.orm import load_only

from app.deps import DB, CurrentUser, FinanceUser
from app.models import Courier, ReconRow, ReconRun
from app.services.audit import audit
from app.services.pipeline import recompute_row
from app.services.reports import EXPORT_ATTRS, build_run_workbook
from app.templating import templates

router = APIRouter(prefix="/results", tags=["results"])
PER_PAGE = 50
DISPUTE_TYPES = ["weight", "rate", "both", "none"]
SEVERITIES = ["red", "orange", "green"]
FLAGS = ["PROVISIONAL_RATE", "SHIPMENT_NOT_FOUND", "MANUAL_REVIEW", "ZONE_MISMATCH", "ZONE_UNVERIFIED", "CREDIT_LINE", "DUPLICATE_AWB", "DUPLICATE_DISPUTE", "REDISPUTE", "GRAMS_GUARD", "SYNTHETIC_BOOKING", "NO_RATE_CARD", "PASSTHROUGH_SURCHARGE", "UNDERBILLED_WEIGHT"]
ZONE_CHOICES = ["LOCAL", "REGIONAL", "METRO", "ROI", "SPECIAL", "WITHIN_ZONE", "ROI_A"]


def _page(v: str | None) -> int:
    return max(1, int(v)) if (v or "").isdigit() else 1


def _filters(request: Request, db) -> dict[str, Any]:
    q = request.query_params
    run_id = q.get("run_id")
    if run_id and run_id.isdigit():
        run_id = int(run_id)
    else:
        latest = db.scalar(select(func.max(ReconRun.id)))
        run_id = latest
    return {
        "run_id": run_id, "courier": q.get("courier") or "", "dispute_type": q.get("dispute_type") or "", "severity": q.get("severity") or "",
        "flag": q.get("flag") or "", "leg": q.get("leg") or "", "q": (q.get("q") or "").strip(), "page": _page(q.get("page")),
        "only_disputes": q.get("only_disputes") == "1",
    }


def _query(f: dict[str, Any]):
    stmt = select(ReconRow).where(ReconRow.run_id == f["run_id"])
    if f["courier"]:
        stmt = stmt.where(ReconRow.courier_code == f["courier"])
    if f["dispute_type"]:
        stmt = stmt.where(ReconRow.dispute_type == f["dispute_type"])
    elif f["only_disputes"]:
        stmt = stmt.where(ReconRow.dispute_type != "none")
    if f["severity"]:
        stmt = stmt.where(ReconRow.severity == f["severity"])
    if f["leg"]:
        stmt = stmt.where(ReconRow.leg == f["leg"])
    if f["flag"]:
        stmt = stmt.where(ReconRow.flags.cast(__import__("sqlalchemy").String).like(f'%"{f["flag"]}"%'))
    if f["q"]:
        like = f"%{f['q']}%"
        stmt = stmt.where(or_(ReconRow.awb.like(like), ReconRow.order_ref.like(like), ReconRow.invoice_no.like(like), ReconRow.dest_pincode.like(like)))
    return stmt


def _page_context(request: Request, db, user) -> dict[str, Any]:
    f = _filters(request, db)
    run = db.get(ReconRun, f["run_id"]) if f["run_id"] else None
    stmt = _query(f) if run else select(ReconRow).where(False)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(ReconRow.amount_overbilled.desc(), ReconRow.id).offset((f["page"] - 1) * PER_PAGE).limit(PER_PAGE)).all()
    pages = max(1, (total + PER_PAGE - 1) // PER_PAGE)
    return {"user": user, "f": f, "run": run, "rows": rows, "total": total, "pages": pages, "qs": _qs(f)}


def _qs(f: dict[str, Any], **override) -> str:
    d = {**f, **override}
    parts = [f"{k}={v}" for k, v in d.items() if v not in ("", None, False) and k != "page"]
    if d.get("page", 1) > 1:
        parts.append(f"page={d['page']}")
    return "&".join(parts)


@router.get("", response_class=HTMLResponse)
def results_page(request: Request, db: DB, user: CurrentUser):
    ctx = _page_context(request, db, user)
    runs = db.scalars(select(ReconRun).order_by(ReconRun.id.desc()).limit(50)).all()
    couriers = {c.code: c.name for c in db.scalars(select(Courier))}
    ctx.update({"title": "Reconciliation Results", "active": "/results", "runs": runs, "couriers": couriers, "dispute_types": DISPUTE_TYPES, "severities": SEVERITIES, "flag_choices": FLAGS})
    return templates.TemplateResponse(request, "results.html", ctx)


@router.get("/table", response_class=HTMLResponse)
def results_table(request: Request, db: DB, user: CurrentUser):
    return templates.TemplateResponse(request, "partials/results_table.html", _page_context(request, db, user))


@router.get("/row/{row_id}", response_class=HTMLResponse)
def row_detail(request: Request, db: DB, user: CurrentUser, row_id: int):
    row = db.get(ReconRow, row_id)
    if row is None:
        return HTMLResponse("<div class='p-4 text-sm'>Row not found</div>", status_code=404)
    return templates.TemplateResponse(request, "partials/row_detail.html", {"row": row, "zone_choices": ZONE_CHOICES, "user": user})


@router.post("/row/{row_id}/zone", response_class=HTMLResponse)
def row_zone_override(request: Request, db: DB, user: CurrentUser, row_id: int, zone_override: str = Form("")):
    row = db.get(ReconRow, row_id)
    if row is None:
        return HTMLResponse("Row not found", status_code=404)
    zone_override = zone_override.strip().upper()
    if zone_override and not __import__("re").fullmatch(r"[A-Z][A-Z0-9_]{1,19}", zone_override):
        return HTMLResponse("Invalid zone label", status_code=400)
    before = {"zone_override": row.zone_override, "expected_amount": float(row.expected_amount), "dispute_type": row.dispute_type}
    recompute_row(db, row, zone_override or None)
    audit(db, "zone_override", user=user, entity_type="recon_row", entity_id=row.id, detail={"before": before, "after": {"zone_override": row.zone_override, "expected_amount": float(row.expected_amount), "dispute_type": row.dispute_type}}, request=request)
    db.commit()
    resp = templates.TemplateResponse(request, "partials/row_detail.html", {"row": row, "zone_choices": ZONE_CHOICES, "user": user, "saved": True})
    resp.headers["HX-Trigger"] = "rowChanged"
    return resp


@router.post("/runs/{run_id}/status")
def run_status(request: Request, db: DB, user: FinanceUser, run_id: int, status: str = Form(...)):
    run = db.get(ReconRun, run_id)
    if run is None or status not in ("draft", "ready_to_dispute", "disputed", "closed"):
        return RedirectResponse("/results?err=1&msg=Invalid run or status", status_code=303)
    audit(db, "run_status", user=user, entity_type="recon_run", entity_id=run.id, detail={"from": run.status, "to": status}, request=request)
    run.status = status
    db.commit()
    return RedirectResponse(f"/results?run_id={run.id}&msg=Run marked {status.replace('_', ' ')}", status_code=303)


@router.get("/export")
def export(request: Request, db: DB, user: CurrentUser, run_id: int, courier: str = ""):
    run = db.get(ReconRun, run_id)
    if run is None:
        return RedirectResponse("/results?err=1&msg=Run not found", status_code=303)
    stmt = select(ReconRow).options(load_only(*[getattr(ReconRow, a) for a in EXPORT_ATTRS])).where(ReconRow.run_id == run_id)
    if courier:
        stmt = stmt.where(ReconRow.courier_code == courier)
    rows = db.scalars(stmt.order_by(ReconRow.courier_code, ReconRow.amount_overbilled.desc())).all()
    data = build_run_workbook(run, rows, courier or None)
    name = f"reconciliation_run{run.id}_{run.period}{'_' + courier if courier else ''}{'_TESTDATA' if run.is_test_data else ''}_{datetime.now():%Y%m%d%H%M}.xlsx"
    audit(db, "export", user=user, entity_type="recon_run", entity_id=run.id, detail={"courier": courier or "all", "rows": len(rows), "file": name}, request=request)
    db.commit()
    return StreamingResponse(io.BytesIO(data), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{name}"'})
