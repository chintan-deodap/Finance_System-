"""Upload log, reconciliation runs and per-row results."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, PKMixin, TimestampMixin


class UploadBatch(Base, PKMixin, TimestampMixin):
    """Upload log: one row per uploaded invoice file (or shipments import)."""

    __tablename__ = "upload_batches"

    kind: Mapped[str] = mapped_column(String(16), nullable=False, default="invoice")  # invoice | shipments
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_path: Mapped[str | None] = mapped_column(String(500))
    size_bytes: Mapped[int | None] = mapped_column(Integer)
    file_sha256: Mapped[str | None] = mapped_column(String(64), index=True)
    duplicate_of_id: Mapped[int | None] = mapped_column(ForeignKey("upload_batches.id", ondelete="SET NULL"))  # same bytes uploaded before
    uploaded_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")  # UploadStatus
    progress_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    progress_msg: Mapped[str | None] = mapped_column(String(255))

    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sheets_parsed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    couriers_detected: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)  # {"DELHIVERY": 120, "UNKNOWN": 3}
    unmatched_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)  # rows with no courier detected
    outcome: Mapped[str | None] = mapped_column(Text)
    error: Mapped[str | None] = mapped_column(Text)
    meta: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)  # per-sheet: header row, invoice no/period found in preamble
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    run_id: Mapped[int | None] = mapped_column(ForeignKey("recon_runs.id", ondelete="SET NULL"))
    run: Mapped[ReconRun | None] = relationship(back_populates="uploads", foreign_keys=[run_id])

    def __str__(self) -> str:
        return self.filename


class ReconRun(Base, PKMixin, TimestampMixin):
    """One reconciliation pipeline execution over N uploaded files (all couriers together)."""

    __tablename__ = "recon_runs"

    label: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    period: Mapped[str] = mapped_column(String(7), nullable=False, index=True)  # invoice month "YYYY-MM"
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="draft")  # RunStatus
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    total_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_billed: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    total_expected: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    total_overbilled: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    weight_disputes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rate_disputes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # per-courier summary cache: {"DELHIVERY": {"rows":..,"overbilled":..,"weight_disputes":..,"rate_disputes":..}}
    courier_summary: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)
    provisional_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)  # rows priced with unverified rate cards
    unmatched_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)  # AWBs with no booking record
    duplicate_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)  # AWB repeated in this run or disputed earlier
    is_test_data: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # any row matched a SYNTHETIC booking

    uploads: Mapped[list[UploadBatch]] = relationship(back_populates="run", foreign_keys=[UploadBatch.run_id])
    rows: Mapped[list[ReconRow]] = relationship(back_populates="run", cascade="all, delete-orphan", passive_deletes=True)

    def __str__(self) -> str:
        return f"Run #{self.id} {self.period} {self.label}".strip()


class ReconRow(Base, PKMixin):
    """One normalised invoice line + its reconciliation verdict. Everything needed to audit the number."""

    __tablename__ = "recon_rows"
    __table_args__ = (
        Index("ix_recon_rows_run_courier", "run_id", "courier_id"),
        Index("ix_recon_rows_awb", "awb"),
    )

    run_id: Mapped[int] = mapped_column(ForeignKey("recon_runs.id", ondelete="CASCADE"), nullable=False)
    courier_id: Mapped[int | None] = mapped_column(ForeignKey("couriers.id", ondelete="SET NULL"))
    courier_code: Mapped[str] = mapped_column(String(32), nullable=False, default="UNKNOWN")
    rate_card_id: Mapped[int | None] = mapped_column(ForeignKey("rate_cards.id", ondelete="SET NULL"))
    shipment_id: Mapped[int | None] = mapped_column(ForeignKey("shipments.id", ondelete="SET NULL"))

    # Provenance
    awb: Mapped[str] = mapped_column(String(64), nullable=False)
    order_ref: Mapped[str | None] = mapped_column(String(64))
    invoice_no: Mapped[str | None] = mapped_column(String(64))
    service: Mapped[str | None] = mapped_column(String(120))  # product / mode / plan as billed (DTDC sub-product, Trackon A/S, Shiprocket plan)
    leg: Mapped[str] = mapped_column(String(8), nullable=False, default="forward")  # forward | rto | reverse
    source_file: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    source_sheet: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    row_no: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    raw: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)  # original row as parsed

    # Weights (kg)
    booked_weight_kg: Mapped[float | None] = mapped_column(Numeric(10, 3))  # from shipments table (or invoice declared)
    volumetric_kg: Mapped[float | None] = mapped_column(Numeric(10, 3))
    chargeable_kg: Mapped[float | None] = mapped_column(Numeric(10, 3))
    expected_slab_kg: Mapped[float | None] = mapped_column(Numeric(10, 3))
    billed_weight_kg: Mapped[float | None] = mapped_column(Numeric(10, 3))  # as per invoice (normalised to kg)
    billed_slab_kg: Mapped[float | None] = mapped_column(Numeric(10, 3))
    weight_overbilled_kg: Mapped[float] = mapped_column(Numeric(10, 3), nullable=False, default=0)

    # Zones
    zone_raw: Mapped[str | None] = mapped_column(String(32))  # as printed on invoice
    billed_zone: Mapped[str | None] = mapped_column(String(16))  # courier code mapped to canonical
    expected_zone: Mapped[str | None] = mapped_column(String(16))  # computed from destination pincode
    zone_override: Mapped[str | None] = mapped_column(String(16))  # manual override (wins when set)
    canonical_zone: Mapped[str | None] = mapped_column(String(16))  # our 5-zone view of the destination, for reporting
    dest_pincode: Mapped[str | None] = mapped_column(String(10))
    dest_city: Mapped[str | None] = mapped_column(String(64))
    dest_state: Mapped[str | None] = mapped_column(String(64))

    # Money (INR) as billed, broken into components where the invoice gives them
    billed_amount: Mapped[float] = mapped_column(Numeric(14, 4), nullable=False, default=0)  # invoice precision (Ekart: 4 decimals)
    billed_freight: Mapped[float | None] = mapped_column(Numeric(12, 2))
    billed_cod_fee: Mapped[float | None] = mapped_column(Numeric(12, 2))
    billed_rto: Mapped[float | None] = mapped_column(Numeric(12, 2))
    billed_fuel: Mapped[float | None] = mapped_column(Numeric(12, 2))
    billed_gst: Mapped[float | None] = mapped_column(Numeric(12, 2))
    is_credit: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # negative/reversal line: excluded from overcharge
    expected_freight: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False, default=0)
    expected_extras: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)  # {"cod_fee":..,"rto":..,"fuel":..,"gst":..}
    expected_amount: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False, default=0)
    amount_overbilled: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False, default=0)
    overcharge_pct: Mapped[float] = mapped_column(Numeric(8, 2), nullable=False, default=0)

    is_cod: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    cod_amount: Mapped[float | None] = mapped_column(Numeric(12, 2))
    is_rto: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    # Verdict
    dispute_type: Mapped[str] = mapped_column(String(8), nullable=False, default="none")  # DisputeType
    severity: Mapped[str] = mapped_column(String(8), nullable=False, default="green")  # Severity
    flags: Mapped[list[Any]] = mapped_column(default=list, nullable=False)  # ["GRAMS_GUARD", "SHIPMENT_NOT_FOUND", "ZONE_MISMATCH", ...]
    formula: Mapped[dict[str, Any]] = mapped_column(default=dict, nullable=False)  # exact steps used (audit trail)
    notes: Mapped[str | None] = mapped_column(Text)

    run: Mapped[ReconRun] = relationship(back_populates="rows")
    dispute: Mapped[Dispute | None] = relationship(back_populates="recon_row", uselist=False, cascade="all, delete-orphan")


class Dispute(Base, PKMixin, TimestampMixin):
    """Disputes register: lifecycle tracking of a disputed row."""

    __tablename__ = "disputes"
    __table_args__ = (Index("ix_disputes_courier_awb_leg", "courier_code", "awb", "leg"),)

    recon_row_id: Mapped[int] = mapped_column(ForeignKey("recon_rows.id", ondelete="CASCADE"), unique=True, nullable=False)
    run_id: Mapped[int] = mapped_column(ForeignKey("recon_runs.id", ondelete="CASCADE"), index=True, nullable=False)
    courier_id: Mapped[int | None] = mapped_column(ForeignKey("couriers.id", ondelete="SET NULL"), index=True)
    courier_code: Mapped[str] = mapped_column(String(32), nullable=False, default="UNKNOWN")
    awb: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    leg: Mapped[str] = mapped_column(String(8), nullable=False, default="forward")
    is_provisional: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # priced with an unverified rate card
    invoice_no: Mapped[str | None] = mapped_column(String(64))
    billed_amount: Mapped[float | None] = mapped_column(Numeric(14, 4))  # as on the recon line
    # History: a corrected/re-issued invoice line for an AWB disputed before creates a NEW dispute linked to the old one.
    previous_dispute_id: Mapped[int | None] = mapped_column(ForeignKey("disputes.id", ondelete="SET NULL"))

    dispute_type: Mapped[str] = mapped_column(String(8), nullable=False)
    disputed_amount: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="raised", index=True)  # DisputeStatus
    credited_amount: Mapped[float | None] = mapped_column(Numeric(12, 2))
    courier_reference: Mapped[str | None] = mapped_column(String(120))  # courier's ticket / credit note no.
    notes: Mapped[str | None] = mapped_column(Text)
    next_follow_up: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    emailed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    recon_row: Mapped[ReconRow] = relationship(back_populates="dispute")
    followups: Mapped[list[DisputeFollowUp]] = relationship(back_populates="dispute", cascade="all, delete-orphan", order_by="DisputeFollowUp.created_at")


class DisputeFollowUp(Base, PKMixin, TimestampMixin):
    __tablename__ = "dispute_followups"

    dispute_id: Mapped[int] = mapped_column(ForeignKey("disputes.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    note: Mapped[str] = mapped_column(Text, nullable=False)
    status_after: Mapped[str | None] = mapped_column(String(16))

    dispute: Mapped[Dispute] = relationship(back_populates="followups")
