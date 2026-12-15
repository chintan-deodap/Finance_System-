"""Audit log helper: who did what, when."""
from __future__ import annotations

from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from app.models import AuditLog, User
from app.models.base import utcnow


def audit(
    db: Session,
    action: str,
    *,
    user: User | None = None,
    entity_type: str | None = None,
    entity_id: Any = None,
    detail: dict[str, Any] | None = None,
    request: Request | None = None,
) -> AuditLog:
    entry = AuditLog(
        created_at=utcnow(),
        user_id=user.id if user else None,
        user_email=user.email if user else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        detail=detail or {},
        ip=request.client.host if request and request.client else None,
    )
    db.add(entry)
    return entry
