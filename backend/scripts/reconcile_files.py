"""CLI: run the full reconciliation pipeline on invoice files (no UI needed).

    python scripts/reconcile_files.py --period 2026-09 --label "Sep invoices" sample_data/*.xlsx sample_data/*.csv
    python scripts/reconcile_files.py --period 2026-09 --shipments sample_data/shipments_sample.csv sample_data
    python scripts/reconcile_files.py --period 2026-09 --export out.xlsx sample_data

--shipments  imports a ShipPanel export into the shipments table first.
--export     writes the combined workbook (Summary / All rows / per courier / Booking data unavailable).
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.models import Dispute, ReconRow, ReconRun  # noqa: E402
from app.services.pipeline import create_run_from_files, run_pipeline, unmatched_rows  # noqa: E402
from app.services.reports import build_run_workbook  # noqa: E402
from app.services.shipments import import_shipments_file  # noqa: E402

EXTS = (".xlsx", ".xls", ".csv")


def expand(paths: list[str]) -> list[Path]:
    out: list[Path] = []
    for p in paths:
        pp = Path(p)
        if pp.is_dir():
            out.extend(sorted(x for x in pp.iterdir() if x.suffix.lower() in EXTS and not x.name.startswith("shipments")))
        else:
            out.append(pp)
    return out


def print_summary(db, run: ReconRun) -> None:
    print(f"\nRun #{run.id}  period={run.period}  status={run.status}  label={run.label!r}" + ("  ** TEST DATA (synthetic bookings) **" if run.is_test_data else ""))
    print(f"  rows={run.total_rows:,}  billed={float(run.total_billed):,.2f}  expected={float(run.total_expected):,.2f}  overbilled={float(run.total_overbilled):,.2f}")
    print(f"  weight disputes={run.weight_disputes:,}  rate disputes={run.rate_disputes:,}  provisional rows={run.provisional_rows:,}  "
          f"booking data unavailable={run.unmatched_rows:,}  duplicate rows={run.duplicate_rows:,}")
    hdr = f"  {'courier':13}{'rows':>7}{'billed':>14}{'expected':>14}{'overbilled':>12}{'%':>7}{'wt':>6}{'rate':>6}{'credit':>7}{'rev':>6}{'rto':>6}{'nobook':>7}{'prov':>7}{'dup':>5}"
    print(hdr)
    for code, s in run.courier_summary.items():
        print(f"  {code:13}{s['rows']:>7,}{s['billed']:>14,.2f}{s['expected']:>14,.2f}{s['overbilled']:>12,.2f}{s['overcharge_pct']:>7.2f}{s['weight_disputes']:>6,}{s['rate_disputes']:>6,}"
              f"{s['credit_rows']:>7,}{s['reverse_rows']:>6,}{s['rto_rows']:>6,}{s['unmatched_shipments']:>7,}{s['provisional_rows']:>7,}{s['duplicate_rows']:>5,}")
    n_disp = db.scalar(select(__import__("sqlalchemy").func.count(Dispute.id)).where(Dispute.run_id == run.id))
    n_prov = db.scalar(select(__import__("sqlalchemy").func.count(Dispute.id)).where(Dispute.run_id == run.id, Dispute.is_provisional.is_(True)))
    print(f"  disputes registered={n_disp:,} (provisional={n_prov:,})")
    for up in run.uploads:
        print(f"  upload #{up.id} {up.filename}: {up.status} · {up.outcome}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("paths", nargs="+")
    ap.add_argument("--period", required=True, help="YYYY-MM")
    ap.add_argument("--label", default="")
    ap.add_argument("--shipments", help="ShipPanel export to import first")
    ap.add_argument("--export", help="write combined workbook here")
    ap.add_argument("--top", type=int, default=5, help="print top N disputes per courier")
    a = ap.parse_args()

    with SessionLocal() as db:
        if a.shipments:
            rep = import_shipments_file(db, a.shipments)
            db.commit()
            print(f"shipments [{rep.data_source.upper()}]: read={rep.rows_read} imported={rep.imported} updated={rep.updated} skipped={rep.skipped} "
                  f"grams_corrected={rep.grams_corrected} manual_review={rep.manual_review} map={rep.column_map} warnings={rep.warnings}")
            if rep.data_source == "synthetic":
                print("  !! SYNTHETIC bookings: this run will be labelled TEST DATA")
        files = expand(a.paths)
        run = create_run_from_files(db, files, period=a.period, label=a.label)
        t0 = time.time()
        run_pipeline(run.id, db)
        db.refresh(run)
        print(f"pipeline finished in {time.time() - t0:.1f}s")
        print_summary(db, run)
        if a.top:
            rows = db.scalars(select(ReconRow).where(ReconRow.run_id == run.id, ReconRow.dispute_type != "none").order_by(ReconRow.amount_overbilled.desc())).all()
            by: dict[str, list[ReconRow]] = {}
            for r in rows:
                by.setdefault(r.courier_code, []).append(r)
            for code, rs in by.items():
                print(f"\n  top disputes {code}:")
                for r in rs[: a.top]:
                    print(f"    {r.awb:16} {r.dispute_type:6} {r.severity:6} booked={r.booked_weight_kg} exp_slab={r.expected_slab_kg} billed_slab={r.billed_slab_kg} "
                          f"zone {r.billed_zone}->{r.expected_zone} billed={float(r.billed_amount):.2f} expected={float(r.expected_amount):.2f} over={float(r.amount_overbilled):.2f} flags={r.flags}")
        um = unmatched_rows(db, run.id)
        print(f"\n  booking data unavailable: {len(um):,} rows" + (f" (e.g. {', '.join(r.awb for r in um[:5])})" if um else ""))
        if a.export:
            rows = db.scalars(select(ReconRow).where(ReconRow.run_id == run.id)).all()
            Path(a.export).write_bytes(build_run_workbook(run, rows))
            print(f"  exported {a.export}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
