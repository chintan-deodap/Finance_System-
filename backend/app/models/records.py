"""Records of the React app's finance pages, saved in the database.

finance_records holds one row per payment, payment request, manual weight dispute, refund claim and invoice
payment state, plus the settings lists (couriers & accounts, companies, banks, TDS, reminder defaults, roles).
`data` keeps the record exactly as the app uses it; courier / company / status / amount / month are copied
out of it so they can be searched and reported on with SQL. `version` goes up by one on every change: a save
that names an older version is refused, so two people never overwrite each other without knowing.
A record is never deleted: removing it sets `deleted`, and the audit log keeps every change.

attachments holds files uploaded with those records (dispute Excel files, proofs, credit note PDFs, payment
screenshots and advices). The file itself is kept on disk under ATTACHMENT_DIR.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, PKMixin, TimestampMixin


class FinanceRecord(Base, PKMixin, TimestampMixin):
    __tablename__ = "finance_records"
    __table_args__ = (UniqueConstraint("kind", "key", name="uq_finance_records_kind_key"),)

    kind: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(160), nullable=False)
    data: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)
    courier: Mapped[str | None] = mapped_column(String(32), index=True)
    company: Mapped[str | None] = mapped_column(String(32))
    status: Mapped[str | None] = mapped_column(String(32), index=True)
    month: Mapped[str | None] = mapped_column(String(16))
    amount: Mapped[float | None] = mapped_column(Numeric(14, 2))
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_by: Mapped[str | None] = mapped_column(String(255))
    updated_by: Mapped[str | None] = mapped_column(String(255))


class Attachment(Base, PKMixin):
    __tablename__ = "attachments"

    uid: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)  # random id used in links
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    path: Mapped[str] = mapped_column(String(400), nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False, default="other")  # dispute_file | proof | cn_pdf | cn_xls | pay_shot | pay_advice
    ref: Mapped[str | None] = mapped_column(String(160))  # the record it belongs to, once known
    uploaded_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    uploaded_by: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
