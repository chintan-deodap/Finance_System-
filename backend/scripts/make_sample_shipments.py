"""Generate a SYNTHETIC ShipPanel-style shipments export from the AWBs in the sample invoices, for testing only.

    python scripts/make_sample_shipments.py sample_data sample_data/shipments_SYNTHETIC_sample.csv --coverage 0.8

The output file name must contain "synthetic": the importer then stores source='synthetic', every matched row
gets the SYNTHETIC_BOOKING flag and the run is labelled TEST DATA.

For each AWB (coverage fraction of them) it fabricates a booked weight near the courier's billed weight, with a
deliberate share of shipments booked LIGHTER than billed (so weight disputes appear) and a few missing AWBs
(so 'booking data unavailable' appears). Nothing here is real booking data.
"""
from __future__ import annotations

import argparse
import csv
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.detect import CourierProfile, detect_sheet_courier  # noqa: E402
from app.core.normalize import normalize_sheet  # noqa: E402
from app.services.excel import find_header_row, read_sheets, to_table  # noqa: E402
from app.services.seed import COMMON_MAPPING, COURIERS  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("folder")
    ap.add_argument("out")
    ap.add_argument("--coverage", type=float, default=0.8)
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    if "synthetic" not in Path(a.out).name.lower():
        ap.error("output file name must contain 'synthetic' so the data stays labelled as test data")
    rnd = random.Random(a.seed)
    profiles = [CourierProfile(code=c["code"], name=c["name"], signature=c["detection_signature"], column_mapping=c["column_mapping"], unit_config=c["unit_config"]) for c in COURIERS]
    vocab: set[str] = set()
    for p in profiles:
        vocab |= p.header_vocabulary()
    for syns in COMMON_MAPPING.values():
        vocab.update(syns)

    out_rows = []
    seen: set[str] = set()
    for f in sorted(Path(a.folder).iterdir()):
        if f.suffix.lower() not in (".xlsx", ".xls", ".csv") or f.name.startswith("shipments"):
            continue
        for raw in read_sheets(f):
            hdr = find_header_row(raw.frame, vocab)
            if hdr is None:
                continue
            table = to_table(raw, hdr)
            det = detect_sheet_courier(profiles, table.columns, f.name, table.preamble_text)
            if not det:
                continue
            prof = next(p for p in profiles if p.code == det.code)
            for r in normalize_sheet(table, prof).rows:
                if r.awb in seen or r.leg == "reverse" or rnd.random() > a.coverage:
                    continue
                seen.add(r.awb)
                billed = r.billed_weight or 0.5
                roll = rnd.random()
                if roll < 0.25:  # booked lighter: courier overbilled weight
                    booked = max(0.05, round(billed - rnd.choice([0.3, 0.5, 0.6, 1.0]), 3))
                elif roll < 0.9:  # same slab
                    booked = max(0.05, round(billed - rnd.uniform(0, 0.2), 3))
                else:  # booked heavier (courier underbilled; never disputed)
                    booked = round(billed + rnd.uniform(0.1, 0.6), 3)
                # box sized so volumetric (LxWxH/5000) stays near/below the dead weight, with a few bulky outliers
                target_vol = booked * (rnd.uniform(0.3, 0.9) if rnd.random() < 0.93 else rnd.uniform(1.5, 2.5))
                side = max(5.0, (target_vol * 5000) ** (1 / 3))
                dims = (round(side * 1.3), round(side), round(side * 0.75))
                out_rows.append({
                    "Order No": r.order_ref or f"ORD{len(out_rows) + 1000}", "AWB No": r.awb, "Courier": prof.name, "Weight (kg)": booked,
                    "Length": dims[0], "Width": dims[1], "Height": dims[2],
                    "Pincode": r.dest_pincode or "", "City": r.dest_city or "", "State": r.dest_state or "",
                    "Payment Mode": "COD" if r.is_cod else "Prepaid", "COD Amount": r.cod_collect or "" if r.is_cod else "",
                    "Ship Date": r.invoice_date or "2026-09-10", "Status": "RTO" if r.is_rto else "Delivered",
                })
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    with open(a.out, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(out_rows[0].keys()))
        w.writeheader()
        w.writerows(out_rows)
    print(f"wrote {len(out_rows)} synthetic shipments to {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
