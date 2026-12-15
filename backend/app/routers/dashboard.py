from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse
from sqlalchemy import func, select

from app.deps import DB, CurrentUser
from app.models import Courier, Dispute, ReconRun, Shipment
from app.services import extract as ex
from app.templating import templates

router = APIRouter(tags=["dashboard"])


@router.get("/", response_class=HTMLResponse)
def dashboard(request: Request, db: DB, user: CurrentUser, include_test: str = ""):
    # Reconciliation runs matched against SYNTHETIC bookings are test data: left out of every figure unless asked for.
    show_test = include_test == "1"
    run_ok = ReconRun.is_test_data.is_(False) if not show_test else ReconRun.id.isnot(None)
    live_run_ids = select(ReconRun.id).where(run_ok)
    dispute_ok = Dispute.run_id.in_(live_run_ids)

    runs = db.scalars(select(ReconRun).where(run_ok).order_by(ReconRun.id.desc()).limit(24)).all()
    totals = {
        "runs": db.scalar(select(func.count(ReconRun.id)).where(run_ok)) or 0,
        "rows": db.scalar(select(func.coalesce(func.sum(ReconRun.total_rows), 0)).where(run_ok)) or 0,
        "billed": float(db.scalar(select(func.coalesce(func.sum(ReconRun.total_billed), 0)).where(run_ok)) or 0),
        "overbilled": float(db.scalar(select(func.coalesce(func.sum(ReconRun.total_overbilled), 0)).where(run_ok)) or 0),
        "unmatched": db.scalar(select(func.coalesce(func.sum(ReconRun.unmatched_rows), 0)).where(run_ok)) or 0,
        "provisional_rows": db.scalar(select(func.coalesce(func.sum(ReconRun.provisional_rows), 0)).where(run_ok)) or 0,
        "shipments": db.scalar(select(func.count(Shipment.id))) or 0,
        "test_runs": db.scalar(select(func.count(ReconRun.id)).where(ReconRun.is_test_data.is_(True))) or 0,
    }
    status_counts = {s: (n, float(a or 0)) for s, n, a in db.execute(
        select(Dispute.status, func.count(Dispute.id), func.sum(Dispute.disputed_amount)).where(dispute_ok).group_by(Dispute.status))}
    provisional_disputes = db.scalar(select(func.count(Dispute.id)).where(dispute_ok, Dispute.is_provisional.is_(True))) or 0
    by_courier = [
        {"courier": c, "open": n, "amount": float(a or 0), "credited": float(cr or 0)}
        for c, n, a, cr in db.execute(
            select(Dispute.courier_code, func.count(Dispute.id), func.sum(Dispute.disputed_amount), func.sum(Dispute.credited_amount))
            .where(dispute_ok).group_by(Dispute.courier_code).order_by(func.sum(Dispute.disputed_amount).desc())
        )
    ]
    max_amount = max([c["amount"] for c in by_courier] or [1]) or 1
    trend = list(reversed(runs))
    max_over = max([float(r.total_overbilled) for r in trend] or [1]) or 1
    couriers = {c.code: c.name for c in db.scalars(select(Courier))}

    all_jobs = ex.list_jobs(limit=None)
    extractions = all_jobs[:5]
    latest_extraction = next((j for j in all_jobs if j.get("status") == "done"), None)
    extraction_stats = {
        "runs": len(all_jobs),
        # distinct uploaded files by content (SHA-256), so re-extractions of the same invoice are counted once; read-only
        "unique_files": len({h for j in all_jobs if j.get("status") == "done" for h in (j.get("input_hashes") or {}).values()}),
        "couriers": len({c.get("code") for j in all_jobs if j.get("status") == "done" for c in j.get("couriers", [])}),
    }
    return templates.TemplateResponse(request, "dashboard.html", {
        "user": user, "title": "Dashboard", "totals": totals, "status_counts": status_counts, "provisional_disputes": provisional_disputes,
        "by_courier": by_courier, "max_amount": max_amount, "trend": trend, "max_over": max_over, "runs": runs, "couriers": couriers,
        "extractions": extractions, "latest_extraction": latest_extraction, "extraction_count": len(all_jobs), "extraction_stats": extraction_stats,
        "show_test": show_test,
    })
