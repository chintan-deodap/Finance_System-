"""Shipments: the booking source of truth (what we actually shipped)."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, PKMixin, TimestampMixin


class Shipment(Base, PKMixin, TimestampMixin):
    __tablename__ = "shipments"

    awb: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    order_no: Mapped[str | None] = mapped_column(String(64), index=True)
    courier_code: Mapped[str | None] = mapped_column(String(32), index=True)

    # Weights (kg) and dimensions (cm) as booked
    booked_weight_kg: Mapped[float] = mapped_column(Numeric(10, 3), nullable=False)
    length_cm: Mapped[float | None] = mapped_column(Numeric(8, 2))
    width_cm: Mapped[float | None] = mapped_column(Numeric(8, 2))
    height_cm: Mapped[float | None] = mapped_column(Numeric(8, 2))
    volumetric_kg: Mapped[float | None] = mapped_column(Numeric(10, 3))
    chargeable_kg: Mapped[float | None] = mapped_column(Numeric(10, 3))

    # Destination
    dest_pincode: Mapped[str | None] = mapped_column(String(10), index=True)
    dest_state: Mapped[str | None] = mapped_column(String(64))
    dest_city: Mapped[str | None] = mapped_column(String(64))
    zone: Mapped[str | None] = mapped_column(String(16))  # computed canonical zone

    # Payment / status
    payment_mode: Mapped[str | None] = mapped_column(String(16))  # COD | PREPAID
    cod_amount: Mapped[float | None] = mapped_column(Numeric(12, 2))
    is_rto: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    shipped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # From the Ship Portal sync (empty for file imports)
    order_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str | None] = mapped_column(String(32))  # Delivered | RTO-Delivered | InTransit | Cancelled ...
    order_value: Mapped[float | None] = mapped_column(Numeric(12, 2))
    external_id: Mapped[str | None] = mapped_column(String(32))  # the Ship Portal's own order id
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    source: Mapped[str] = mapped_column(String(32), nullable=False, default="excel")  # excel | ship_panel | ship_portal | synthetic (TEST DATA)
    review_flags: Mapped[list[Any]] = mapped_column(default=list, nullable=False)  # ["MANUAL_REVIEW", "GRAMS_GUARD"] from the import

    def __str__(self) -> str:
        return self.awb
