"""
Copy all data from the existing local SQLite database (courier_recon.db) into the
target database configured in .env (your local PostgreSQL finance_local).

Safe + local only:
  - Reads SQLite read-only; never writes to it.
  - Writes only to the DATABASE_URL in .env (must be your local Postgres).
  - Refuses to run unless the target is a LOCAL postgres URL (localhost/127.0.0.1).
  - Refuses to run if a target table already has rows, unless --force is given.
  - Run `alembic upgrade head` FIRST so the Postgres schema exists.

Usage (from project root, with the venv active):
    python scripts/sqlite_to_postgres.py
    python scripts/sqlite_to_postgres.py --sqlite ./courier_recon.db --force
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine, func, select, text

from app.config import get_settings
from app.models import Base


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sqlite", default="./courier_recon.db", help="source SQLite file")
    ap.add_argument("--force", action="store_true", help="insert even if target tables already hold rows")
    args = ap.parse_args()

    target_url = get_settings().database_url
    if not target_url.startswith(("postgresql", "postgres")):
        print(f"ABORT: target DATABASE_URL is not PostgreSQL ({target_url.split('://')[0]}://...).")
        print("Point .env DATABASE_URL at your local Postgres first.")
        return 2
    if not any(h in target_url for h in ("localhost", "127.0.0.1")):
        print("ABORT: refusing to run — target is not a LOCAL postgres (localhost/127.0.0.1).")
        print("This script only migrates into a local database, never a remote/production one.")
        return 2

    src = create_engine(f"sqlite:///{args.sqlite}")
    dst = create_engine(target_url, pool_pre_ping=True, future=True)

    tables = [t for t in Base.metadata.sorted_tables if t.name != "alembic_version"]

    print(f"Source : sqlite:///{args.sqlite}")
    print(f"Target : {target_url.split('@')[-1]}")
    print(f"Tables : {len(tables)}\n")

    copied: dict[str, int] = {}
    with src.connect() as s, dst.begin() as d:
        # Pre-flight: make sure target tables exist and are empty (unless --force).
        for t in tables:
            try:
                n = d.execute(select(func.count()).select_from(t)).scalar_one()
            except Exception as e:  # noqa: BLE001
                print(f"ABORT: target table '{t.name}' not found — run `alembic upgrade head` first. ({e})")
                return 2
            if n and not args.force:
                print(f"ABORT: target '{t.name}' already has {n} rows. Re-run with --force to add anyway.")
                return 2

        # Copy in FK-dependency order.
        for t in tables:
            rows = [dict(r) for r in s.execute(select(t)).mappings().all()]
            if rows:
                d.execute(t.insert(), rows)
            copied[t.name] = len(rows)
            print(f"  {t.name:30} {len(rows):>8} rows")

        # Reset integer-PK sequences so new inserts don't collide with copied ids.
        for t in tables:
            pk = [c for c in t.primary_key.columns]
            if len(pk) == 1 and str(pk[0].type).upper().startswith(("INTEGER", "BIGINT", "SERIAL")):
                col = pk[0].name
                d.execute(text(
                    f"SELECT setval(pg_get_serial_sequence('{t.name}', '{col}'), "
                    f"COALESCE((SELECT MAX({col}) FROM {t.name}), 1), true)"
                ))

    total = sum(copied.values())
    print(f"\nDone. Copied {total} rows into local Postgres.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
