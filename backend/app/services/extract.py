"""Combined courier invoice EXTRACTION (no reconciliation, no disputes, no emails).

Upload any number of invoice files from any mix of couriers. For every file and sheet:
  detect header row -> detect courier -> extract with that courier's column mapping -> normalise.
Records are then separated courier-wise and written to:
  * one workbook per courier   <COURIER>_extracted.xlsx
        Summary | Extracted (common normalised schema) | Original (that courier's own invoice columns, exactly as
        uploaded) | Failed rows (rows that could not be extracted, with reason and original values)
  * one combined workbook      ALL_COURIERS_combined.xlsx
        Summary | All extracted | <COURIER> original (one sheet per courier, never mixed) | Failed rows | Unrecognised
  * everything zipped          courier_extraction_<job>.zip
plus summary.json used by the results and history pages.

Duplicate protection (original files are never modified; their SHA-256 is re-checked after every run):
  * a file whose exact bytes were already extracted in an earlier successful job is not extracted again (the user is
    sent to that job) unless "extract again anyway" is ticked, which records the new job as a re-extraction;
  * the same file selected twice in one upload is processed once;
  * identical invoice lines found in two DIFFERENT files of one job are kept once: the repeats go to a
    "Duplicate rows" sheet. Identical lines inside ONE file are kept and flagged DUPLICATE_LINE_IN_FILE (possible
    double billing by the courier, which must stay visible).

Jobs live on disk under EXPORT_DIR/extractions/<job_id>/ (inputs/, out/, summary.json). Nothing is written to the
reconciliation tables.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
import shutil
import threading
import time
import uuid
import zipfile
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import xlsxwriter

from app.config import get_settings
from app.core.detect import CourierProfile, detect_row_courier, detect_sheet_courier, find_courier_column, with_generic_fallback
from app.core.normalize import CourierUnitConfig, NormalizedRow, normalize_sheet, parse_amount
from app.services.excel import TableSheet, clean_cell, find_header_row, normalise_header, read_sheets, to_table

log = logging.getLogger(__name__)
PROGRESS: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()
JOB_ID_RE = re.compile(r"^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$")
# generic header names accepted for rows split out of a mixed sheet (courier column present)
GENERIC_MAPPING: dict[str, list[str]] = {
    "awb": ["awb", "awb no", "awb number", "awb code", "waybill", "tracking id", "tracking number", "consignment no", "docket no"],
    "billed_weight": ["charged weight", "chargeable weight", "billed weight", "billable weight", "applied weight", "weight"],
    "billed_amount": ["total amount", "total", "amount", "net amount", "grand total", "billed amount"],
    "zone_raw": ["zone"], "pincode": ["pincode", "destination pincode", "pin"], "city": ["city", "destination city"], "state": ["state"],
    "order_ref": ["order id", "order no", "reference"], "gst_amount": ["gst", "tax"], "cod_fee": ["cod charges", "cod charge"],
    "fuel_amount": ["fuel surcharge", "fuel"], "rto_amount": ["rto charges", "rto"], "freight_amount": ["freight", "freight charges"],
}

# Common normalised schema (same columns for every courier; one courier per row, so nothing is mixed)
EXTRACTED_COLUMNS: list[tuple[str, str]] = [
    ("courier", "Courier"), ("source_file", "Source file"), ("source_sheet", "Sheet"), ("row_no", "Sheet row"),
    ("awb", "AWB"), ("order_ref", "Order ref"), ("invoice_no", "Invoice no"), ("invoice_date", "Invoice / pickup date"),
    ("service", "Service / plan"), ("leg", "Leg"),
    ("billed_weight", "Billed weight (kg)"), ("booked_weight", "Declared weight (kg)"), ("measured_weight", "Measured weight (kg)"),
    ("length", "Length (cm)"), ("width", "Width (cm)"), ("height", "Height (cm)"),
    ("zone_raw", "Zone (as invoiced)"), ("zone", "Zone (mapped)"),
    ("dest_pincode", "Destination pincode"), ("dest_city", "Destination city"), ("dest_state", "Destination state"), ("origin_pincode", "Origin pincode"), ("origin_city", "Origin city"),
    ("billed_amount", "Billed amount"), ("freight_amount", "Freight"), ("cod_fee", "COD charge"), ("rto_amount", "RTO charge"), ("fuel_amount", "Fuel / diesel surcharge"),
    ("gst_amount", "GST"), ("amount_ex_gst", "Amount ex GST"), ("other_charges", "Other mapped charges"), ("cod_collect", "COD / goods value"),
    ("is_cod", "COD shipment"), ("is_rto", "RTO"), ("is_credit", "Credit / negative line"), ("flags", "Flags"),
]
TEXT_FIELDS = {"awb", "order_ref", "invoice_no", "dest_pincode", "origin_pincode"}
TEXT_HEADER_HINTS = ("awb", "tracking", "waybill", "consignment", "doc no", "order", "pin", "zip", "ref", "invoice no", "invoice number", "gstin", "phone", "mobile", "account", "serial", "merchant id", "client code")
_NUMERIC = re.compile(r"^-?(?:0|[1-9]\d{0,9})(?:\.\d+)?$")  # at most 10 integer digits, no leading zero -> safe as a number


def set_progress(job_id: str, pct: int, msg: str, **extra: Any) -> None:
    with _lock:
        PROGRESS[job_id] = {"pct": max(0, min(100, int(pct))), "msg": msg, **extra}


def jobs_root() -> Path:
    p = Path(get_settings().export_dir) / "extractions"
    p.mkdir(parents=True, exist_ok=True)
    return p


def job_dir(job_id: str) -> Path:
    if not JOB_ID_RE.match(job_id):
        raise ValueError("invalid job id")
    return jobs_root() / job_id


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def extracted_file_index() -> dict[str, dict[str, str]]:
    """sha256 -> {"job_id", "file"} for every input of every successfully finished job (latest job wins)."""
    index: dict[str, dict[str, str]] = {}
    dirs = [d for d in jobs_root().iterdir() if d.is_dir() and JOB_ID_RE.match(d.name)]
    summaries = sorted(((d, load_summary(d.name) or {}) for d in dirs), key=lambda x: (x[1].get("created_ts") or 0, x[0].name))
    for d, s in summaries:
        if s.get("status") != "done":
            continue
        hashes = s.get("input_hashes")
        if hashes is None:  # jobs created before hashing was added: compute once and remember
            hashes = {f.name: sha256_file(f) for f in sorted((d / "inputs").iterdir())} if (d / "inputs").exists() else {}
            s["input_hashes"] = hashes
            (d / "summary.json").write_text(json.dumps(s, default=str, indent=1), encoding="utf-8")
        for name, digest in hashes.items():
            index[digest] = {"job_id": d.name, "file": name}
    return index


@dataclass
class NewJob:
    job_id: str | None  # None when every file had already been extracted
    already_extracted: list[dict[str, str]] = field(default_factory=list)  # {"file", "job_id", "previous_file"}
    same_upload_duplicates: list[str] = field(default_factory=list)  # names skipped because identical to another file in this upload
    reextraction_of: list[str] = field(default_factory=list)  # earlier job ids re-extracted on purpose (force)


def prepare_job(files: list[tuple[str, Path]], force: bool = False) -> NewJob:
    """Create a job from uploaded files = [(original name, temp path)], applying duplicate protection."""
    index = extracted_file_index()
    result = NewJob(job_id=None)
    keep: list[tuple[str, Path, str]] = []
    seen: dict[str, str] = {}
    for name, src in files:
        digest = sha256_file(src)
        if digest in seen:
            result.same_upload_duplicates.append(f"{name} (same as {seen[digest]})")
            continue
        seen[digest] = name
        prev = index.get(digest)
        if prev and not force:
            result.already_extracted.append({"file": name, "job_id": prev["job_id"], "previous_file": prev["file"]})
            continue
        if prev:
            result.reextraction_of.append(prev["job_id"])
        keep.append((name, src, digest))
    if not keep:
        return result
    job_id = f"{datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}"
    d = job_dir(job_id)
    (d / "inputs").mkdir(parents=True)
    (d / "out").mkdir()
    names, hashes = [], {}
    for name, src, digest in keep:
        dest = d / "inputs" / name
        i = 1
        while dest.exists():  # two different files with the same name
            dest = d / "inputs" / f"{Path(name).stem} ({i}){Path(name).suffix}"
            i += 1
        shutil.copyfile(src, dest)
        names.append(dest.name)
        hashes[dest.name] = digest
    summary = {"job_id": job_id, "status": "queued", "created": datetime.now().isoformat(timespec="seconds"), "created_ts": time.time(), "inputs": names, "input_hashes": hashes,
               "skipped_already_extracted": result.already_extracted, "skipped_same_upload": result.same_upload_duplicates,
               "reextraction_of": sorted(set(result.reextraction_of))}
    (d / "summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    set_progress(job_id, 0, "Queued")
    result.job_id = job_id
    return result


def new_job(files: list[tuple[str, Path]]) -> str:
    """Create a job without the cross-job duplicate check (kept for scripts); same-upload duplicates still skipped."""
    job = prepare_job(files, force=True)
    assert job.job_id is not None
    return job.job_id


def load_summary(job_id: str) -> dict[str, Any] | None:
    p = job_dir(job_id) / "summary.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def list_jobs(limit: int | None = 20, offset: int = 0, courier: str = "") -> list[dict[str, Any]]:
    out = []
    dirs = [d for d in jobs_root().iterdir() if d.is_dir() and JOB_ID_RE.match(d.name)]
    for d in dirs:
        s = load_summary(d.name)
        if not s or (courier and courier not in {c.get("code") for c in s.get("couriers", [])}):
            continue
        s["files_available"] = {p.name for p in (d / "out").iterdir()} if (d / "out").exists() else set()
        out.append(s)
    out.sort(key=lambda s: (s.get("created_ts") or 0, s["job_id"]), reverse=True)  # newest first, precise to sub-second
    return out[offset:] if limit is None else out[offset: offset + limit]


def count_jobs(courier: str = "") -> int:
    return len(list_jobs(limit=None, courier=courier))


# ----------------------------------------------------------------------------------------------
# extraction
# ----------------------------------------------------------------------------------------------


@dataclass
class CourierBucket:
    code: str
    name: str
    records: list[NormalizedRow] = field(default_factory=list)
    original_headers: list[str] = field(default_factory=list)  # this courier's own invoice headers, first-seen order
    original_rows: list[dict[str, Any]] = field(default_factory=list)  # {"_file","_sheet","_row", header: value}
    failed: list[dict[str, Any]] = field(default_factory=list)
    ignored: int = 0
    text_headers: set[str] = field(default_factory=set)
    sources: list[dict[str, Any]] = field(default_factory=list)  # per file+sheet stats
    control_original: float = 0.0  # sum of the invoice's own amount column (total lines only for multi-row invoices)
    duplicate_lines: list[dict[str, Any]] = field(default_factory=list)  # original lines repeated from another file
    duplicate_records: list[NormalizedRow] = field(default_factory=list)  # records repeated from another file
    in_file_duplicates: int = 0  # identical records inside one file (kept, flagged)


def _dedupe(b: CourierBucket) -> None:
    """Drop lines/records that repeat an identical line from ANOTHER file; flag repeats inside the same file."""
    first: dict[tuple, tuple[str, str, int]] = {}
    kept: list[dict[str, Any]] = []
    for o in b.original_rows:
        key = tuple(sorted((k, v) for k, v in o.items() if not k.startswith("_")))
        where = (o["_file"], o["_sheet"], o["_row"])
        if key in first and first[key][0] != o["_file"]:
            b.duplicate_lines.append({**o, "_dup_of": first[key]})
            continue
        first.setdefault(key, where)
        kept.append(o)
    b.original_rows = kept
    b.control_original = sum(o["_amount"] for o in kept if o.get("_amount") is not None)
    seen: dict[tuple, str] = {}
    recs: list[NormalizedRow] = []
    for r in b.records:
        key = (r.leg, tuple(sorted((k, str(v)) for k, v in r.raw.items())))
        if key in seen and seen[key] != r.source_file:
            b.duplicate_records.append(r)
            continue
        if key in seen:
            r.flags.append("DUPLICATE_LINE_IN_FILE")
            b.in_file_duplicates += 1
        seen.setdefault(key, r.source_file)
        recs.append(r)
    b.records = recs


def _add_headers(bucket: CourierBucket, table: TableSheet, colmap: dict[str, str]) -> dict[str, str]:
    """normalised column -> unique original header label within this courier."""
    label_for: dict[str, str] = {}
    for col in table.columns:
        label = table.original_columns.get(col) or col
        if label not in bucket.original_headers:
            bucket.original_headers.append(label)
        label_for[col] = label
        n = normalise_header(label)
        if col in {colmap.get(f) for f in ("awb", "order_ref", "invoice_no", "pincode", "origin_pincode", "invoice_date")} or any(h in n for h in TEXT_HEADER_HINTS):
            bucket.text_headers.add(label)
    return label_for


def _profiles_from_db() -> list[CourierProfile]:
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Courier

    with SessionLocal() as db:
        return [CourierProfile.from_model(c) for c in db.scalars(select(Courier).where(Courier.is_active))]


def run_extraction(job_id: str, profiles: list[CourierProfile] | None = None) -> dict[str, Any]:
    d = job_dir(job_id)
    summary = load_summary(job_id) or {"job_id": job_id}
    try:
        profiles = profiles if profiles is not None else _profiles_from_db()
        by_code = {p.code: p for p in profiles}
        vocab: set[str] = set()
        for p in profiles:
            vocab |= p.header_vocabulary()
        buckets: dict[str, CourierBucket] = {}
        file_rows: list[dict[str, Any]] = []  # summary table: one line per file x sheet x courier
        unrecognised: list[dict[str, Any]] = []
        # process in upload order, so when two files repeat the same line the first-uploaded copy is the one kept
        order = {name: i for i, name in enumerate(summary.get("inputs") or [])}
        inputs = sorted((d / "inputs").iterdir(), key=lambda p: (order.get(p.name, len(order)), p.name))
        for i, f in enumerate(inputs):
            set_progress(job_id, 5 + int(70 * i / max(len(inputs), 1)), f"Reading {f.name}")
            try:
                sheets = read_sheets(f, f.name)
            except Exception as e:
                file_rows.append({"file": f.name, "sheet": "", "courier": None, "courier_name": "—", "status": "failed", "rows_in_sheet": 0, "records": 0, "source_lines": 0,
                                  "failed": 0, "ignored": 0, "note": f"could not read file: {type(e).__name__}: {e}"})
                continue
            if not sheets:
                file_rows.append({"file": f.name, "sheet": "", "courier": None, "courier_name": "—", "status": "failed", "rows_in_sheet": 0, "records": 0, "source_lines": 0, "failed": 0, "ignored": 0, "note": "file has no data"})
            for raw in sheets:
                hdr = find_header_row(raw.frame, vocab)
                if hdr is None:
                    unrecognised.append({"file": f.name, "sheet": raw.sheet_name, "rows": raw.n_rows, "reason": "no invoice header row found"})
                    file_rows.append({"file": f.name, "sheet": raw.sheet_name, "courier": None, "courier_name": "—", "status": "not recognised", "rows_in_sheet": raw.n_rows, "records": 0,
                                      "source_lines": 0, "failed": raw.n_rows, "ignored": 0, "note": "no invoice header row found"})
                    continue
                table = to_table(raw, hdr)
                det = detect_sheet_courier(profiles, table.columns, f.name, table.preamble_text)
                groups: list[tuple[CourierProfile, TableSheet, str]] = []
                if det is not None and det.strong:
                    groups = [(by_code[det.code], table, "; ".join(det.reasons))]
                else:
                    ccol = find_courier_column(table.columns, profiles)
                    if ccol:  # mixed sheet with an explicit courier column: split rows, never mix
                        codes = table.frame[ccol].map(lambda v: detect_row_courier(v, profiles))
                        for code in codes.dropna().unique():
                            sub = TableSheet(**{**table.__dict__})
                            sub.frame = table.frame[codes == code].reset_index(drop=True)
                            groups.append((with_generic_fallback(by_code[code], GENERIC_MAPPING), sub, f"courier column '{table.original_columns.get(ccol, ccol)}'"))
                        n_unknown = int(codes.isna().sum())
                        if n_unknown:
                            unrecognised.append({"file": f.name, "sheet": raw.sheet_name, "rows": n_unknown, "reason": f"courier column value not recognised ({n_unknown} rows)"})
                    elif det is not None:
                        groups = [(by_code[det.code], table, "weak match: " + "; ".join(det.reasons))]
                if not groups:
                    unrecognised.append({"file": f.name, "sheet": raw.sheet_name, "rows": len(table.frame), "reason": "courier not detected", "headers": [table.original_columns.get(c, c) for c in table.columns][:25]})
                    file_rows.append({"file": f.name, "sheet": raw.sheet_name, "courier": None, "courier_name": "—", "status": "not recognised", "rows_in_sheet": len(table.frame), "records": 0,
                                      "source_lines": 0, "failed": len(table.frame), "ignored": 0, "note": "courier not detected"})
                    continue
                for prof, tbl, how in groups:
                    rep = normalize_sheet(tbl, prof)
                    if rep.unmapped_required:
                        reason = f"required column(s) not found: {', '.join(rep.unmapped_required)}"
                        for rec in tbl.frame.to_dict("records"):
                            rep.skipped_records.append({"row_no": int(rec["__raw_row__"]) + 1, "reason": reason, "kind": "failed",
                                                        "raw": {tbl.original_columns.get(k) or k: clean_cell(v) for k, v in rec.items() if k != "__raw_row__" and clean_cell(v) is not None}})
                    b = buckets.setdefault(prof.code, CourierBucket(prof.code, prof.name))
                    label_for = _add_headers(b, tbl, rep.column_map)
                    cfg = CourierUnitConfig.model_validate(prof.unit_config or {})
                    used = set(rep.used_row_nos)
                    amount_col = rep.column_map.get("billed_amount")
                    total_rule = cfg.multi_row.total_row if cfg.multi_row else None
                    total_col = rep.column_map.get(total_rule.field) if total_rule else None
                    for rec in tbl.frame.to_dict("records"):
                        row_no = int(rec["__raw_row__"]) + 1
                        if row_no not in used:
                            continue
                        orow = {"_file": f.name, "_sheet": raw.sheet_name, "_row": row_no}
                        for col, v in rec.items():
                            if col != "__raw_row__":
                                orow[label_for[col]] = clean_cell(v)
                        counts_for_control = amount_col and (total_rule is None or (str(clean_cell(rec.get(total_col)) or "").lower() == total_rule.equals.lower()))
                        orow["_amount"] = (parse_amount(rec.get(amount_col)) or 0.0) if counts_for_control else None
                        b.original_rows.append(orow)
                    for sk in rep.skipped_records:
                        if sk["kind"] == "ignored":
                            b.ignored += 1
                        else:
                            b.failed.append({"file": f.name, "sheet": raw.sheet_name, **sk})
                    b.records.extend(rep.rows)
                    n_failed = sum(1 for s in rep.skipped_records if s["kind"] == "failed")
                    n_ignored = len(rep.skipped_records) - n_failed
                    warn = "; ".join(rep.warnings[:3])
                    b.sources.append({"file": f.name, "sheet": raw.sheet_name, "records": len(rep.rows), "source_lines": len(used), "failed": n_failed, "ignored": n_ignored,
                                      "invoice_no": rep.invoice_no, "period": rep.period, "detected_by": how})
                    file_rows.append({"file": f.name, "sheet": raw.sheet_name, "courier": prof.code, "courier_name": prof.name, "status": "ok" if not rep.unmapped_required and not n_failed else ("partial" if rep.rows else "failed"),
                                      "rows_in_sheet": len(tbl.frame), "records": len(rep.rows), "source_lines": len(used), "failed": n_failed, "ignored": n_ignored,
                                      "note": warn or (f"invoice {rep.invoice_no}" if rep.invoice_no else ""), "detected_by": how,
                                      "header_row": hdr + 1, "columns_mapped": len(rep.column_map), "columns_in_sheet": len(tbl.columns)})

        set_progress(job_id, 78, "Checking for duplicate lines across files")
        for b in buckets.values():
            _dedupe(b)
        dup_by_source: dict[tuple[str, str, str], int] = defaultdict(int)
        for b in buckets.values():
            for r in b.duplicate_records:
                dup_by_source[(b.code, r.source_file, r.source_sheet)] += 1
        for fr in file_rows:
            fr["duplicates"] = dup_by_source.get((fr.get("courier"), fr["file"], fr["sheet"]), 0)
            fr["successful"] = fr["records"] - fr["duplicates"]
        set_progress(job_id, 80, "Writing courier-wise Excel files")
        out = d / "out"
        couriers_summary = []
        for code in sorted(buckets):
            b = buckets[code]
            fname = f"{code}_extracted.xlsx"
            _write_courier_workbook(out / fname, b)
            couriers_summary.append(_courier_stats(b, fname))
        set_progress(job_id, 92, "Writing combined workbook")
        combined = "ALL_COURIERS_combined.xlsx"
        _write_combined_workbook(out / combined, buckets, file_rows, unrecognised, couriers_summary)
        set_progress(job_id, 97, "Zipping")
        zip_name = f"courier_extraction_{job_id}.zip"
        with zipfile.ZipFile(out / zip_name, "w", zipfile.ZIP_DEFLATED) as z:
            for p in sorted(out.iterdir()):
                if p.suffix == ".xlsx":
                    z.write(p, p.name)
        changed = [name for name, digest in (summary.get("input_hashes") or {}).items() if (d / "inputs" / name).exists() and sha256_file(d / "inputs" / name) != digest]
        summary.update({
            "inputs_unchanged": not changed, "inputs_changed": changed,
            "status": "done", "finished": datetime.now().isoformat(timespec="seconds"), "files": file_rows, "couriers": couriers_summary, "unrecognised": unrecognised,
            "combined_file": combined, "zip_file": zip_name,
            "totals": {
                "files": len(inputs), "sheets": len(file_rows), "couriers": len(buckets),
                "records": sum(c["records"] for c in couriers_summary), "source_lines": sum(c["source_lines"] for c in couriers_summary),
                "failed": sum(c["failed"] for c in couriers_summary) + sum(u["rows"] for u in unrecognised), "ignored": sum(c["ignored"] for c in couriers_summary),
                "billed": round(sum(c["billed_total"] for c in couriers_summary), 2),
                "successful": sum(c["records"] for c in couriers_summary),
                "duplicates_removed": sum(c["duplicates_removed"] for c in couriers_summary),
                "in_file_duplicates": sum(c["in_file_duplicates"] for c in couriers_summary),
            },
        })
        set_progress(job_id, 100, "Done", done=True)
    except Exception as e:  # pragma: no cover - defensive
        log.exception("extraction %s failed", job_id)
        summary.update({"status": "failed", "error": f"{type(e).__name__}: {e}"})
        set_progress(job_id, 100, f"Failed: {type(e).__name__}: {e}", done=True, error=True)
    (d / "summary.json").write_text(json.dumps(summary, default=str, indent=1), encoding="utf-8")
    return summary


def _courier_stats(b: CourierBucket, fname: str) -> dict[str, Any]:
    billed = round(sum(r.billed_amount for r in b.records), 2)
    awbs = {r.awb for r in b.records}
    return {
        "code": b.code, "name": b.name, "file": fname, "source_files": sorted({s["file"] for s in b.sources}),
        "records": len(b.records), "source_lines": len(b.original_rows), "failed": len(b.failed), "ignored": b.ignored,
        "unique_awbs": len(awbs), "duplicate_awb_lines": len(b.records) - len(awbs),  # same AWB on several lines (e.g. RTO leg); not an error
        "billed_total": billed, "control_original_total": round(b.control_original, 2), "control_ok": abs(billed - b.control_original) < 0.05,
        "credit_lines": sum(r.is_credit for r in b.records), "cod": sum(r.is_cod for r in b.records), "rto": sum(r.leg == "rto" for r in b.records), "reverse": sum(r.leg == "reverse" for r in b.records),
        "gst_total": round(sum(r.gst_amount or 0 for r in b.records), 2), "fuel_total": round(sum(r.fuel_amount or 0 for r in b.records), 2),
        "cod_fee_total": round(sum(r.cod_fee or 0 for r in b.records), 2), "freight_total": round(sum(r.freight_amount or 0 for r in b.records), 2),
        "rto_total": round(sum(r.rto_amount or 0 for r in b.records), 2),
        "manual_review": sum("MANUAL_REVIEW" in r.flags for r in b.records),
        "duplicates_removed": len(b.duplicate_records), "duplicate_lines_removed": len(b.duplicate_lines), "in_file_duplicates": b.in_file_duplicates, "original_columns": len(b.original_headers), "invoice_nos": sorted({s["invoice_no"] for s in b.sources if s.get("invoice_no")}),
    }


# ----------------------------------------------------------------------------------------------
# writers
# ----------------------------------------------------------------------------------------------


def _extracted_values(r: NormalizedRow) -> list[Any]:
    vals = []
    for attr, _ in EXTRACTED_COLUMNS:
        if attr in ("length", "width", "height"):
            v = r.dims_cm[("length", "width", "height").index(attr)] if r.dims_cm else None
        elif attr == "flags":
            v = ", ".join(r.flags)
        elif attr == "other_charges":
            v = ", ".join(f"{k}={v:g}" for k, v in sorted(r.extra_amounts.items())) or None
        elif attr == "invoice_date":
            v = r.invoice_date
        else:
            v = getattr(r, attr, None)
        vals.append(v)
    return vals


def _original_value(header: str, v: Any, text_headers: set[str]) -> Any:
    """Original cell exactly as uploaded. Plain numbers (no leading zero, <= 10 integer digits) are written as numbers
    with the identical value so they can be summed; IDs (AWB, order, pincode, invoice no...) always stay text."""
    if v is None or header in text_headers:
        return v
    s = str(v)
    return float(s) if _NUMERIC.match(s) else s


class _Book:
    def __init__(self, path: Path) -> None:
        self.wb = xlsxwriter.Workbook(str(path), {"constant_memory": True, "strings_to_formulas": False, "strings_to_urls": False, "strings_to_numbers": False})
        self.bold = self.wb.add_format({"bold": True, "bg_color": "#F1F5F9", "border": 1})
        self.title = self.wb.add_format({"bold": True, "font_size": 13})
        self.warn = self.wb.add_format({"font_color": "#9A3412"})
        self.ok = self.wb.add_format({"font_color": "#166534", "bold": True})
        self.bad = self.wb.add_format({"font_color": "#991B1B", "bold": True})
        self.money = self.wb.add_format({"num_format": "#,##0.00"})

    def table(self, name: str, headers: list[str], rows, widths: list[int] | None = None) -> None:
        ws = self.wb.add_worksheet(name[:31])
        ws.write_row(0, 0, headers, self.bold)
        ws.freeze_panes(1, 0)
        for i, h in enumerate(headers):
            ws.set_column(i, i, (widths[i] if widths else max(10, min(len(str(h)) + 4, 32))))
        n = 0
        for n, vals in enumerate(rows, start=1):
            ws.write_row(n, 0, vals)
        if n:
            ws.autofilter(0, 0, n, len(headers) - 1)

    def close(self) -> None:
        self.wb.close()


def _write_summary_sheet(book: _Book, title: str, couriers: list[dict[str, Any]], file_rows: list[dict[str, Any]] | None = None) -> None:
    ws = book.wb.add_worksheet("Summary")
    ws.write(0, 0, title, book.title)
    ws.write(1, 0, f"Generated {datetime.now():%d %b %Y %H:%M}. Extraction only: no reconciliation, no disputes, no emails.")
    hdr = ["Courier", "Source files", "Records", "Source lines", "Failed rows", "Ignored (totals/blank)", "Unique AWBs", "Billed total", "Invoice control total", "Control check",
           "Freight", "GST", "Fuel", "COD charges", "RTO charges", "Credit lines", "COD shipments", "RTO legs", "Reverse legs", "Manual review",
           "Duplicates removed (other file)", "Duplicate lines in same file (kept)"]
    ws.write_row(3, 0, hdr, book.bold)
    for i, c in enumerate(couriers, start=4):
        ws.write_row(i, 0, [c["name"], ", ".join(c["source_files"]), c["records"], c["source_lines"], c["failed"], c["ignored"], c["unique_awbs"], c["billed_total"], c["control_original_total"]])
        ws.write(i, 9, "OK" if c["control_ok"] else "MISMATCH", book.ok if c["control_ok"] else book.bad)
        ws.write_row(i, 10, [c["freight_total"], c["gst_total"], c["fuel_total"], c["cod_fee_total"], c["rto_total"], c["credit_lines"], c["cod"], c["rto"], c["reverse"], c["manual_review"],
                             c["duplicates_removed"], c["in_file_duplicates"]])
    ws.set_column(0, 0, 24)
    ws.set_column(1, 1, 30)
    ws.set_column(2, 21, 13)
    row = 5 + len(couriers)
    ws.write(row, 0, "Control check: billed total of extracted records = sum of the invoice's own amount column (Amazon: 'Total' lines only).", book.warn)
    if file_rows:
        row += 2
        ws.write(row, 0, "Per file / sheet", book.title)
        fh = ["File", "Sheet", "Courier", "Status", "Rows in sheet", "Records extracted", "Source lines used", "Failed", "Ignored", "Header row", "Detected by", "Note"]
        ws.write_row(row + 1, 0, fh, book.bold)
        for j, fr in enumerate(file_rows, start=row + 2):
            ws.write_row(j, 0, [fr["file"], fr["sheet"], fr["courier_name"], fr["status"], fr["rows_in_sheet"], fr["records"], fr["source_lines"], fr["failed"], fr["ignored"], fr.get("header_row"), fr.get("detected_by", ""), fr.get("note", "")])


def _write_courier_workbook(path: Path, b: CourierBucket) -> None:
    book = _Book(path)
    stats = _courier_stats(b, path.name)
    _write_summary_sheet(book, f"{b.name} — extracted invoice data", [stats], [{"file": s["file"], "sheet": s["sheet"], "courier_name": b.name, "status": "ok" if not s["failed"] else "partial",
                                                                              "rows_in_sheet": s["source_lines"] + s["failed"] + s["ignored"], "records": s["records"], "source_lines": s["source_lines"],
                                                                              "failed": s["failed"], "ignored": s["ignored"], "detected_by": s["detected_by"], "note": f"invoice {s['invoice_no']}" if s.get("invoice_no") else ""} for s in b.sources])
    book.table("Extracted", [label for _, label in EXTRACTED_COLUMNS], (_extracted_values(r) for r in b.records))
    oh = ["Source file", "Sheet", "Sheet row", *b.original_headers]
    book.table("Original", oh, ([o["_file"], o["_sheet"], o["_row"], *[_original_value(h, o.get(h), b.text_headers) for h in b.original_headers]] for o in b.original_rows))
    fh = ["Source file", "Sheet", "Sheet row", "Reason", *b.original_headers]
    book.table("Failed rows", fh, ([x["file"], x["sheet"], x["row_no"], x["reason"], *[x["raw"].get(h) for h in b.original_headers]] for x in b.failed))
    dh = ["Source file", "Sheet", "Sheet row", "Duplicate of (file / sheet / row)", *b.original_headers]
    book.table("Duplicate rows", dh, ([o["_file"], o["_sheet"], o["_row"], " / ".join(map(str, o["_dup_of"])), *[_original_value(h, o.get(h), b.text_headers) for h in b.original_headers]]
                                      for o in b.duplicate_lines))
    book.close()


def _write_combined_workbook(path: Path, buckets: dict[str, CourierBucket], file_rows: list[dict[str, Any]], unrecognised: list[dict[str, Any]], couriers_summary: list[dict[str, Any]]) -> None:
    book = _Book(path)
    _write_summary_sheet(book, "All couriers — combined extraction", couriers_summary, file_rows)
    book.table("All extracted", [label for _, label in EXTRACTED_COLUMNS], (_extracted_values(r) for code in sorted(buckets) for r in buckets[code].records))
    for code in sorted(buckets):  # each courier's original columns on its own sheet: never mixed
        b = buckets[code]
        book.table(f"{code} original", ["Source file", "Sheet", "Sheet row", *b.original_headers],
                   ([o["_file"], o["_sheet"], o["_row"], *[_original_value(h, o.get(h), b.text_headers) for h in b.original_headers]] for o in b.original_rows))
    book.table("Failed rows", ["Courier", "Source file", "Sheet", "Sheet row", "Reason", "Original values"],
               ([code, x["file"], x["sheet"], x["row_no"], x["reason"], json.dumps(x["raw"], ensure_ascii=False)] for code in sorted(buckets) for x in buckets[code].failed))
    book.table("Duplicate rows", ["Courier", "Source file", "Sheet", "Sheet row", "Duplicate of (file / sheet / row)", "Original values"],
               ([code, o["_file"], o["_sheet"], o["_row"], " / ".join(map(str, o["_dup_of"])), json.dumps({k: v for k, v in o.items() if not k.startswith("_")}, ensure_ascii=False)]
                for code in sorted(buckets) for o in buckets[code].duplicate_lines))
    book.table("Unrecognised", ["Source file", "Sheet", "Rows", "Reason", "Headers seen"], ([u["file"], u["sheet"], u["rows"], u["reason"], ", ".join(u.get("headers", []))] for u in unrecognised))
    book.close()
