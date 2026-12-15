"""Courier master data: detection signature, column mapping, rate cards, email config."""
from __future__ import annotations

import re
from datetime import date
from typing import TYPE_CHECKING, Any

from sqlalchemy import Boolean, Date, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, PKMixin, TimestampMixin

if TYPE_CHECKING:
    pass


class Courier(Base, PKMixin, TimestampMixin):
    """One row per courier partner (Delhivery, Xpressbees, Ekart, DTDC, ...)."""

    __tablename__ = "couriers"

    code: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)  # e.g. "DELHIVERY"
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    # Detection: how do we recognise this courier's invoice sheet?
    #   {
    #     "required_headers": ["waybill", "charged weight"],  # ALL must be present (normalised)
    #     "any_headers": ["delhivery", "ewb"],                # ANY boosts confidence
    #     "courier_column_values": ["delhivery", "dlv"],      # values in an explicit 'courier' column
    #     "filename_keywords": ["delhivery"]
    #   }
    detection_signature: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)

    # Column mapping: canonical field -> list of header synonyms (normalised: lowercase, no punctuation)
    #   { "awb": ["waybill", "awb no", "tracking id"], "billed_weight": ["charged weight", "chargeable wt"],
    #     "zone_raw": ["zone"], "billed_amount": ["total amount", "amount"], "cod": ["cod charges"],
    #     "rto": ["rto"], "booked_weight": ["declared weight"], "pincode": ["destination pincode"] }
    column_mapping: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)

    # Unit / value quirks, validated by app.core.normalize.CourierUnitConfig. Keys:
    #   weight_unit "kg"|"g"|"auto", amount_includes_gst, compare_basis "total"|"ex_gst"|"freight",
    #   zone_map {courier label -> rate-card zone}, zone_rules [{prefixes, zone}] (courier's own pincode scheme),
    #   leg_rules [{field, equals|in|not_in|contains, leg}], cod_rules {field, values},
    #   multi_row {total_row, components} for invoices with several charge lines per AWB (Amazon),
    #   derived {field: {"sum": [fields]}}, awb_regex.
    unit_config: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)

    # Free-form contacts for the Couriers page (billing manager, account manager, phone...)
    contacts: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)

    rate_cards: Mapped[list[RateCard]] = relationship(back_populates="courier", cascade="all, delete-orphan")
    email_config: Mapped[EmailConfig | None] = relationship(back_populates="courier", uselist=False, cascade="all, delete-orphan")

    def __str__(self) -> str:
        return self.name

    def active_rate_card(self, on: date | None = None, service: str | None = None) -> RateCard | None:
        """Pick the rate card for a shipment. A card whose `service_pattern` matches the row's service
        (e.g. DTDC 'B2C PRIORITY', Trackon 'A', Shiprocket 'Delhivery 10K Surface') beats the generic card."""
        cards = [c for c in self.rate_cards if c.is_active]
        if on is not None:
            cards = [c for c in cards if (c.effective_from is None or c.effective_from <= on) and (c.effective_to is None or c.effective_to >= on)]
        specific = [c for c in cards if c.service_pattern and service and re.search(c.service_pattern, service, re.IGNORECASE)]
        generic = [c for c in cards if not c.service_pattern]
        pool = specific or generic
        pool.sort(key=lambda c: (c.effective_from or date.min), reverse=True)
        return pool[0] if pool else None


class RateCard(Base, PKMixin, TimestampMixin):
    """Data-driven pricing config for one courier. `config` shape depends on `price_model`
    and is validated by app.core.rate_engine schemas."""

    __tablename__ = "rate_cards"

    courier_id: Mapped[int] = mapped_column(ForeignKey("couriers.id", ondelete="CASCADE"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False, default="Default")
    price_model: Mapped[str] = mapped_column(String(32), nullable=False)  # PriceModel value
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # PROVISIONAL until a human verifies the card against the signed contract. Rows priced with an unverified
    # card carry the PROVISIONAL_RATE flag and their disputes are marked provisional.
    is_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    verified_by: Mapped[str | None] = mapped_column(String(255))
    verified_at: Mapped[date | None] = mapped_column(Date)
    source_note: Mapped[str | None] = mapped_column(Text)  # e.g. "inferred from Sep-2026 invoice"
    effective_from: Mapped[date | None] = mapped_column(Date)
    effective_to: Mapped[date | None] = mapped_column(Date)
    # Regex matched (case-insensitive) against the normalised row's `service` (product / mode / plan).
    # NULL = generic card used when no service-specific card matches.
    service_pattern: Mapped[str | None] = mapped_column(String(255))

    # Model-specific freight config. Zone keys are the labels produced by this courier's zone_map /
    # zone_rules (usually LOCAL/REGIONAL/METRO/ROI/SPECIAL) plus optional DEFAULT. (see rate_engine.py docstring for each shape)
    config: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)

    # Extras applied on top of freight:
    #   { "cod_fee": {"flat": 30, "pct": 1.5, "min": 30},  # max(flat, pct% of cod amount) unless min given
    #     "rto": {"mode": "multiplier", "value": 1.0},     # or {"mode": "flat", "value": 50} ; RTO freight
    #     "fuel_surcharge_pct": 0,
    #     "gst_pct": 18,
    #     "gst_on": ["freight", "cod_fee", "rto", "fuel"] }
    extras: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)

    courier: Mapped[Courier] = relationship(back_populates="rate_cards")

    def __str__(self) -> str:
        svc = f" [{self.service_pattern}]" if self.service_pattern else ""
        return f"{self.courier.code if self.courier else self.courier_id} / {self.name} ({self.price_model}){svc}"


class EmailConfig(Base, PKMixin, TimestampMixin):
    """Per-courier dispute email settings."""

    __tablename__ = "email_configs"
    __table_args__ = (UniqueConstraint("courier_id", name="uq_email_config_courier"),)

    courier_id: Mapped[int] = mapped_column(ForeignKey("couriers.id", ondelete="CASCADE"), nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    contact_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    to_addresses: Mapped[list[Any]] = mapped_column(default=list, nullable=False)
    cc_addresses: Mapped[list[Any]] = mapped_column(default=list, nullable=False)
    reply_to: Mapped[str | None] = mapped_column(String(255))
    subject_template: Mapped[str] = mapped_column(
        String(500), nullable=False, default="Freight dispute – {{ courier_name }} – {{ period }} ({{ dispute_count }} AWBs, ₹{{ total_disputed_amount }})"
    )
    body_template: Mapped[str] = mapped_column(Text, nullable=False, default="")
    top_n_in_body: Mapped[int] = mapped_column(Integer, nullable=False, default=25)

    courier: Mapped[Courier] = relationship(back_populates="email_config")

    def __str__(self) -> str:
        return f"EmailConfig<{self.courier_id}>"
