"""Reading a courier's final weight-dispute or refund-claim Excel file (New Dispute / New Refund Claim).

For every sheet: find the header row (the first of the top 15 rows with an AWB-like column), count the AWBs
below it, and total every numeric column, so the user can pick which column is the dispute amount. Nothing is
guessed: when no AWB column is found the sheet is listed with a note and no totals. The file is not changed.
"""
from __future__ import annotations

import csv
import io
import math
import re
from pathlib import Path
from typing import Any

AWB_HEADER = re.compile(r"\b(awb|a\.?w\.?b|airway\s*bill|air\s*waybill|waybill|way\s*bill|tracking|docket|consignment|cn\s*no|lrn?\s*no|shipment\s*(id|no|number))\b", re.I)
MAX_ROWS = 200_000
MAX_AWBS_KEPT = 20_000


def _num(v: Any) -> float | None:
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) else None
    s = str(v).strip().replace(",", "").replace("₹", "").replace("Rs.", "").replace("Rs", "").strip()
    if not s or not re.fullmatch(r"-?\d+(\.\d+)?", s):
        return None
    return float(s)


def _awb(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = str(v).strip().lstrip("'").replace(" ", "")
    return s if re.fullmatch(r"[A-Za-z0-9\-]{5,40}", s) else ""


def _sheets(path: Path) -> list[tuple[str, list[list[Any]]]]:
    ext = path.suffix.lower()
    if ext == ".csv":
        raw = path.read_bytes()
        for enc in ("utf-8-sig", "cp1252", "latin-1"):
            try:
                text = raw.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        rows = list(csv.reader(io.StringIO(text)))[:MAX_ROWS]
        return [(path.stem, rows)]
    if ext == ".xls":
        import xlrd

        wb = xlrd.open_workbook(str(path))
        return [(sh.name, [sh.row_values(i) for i in range(min(sh.nrows, MAX_ROWS))]) for sh in wb.sheets()]
    import openpyxl

    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        out = []
        for ws in wb.worksheets:
            rows = []
            for i, r in enumerate(ws.iter_rows(values_only=True)):
                if i >= MAX_ROWS:
                    break
                rows.append(list(r))
            out.append((ws.title, rows))
        return out
    finally:
        wb.close()


def read_dispute_file(path: Path) -> dict[str, Any]:
    sheets = []
    for name, rows in _sheets(path):
        head_i, awb_c = -1, -1
        for i, r in enumerate(rows[:15]):
            for j, v in enumerate(r):
                if v is not None and AWB_HEADER.search(str(v)):
                    head_i, awb_c = i, j
                    break
            if head_i >= 0:
                break
        if head_i < 0:
            sheets.append({"name": name, "awb": 0, "awbs": [], "columns": [], "note": "No AWB column found in the first 15 rows"})
            continue
        heads = [str(v).strip() if v is not None else "" for v in rows[head_i]]
        awbs: list[str] = []
        sums: dict[int, float] = {}
        filled: dict[int, int] = {}
        for r in rows[head_i + 1:]:
            a = _awb(r[awb_c] if awb_c < len(r) else None)
            if not a:
                continue
            awbs.append(a)
            for j, v in enumerate(r):
                if j == awb_c:
                    continue
                n = _num(v)
                if n is not None:
                    sums[j] = sums.get(j, 0.0) + n
                    filled[j] = filled.get(j, 0) + 1
        cols = [{"name": heads[j] if j < len(heads) and heads[j] else f"Column {j + 1}", "total": round(sums[j], 2), "filled": filled[j]}
                for j in sorted(sums) if filled[j] >= max(1, len(awbs) // 2)]
        unique = list(dict.fromkeys(awbs))
        sheets.append({"name": name, "awb": len(unique), "duplicates": len(awbs) - len(unique), "awbs": unique[:MAX_AWBS_KEPT],
                       "awb_column": heads[awb_c] if awb_c < len(heads) else "", "columns": cols})
    return {"sheets": sheets}
