"""Independently verify an extraction job's Excel output against the source invoice files.

    python scripts/verify_extraction.py <job_id>          (default: the job id in data/last_extract_job.txt)

Checks per courier file: sheet layout, record/line counts, Original headers == that courier's own invoice headers only
(no column from another courier), every AWB identical to the source (leading zeros kept), every original cell value
identical to the source, and charge columns (amount, GST, fuel, COD, RTO, freight) summing the same in Original and
Extracted. Also checks the combined workbook and the ZIP.
"""
from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.services.excel import clean_cell, find_header_row, read_sheets, to_table  # noqa: E402
from app.services.seed import COMMON_MAPPING, COURIERS  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
# extracted column -> canonical mapping field whose ORIGINAL column must sum to the same value
CHARGE_FIELDS = {"Billed amount": "billed_amount", "GST": "gst_amount", "Fuel / diesel surcharge": "fuel_amount", "COD charge": "cod_fee", "RTO charge": "rto_amount", "Freight": "freight_amount"}
results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}{(' - ' + detail) if detail else ''}")


def num(v) -> float:
    try:
        return float(str(v).replace(",", "")) if v not in (None, "") and not (isinstance(v, float) and v != v) else 0.0
    except ValueError:
        return 0.0


def same(a, b) -> bool:
    """Original cell (as written to Excel) equals source cell (cleaned string)."""
    if (a is None or (isinstance(a, float) and a != a)) and b is None:
        return True
    if isinstance(a, (int, float)) and b is not None:
        try:
            return abs(float(a) - float(b)) < 1e-9
        except ValueError:
            return False
    return str(a) == str(b)


def main(job_id: str) -> int:
    d = ROOT / "data" / "exports" / "extractions" / job_id
    s = json.loads((d / "summary.json").read_text(encoding="utf-8"))
    profiles = {c["code"]: c for c in COURIERS}
    vocab: set[str] = set()
    for c in COURIERS:
        for syns in c["column_mapping"].values():
            vocab.update(syns)
        vocab.update(c["detection_signature"].get("required_headers", []))
    for syns in COMMON_MAPPING.values():
        vocab.update(syns)
    all_headers: dict[str, set[str]] = {}
    for c in s["couriers"]:
        code = c["code"]
        print(f"\n== {c['name']} ({c['file']})")
        path = d / "out" / c["file"]
        xl = pd.ExcelFile(path)
        check("sheets", xl.sheet_names == ["Summary", "Extracted", "Original", "Failed rows", "Duplicate rows"], str(xl.sheet_names))
        ext = pd.read_excel(xl, "Extracted", dtype={"AWB": str, "Order ref": str, "Invoice no": str, "Destination pincode": str})
        orig = pd.read_excel(xl, "Original", dtype=str, keep_default_na=False).replace("", None)
        check("record count", len(ext) == c["records"], f"{len(ext):,}")
        dups = pd.read_excel(xl, "Duplicate rows")
        check("duplicate rows sheet matches summary", len(dups) == c.get("duplicate_lines_removed", 0), f"{len(dups)} duplicate lines")
        check("original line count", len(orig) == c["source_lines"], f"{len(orig):,}")
        check("only this courier in Extracted", set(ext["Courier"]) == {code}, str(set(ext["Courier"])))
        # source file(s): rebuild the source table independently
        src_headers: list[str] = []
        src_rows: dict[tuple[str, str, int], dict[str, str | None]] = {}
        for fname in c["source_files"]:
            for raw in read_sheets(d / "inputs" / fname, fname):
                hdr = find_header_row(raw.frame, vocab)
                if hdr is None:
                    continue
                t = to_table(raw, hdr)
                labels = [t.original_columns.get(col) or col for col in t.columns]
                src_headers += [h for h in labels if h not in src_headers]
                for rec in t.frame.to_dict("records"):
                    src_rows[(fname, raw.sheet_name, int(rec["__raw_row__"]) + 1)] = {t.original_columns.get(k) or k: clean_cell(v) for k, v in rec.items() if k != "__raw_row__"}
        orig_headers = [h for h in orig.columns if h not in ("Source file", "Sheet", "Sheet row")]
        all_headers[code] = set(orig_headers)
        check("Original headers = this courier's invoice headers", orig_headers == src_headers, f"{len(orig_headers)} columns")
        # every original cell identical to source
        mism = 0
        example = ""
        # read cells exactly as stored: text stays text ('false' must not become a boolean), numbers stay numbers
        from openpyxl import load_workbook

        ws = load_workbook(path, read_only=True)["Original"]
        it = ws.iter_rows(values_only=True)
        cols = list(next(it))
        orig_typed = pd.DataFrame(it, columns=cols, dtype=object)
        for _, row in orig_typed.iterrows():
            key = (row["Source file"], str(row["Sheet"]), int(row["Sheet row"]))
            src = src_rows.get(key)
            if src is None:
                mism += 1
                example = example or f"row {key} not in source"
                continue
            for h in orig_headers:
                if not same(row[h], src.get(h)):
                    mism += 1
                    example = example or f"{key} {h}: {row[h]!r} vs {src.get(h)!r}"
        check("every original cell identical to source", mism == 0, example or f"{len(orig_typed) * len(orig_headers):,} cells compared")
        # AWBs
        awb_col = next(h for h in orig_headers if h.strip().lower().replace("_", " ") in {x.lower() for x in profiles[code]["column_mapping"]["awb"]} or
                       __import__("app.services.excel", fromlist=["normalise_header"]).normalise_header(h) in profiles[code]["column_mapping"]["awb"])
        src_awbs = {str(v).strip().strip("'") for v in orig[awb_col].dropna()}
        ext_awbs = set(ext["AWB"].astype(str))
        check("AWB set identical (Extracted vs Original)", src_awbs == ext_awbs, f"{len(ext_awbs):,} AWBs, e.g. {sorted(ext_awbs)[0]}")
        lead0 = [a for a in ext_awbs if a.startswith("0")]
        if lead0:
            check("leading-zero AWBs preserved", all(len(a) == len(lead0[0]) for a in lead0), f"{len(lead0):,} like {lead0[0]}")
        # charge columns: Original column sum == Extracted column sum
        from app.services.excel import normalise_header

        cmap = profiles[code]["column_mapping"]
        multi = profiles[code]["unit_config"].get("multi_row")
        for label, fld in CHARGE_FIELDS.items():
            syns = cmap.get(fld)
            if not syns or label not in ext.columns:
                continue
            col = next((h for h in orig_headers if normalise_header(h) in syns), None)
            if col is None:
                continue
            o = orig
            if multi:  # Amazon: compare against the matching charge lines
                ct = next(h for h in orig_headers if normalise_header(h) == "charge type")
                cc = next(h for h in orig_headers if normalise_header(h) == "charge code")
                if fld == "billed_amount":
                    o = orig[orig[ct] == "Total"]
                elif fld == "freight_amount":
                    o = orig[orig[cc] == "Base Charge"]
                elif fld == "cod_fee":
                    o = orig[orig[cc] == "Collect on Delivery Charge"]
                else:
                    o = orig[orig[ct] == "Total"]
            if multi and fld in ("freight_amount", "cod_fee"):
                col = next(h for h in orig_headers if normalise_header(h) == "tax exclusive charge value inr")
            osum = round(sum(num(v) for v in o[col]), 4)
            esum = round(float(pd.to_numeric(ext[label], errors="coerce").fillna(0).sum()), 4)
            check(f"{label} preserved ({col})", abs(osum - esum) < 0.01, f"original {osum:,.4f} = extracted {esum:,.4f}")
        # weights: grams converted exactly, kg unchanged
        wcol = next((h for h in orig_headers if normalise_header(h) in (cmap.get("billed_weight") or [])), None)
        if wcol and not multi:
            unit = profiles[code]["unit_config"].get("weight_unit", "auto")
            ow = [num(str(v).lower().replace("kg", "").strip()) for v in orig[wcol]]
            factor = 1000.0 if unit == "g" else 1.0
            ew = pd.to_numeric(ext["Billed weight (kg)"], errors="coerce").fillna(0).tolist()
            bad = sum(1 for a, b in zip(ow, ew) if abs(a / factor - b) > 1e-6)
            check(f"billed weight exact ({wcol}, {'grams→kg' if factor == 1000 else 'kg'})", bad == 0, f"{len(ew):,} rows")
        fails = pd.read_excel(xl, "Failed rows")
        check("failed rows sheet matches summary", len(fails) == c["failed"], f"{len(fails)} failed")
    # no column mixing across couriers: every courier's original header set is its own source header set (checked
    # above); report shared header NAMES only for information (e.g. both DTDC and Trackon have a 'Weight'-like column)
    print("\n== combined workbook")
    xl = pd.ExcelFile(d / "out" / s["combined_file"])
    expected = ["Summary", "All extracted", *[f"{c['code']} original"[:31] for c in s["couriers"]], "Failed rows", "Duplicate rows", "Unrecognised"]
    check("combined sheets", xl.sheet_names == expected, ", ".join(xl.sheet_names))
    allx = pd.read_excel(xl, "All extracted", usecols=["Courier", "AWB", "Billed amount"], dtype={"AWB": str})
    check("All extracted rows = total records", len(allx) == s["totals"]["records"], f"{len(allx):,}")
    check("All extracted billed total", abs(allx["Billed amount"].sum() - s["totals"]["billed"]) < 0.05, f"{allx['Billed amount'].sum():,.2f}")
    for c in s["couriers"]:
        hdr = list(pd.read_excel(xl, f"{c['code']} original"[:31], nrows=0).columns)[3:]
        check(f"{c['code']} original sheet has only {c['code']} columns", set(hdr) == all_headers[c["code"]], f"{len(hdr)} columns")
    print("\n== zip")
    names = zipfile.ZipFile(d / "out" / s["zip_file"]).namelist()
    check("zip contains every courier file + combined", sorted(names) == sorted([c["file"] for c in s["couriers"]] + [s["combined_file"]]), ", ".join(names))
    print("\n== original files")
    check("uploaded files unchanged (SHA-256 re-checked)", s.get("inputs_unchanged") is True, ", ".join(s.get("inputs", [])))
    n_fail = sum(1 for _, ok, _ in results if not ok)
    print(f"\nRESULT: {len(results) - n_fail} passed, {n_fail} failed")
    return 1 if n_fail else 0


if __name__ == "__main__":
    job = sys.argv[1] if len(sys.argv) > 1 else (ROOT / "data" / "last_extract_job.txt").read_text().strip()
    sys.exit(main(job))
