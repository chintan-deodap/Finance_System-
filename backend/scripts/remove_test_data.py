"""Remove the test data from the database: every booking (synthetic and the ones made from a courier invoice),
every reconciliation run with its rows and disputes. Kept: users, couriers, rate cards, email settings, the audit
log, upload history and every extracted invoice (data/exports/extractions).

Shows the counts and changes nothing unless --apply is given. Back up the database first.

    python scripts/remove_test_data.py                 # dry run on the database in .env
    python scripts/remove_test_data.py --apply         # delete
    python scripts/remove_test_data.py --db path.db    # another SQLite file (a copy)
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path

STEPS = [
    ("dispute follow-ups", "DELETE FROM dispute_followups"),
    ("email log rows of test runs", "DELETE FROM email_logs WHERE run_id IS NOT NULL"),
    ("disputes (links between them first)", "UPDATE disputes SET previous_dispute_id = NULL"),
    ("disputes", "DELETE FROM disputes"),
    ("vendor payments linked to a run (link only)", "UPDATE vendor_payments SET run_id = NULL WHERE run_id IS NOT NULL"),
    ("upload history linked to a run (link only, uploads kept)", "UPDATE upload_batches SET run_id = NULL WHERE run_id IS NOT NULL"),
    ("reconciliation rows", "DELETE FROM recon_rows"),
    ("reconciliation runs", "DELETE FROM recon_runs"),
    ("bookings", "DELETE FROM shipments"),
]
COUNTS = ["shipments", "recon_runs", "recon_rows", "disputes", "dispute_followups", "email_logs", "users", "couriers", "rate_cards", "upload_batches", "audit_logs"]


def db_path_from_settings() -> Path:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from app.config import get_settings

    url = get_settings().database_url
    if not url.startswith("sqlite:///"):
        sys.exit("This script handles SQLite only; the database in use is not SQLite.")
    return Path(url.removeprefix("sqlite:///"))


def counts(c: sqlite3.Connection) -> dict[str, int]:
    return {t: c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in COUNTS}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", type=Path, help="SQLite file (default: the one in .env)")
    ap.add_argument("--apply", action="store_true", help="really delete (default: dry run)")
    a = ap.parse_args()
    path = a.db or db_path_from_settings()
    if not path.exists():
        sys.exit(f"No database at {path}")
    c = sqlite3.connect(path)
    c.execute("PRAGMA foreign_keys = ON")
    before = counts(c)
    print(f"Database: {path}")
    print("Before:", ", ".join(f"{k} {v:,}" for k, v in before.items()))
    try:
        c.execute("BEGIN")
        for label, sql in STEPS:
            n = c.execute(sql).rowcount
            print(f"  {label}: {n:,}")
        after = counts(c)
        assert after["shipments"] == after["recon_runs"] == after["recon_rows"] == after["disputes"] == 0
        for keep in ("users", "couriers", "rate_cards", "upload_batches", "audit_logs"):
            assert after[keep] == before[keep], keep
        if a.apply:
            c.commit()
            print("After: ", ", ".join(f"{k} {v:,}" for k, v in counts(c).items()))
            print("Integrity:", c.execute("PRAGMA integrity_check").fetchone()[0])
            c.execute("VACUUM")
            print("Done.")
        else:
            c.rollback()
            print("Dry run: nothing changed. Add --apply to delete.")
    except Exception:
        c.rollback()
        raise
    finally:
        c.close()


if __name__ == "__main__":
    main()
