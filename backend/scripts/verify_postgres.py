"""Verify the schema and the full test-suite against a local PostgreSQL (nothing is deployed; a throwaway DB is used).

    set PG_ADMIN_URL=postgresql+psycopg://postgres:<password>@localhost:5432/postgres
    python scripts/verify_postgres.py

Steps: create database courier_recon_verify (dropped first if present) -> alembic upgrade head -> seed ->
alembic downgrade base -> upgrade head again (round-trip) -> pytest with DATABASE_URL pointing at it -> drop DB.
Needs a role allowed to CREATE DATABASE. Only the verify database is touched.
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERIFY_DB = "courier_recon_verify"


def run(cmd: list[str], env: dict[str, str]) -> None:
    print("$", " ".join(cmd))
    subprocess.run(cmd, cwd=ROOT, env=env, check=True)


def main() -> int:
    admin_url = os.environ.get("PG_ADMIN_URL")
    if not admin_url:
        print("set PG_ADMIN_URL=postgresql+psycopg://postgres:<password>@localhost:5432/postgres", file=sys.stderr)
        return 2
    from sqlalchemy import create_engine, text

    eng = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with eng.connect() as c:
        print("server:", c.execute(text("select version()")).scalar())
        c.execute(text(f"DROP DATABASE IF EXISTS {VERIFY_DB}"))
        c.execute(text(f"CREATE DATABASE {VERIFY_DB}"))
    db_url = admin_url.rsplit("/", 1)[0] + f"/{VERIFY_DB}"
    env = {**os.environ, "DATABASE_URL": db_url, "PYTHONIOENCODING": "utf-8"}
    py = sys.executable
    try:
        run([py, "-m", "alembic", "upgrade", "head"], env)
        run([py, "-m", "app.services.seed"], env)
        run([py, "-m", "alembic", "downgrade", "base"], env)
        run([py, "-m", "alembic", "upgrade", "head"], env)
        run([py, "-m", "pytest", "-q", "-p", "no:cacheprovider"], {**env, "CRF_TEST_DATABASE_URL": db_url})
        print("\nPostgreSQL verification PASSED")
    finally:
        with eng.connect() as c:
            c.execute(text(f"DROP DATABASE IF EXISTS {VERIFY_DB} WITH (FORCE)"))
        print("verify database dropped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
