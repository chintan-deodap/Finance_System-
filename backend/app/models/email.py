"""Email send log and scheduler settings."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, PKMixin, TimestampMixin


class EmailLog(Base, PKMixin):
    __tablename__ = "email_logs"

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    courier_id: Mapped[int | None] = mapped_column(ForeignKey("couriers.id", ondelete="SET NULL"), index=True)
    courier_code: Mapped[str] = mapped_column(String(32), nullable=False)
    run_id: Mapped[int | None] = mapped_column(ForeignKey("recon_runs.id", ondelete="SET NULL"), index=True)
    triggered_by: Mapped[str] = mapped_column(String(16), nullable=False)  # EmailTrigger
    triggered_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    dry_run: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    recipients: Mapped[list[Any]] = mapped_column(default=list, nullable=False)
    cc: Mapped[list[Any]] = mapped_column(default=list, nullable=False)
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    body_html: Mapped[str | None] = mapped_column(Text)
    attachment_name: Mapped[str | None] = mapped_column(String(255))
    attachment_path: Mapped[str | None] = mapped_column(String(500))
    dispute_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    disputed_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)

    status: Mapped[str] = mapped_column(String(16), nullable=False)  # EmailStatus
    error: Mapped[str | None] = mapped_column(Text)
    smtp_message_id: Mapped[str | None] = mapped_column(String(255))


class ScheduleSetting(Base, PKMixin, TimestampMixin):
    """Singleton row (id=1) controlling the APScheduler dispute-email job."""

    __tablename__ = "schedule_settings"

    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # explicit opt-in
    day_of_month: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    hour: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    minute: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Kolkata")
    # Also send as soon as a run is marked READY_TO_DISPUTE (polled every few minutes)
    send_on_ready: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_result: Mapped[str | None] = mapped_column(Text)
