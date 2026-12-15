"""Declarative base, shared mixins and enums for all ORM models."""
from __future__ import annotations

import enum
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import JSON, DateTime, Integer, MetaData, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# Deterministic constraint names so Alembic batch mode (SQLite) can drop/alter them.
NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    """Base for all models. JSON columns are portable across SQLite and Postgres."""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)
    type_annotation_map = {dict[str, Any]: JSON, list[Any]: JSON}


class PKMixin:
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), default=utcnow, onupdate=utcnow, nullable=False
    )


# ---- Domain enums (stored as short strings for portability) ----


class Zone(str, enum.Enum):
    LOCAL = "LOCAL"
    REGIONAL = "REGIONAL"
    METRO = "METRO"
    ROI = "ROI"
    SPECIAL = "SPECIAL"


class PriceModel(str, enum.Enum):
    BASE_ADD = "base_add"
    WEIGHT_SLABS = "weight_slabs"
    PER_500G = "per_500g"
    SURFACE_MIN3 = "surface_min3"
    PER_KG_TIERS = "per_kg_tiers"


class DisputeType(str, enum.Enum):
    NONE = "none"
    WEIGHT = "weight"
    RATE = "rate"
    BOTH = "both"


class Severity(str, enum.Enum):
    GREEN = "green"
    ORANGE = "orange"
    RED = "red"


class DisputeStatus(str, enum.Enum):
    RAISED = "raised"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    CREDITED = "credited"


class UploadStatus(str, enum.Enum):
    PENDING = "pending"
    PARSING = "parsing"
    RECONCILING = "reconciling"
    DONE = "done"
    FAILED = "failed"


class RunStatus(str, enum.Enum):
    DRAFT = "draft"  # just reconciled, under review
    READY_TO_DISPUTE = "ready_to_dispute"  # approved for dispute emails (scheduler may pick up)
    DISPUTED = "disputed"  # emails sent
    CLOSED = "closed"


class EmailStatus(str, enum.Enum):
    DRY_RUN = "dry_run"
    SENT = "sent"
    FAILED = "failed"
    SKIPPED = "skipped"  # kill-switch off or no recipients


class EmailTrigger(str, enum.Enum):
    MANUAL = "manual"
    SCHEDULED = "scheduled"
    RETRY = "retry"  # a failed email sent again (React Mail History)


class PaymentStatus(str, enum.Enum):
    PENDING = "pending"
    PARTIAL = "partial"
    PAID = "paid"
