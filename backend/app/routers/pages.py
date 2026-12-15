"""Courier Invoices (read-only view of extracted invoices) and the sections that are not built yet."""
from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse

from app.deps import CurrentUser
from app.services import extract as ex
from app.services import extract_views as xv
from app.templating import templates

router = APIRouter(tags=["pages"])

INVOICE_SORTS = {
    "date": lambda r: (r["created_ts"], r["job_id"]), "courier": lambda r: r["courier_name"].lower(), "records": lambda r: r["records"],
    "billed": lambda r: r["billed_total"], "gst": lambda r: r["gst_total"], "failed": lambda r: r["failed"],
}


@router.get("/courier-invoices", response_class=HTMLResponse)
def courier_invoices(request: Request, user: CurrentUser, q: str = "", courier: str = "", control: str = "", all_runs: str = "",
                     sort: str = "date", dir: str = "desc", page: str = "1", per: str = "25"):
    jobs = ex.list_jobs(limit=None)
    couriers = sorted({c["code"]: c["name"] for j in jobs for c in j.get("couriers", [])}.items(), key=lambda kv: kv[1])
    filters = {}
    if courier:
        filters["courier"] = lambda r: r["courier"] == courier
    if control in ("ok", "mismatch"):
        filters["control"] = lambda r: r["control_ok"] is (control == "ok")
    tp = xv.paginate(xv.courier_invoice_rows(jobs, latest_only=all_runs != "1"), q=q, search_keys=("courier_name", "courier", "source_files", "invoice_nos", "job_id"),
                     filters=filters, sort=sort, direction=dir, sortable=INVOICE_SORTS, default_sort="date", page=page, per=per)
    params = {"q": q, "courier": courier, "control": control, "all_runs": all_runs, "sort": sort, "dir": dir, "per": per}
    return templates.TemplateResponse(request, "courier_invoices.html", {"user": user, "title": "Courier Invoices", "tp": tp, "params": params, "couriers": couriers})


NOT_BUILT = {
    "/profitability": ("Profitability", "Order-level profit after courier cost, product cost, marketplace fees and returns.",
                       ["Verified courier rate cards (current cards are PROVISIONAL)", "Reconciled courier costs from a real ShipPanel booking export",
                        "Product cost and selling-price data from Shopify / your product master"]),
    "/loss-making-products": ("Loss-Making Products", "Products whose shipping and return costs exceed their margin.",
                              ["The Profitability section above", "Product-level cost and margin data"]),
    "/dimensions": ("Dimensions", "Product and package dimensions used for volumetric weight (L×W×H ÷ 5000).",
                    ["A product dimension master, or a real ShipPanel booking export with box dimensions",
                     "Booking files can already be imported for reconciliation under Reconciliation → Import Bookings"]),
}


def _not_built(path: str):
    title, what, needs = NOT_BUILT[path]

    def view(request: Request, user: CurrentUser):
        return templates.TemplateResponse(request, "not_built.html", {"user": user, "title": title, "what": what, "needs": needs})

    view.__name__ = "not_built_" + path.strip("/").replace("-", "_")
    return view


for _path in NOT_BUILT:
    router.add_api_route(_path, _not_built(_path), methods=["GET"], response_class=HTMLResponse)
