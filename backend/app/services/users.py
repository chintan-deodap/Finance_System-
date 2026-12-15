"""User accounts: the one place that creates and changes them, used by the Settings page form (routers/ops.py)
and the JSON API for the React Users page (routers/api.py).

Rules: email is the sign-in name (trimmed, lower case, unique); password at least 8 characters, stored only as
a hash; role is admin, finance or viewer. Accounts are switched off, never deleted, so the audit log keeps its
links. An admin cannot demote or switch off their own account, and the last active admin cannot be demoted or
switched off. Every change is written to the audit log as edit_user, without the password.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import AuditLog, User
from app.services.audit import audit
from app.services.security import hash_password


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)

ROLES = ("admin", "finance", "viewer")
# The five roles of the React app, and the backend access level each one gets. The backend checks only
# admin (everything, including users), finance (upload, reconcile, disputes, payments) and viewer (read only).
APP_ROLES: dict[str, str] = {
    "Super Admin": "admin",
    "Finance Manager": "finance",
    "Logistics Accounts Executive": "finance",
    "Logistics Manager": "finance",
    "Viewer / Management": "viewer",
}
# Shown for an account with no app role yet (made on the Settings page form, or before app roles existed).
DEFAULT_APP_ROLE = {"admin": "Super Admin", "finance": "Finance Manager", "viewer": "Viewer / Management"}
MIN_PASSWORD = 8
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class UserError(ValueError):
    """A change that is refused, with a message for the person; status is the HTTP code for the API."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def normalise_email(email: str) -> str:
    return (email or "").strip().lower()


def _check_password(password: str) -> None:
    if len(password) < MIN_PASSWORD:
        raise UserError(f"Password must be at least {MIN_PASSWORD} characters")


def _check_role(role: str) -> str:
    if role not in ROLES:
        raise UserError("Role must be admin, finance or viewer")
    return role


def resolve_role(role: str | None, app_role: str | None) -> tuple[str | None, str | None]:
    """(access level, app role) from what was sent. An app role sets the access level; a bare access level
    (Settings page form, older clients) clears the app role so the two never disagree."""
    if app_role is not None:
        if app_role not in APP_ROLES:
            raise UserError("Role must be one of: " + ", ".join(APP_ROLES))
        return APP_ROLES[app_role], app_role
    if role is not None:
        return _check_role(role), None
    return None, None


def app_role_of(u: User) -> str:
    return u.app_role if u.app_role in APP_ROLES and APP_ROLES[u.app_role] == u.role else DEFAULT_APP_ROLE.get(u.role, u.role)


def _other_active_admins(db: Session, target: User) -> int:
    return db.scalar(select(func.count(User.id)).where(User.role == "admin", User.is_active.is_(True), User.id != target.id)) or 0


def _audit(db: Session, actor: User | None, target: User, request: Request | None, changed: list[str], old_email: str | None = None) -> None:
    """actor None = the Users page used on this PC without signing in (logged as 'this PC')."""
    detail: dict[str, Any] = {"email": target.email, "role": target.role, "app_role": app_role_of(target), "active": target.is_active, "changed": changed}
    if actor is None:
        detail["by"] = "local user"
    if old_email:
        detail["old_email"] = old_email
    audit(db, "edit_user", user=actor, entity_type="user", entity_id=target.id, detail=detail, request=request)


def create_user(db: Session, actor: User | None, *, email: str, name: str = "", password: str, role: str = "finance", app_role: str | None = None,
                request: Request | None = None) -> User:
    email = normalise_email(email)
    if not _EMAIL.match(email):
        raise UserError("Enter a valid email address")
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise UserError(f"{email} already has an account", status=409)
    _check_password(password)
    level, app = resolve_role(role, app_role)
    u = User(email=email, name=(name or "").strip(), password_hash=hash_password(password), role=level or "finance", app_role=app, is_active=True)
    db.add(u)
    db.flush()
    _audit(db, actor, u, request, ["created"])
    return u


def update_user(db: Session, actor: User | None, target: User, *, name: str | None = None, role: str | None = None, password: str | None = None,
                is_active: bool | None = None, email: str | None = None, app_role: str | None = None, request: Request | None = None) -> User:
    """Changes only the fields given (None = keep). Returns the user; nothing is saved if a rule refuses it."""
    if email is not None:
        email = normalise_email(email)
        if not _EMAIL.match(email):
            raise UserError("Enter a valid email address")
        if email != target.email and db.scalar(select(User.id).where(User.email == email, User.id != target.id)) is not None:
            raise UserError(f"{email} already has an account", status=409)
    send_app = app_role is not None or role is not None
    role, app_role = resolve_role(role, app_role)
    if password:
        _check_password(password)
    losing_admin = target.role == "admin" and target.is_active and ((role is not None and role != "admin") or is_active is False)
    if losing_admin and actor is not None and target.id == actor.id:
        raise UserError("You cannot remove admin access from, or switch off, your own account")
    if losing_admin and _other_active_admins(db, target) == 0:
        raise UserError("At least one active admin must remain")
    changed: list[str] = []
    old_email = target.email
    if email is not None and email != target.email:
        target.email = email
        changed.append("email")
    if name is not None and name.strip() != target.name:
        target.name = name.strip()
        changed.append("name")
    if send_app:
        # A bare access level (Settings page form) keeps the app role it already has when that still fits.
        if app_role is None and target.app_role and APP_ROLES.get(target.app_role) == role:
            app_role = target.app_role
        before = (target.role, app_role_of(target))
        target.role, target.app_role = role, app_role
        if (target.role, app_role_of(target)) != before:
            changed.append("role")
    if is_active is not None and is_active != target.is_active:
        target.is_active = is_active
        changed.append("activated" if is_active else "deactivated")
    if password:
        target.password_hash = hash_password(password)
        changed.append("password_reset")
    if (password or is_active) and (target.failed_logins or target.locked_until):
        target.failed_logins, target.locked_until = 0, None  # an admin reset or re-activation unlocks the account
        changed.append("unlocked")
    if changed:
        db.flush()
        _audit(db, actor, target, request, changed, old_email=old_email if "email" in changed else None)
    return target


def user_rows(db: Session) -> list[dict[str, Any]]:
    """Every account for the Users page, with its last sign-in from the audit log. No password hashes."""
    last = dict(db.execute(select(AuditLog.user_id, func.max(AuditLog.created_at)).where(AuditLog.action == "login", AuditLog.user_id.is_not(None)).group_by(AuditLog.user_id)).all())
    out = []
    for u in db.scalars(select(User).order_by(User.is_active.desc(), User.name, User.email)).all():
        seen = last.get(u.id)
        out.append({"id": u.id, "email": u.email, "name": u.name, "role": u.role, "app_role": app_role_of(u), "is_active": u.is_active,
                    "created_at": u.created_at.isoformat() if u.created_at else None, "updated_at": u.updated_at.isoformat() if u.updated_at else None,
                    "last_login": seen.isoformat() if seen else None,
                    "locked_until": _aware(u.locked_until).isoformat() if u.locked_until and _aware(u.locked_until) > datetime.now(timezone.utc) else None})
    return out


# ---------- The admin login kept in backend/.env ----------

DEFAULT_ADMIN = ("admin@example.com", "admin123")


def ensure_env_admin(db: Session) -> str | None:
    """Make the ADMIN_EMAIL / ADMIN_PASSWORD account in backend/.env a working, active admin (run at every start).
    Creates it, or brings an existing one back to admin / active / the .env password. Does nothing while .env
    still has the built-in defaults or a password shorter than MIN_PASSWORD. Never logs or stores the password itself.
    Returns 'created', 'updated' or None."""
    from app.config import get_settings
    from app.services.security import hash_password, verify_password

    s = get_settings()
    email, password = normalise_email(s.admin_email or ""), s.admin_password or ""
    if not email or "@" not in email or len(password) < MIN_PASSWORD or (email, password) == DEFAULT_ADMIN:
        return None
    u = db.scalar(select(User).where(func.lower(User.email) == email))
    if u is None:
        u = User(email=email, name="Admin", password_hash=hash_password(password), role="admin", is_active=True, app_role="Super Admin")
        db.add(u)
        db.flush()
        changed = ["created"]
    else:
        changed = []
        if not verify_password(password, u.password_hash):
            u.password_hash = hash_password(password)
            changed.append("password")
        if u.role != "admin":
            u.role, u.app_role = "admin", "Super Admin"
            changed.append("role")
        if not u.is_active:
            u.is_active = True
            changed.append("active")
        if not changed:
            return None
    audit(db, "edit_user", entity_type="user", entity_id=u.id, detail={"email": email, "changed": changed, "by": "backend/.env (ADMIN_EMAIL)"})
    db.commit()
    return "created" if changed == ["created"] else "updated"
