"""Vendor payments (courier invoices) and audit log."""
from __future__ import annotations

from datetime import date, datetime
from typing import Any

from sqlalchemy import Date, DateTime, ForeignKey, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, PKMixin, TimestampMixin


class VendorPayment(Base, PKMixin, TimestampMixin):
    __tablename__ = "vendor_payments"

    courier_id: Mapped[int] = mapped_column(ForeignKey("couriers.id", ondelete="RESTRICT"), index=True, nullable=False)
    invoice_no: Mapped[str] = mapped_column(String(64), nullable=False)
    invoice_date: Mapped[date | None] = mapped_column(Date)
    period: Mapped[str | None] = mapped_column(String(7))  # YYYY-MM
    invoice_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    disputed_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    credit_note_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    paid_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    paid_on: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")  # PaymentStatus
    run_id: Mapped[int | None] = mapped_column(ForeignKey("recon_runs.id", ondelete="SET NULL"))
    notes: Mapped[str | None] = mapped_column(Text)

    @property
    def payable_amount(self) -> float:
        return float(self.invoice_amount) - float(self.credit_note_amount)


class AuditLog(Base, PKMixin):
    __tablename__ = "audit_logs"

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    user_email: Mapped[str | None] = mapped_column(String(255))
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)  # upload | reconcile | edit_dispute | export | email_sent | login ...
    entity_type: Mapped[str | None] = mapped_column(String(64))
    entity_id: Mapped[str | None] = mapped_column(String(64))
    detail: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)
    ip: Mapped[str | None] = mapped_column(String(64))
