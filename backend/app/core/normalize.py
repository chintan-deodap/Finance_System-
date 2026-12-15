"""Normalise one courier's invoice sheet into the common row schema.

Input : a TableSheet (header detected, string cells) + the courier's CourierProfile (column mapping, unit config).
Output: list[NormalizedRow] with weights in kg, amounts in INR, zone labels mapped, leg/COD/credit flags set,
        plus a report of skipped rows and the column map actually used (stored in the upload log for audit).
"""
from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.detect import CourierProfile, header_present
from app.core.weight import classify_weight
from app.core.zones import clean_pincode, normalise_zone_code, zone_for_location
from app.services.excel import TableSheet, clean_cell, normalise_header

# Canonical fields a column mapping may provide. Anything else in the mapping is kept as an extra field
# (available to leg_rules / multi_row / derived) and copied into `raw`.
CANONICAL_FIELDS = (
    "awb", "order_ref", "invoice_no", "invoice_date", "service", "status", "leg", "payment_mode",
    "billed_weight", "booked_weight", "measured_weight", "length", "width", "height",
    "zone_raw", "pincode", "city", "state", "origin_pincode", "origin_city",
    "billed_amount", "freight_amount", "cod_fee", "rto_amount", "fuel_amount", "gst_amount", "amount_ex_gst", "cod_collect",
    "courier",
)
AMOUNT_FIELDS = ("billed_amount", "freight_amount", "cod_fee", "rto_amount", "fuel_amount", "gst_amount", "amount_ex_gst", "cod_collect")
WEIGHT_FIELDS = ("billed_weight", "booked_weight", "measured_weight")


# ----------------------------------------------------------------------------------------------
# unit_config schema
# ----------------------------------------------------------------------------------------------


class LegRule(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    field: str
    equals: str | None = None
    in_: list[str] | None = Field(default=None, alias="in")
    not_in: list[str] | None = None
    contains: str | None = None
    leg: Literal["forward", "rto", "reverse"]

    def matches(self, values: dict[str, Any]) -> bool:
        v = values.get(self.field)
        s = str(v).strip().lower() if v is not None else ""
        if self.equals is not None:
            return s == self.equals.lower()
        if self.in_ is not None:
            return s in {x.lower() for x in self.in_}
        if self.not_in is not None:
            return bool(s) and s not in {x.lower() for x in self.not_in}
        if self.contains is not None:
            return self.contains.lower() in s
        return False


class CodRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    field: str = "payment_mode"
    values: list[str] = Field(default_factory=lambda: ["cod"])


class ZoneRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prefixes: list[str]
    zone: str


class RowMatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    field: str
    equals: str


class ComponentRule(RowMatch):
    value_field: str = "billed_amount"


class MultiRow(BaseModel):
    """Several charge lines per AWB (Amazon). The total row supplies the amount; components are summed."""

    model_config = ConfigDict(extra="forbid")
    total_row: RowMatch | None = None
    components: dict[str, ComponentRule] = Field(default_factory=dict)
    drop_rows: RowMatch | None = None  # optional: ignore rows matching this (e.g. zero-value info lines)


class DerivedSum(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sum: list[str]


class CourierUnitConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    weight_unit: Literal["kg", "g", "auto"] = "auto"
    amount_includes_gst: bool = True
    compare_basis: Literal["total", "ex_gst", "freight"] = "total"
    zone_map: dict[str, str] = Field(default_factory=dict)
    zone_rules: list[ZoneRule] = Field(default_factory=list)
    leg_rules: list[LegRule] = Field(default_factory=list)
    cod_rules: CodRule | None = None
    multi_row: MultiRow | None = None
    derived: dict[str, DerivedSum] = Field(default_factory=dict)
    # Billed surcharges the rate card does not model (e.g. Delhivery's per-row diesel + peak surcharges that vary by
    # row). Their billed values are added to the expected amount as an audited pass-through instead of being disputed.
    passthrough_fields: list[str] = Field(default_factory=list)
    awb_regex: str = r"^[A-Za-z0-9][A-Za-z0-9\-_/]{4,}$"
    invoice_meta_keys: list[str] = Field(default_factory=lambda: ["invoice number", "invoice no", "invoice"])
    period_meta_keys: list[str] = Field(default_factory=lambda: ["service period", "period", "billing period"])


# ----------------------------------------------------------------------------------------------
# Output schema
# ----------------------------------------------------------------------------------------------


@dataclass
class NormalizedRow:
    courier: str
    awb: str
    source_file: str
    source_sheet: str
    row_no: int  # 1-based row in the original sheet
    service: str | None = None
    leg: str = "forward"  # forward | rto | reverse
    order_ref: str | None = None
    invoice_no: str | None = None
    invoice_date: str | None = None
    booked_weight: float | None = None  # kg, as declared on the invoice (if any)
    billed_weight: float | None = None  # kg, what the courier charged for
    measured_weight: float | None = None  # kg, courier's measured actual (Ekart BILLEABLE_WEIGHT)
    dims_cm: tuple[float, float, float] | None = None
    zone_raw: str | None = None
    zone: str | None = None  # rate-card label after zone_map (LOCAL/.../custom)
    dest_pincode: str | None = None
    dest_city: str | None = None
    dest_state: str | None = None
    origin_pincode: str | None = None  # pickup location; for reverse legs this is the customer and drives the zone
    origin_city: str | None = None
    billed_amount: float = 0.0
    freight_amount: float | None = None
    cod_fee: float | None = None
    rto_amount: float | None = None
    fuel_amount: float | None = None
    gst_amount: float | None = None
    amount_ex_gst: float | None = None
    cod_collect: float | None = None
    extra_amounts: dict[str, float] = field(default_factory=dict)  # mapped non-canonical numeric fields (e.g. peak_amount)
    is_cod: bool = False
    is_rto: bool = False
    is_credit: bool = False
    flags: list[str] = field(default_factory=list)
    raw: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class NormalizeReport:
    courier: str
    file_name: str
    sheet_name: str
    rows: list[NormalizedRow]
    column_map: dict[str, str]  # canonical field -> normalised header used
    unmapped_required: list[str]
    skipped_rows: int = 0
    skipped_examples: list[str] = field(default_factory=list)
    # every row that produced no record: {"row_no", "reason", "kind": "failed"|"ignored", "raw": {original header: value}}
    # 'ignored' = not a data row (blank / totals / notes: no AWB and no amount or weight); 'failed' = looked like data
    skipped_records: list[dict[str, Any]] = field(default_factory=list)
    used_row_nos: list[int] = field(default_factory=list)  # 1-based sheet rows that fed a record (all charge lines for multi-row)
    warnings: list[str] = field(default_factory=list)
    invoice_no: str | None = None
    period: str | None = None


# ----------------------------------------------------------------------------------------------
# Parsing helpers
# ----------------------------------------------------------------------------------------------

_NUM = re.compile(r"-?(?:\d+(?:\.\d*)?|\.\d+)")  # 12, 12.5, 12., .64, -3.2


def parse_amount(value: Any) -> float | None:
    s = clean_cell(value)
    if s is None:
        return None
    neg = s.startswith("(") and s.endswith(")")
    s = s.replace("₹", "").replace("Rs.", "").replace("Rs", "").replace("INR", "").replace(",", "").strip("() ")
    m = _NUM.search(s)
    if not m:
        return None
    v = float(m.group(0))
    return -v if neg else v


def parse_weight(value: Any, unit: str = "auto") -> tuple[float | None, bool]:
    """Returns (kg, converted_from_grams). Handles '0.105 Kg', '550 g', '1,092.4', 1.5.
    With unit='auto' only CERTAIN grams values (>= 1000) are converted; 30..999 is kept as kg and left to
    parse_weight_classified() callers to flag MANUAL_REVIEW."""
    kg, converted, _ = parse_weight_classified(value, unit)
    return kg, converted


def parse_weight_classified(value: Any, unit: str = "auto") -> tuple[float | None, bool, str]:
    """(kg, converted_from_grams, classification 'kg'|'grams'|'ambiguous')."""
    s = clean_cell(value)
    if s is None:
        return None, False, "kg"
    s = s.replace(",", "")
    m = _NUM.search(s)
    if not m:
        return None, False, "kg"
    v = float(m.group(0))
    tail = s[m.end() :].strip().lower()
    if tail.startswith("kg"):
        return v, False, "kg"
    if tail.startswith("g") or tail.startswith("gm") or tail.startswith("gram"):
        return round(v / 1000.0, 6), True, "grams"
    if unit == "g":
        return round(v / 1000.0, 6), True, "grams"
    if unit == "kg":
        return v, False, "kg"
    kind = classify_weight(v, None)
    if kind == "grams":
        return round(v / 1000.0, 6), True, "grams"
    return v, False, kind


def map_zone_label(raw: Any, zone_map: dict[str, str]) -> str | None:
    """Courier zone code -> rate-card label. zone_map first, then the default synonym table, else the raw label."""
    s = clean_cell(raw)
    if s is None:
        return None
    key = s.strip().lower()
    for k, v in zone_map.items():
        if k.strip().lower() == key:
            return v.strip().upper()
    z = normalise_zone_code(s)
    if z is not None:
        return z.value
    return s.strip().upper()


def resolve_columns(headers: list[str], mapping: dict[str, list[str]]) -> dict[str, str]:
    """canonical field -> header. Exact synonym matches first (in synonym priority order), then tolerant.
    A header claimed exactly by one field is not re-claimed tolerantly by another."""
    hs = list(headers)
    out: dict[str, str] = {}
    claimed: set[str] = set()
    for fld, syns in mapping.items():
        for syn in syns:
            n = normalise_header(syn)
            if n in hs and n not in claimed:
                out[fld] = n
                claimed.add(n)
                break
    for fld, syns in mapping.items():
        if fld in out:
            continue
        for syn in syns:
            h = header_present([h for h in hs if h not in claimed], syn)
            if h:
                out[fld] = h
                claimed.add(h)
                break
    return out


# ----------------------------------------------------------------------------------------------
# Main entry
# ----------------------------------------------------------------------------------------------


def normalize_sheet(table: TableSheet, profile: CourierProfile, *, max_skip_examples: int = 5) -> NormalizeReport:
    cfg = CourierUnitConfig.model_validate(profile.unit_config or {})
    colmap = resolve_columns(table.columns, profile.column_mapping)
    required = ["awb", "billed_amount"]
    missing = [f for f in required if f not in colmap]
    report = NormalizeReport(courier=profile.code, file_name=table.file_name, sheet_name=table.sheet_name, rows=[], column_map=colmap, unmapped_required=missing)
    if "billed_weight" not in colmap:
        report.warnings.append("no billed_weight column: weight disputes impossible for this sheet")
    if missing:
        report.warnings.append(f"required columns missing: {missing}")
        return report

    report.invoice_no = _meta(table.preamble_pairs, cfg.invoice_meta_keys)
    report.period = _meta(table.preamble_pairs, cfg.period_meta_keys)
    awb_re = re.compile(cfg.awb_regex)

    # 1) Extract per-row field dicts (string values) + raw dicts
    records: list[tuple[int, dict[str, Any], dict[str, Any]]] = []
    for rec in table.frame.to_dict("records"):
        raw_row_idx = int(rec.pop("__raw_row__"))
        raw = {table.original_columns.get(k, k): clean_cell(v) for k, v in rec.items() if clean_cell(v) is not None}
        vals = {fld: clean_cell(rec.get(col)) for fld, col in colmap.items()}
        awb = _clean_awb(vals.get("awb"))
        if not awb or not awb_re.match(awb) or not any(ch.isdigit() for ch in awb):
            report.skipped_rows += 1
            if len(report.skipped_examples) < max_skip_examples:
                report.skipped_examples.append(f"row {raw_row_idx + 1}: awb={vals.get('awb')!r}")
            has_data = any(vals.get(f) for f in ("billed_amount", "billed_weight", "freight_amount"))
            kind = "failed" if (awb or has_data) else "ignored"
            reason = (f"AWB {awb!r} does not match the expected format" if awb else "AWB missing") if kind == "failed" else "not a data row (blank, totals or notes)"
            report.skipped_records.append({"row_no": raw_row_idx + 1, "reason": reason, "kind": kind, "raw": raw})
            continue
        vals["awb"] = awb
        report.used_row_nos.append(raw_row_idx + 1)
        records.append((raw_row_idx + 1, vals, raw))

    # 2) Collapse multi-line invoices (Amazon) into one record per AWB
    if cfg.multi_row is not None:
        records = _collapse_multi_row(records, cfg.multi_row, report)

    # 3) Build NormalizedRows
    for row_no, vals, raw in records:
        report.rows.append(_build_row(row_no, vals, raw, table, profile, cfg, report))
    return report


def _meta(pairs: dict[str, str], keys: list[str]) -> str | None:
    for k in keys:
        nk = normalise_header(k)
        for pk, pv in pairs.items():
            if pk == nk or pk.startswith(nk):
                return pv
    return None


def _clean_awb(value: Any) -> str | None:
    s = clean_cell(value)
    if s is None:
        return None
    s = s.strip().strip("'\"").strip()
    if re.fullmatch(r"\d+\.\d+[eE]\+\d+", s):  # scientific notation leaked from Excel
        s = str(int(float(s)))
    return s or None


def _collapse_multi_row(records, mr: MultiRow, report: NormalizeReport):
    groups: dict[str, list[tuple[int, dict[str, Any], dict[str, Any]]]] = defaultdict(list)
    for r in records:
        groups[r[1]["awb"]].append(r)
    out = []
    for awb, rows in groups.items():
        rows = [r for r in rows if not (mr.drop_rows and _row_matches(r[1], mr.drop_rows))]
        if not rows:
            continue
        total = next((r for r in rows if mr.total_row and _row_matches(r[1], mr.total_row)), None)
        base = total or rows[0]
        row_no, vals, raw = base[0], dict(base[1]), dict(base[2])
        if mr.total_row and total is None:
            # no explicit total: sum billed_amount over all lines
            vals["billed_amount"] = str(sum((parse_amount(r[1].get("billed_amount")) or 0.0) for r in rows))
            report.warnings.append(f"{awb}: no total row, summed {len(rows)} lines") if len(report.warnings) < 20 else None
        for fld, rule in mr.components.items():
            comp = sum((parse_amount(r[1].get(rule.value_field)) or 0.0) for r in rows if _row_matches(r[1], rule))
            vals[fld] = str(comp)
        # carry non-empty attributes from any line (e.g. dims on the base-charge line)
        for r in rows:
            for k, v in r[1].items():
                if vals.get(k) is None and v is not None:
                    vals[k] = v
        raw["_lines"] = len(rows)
        out.append((row_no, vals, raw))
    return out


def _row_matches(vals: dict[str, Any], m: RowMatch) -> bool:
    v = vals.get(m.field)
    return v is not None and str(v).strip().lower() == m.equals.strip().lower()


def _build_row(row_no: int, vals: dict[str, Any], raw: dict[str, Any], table: TableSheet, profile: CourierProfile, cfg: CourierUnitConfig, report: NormalizeReport) -> NormalizedRow:
    flags: list[str] = []
    # derived sums (e.g. gst = cgst + sgst + igst)
    for fld, rule in cfg.derived.items():
        parts = [parse_amount(vals.get(f)) for f in rule.sum]
        if any(p is not None for p in parts):
            vals[fld] = str(sum(p or 0.0 for p in parts))

    amounts = {f: parse_amount(vals.get(f)) for f in AMOUNT_FIELDS}
    billed_amount = amounts["billed_amount"] if amounts["billed_amount"] is not None else 0.0
    if amounts["billed_amount"] is None:
        flags.append("NO_AMOUNT")

    weights: dict[str, float | None] = {}
    for f in WEIGHT_FIELDS:
        kg, from_g, kind = parse_weight_classified(vals.get(f), cfg.weight_unit)
        weights[f] = kg
        if f == "billed_weight" and cfg.weight_unit != "g":
            if from_g:
                flags.append("GRAMS_GUARD")
            elif kind == "ambiguous":
                flags.append("MANUAL_REVIEW")  # billed weight >= 30 'kg' with no way to tell kg from grams
    dims = None
    try:
        l, w, h = (parse_amount(vals.get(k)) for k in ("length", "width", "height"))
        if l and w and h:
            dims = (l, w, h)
    except Exception:  # pragma: no cover
        dims = None

    zone_raw = clean_cell(vals.get("zone_raw"))
    zone = map_zone_label(zone_raw, cfg.zone_map) if zone_raw else None
    if zone_raw and zone == zone_raw.strip().upper() and zone not in cfg.zone_map.values():
        flags.append("ZONE_CODE_UNMAPPED")

    leg = "forward"
    for rule in cfg.leg_rules:
        if rule.matches(vals):
            leg = rule.leg
            break
    if leg == "forward" and (amounts["rto_amount"] or 0) > 0 and not cfg.leg_rules:
        leg = "rto"

    is_cod = False
    if cfg.cod_rules is not None:
        v = vals.get(cfg.cod_rules.field)
        is_cod = v is not None and str(v).strip().lower() in {x.lower() for x in cfg.cod_rules.values}
    elif (amounts["cod_fee"] or 0) > 0:
        is_cod = True

    is_credit = billed_amount < 0
    if is_credit:
        flags.append("CREDIT_LINE")

    pincode = clean_pincode(vals.get("pincode"))
    city = clean_cell(vals.get("city"))
    state = clean_cell(vals.get("state"))
    if pincode is None and city is None and state is None:
        flags.append("NO_DESTINATION")

    inv_no = clean_cell(vals.get("invoice_no")) or report.invoice_no
    extra_amounts: dict[str, float] = {}
    for k, v in vals.items():
        if k not in CANONICAL_FIELDS and k not in cfg.derived:
            num = parse_amount(v)
            if num is not None and k not in ("charge_type", "charge_code"):
                extra_amounts[k] = num
    return NormalizedRow(
        courier=profile.code,
        awb=vals["awb"],
        source_file=table.file_name,
        source_sheet=table.sheet_name,
        row_no=row_no,
        service=clean_cell(vals.get("service")),
        leg=leg,
        order_ref=clean_cell(vals.get("order_ref")),
        invoice_no=inv_no,
        invoice_date=clean_cell(vals.get("invoice_date")),
        booked_weight=weights["booked_weight"],
        billed_weight=weights["billed_weight"],
        measured_weight=weights["measured_weight"],
        dims_cm=dims,
        zone_raw=zone_raw,
        zone=zone,
        dest_pincode=pincode,
        dest_city=city,
        dest_state=state,
        origin_pincode=clean_pincode(vals.get("origin_pincode")),
        origin_city=clean_cell(vals.get("origin_city")),
        billed_amount=billed_amount,  # full invoice precision (Ekart bills to 4 decimals)
        freight_amount=amounts["freight_amount"],
        cod_fee=amounts["cod_fee"],
        rto_amount=amounts["rto_amount"],
        fuel_amount=amounts["fuel_amount"],
        gst_amount=amounts["gst_amount"],
        amount_ex_gst=amounts["amount_ex_gst"],
        cod_collect=amounts["cod_collect"],
        extra_amounts=extra_amounts,
        is_cod=is_cod,
        is_rto=(leg == "rto"),
        is_credit=is_credit,
        flags=flags,
        raw=raw,
    )


def expected_zone_label(pincode: str | None, city: str | None, state: str | None, cfg: CourierUnitConfig) -> tuple[str | None, str | None]:
    """(courier zone label, canonical zone) for a destination. Courier zone_rules win; otherwise canonical rules."""
    canonical = zone_for_location(pincode, state, city)
    canon_label = canonical.value if canonical else None
    pin = clean_pincode(pincode)
    if cfg.zone_rules and pin:
        for rule in cfg.zone_rules:
            if any(pin.startswith(p) for p in rule.prefixes):
                return rule.zone.strip().upper(), canon_label
        # rules present but none matched: last rule with empty prefixes acts as default
        default = next((r for r in cfg.zone_rules if not r.prefixes), None)
        if default:
            return default.zone.strip().upper(), canon_label
    return canon_label, canon_label
