"""Dev tool: run header detection + courier detection + normalisation over invoice files WITHOUT the database.

    python scripts/dry_run_normalize.py sample_data/*.xlsx sample_data/*.csv
    python scripts/dry_run_normalize.py sample_data            # whole folder

Profiles come from app.services.seed.COURIERS so you can tune mappings before seeding.
"""
from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.detect import CourierProfile, detect_sheet_courier  # noqa: E402
from app.core.normalize import normalize_sheet  # noqa: E402
from app.services.excel import find_header_row, read_sheets, to_table  # noqa: E402
from app.services.seed import COMMON_MAPPING, COURIERS  # noqa: E402


def profiles_from_seed() -> list[CourierProfile]:
    return [CourierProfile(code=c["code"], name=c["name"], signature=c["detection_signature"], column_mapping=c["column_mapping"], unit_config=c["unit_config"]) for c in COURIERS]


def vocabulary(profiles: list[CourierProfile]) -> set[str]:
    v: set[str] = set()
    for p in profiles:
        v |= p.header_vocabulary()
    for syns in COMMON_MAPPING.values():
        v.update(syns)
    return v


def main(paths: list[str]) -> None:
    profiles = profiles_from_seed()
    vocab = vocabulary(profiles)
    files: list[Path] = []
    for p in paths:
        pp = Path(p)
        files.extend(sorted(x for x in pp.iterdir() if x.suffix.lower() in (".xlsx", ".xls", ".csv")) if pp.is_dir() else [pp])
    for f in files:
        print("=" * 100)
        print(f"FILE {f.name}")
        for raw in read_sheets(f):
            hdr = find_header_row(raw.frame, vocab)
            if hdr is None:
                print(f"  sheet {raw.sheet_name!r}: no header row found ({raw.n_rows} rows)")
                continue
            table = to_table(raw, hdr)
            det = detect_sheet_courier(profiles, table.columns, f.name, table.preamble_text)
            print(f"  sheet {raw.sheet_name!r}: header_row={hdr} body_rows={len(table.frame)} detected={det.code if det else None} score={det.score if det else 0}")
            if det:
                for r in det.reasons:
                    print(f"     - {r}")
            if table.preamble_pairs:
                print(f"     preamble: {dict(list(table.preamble_pairs.items())[:6])}")
            if not det:
                print(f"     headers: {table.columns[:20]}")
                continue
            prof = next(p for p in profiles if p.code == det.code)
            rep = normalize_sheet(table, prof)
            print(f"     column_map: {rep.column_map}")
            if rep.unmapped_required or rep.warnings:
                print(f"     WARN missing={rep.unmapped_required} warnings={rep.warnings[:5]}")
            print(f"     normalised={len(rep.rows)} skipped={rep.skipped_rows} {rep.skipped_examples[:3]} invoice_no={rep.invoice_no} period={rep.period}")
            if rep.rows:
                legs, zones, svc, flags = Counter(), Counter(), Counter(), Counter()
                tot = 0.0
                w_none = 0
                for r in rep.rows:
                    legs[r.leg] += 1
                    zones[r.zone] += 1
                    svc[r.service] += 1
                    flags.update(r.flags)
                    tot += r.billed_amount
                    w_none += r.billed_weight is None
                ws = sorted(r.billed_weight for r in rep.rows if r.billed_weight is not None)
                print(f"     legs={dict(legs)} cod={sum(r.is_cod for r in rep.rows)} credit={sum(r.is_credit for r in rep.rows)} pincode={sum(bool(r.dest_pincode) for r in rep.rows)} city={sum(bool(r.dest_city) for r in rep.rows)}")
                print(f"     zones={dict(zones)}")
                print(f"     services={dict(svc.most_common(8))}")
                print(f"     flags={dict(flags)}")
                print(f"     billed_amount total={tot:,.2f}  weight kg: min={ws[0] if ws else None} median={ws[len(ws)//2] if ws else None} max={ws[-1] if ws else None} missing={w_none}")
                s = rep.rows[len(rep.rows) // 2]
                print(f"     sample: awb={s.awb} svc={s.service} leg={s.leg} w={s.billed_weight} zone={s.zone_raw}->{s.zone} amt={s.billed_amount} freight={s.freight_amount} cod={s.cod_fee} rto={s.rto_amount} fuel={s.fuel_amount} gst={s.gst_amount} pin={s.dest_pincode} city={s.dest_city}")


if __name__ == "__main__":
    main(sys.argv[1:] or ["sample_data"])
