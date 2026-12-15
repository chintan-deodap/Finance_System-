"""Database backups: one automatic copy a day and "Back up now" on the React Backups page.

A copy is made with SQLite's own online backup (safe while the app is running and saving), then opened again
and checked (PRAGMA integrity_check and a row count of every table) before it is kept. Each backup is a folder
under BACKUP_DIR with the database and a manifest.json (when, who, why, size, SHA-256, table counts).
Old automatic copies beyond BACKUP_KEEP_DAILY and manual ones beyond BACKUP_KEEP_MANUAL are removed; copies
made before a restore are never removed automatically.

"Test restore" copies a backup to a scratch file, opens it the way the app would, and checks it again, without
touching the live database. A real restore is done with the app stopped: backend/scripts/restore_backup.py
(it first backs up the current database, so a restore can itself be undone).
Only SQLite databases are handled here; with PostgreSQL use pg_dump.
"""
from __future__ import annotations

import hashlib
import json
import logging
import shutil
import sqlite3
import tempfile
import threading
from datetime import datetime
from pathlib import Path
from typing import Any

from app.config import get_settings

log = logging.getLogger(__name__)
_lock = threading.Lock()
_timer: threading.Timer | None = None
_stop = threading.Event()
CHECK_EVERY_S = 30 * 60
KINDS = ("daily", "manual", "pre-restore")


class BackupError(Exception):
    pass


def db_path() -> Path:
    s = get_settings()
    if not s.is_sqlite:
        raise BackupError("Backups here work for the SQLite database only; use pg_dump for PostgreSQL")
    raw = s.database_url.split("///", 1)[-1]
    p = Path(raw)
    return p if p.is_absolute() else (Path.cwd() / p).resolve()


def backup_root() -> Path:
    root = Path(get_settings().backup_dir)
    root = root if root.is_absolute() else (Path.cwd() / root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def _sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def check_file(p: Path) -> dict[str, Any]:
    """Open a database file read-only and check it: integrity, alembic version, rows per table."""
    con = sqlite3.connect(f"file:{p.as_posix()}?mode=ro", uri=True)
    try:
        integrity = con.execute("PRAGMA integrity_check").fetchone()[0]
        tables = [r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        counts = {t: con.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tables}
        version = con.execute("SELECT version_num FROM alembic_version").fetchone()[0] if "alembic_version" in tables else None
    finally:
        con.close()
    return {"integrity": integrity, "ok": integrity == "ok", "tables": counts, "alembic": version}


def _manifest(folder: Path) -> dict[str, Any] | None:
    try:
        return json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def list_backups() -> list[dict[str, Any]]:
    out = []
    for f in sorted(backup_root().iterdir(), reverse=True):
        m = _manifest(f) if f.is_dir() else None
        if m and (f / "courier_recon.db").is_file():
            out.append({**{k: m.get(k) for k in ("name", "kind", "created_at", "by", "reason", "size", "sha256", "ok", "integrity", "alembic", "restore_test")},
                        "rows": sum((m.get("tables") or {}).values())})
    return out


def make_backup(kind: str = "manual", by: str = "", reason: str = "") -> dict[str, Any]:
    if kind not in KINDS:
        raise BackupError("Unknown backup kind")
    src = db_path()
    if not src.is_file():
        raise BackupError("The database file was not found")
    with _lock:
        stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
        folder = backup_root() / f"{stamp}_{kind}"
        folder.mkdir(parents=True, exist_ok=False)
        dest = folder / "courier_recon.db"
        try:
            s = sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True, timeout=60)
            d = sqlite3.connect(dest)
            try:
                s.backup(d, pages=4096)
            finally:
                d.close()
                s.close()
            chk = check_file(dest)
            if not chk["ok"]:
                raise BackupError(f"The copy failed its check: {chk['integrity']}")
            m = {"name": folder.name, "kind": kind, "created_at": datetime.now().astimezone().isoformat(timespec="seconds"), "by": by, "reason": reason[:200],
                 "source": src.name, "size": dest.stat().st_size, "sha256": _sha256(dest), **chk}
            (folder / "manifest.json").write_text(json.dumps(m, indent=1), encoding="utf-8")
        except Exception:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        _prune()
    log.info("Database backup %s made (%s)", folder.name, kind)
    return {k: m[k] for k in ("name", "kind", "created_at", "by", "reason", "size", "sha256", "ok", "integrity", "alembic")} | {"rows": sum(m["tables"].values())}


def _prune() -> None:
    s = get_settings()
    keep = {"daily": max(1, s.backup_keep_daily), "manual": max(1, s.backup_keep_manual)}
    for kind, n in keep.items():
        folders = sorted((f for f in backup_root().iterdir() if f.is_dir() and f.name.endswith("_" + kind) and _manifest(f)), reverse=True)
        for old in folders[n:]:
            shutil.rmtree(old, ignore_errors=True)
            log.info("Old backup %s removed", old.name)


def folder_of(name: str) -> Path:
    if not name or "/" in name or "\\" in name or name.startswith("."):
        raise BackupError("Unknown backup")
    f = backup_root() / name
    if not (f / "courier_recon.db").is_file() or _manifest(f) is None:
        raise BackupError("Unknown backup")
    return f


def test_restore(name: str) -> dict[str, Any]:
    """Restore the backup into a scratch file and check it there. The live database is not touched."""
    folder = folder_of(name)
    m = _manifest(folder) or {}
    src = folder / "courier_recon.db"
    if m.get("sha256") and _sha256(src) != m["sha256"]:
        raise BackupError("The backup file has changed since it was made (SHA-256 differs)")
    tmp = Path(tempfile.mkdtemp(prefix="crf-restore-test-"))
    try:
        target = tmp / "restored.db"
        s, d = sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True), sqlite3.connect(target)
        try:
            s.backup(d)
        finally:
            d.close()
            s.close()
        chk = check_file(target)
        same = chk["tables"] == (m.get("tables") or chk["tables"])
        result = {"ok": chk["ok"] and same, "integrity": chk["integrity"], "same_counts": same, "alembic": chk["alembic"],
                  "rows": sum(chk["tables"].values()), "tested_at": datetime.now().astimezone().isoformat(timespec="seconds")}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    m["restore_test"] = result
    (folder / "manifest.json").write_text(json.dumps(m, indent=1), encoding="utf-8")
    return result


def last_daily() -> datetime | None:
    names = [f.name for f in backup_root().iterdir() if f.is_dir() and f.name.endswith("_daily")]
    if not names:
        return None
    try:
        return datetime.strptime(max(names)[:17], "%Y-%m-%d_%H%M%S")
    except ValueError:
        return None


def daily_due(now: datetime | None = None) -> bool:
    now = now or datetime.now()
    last = last_daily()
    return now.hour >= get_settings().backup_hour and (last is None or last.date() < now.date())


def _tick() -> None:
    global _timer
    if _stop.is_set():
        return
    try:
        if daily_due():
            make_backup("daily", by="automatic", reason="daily backup")
    except Exception:
        log.exception("Daily database backup failed")
    _timer = threading.Timer(CHECK_EVERY_S, _tick)
    _timer.daemon = True
    _timer.start()


def start() -> None:
    """Start the daily check (first check one minute after the app starts, then every 30 minutes)."""
    global _timer
    s = get_settings()
    if not s.backup_enabled or not s.is_sqlite:
        return
    _stop.clear()
    _timer = threading.Timer(60, _tick)
    _timer.daemon = True
    _timer.start()


def shutdown() -> None:
    _stop.set()
    if _timer is not None:
        _timer.cancel()
