"""Excel workbooks: combined reconciliation export (one sheet per courier + summary + unmatched + provisional
notice) and the per-courier dispute report used as the email attachment.

Written with XlsxWriter in constant-memory mode: the 77k-row sample run went from ~200 s / 3.8 GB (pandas + openpyxl
styled cells) to ~25 s / <1 GB. Text cells are never turned into formulas (formula-injection safe).
"""
from __future__ import annotations

import io
from typing import Any, Iterable

import pandas as pd
import xlsxwriter

from app.models import ReconRow, ReconRun

ROW_COLUMNS: list[tuple[str, str]] = [
    ("courier_code", "Courier"), ("awb", "AWB"), ("order_ref", "Order ref"), ("invoice_no", "Invoice no"), ("service", "Service"), ("leg", "Leg"),
    ("booked_weight_kg", "Booked kg"), ("volumetric_kg", "Volumetric kg"), ("chargeable_kg", "Chargeable kg"), ("expected_slab_kg", "Expected slab kg"),
    ("billed_weight_kg", "Billed kg"), ("billed_slab_kg", "Billed slab kg"), ("weight_overbilled_kg", "Weight overbilled kg"),
    ("dest_pincode", "Dest pincode"), ("dest_city", "Dest city"), ("dest_state", "Dest state"),
    ("zone_raw", "Zone (invoice)"), ("billed_zone", "Billed zone"), ("expected_zone", "Expected zone"), ("zone_override", "Zone override"), ("canonical_zone", "Canonical zone"),
    ("billed_amount", "Billed amount"), ("billed_freight", "Billed freight"), ("billed_cod_fee", "Billed COD fee"), ("billed_rto", "Billed RTO"), ("billed_fuel", "Billed fuel"), ("billed_gst", "Billed GST"),
    ("expected_freight", "Expected freight"), ("expected_amount", "Expected amount"), ("amount_overbilled", "Amount overbilled"), ("overcharge_pct", "Overcharge %"),
    ("dispute_type", "Dispute type"), ("severity", "Severity"), ("is_cod", "COD"), ("is_rto", "RTO"), ("is_credit", "Credit line"),
    ("flags", "Flags"), ("notes", "Notes"), ("source_file", "Source file"), ("source_sheet", "Sheet"), ("row_no", "Row"),
]
EXPORT_ATTRS = [a for a, _ in ROW_COLUMNS]  # used by callers with load_only() so raw/formula JSON is not loaded

PROVISIONAL_NOTE = ("PROVISIONAL: expected amounts for rows flagged PROVISIONAL_RATE were computed with rate cards inferred from invoices, "
                    "not verified against the signed contract. Verify the rate cards before raising these disputes with the courier.")
TEST_DATA_NOTE = "TEST DATA: this run was reconciled against SYNTHETIC bookings, not ShipPanel. Do not use these figures for real disputes."
UNMATCHED_COLUMNS = [c for c in ROW_COLUMNS if c[0] in ("courier_code", "awb", "order_ref", "invoice_no", "service", "leg", "billed_weight_kg", "billed_amount", "dest_pincode", "dest_city", "source_file", "row_no")]
DISPUTE_COLUMNS = [c for c in ROW_COLUMNS if c[0] in (
    "awb", "order_ref", "invoice_no", "service", "leg", "booked_weight_kg", "volumetric_kg", "expected_slab_kg", "billed_weight_kg", "billed_slab_kg", "weight_overbilled_kg",
    "dest_pincode", "dest_city", "billed_zone", "expected_zone", "billed_amount", "expected_amount", "amount_overbilled", "overcharge_pct", "dispute_type", "flags")]


def _value(r: ReconRow, attr: str) -> Any:
    v = getattr(r, attr, None)
    if attr == "flags":
        return ", ".join(v or [])
    if v is None or isinstance(v, (bool, int, str)):
        return v
    try:
        return float(v)  # Decimal -> float
    except (TypeError, ValueError):
        return str(v)


def rows_to_frame(rows: Iterable[ReconRow], columns: list[tuple[str, str]] = ROW_COLUMNS) -> pd.DataFrame:
    """Kept for callers/tests that want a DataFrame."""
    return pd.DataFrame([{label: _value(r, attr) for attr, label in columns} for r in rows], columns=[label for _, label in columns])


class _Book:
    """Thin XlsxWriter wrapper: constant-memory streaming, and text is NEVER interpreted as a formula or URL
    (an invoice cell like '=HYPERLINK(...)' stays text: no spreadsheet formula injection)."""

    def __init__(self) -> None:
        self.buf = io.BytesIO()
        self.wb = xlsxwriter.Workbook(self.buf, {"constant_memory": True, "strings_to_formulas": False, "strings_to_urls": False, "strings_to_numbers": False})
        self.bold = self.wb.add_format({"bold": True})
        self.warn = self.wb.add_format({"bold": True, "font_color": "#9A3412"})
        self.sev = {k: self.wb.add_format({"bg_color": v}) for k, v in {"red": "#FDE2E2", "orange": "#FFEDD5", "green": "#DCFCE7"}.items()}

    def close(self) -> bytes:
        self.wb.close()
        return self.buf.getvalue()


def _row_values(rows: list[ReconRow], columns: list[tuple[str, str]]) -> list[list[Any]]:
    attrs = [a for a, _ in columns]
    return [[_value(r, a) for a in attrs] for r in rows]


def _write_table(book: _Book, title: str, rows: list[ReconRow], columns: list[tuple[str, str]], *, footer: list[tuple[str, bool]] = (), values: list[list[Any]] | None = None) -> None:
    ws = book.wb.add_worksheet(title[:31])
    labels = [label for _, label in columns]
    widths = [len(label) + 2 for label in labels]
    values = values if values is not None else _row_values(rows, columns)
    for vals in values[:200]:  # size columns from a sample
        for i, v in enumerate(vals):
            if v is not None:
                widths[i] = max(widths[i], min(len(str(v)) + 2, 40))
    for i, w in enumerate(widths):
        ws.set_column(i, i, max(10, w))
    ws.freeze_panes(1, 0)
    ws.write_row(0, 0, labels, book.bold)
    sev_idx = next((i for i, (a, _) in enumerate(columns) if a == "severity"), None)
    n = 0
    sev = book.sev
    write_row, write_string = ws.write_row, ws.write_string
    for n, vals in enumerate(values, start=1):
        write_row(n, 0, vals)
        if sev_idx is not None and vals[sev_idx] in sev:
            write_string(n, sev_idx, vals[sev_idx], sev[vals[sev_idx]])
    row = n + 2
    for text, warn in footer:
        ws.write_string(row, 0, text, book.warn if warn else book.bold)
        row += 1


def summary_frame(run: ReconRun) -> pd.DataFrame:
    recs = []
    for code, s in (run.courier_summary or {}).items():
        recs.append({"Courier": code, **{k.replace("_", " ").title(): v for k, v in s.items()}})
    recs.append({"Courier": "TOTAL", "Rows": run.total_rows, "Billed": float(run.total_billed), "Expected": float(run.total_expected), "Overbilled": float(run.total_overbilled),
                 "Weight Disputes": run.weight_disputes, "Rate Disputes": run.rate_disputes, "Provisional Rows": run.provisional_rows, "Unmatched Shipments": run.unmatched_rows, "Duplicate Rows": run.duplicate_rows})
    return pd.DataFrame(recs)


def _write_summary(book: _Book, run: ReconRun, rows: list[ReconRow]) -> None:
    ws = book.wb.add_worksheet("Summary")
    df = summary_frame(run)
    ws.write_row(0, 0, [str(c) for c in df.columns], book.bold)
    for i, rec in enumerate(df.itertuples(index=False), start=1):
        ws.write_row(i, 0, [None if (isinstance(v, float) and v != v) else (v.item() if hasattr(v, "item") else v) for v in rec])
    row = len(df) + 2
    ws.write_string(row, 0, f"Run #{run.id} · period {run.period} · status {run.status} · {run.label}")
    if run.is_test_data:
        row += 1
        ws.write_string(row, 0, TEST_DATA_NOTE, book.warn)
    if any("PROVISIONAL_RATE" in (r.flags or []) for r in rows):
        row += 1
        ws.write_string(row, 0, PROVISIONAL_NOTE, book.warn)
    ws.set_column(0, 0, 18)


def build_run_workbook(run: ReconRun, rows: list[ReconRow], courier_code: str | None = None) -> bytes:
    """Combined workbook: Summary, All rows, one sheet per courier, Booking data unavailable."""
    rows = [r for r in rows if courier_code is None or r.courier_code == courier_code]
    book = _Book()
    _write_summary(book, run, rows)
    all_values = _row_values(rows, ROW_COLUMNS)  # convert each row once, reuse for its courier sheet
    _write_table(book, "All rows", rows, ROW_COLUMNS, values=all_values)
    by_courier: dict[str, list[int]] = {}
    for i, r in enumerate(rows):
        by_courier.setdefault(r.courier_code, []).append(i)
    for code in sorted(by_courier):
        idx = by_courier[code]
        _write_table(book, code, [rows[i] for i in idx], ROW_COLUMNS, values=[all_values[i] for i in idx])
    _write_table(book, "Booking data unavailable", [r for r in rows if "SHIPMENT_NOT_FOUND" in (r.flags or [])], UNMATCHED_COLUMNS)
    return book.close()


def build_dispute_workbook(courier_code: str, run: ReconRun, rows: list[ReconRow]) -> bytes:
    """One courier's dispute report (email attachment): every disputed AWB with booked vs billed and expected vs billed."""
    total = sum(float(r.amount_overbilled or 0) for r in rows)
    footer = [(f"{courier_code} · period {run.period} · {len(rows)} disputed AWBs · total disputed INR {total:,.2f}", False)]
    if any("PROVISIONAL_RATE" in (r.flags or []) for r in rows):
        footer.append((PROVISIONAL_NOTE, True))
    if run.is_test_data:
        footer.append((TEST_DATA_NOTE, True))
    book = _Book()
    _write_table(book, "Disputes", rows, DISPUTE_COLUMNS, footer=footer)
    return book.close()
