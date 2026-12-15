"""Restore the database from a backup made by the app (Settings > Backups, or the daily copy).

    .venv\\Scripts\\python scripts\\restore_backup.py --list
    .venv\\Scripts\\python scripts\\restore_backup.py 2026-12-15_010203_daily

Stop the app first (close "npm run dev"); this script refuses while the backend answers on port 8010.
Before anything is replaced it makes a "pre-restore" backup of the current database, so a restore can be
undone by restoring that one. The backup is checked (SHA-256 and integrity) before it is used, and the
restored database is checked again afterwards. Run it from the backend folder.
"""
from __future__ import annotations

import argparse
import socket
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services import backup  # noqa: E402


def app_running(port: int = 8010) -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("name", nargs="?", help="backup folder name (see --list)")
    ap.add_argument("--list", action="store_true", help="list the backups")
    ap.add_argument("--yes", action="store_true", help="do not ask for confirmation")
    a = ap.parse_args()
    if a.list or not a.name:
        for b in backup.list_backups():
            print(f"{b['name']:<32} {b['kind']:<12} {b['created_at']}  {b['size'] / 1e6:8.1f} MB  {'ok' if b['ok'] else 'NOT OK'}  {b.get('reason') or ''}")
        return 0
    if app_running():
        print("The backend is running on port 8010. Stop the app first, then run this again.")
        return 2
    folder = backup.folder_of(a.name)
    test = backup.test_restore(a.name)
    if not test["ok"]:
        print("The backup failed its check, nothing was changed:", test)
        return 3
    live = backup.db_path()
    if not a.yes and input(f"Replace {live} with backup {a.name}? Type RESTORE: ").strip() != "RESTORE":
        print("Cancelled, nothing was changed.")
        return 1
    pre = backup.make_backup("pre-restore", by="restore_backup.py", reason=f"before restoring {a.name}")
    print("Current database saved first as", pre["name"])
    src, dst = sqlite3.connect(f"file:{(folder / 'courier_recon.db').as_posix()}?mode=ro", uri=True), sqlite3.connect(live)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    chk = backup.check_file(live)
    print("Restored. Check:", chk["integrity"], "| rows:", sum(chk["tables"].values()), "| alembic:", chk["alembic"])
    return 0 if chk["ok"] else 4


if __name__ == "__main__":
    raise SystemExit(main())
