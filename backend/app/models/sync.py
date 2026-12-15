"""Sync history: one row per manual pull from an outside system (Ship Portal, Shopify, Wukusy)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Any

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, PKMixin, TimestampMixin


class SyncRun(Base, PKMixin, TimestampMixin):
    __tablename__ = "sync_runs"

    source: Mapped[str] = mapped_column(String(32), nullable=False, index=True)  # ship_portal | shopify_deodap | shopify_natation | wukusy
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="running")  # running | done | failed | stopped
    date_from: Mapped[date | None] = mapped_column(Date)
    date_to: Mapped[date | None] = mapped_column(Date)
    started_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    started_by_label: Mapped[str | None] = mapped_column(String(64))  # "local user" when started on this PC without sign-in

    pages: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_pages: Mapped[int | None] = mapped_column(Integer)
    total_records: Mapped[int | None] = mapped_column(Integer)
    fetched: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    inserted: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    skipped: Mapped[int] = mapped_column(Integer, nullable=False, default=0)  # no AWB, cancelled, or a test booking we must not overwrite
    error: Mapped[str | None] = mapped_column(Text)
    meta: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)  # per-courier counts, skip reasons
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
