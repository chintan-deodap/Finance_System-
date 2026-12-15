"""Invoices inside the extracted courier files, for the React app's invoice pages (Month Register, All Invoices,
Dashboard). One entry per courier invoice number: lines, billed amount, GST and the shipment dates it covers.

The courier files carry no invoice header (no invoice date, due date or company), so none is made up here:
the billing month is the month most of the invoice's shipments fall in. Files without an invoice number give one
entry for the whole file with an empty invoice_no.

Reading a large extracted workbook takes a few seconds, so the result is kept next to the job's summary
(invoice_index.json) and reused; it is rebuilt if the extracted file changes.
"""
from __future__ import annotations

import json
from collections import Counter, defaultdict
from datetime import date, datetime
from typing import Any

from app.services import extract as ex
from app.services import extract_views as xv

VERSION = 1
_FORMATS = ("%Y-%m-%d", "%d-%b-%Y", "%d-%b-%y", "%d/%m/%Y", "%d/%m/%y", "%d-%m-%Y", "%d-%m-%y", "%d.%m.%Y", "%d %b %Y", "%d-%B-%Y", "%Y/%m/%d")


def parse_date(v: Any) -> date | None:
    """Dates as the couriers write them: real dates, 2026-09-03, 19-Aug-2026, 10/09/2026 (day first), ..."""
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = str(v or "").strip()
    if not s:
        return None
    s = s.replace("T", " ").split(" ")[0] if not any(m in s for m in (" Jan", " Feb", " Mar", " Apr", " May", " Jun", " Jul", " Aug", " Sep", " Oct", " Nov", " Dec")) else s
    for f in _FORMATS:
        try:
            d = datetime.strptime(s, f).date()
        except ValueError:
            continue
        return d if 2000 <= d.year <= 2100 else None
    return None


def _month(d: date) -> str:
    return d.strftime("%b %Y")


def _read(path) -> list[dict[str, Any]]:
    import openpyxl

    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        ws = wb["Extracted"]
        rows = ws.iter_rows(values_only=True)
        head: list[Any] = []
        for r in rows:
            if r and "AWB" in r:
                head = list(r)
                break
        col = {name: head.index(name) for name in ("Invoice no", "Invoice / pickup date", "Billed amount", "GST") if name in head}
        groups: dict[str, dict[str, Any]] = defaultdict(lambda: {"lines": 0, "billed": 0.0, "gst": 0.0, "months": Counter(), "first": None, "last": None})
        for r in rows:
            if not r or all(v is None for v in r):
                continue
            no = str(r[col["Invoice no"]] or "").strip() if "Invoice no" in col else ""
            g = groups[no]
            g["lines"] += 1
            for key, name in (("billed", "Billed amount"), ("gst", "GST")):
                v = r[col[name]] if name in col else None
                if isinstance(v, (int, float)):
                    g[key] += float(v)
            d = parse_date(r[col["Invoice / pickup date"]]) if "Invoice / pickup date" in col else None
            if d:
                g["months"][_month(d)] += 1
                g["first"] = d if g["first"] is None or d < g["first"] else g["first"]
                g["last"] = d if g["last"] is None or d > g["last"] else g["last"]
    finally:
        wb.close()
    out = []
    for no, g in groups.items():
        out.append({"invoice_no": no, "lines": g["lines"], "billed": round(g["billed"], 2), "gst": round(g["gst"], 2),
                    "month": g["months"].most_common(1)[0][0] if g["months"] else "",
                    "first_date": g["first"].isoformat() if g["first"] else None, "last_date": g["last"].isoformat() if g["last"] else None})
    out.sort(key=lambda x: -x["lines"])
    return out


def _cached(job_id: str, courier: str, file: str) -> list[dict[str, Any]]:
    path = ex.job_dir(job_id) / "out" / file
    cache = ex.job_dir(job_id) / "invoice_index.json"
    stamp = f"{VERSION}:{path.stat().st_size}:{int(path.stat().st_mtime)}"
    data: dict[str, Any] = {}
    if cache.exists():
        try:
            data = json.loads(cache.read_text(encoding="utf-8"))
        except ValueError:
            data = {}
    hit = data.get(courier)
    if hit and hit.get("stamp") == stamp:
        return hit["invoices"]
    invoices = _read(path)
    data[courier] = {"stamp": stamp, "invoices": invoices}
    cache.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    return invoices


def invoice_rows() -> list[dict[str, Any]]:
    """Every invoice in the latest extraction of each courier (the same runs Courier Invoices shows)."""
    out = []
    for c in xv.courier_invoice_rows():
        if not c.get("file"):
            continue
        for inv in _cached(c["job_id"], c["courier"], c["file"]):
            out.append({**inv, "courier": c["courier"], "courier_name": c["courier_name"], "job_id": c["job_id"], "extracted": c["created"],
                        "file": c["file"], "source_files": c["source_files"], "control_ok": c["control_ok"]})
    return out
