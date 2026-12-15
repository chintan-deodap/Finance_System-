"""FastAPI dependencies: DB session, current user, role guards."""
from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.db import get_db
from app.models import User
from app.services.security import unsign_session

DB = Annotated[Session, Depends(get_db)]
Config = Annotated[Settings, Depends(get_settings)]


class NotAuthenticated(Exception):
    """Converted by main.py into a redirect (pages) or 401 (API)."""


class Forbidden(Exception):
    pass


def get_optional_user(request: Request, db: DB, settings: Config) -> User | None:
    uid = unsign_session(request.cookies.get(settings.session_cookie_name))
    if uid is None:
        return None
    user = db.get(User, uid)
    if user is None or not user.is_active:
        return None
    return user


def require_user(user: Annotated[User | None, Depends(get_optional_user)]) -> User:
    if user is None:
        raise NotAuthenticated()
    return user


CurrentUser = Annotated[User, Depends(require_user)]


def require_role(*roles: str):
    def _guard(user: CurrentUser) -> User:
        if user.role not in roles:
            raise Forbidden()
        return user

    return _guard


AdminUser = Annotated[User, Depends(require_role("admin"))]
# Admin or finance: needed to change courier email settings or the schedule, to send (or dry-run) dispute
# emails, and to mark a run ready to dispute. Viewers can still open and read those pages.
FinanceUser = Annotated[User, Depends(require_role("admin", "finance"))]


# ---------- Users page without sign-in, from this PC only ----------

_LOOPBACK_IPS = {"127.0.0.1", "::1"}
_PROXY_HEADERS = ("x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded", "via")
_LOOPBACK_NAMES = {"127.0.0.1", "localhost", "[::1]", "::1"}


def _hostname(value: str) -> str:
    """'127.0.0.1:5180' -> '127.0.0.1', 'http://localhost:5180' -> 'localhost', '[::1]:5180' -> '[::1]'."""
    v = value.split("://", 1)[-1].split("/", 1)[0].strip().lower()
    if v.startswith("["):
        return v.split("]", 1)[0] + "]"
    return v.rsplit(":", 1)[0] if v.count(":") == 1 else v


def is_local_request(request: Request, uploads: bool = False) -> bool:
    """True only for a request made on this PC: it comes from 127.0.0.1 / ::1, is addressed to 127.0.0.1 or
    localhost (so a web page on another name pointed at this PC is refused), and, if a browser says where the
    page came from (Origin), that page is on this PC too (so another website open in the browser is refused).
    The Vite dev proxy (frontend, 127.0.0.1:5180) keeps the browser's Host and Origin, so this still holds.
    Off unless LOCAL_NO_SIGNIN=true, and never for a request that came through a proxy."""
    if not get_settings().local_no_signin:
        return False
    if any(h in request.headers for h in _PROXY_HEADERS):
        return False
    if not request.client or request.client.host not in _LOOPBACK_IPS:
        return False
    if _hostname(request.headers.get("host", "")) not in _LOOPBACK_NAMES:
        return False
    origin = request.headers.get("origin")
    if origin and _hostname(origin) not in _LOOPBACK_NAMES:
        return False
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        ctype = request.headers.get("content-type", "")
        # File uploads are multipart forms; a browser always says where such a post comes from (Origin), so one
        # from another website was refused above. Everything else must be JSON (plain form posts never reach here).
        if not (ctype.startswith("application/json") or (uploads and ctype.startswith("multipart/form-data") and origin)):
            return False
    return True


def users_admin(request: Request, user: Annotated[User | None, Depends(get_optional_user)]) -> User | None:
    """Who may manage accounts on the React Users page: anyone on this PC (no sign-in needed), or a signed-in
    admin. Returns the signed-in admin for the audit log, or None for 'this PC' without an admin session."""
    if is_local_request(request):
        return user if user is not None and user.role == "admin" else None
    if user is None:
        raise NotAuthenticated()
    if user.role != "admin":
        raise Forbidden()
    return user


UsersAdmin = Annotated[User | None, Depends(users_admin)]


def local_or_user(request: Request, user: Annotated[User | None, Depends(get_optional_user)]) -> User | None:
    """The app's data pages (invoices, upload, downloads): no sign-in needed on this PC; elsewhere any signed-in
    account. Returns the signed-in account (for the audit log), or None for 'this PC'."""
    if is_local_request(request, uploads=True):
        return user
    if user is None:
        raise NotAuthenticated()
    return user


LocalOrUser = Annotated[User | None, Depends(local_or_user)]
