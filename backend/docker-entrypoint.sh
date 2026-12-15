#!/bin/sh
# Waits for the database, applies migrations, seeds (idempotent), then runs the given command.
set -e
if [ -n "$DATABASE_URL" ]; then
  python - <<'PY'
import os, time, sqlalchemy as sa
url = os.environ["DATABASE_URL"]
for i in range(60):
    try:
        sa.create_engine(url).connect().close(); break
    except Exception as e:
        print(f"waiting for database ({e.__class__.__name__})..."); time.sleep(2)
else:
    raise SystemExit("database not reachable")
PY
fi
alembic upgrade head
if [ "${SEED_ON_START:-true}" = "true" ]; then python -m app.services.seed; fi
exec "$@"
