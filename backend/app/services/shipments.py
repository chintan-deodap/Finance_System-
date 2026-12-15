"""Shipments = the booking source of truth (ShipPanel). Two ways in:

  1. ExcelShipmentSource  - import a ShipPanel Excel/CSV export (tolerant column mapping), upsert by AWB.
  2. SqlShipPanelSource   - seam for a live, READ-ONLY connection to the ShipPanel MySQL/Postgres database.
                            Not implemented yet; see the class docstring for the contract.

Both produce ShipmentRecord objects; `upsert_shipments` writes them to our shipments table.
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, Protocol

from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app.core.normalize import parse_amount, parse_weight_classified, resolve_columns
from app.core.weight import classify_weight, compute_weight
from app.core.zones import clean_pincode, zone_for_location
from app.models import Shipment
from app.services.excel import clean_cell, find_header_row, read_sheets, to_table

# Header synonyms for a ShipPanel / Shopify / Unicommerce style export. Normalised (lowercase, no punctuation).
SHIPMENT_MAPPING: dict[str, list[str]] = {
    "awb": ["awb", "awb no", "awb number", "awb code", "waybill", "waybill no", "tracking id", "tracking number", "tracking no", "consignment no", "docket no", "lr no"],
    "order_no": ["order no", "order id", "order number", "order", "shopify order", "reference", "ref no", "channel order id"],
    "courier": ["courier", "courier name", "courier partner", "carrier", "shipping partner", "lsp", "transporter"],
    "weight": ["weight", "weight kg", "booked weight", "dead weight", "actual weight", "physical weight", "package weight", "weight in kg", "wt"],
    "weight_g": ["weight g", "weight gm", "weight grams", "weight in grams", "weight gms"],
    "length": ["length", "length cm", "l", "len"],
    "width": ["width", "width cm", "breadth", "w", "b"],
    "height": ["height", "height cm", "h"],
    "pincode": ["pincode", "pin code", "pin", "destination pincode", "delivery pincode", "shipping pincode", "customer pincode", "zip", "postal code"],
    "state": ["state", "shipping state", "destination state", "customer state"],
    "city": ["city", "shipping city", "destination city", "customer city"],
    "payment_mode": ["payment mode", "payment method", "payment type", "cod prepaid", "mode"],
    "cod_amount": ["cod amount", "collectable amount", "amount to collect", "order amount", "order value", "total"],
    "shipped_at": ["shipped at", "ship date", "shipping date", "pickup date", "dispatch date", "manifest date", "date", "created at", "order date"],
    "status": ["status", "shipment status", "delivery status"],
}
REQUIRED = ("awb", "weight")


@dataclass
class ShipmentRecord:
    awb: str
    booked_weight_kg: float
    order_no: str | None = None
    courier_code: str | None = None
    length_cm: float | None = None
    width_cm: float | None = None
    height_cm: float | None = None
    dest_pincode: str | None = None
    dest_state: str | None = None
    dest_city: str | None = None
    payment_mode: str | None = None
    cod_amount: float | None = None
    is_rto: bool = False
    shipped_at: datetime | None = None
    source: str = "excel"
    flags: list[str] = field(default_factory=list)
    # Only the Ship Portal sync fills these; file imports leave them empty (and never blank them out).
    order_date: datetime | None = None
    status: str | None = None
    order_value: float | None = None
    external_id: str | None = None
    synced_at: datetime | None = None


@dataclass
class ImportReport:
    file_name: str
    rows_read: int = 0
    imported: int = 0
    updated: int = 0
    skipped: int = 0
    skipped_examples: list[str] = field(default_factory=list)
    column_map: dict[str, str] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    grams_corrected: int = 0
    manual_review: int = 0
    data_source: str = "excel"
    # AWBs already synced from the Ship Portal: a file never overwrites them (genuine bookings win)
    protected: int = 0


class ShipmentSource(Protocol):
    """Anything that can supply booking records for a set of AWBs."""

    def fetch(self, awbs: Iterable[str]) -> list[ShipmentRecord]: ...


class SqlShipPanelSource:
    """Seam for the live ShipPanel database (MySQL/Postgres). READ-ONLY by contract:

    - connect with a read-only DB user (GRANT SELECT only) and `SHIPPANEL_DATABASE_URL` from the environment;
    - issue SELECT statements only; never create, update or delete anything there;
    - map the panel's columns to ShipmentRecord here, then `upsert_shipments` into OUR shipments table.

    Not implemented until the panel's schema/credentials are shared. Nothing in the app calls it yet.
    """

    def __init__(self, database_url: str):
        self.database_url = database_url

    def fetch(self, awbs: Iterable[str]) -> list[ShipmentRecord]:  # pragma: no cover
        raise NotImplementedError("ShipPanel SQL source not configured: import an Excel/CSV export instead")


def _vocab() -> set[str]:
    return {s for syns in SHIPMENT_MAPPING.values() for s in syns}


def _to_dt(value: Any) -> datetime | None:
    s = clean_cell(value)
    if not s:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d-%b-%Y", "%Y-%m-%dT%H:%M:%S", "%d/%m/%Y %H:%M", "%m/%d/%Y"):
        try:
            return datetime.strptime(s[: len(fmt) + 2].strip(), fmt)
        except ValueError:
            continue
    return None


def read_shipment_file(source: str | Path | bytes, file_name: str | None = None) -> tuple[list[ShipmentRecord], ImportReport]:
    """Parse a ShipPanel export into ShipmentRecords (no DB)."""
    name = file_name or (Path(source).name if not isinstance(source, bytes) else "shipments")
    report = ImportReport(file_name=name)
    records: list[ShipmentRecord] = []
    vocab = _vocab()
    for raw in read_sheets(source, name):
        hdr = find_header_row(raw.frame, vocab, min_hits=2)
        if hdr is None:
            report.warnings.append(f"sheet {raw.sheet_name!r}: no header row found")
            continue
        table = to_table(raw, hdr)
        colmap = resolve_columns(table.columns, SHIPMENT_MAPPING)
        if "weight" not in colmap and "weight_g" in colmap:
            colmap["weight"] = colmap.pop("weight_g")
            weight_unit = "g"
        else:
            weight_unit = "auto"
        missing = [f for f in REQUIRED if f not in colmap]
        if missing:
            report.warnings.append(f"sheet {raw.sheet_name!r}: required columns missing {missing}; headers={table.columns[:15]}")
            continue
        report.column_map = colmap
        for rec in table.frame.to_dict("records"):
            report.rows_read += 1
            vals = {f: clean_cell(rec.get(c)) for f, c in colmap.items()}
            awb = (vals.get("awb") or "").strip().strip("'\"")
            kg, from_g, kind = parse_weight_classified(vals.get("weight"), weight_unit)
            if not awb or kg is None or kg <= 0:
                report.skipped += 1
                if len(report.skipped_examples) < 5:
                    report.skipped_examples.append(f"row {int(rec['__raw_row__']) + 1}: awb={awb!r} weight={vals.get('weight')!r}")
                continue
            dims = (parse_amount(vals.get("length")), parse_amount(vals.get("width")), parse_amount(vals.get("height")))
            rflags: list[str] = []
            if from_g and weight_unit != "g":
                report.grams_corrected += 1
                rflags.append("GRAMS_GUARD")
            elif kind == "ambiguous":
                # 30..999 'kg': decide with the box dimensions when we have them, else leave for manual review
                vol = (dims[0] * dims[1] * dims[2] / 5000.0) if all(dims) else None
                kind2 = classify_weight(kg, vol)
                if kind2 == "grams":
                    kg = round(kg / 1000.0, 3)
                    report.grams_corrected += 1
                    rflags.append("GRAMS_GUARD")
                elif kind2 == "ambiguous":
                    report.manual_review += 1
                    rflags.append("MANUAL_REVIEW")
            pm = (vals.get("payment_mode") or "").lower()
            status = (vals.get("status") or "").lower()
            records.append(
                ShipmentRecord(
                    awb=awb,
                    booked_weight_kg=kg,
                    order_no=vals.get("order_no"),
                    courier_code=vals.get("courier"),
                    length_cm=dims[0],
                    width_cm=dims[1],
                    height_cm=dims[2],
                    dest_pincode=clean_pincode(vals.get("pincode")),
                    dest_state=vals.get("state"),
                    dest_city=vals.get("city"),
                    payment_mode="COD" if "cod" in pm else ("PREPAID" if pm else None),
                    cod_amount=parse_amount(vals.get("cod_amount")) if "cod" in pm else None,
                    is_rto="rto" in status or "return" in status,
                    shipped_at=_to_dt(vals.get("shipped_at")),
                    flags=rflags,
                )
            )
    return records, report


PROTECTED_SOURCE = "ship_portal"


def upsert_shipments(db: Session, records: Iterable[ShipmentRecord], source: str = "excel", protected: list[str] | None = None,
                     insert_only: bool = False, kept: list[str] | None = None) -> tuple[int, int]:
    """Insert new / update existing shipments by AWB. Returns (inserted, updated).
    insert_only: bookings already saved are left exactly as they are (their AWBs go to `kept`); only new AWBs are added.

    A booking synced from the Ship Portal is genuine: only another Ship Portal sync may change it. Rows from an
    uploaded file (excel / synthetic) with the same AWB are left out and their AWBs added to `protected`.
    """
    recs = list(records)
    inserted = updated = 0
    for i in range(0, len(recs), 2000):
        chunk = recs[i : i + 2000]
        existing = {s.awb: s for s in db.scalars(select(Shipment).where(Shipment.awb.in_([r.awb for r in chunk])))}
        new_rows: list[dict[str, Any]] = []
        seen_in_chunk: set[str] = set()
        for r in chunk:
            wr = compute_weight(r.booked_weight_kg, r.length_cm, r.width_cm, r.height_cm, apply_grams_guard=False)
            zone = zone_for_location(r.dest_pincode, r.dest_state, r.dest_city)
            values = dict(
                order_no=r.order_no, courier_code=(r.courier_code or None), booked_weight_kg=r.booked_weight_kg,
                length_cm=r.length_cm, width_cm=r.width_cm, height_cm=r.height_cm, volumetric_kg=wr.volumetric_kg, chargeable_kg=wr.chargeable_kg,
                dest_pincode=r.dest_pincode, dest_state=r.dest_state, dest_city=r.dest_city, zone=zone.value if zone else None,
                payment_mode=r.payment_mode, cod_amount=r.cod_amount, is_rto=r.is_rto, shipped_at=r.shipped_at, source=source,
                review_flags=list(r.flags),
                order_date=r.order_date, status=r.status, order_value=r.order_value, external_id=r.external_id, synced_at=r.synced_at,
            )
            s = existing.get(r.awb)
            if s is not None and insert_only:
                if kept is not None:
                    kept.append(r.awb)
                continue
            if s is not None and s.source == PROTECTED_SOURCE and source != PROTECTED_SOURCE:
                if protected is not None:
                    protected.append(r.awb)
                continue
            if s is None:
                if r.awb in seen_in_chunk:
                    continue  # duplicate AWB inside the file: first wins
                seen_in_chunk.add(r.awb)
                new_rows.append({"awb": r.awb, **values})
                inserted += 1
            else:
                for k, v in values.items():
                    if v is not None or k in ("is_rto",):
                        setattr(s, k, v)
                updated += 1
        if new_rows:
            db.execute(insert(Shipment), new_rows)
        db.flush()
    return inserted, updated


def import_shipments_file(db: Session, source: str | Path | bytes, file_name: str | None = None, data_source: str | None = None) -> ImportReport:
    """data_source: 'excel' (default) or 'synthetic' for generated TEST data (kept distinguishable in results)."""
    name = file_name or (Path(source).name if not isinstance(source, bytes) else "shipments")
    if data_source is None:
        data_source = "synthetic" if "synthetic" in name.lower() else "excel"
    records, report = read_shipment_file(source, name)
    kept: list[str] = []
    report.imported, report.updated = upsert_shipments(db, records, source=data_source, protected=kept)
    report.data_source = data_source
    report.protected = len(kept)
    if kept:
        report.warnings.append(f"{len(kept)} AWBs are already synced from the Ship Portal and were left unchanged (e.g. {', '.join(kept[:3])})")
    return report


def sha256_of(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()
