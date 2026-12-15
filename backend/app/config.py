"""Application settings, loaded from environment / .env via pydantic-settings."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # App
    app_name: str = "Courier Reconciliation & Finance"
    debug: bool = False
    origin_pincode: str = "360003"

    # Database
    database_url: str = "sqlite:///./courier_recon.db"

    # Session / auth
    session_secret: str = Field(default="dev-only-insecure-secret", min_length=8)
    session_cookie_name: str = "crf_session"
    session_max_age_seconds: int = 86400
    # Session cookie only over HTTPS. Empty = on when DEBUG is off. Set COOKIE_SECURE=false while the app is opened
    # over plain http from other PCs on the office network (a secure cookie is never sent over http there).
    cookie_secure: bool | None = None

    # Email
    email_sending_enabled: bool = False  # global kill-switch, default OFF
    smtp_host: str = "localhost"
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_pass: str = ""
    smtp_use_tls: bool = True
    email_from: str = ""  # must be a real address (e.g. the Gmail account) before anything can be sent
    email_from_name: str = "Finance Team"

    # Scheduler
    scheduler_enabled: bool = True

    # No sign-in for requests made on this PC. OFF by default: everyone signs in. Only for a PC that runs the app for
    # itself, never on a server or behind a proxy (there every request can look like it comes from this PC).
    local_no_signin: bool = False

    # Ship Portal REST API (read only). Keys come from .env and are never shown, logged or sent anywhere else.
    ship_portal_api_base: str = "https://ship.deodap.in"
    ship_portal_api_key: SecretStr = SecretStr("")
    ship_portal_app_secret: SecretStr = SecretStr("")

    # Reconciliation thresholds
    overcharge_green_max_pct: float = 2.0
    overcharge_orange_max_pct: float = 10.0
    min_dispute_amount: float = 1.0

    # Storage
    upload_dir: Path = Path("./data/uploads")
    export_dir: Path = Path("./data/exports")
    attachment_dir: Path = Path("./data/attachments")  # files uploaded with payments, disputes, refunds and credit notes

    # Database backups (app/services/backup.py): one automatic copy a day, plus "Back up now" on the Backups page.
    backup_enabled: bool = True
    backup_dir: Path = Path("./data/backups")
    backup_keep_daily: int = 7  # automatic copies kept (older ones are removed)
    backup_keep_manual: int = 10  # manual copies kept
    backup_hour: int = 1  # the daily copy is made at the first check after this hour (local time)

    # Seed admin
    admin_email: str = "admin@example.com"
    admin_password: str = "admin123"

    @property
    def cookie_secure_effective(self) -> bool:
        return (not self.debug) if self.cookie_secure is None else self.cookie_secure

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.upload_dir.mkdir(parents=True, exist_ok=True)
    s.export_dir.mkdir(parents=True, exist_ok=True)
    s.attachment_dir.mkdir(parents=True, exist_ok=True)
    return s
