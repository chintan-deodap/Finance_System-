"""Wrong-password protection for both sign-in forms (the React login and the backend's own /login page).

Per account: MAX_FAILS wrong passwords in a row lock the account for LOCK_MINUTES. While it is locked even the
right password is refused, so guessing cannot go on. A correct sign-in resets the count; an admin resetting the
password or switching the account on again (Users page) unlocks it at once.
Per computer (IP address): more than IP_MAX_FAILS wrong sign-ins within IP_WINDOW are refused for the rest of
the window, whatever email is tried, so nobody can try many accounts or unknown emails.
Every refusal is written to the audit log (login_failed / login_locked / login_blocked); passwords never are.
"""
from __future__ import annotations

import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User
from app.services.audit import audit
from app.services.security import verify_password

MAX_FAILS = 5
LOCK_MINUTES = 15
IP_MAX_FAILS = 20
IP_WINDOW = 15 * 60  # seconds

_ip_fails: dict[str, deque[float]] = {}
_lock = threading.Lock()
GENERIC = "Invalid email or password"


class LoginRefused(Exception):
    def __init__(self, message: str, status: int):
        super().__init__(message)
        self.status = status


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(d: datetime | None) -> datetime | None:
    return d if d is None or d.tzinfo else d.replace(tzinfo=timezone.utc)


def _ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _ip_count(ip: str) -> int:
    cut = time.monotonic() - IP_WINDOW
    with _lock:
        q = _ip_fails.get(ip)
        if not q:
            return 0
        while q and q[0] < cut:
            q.popleft()
        return len(q)


def _ip_fail(ip: str) -> None:
    with _lock:
        _ip_fails.setdefault(ip, deque()).append(time.monotonic())


def reset_for_tests() -> None:
    with _lock:
        _ip_fails.clear()


def _until_text(d: datetime) -> str:
    mins = max(1, int((d - _now()).total_seconds() // 60) + 1)
    return f"about {mins} minute{'s' if mins != 1 else ''}"


def check_login(db: Session, request: Request, email: str, password: str) -> User:
    """The user when email and password are right and nothing blocks the sign-in; LoginRefused otherwise.
    Commits the audit entries and counters itself (a refused sign-in must still be recorded)."""
    email_n = (email or "").strip().lower()
    ip = _ip(request)
    if _ip_count(ip) >= IP_MAX_FAILS:
        audit(db, "login_blocked", detail={"email": email_n, "reason": "too many wrong sign-ins from this computer"}, request=request)
        db.commit()
        raise LoginRefused("Too many wrong sign-ins from this computer. Wait 15 minutes and try again.", 429)
    user = db.scalar(select(User).where(User.email == email_n))
    if user is not None and user.is_active:
        locked = _aware(user.locked_until)
        if locked and locked > _now():
            audit(db, "login_locked", user=user, detail={"email": email_n, "until": locked.isoformat()}, request=request)
            db.commit()
            raise LoginRefused(f"This account is locked after {MAX_FAILS} wrong passwords. Try again in {_until_text(locked)}, or ask an admin to reset the password.", 423)
    if not user or not user.is_active or not verify_password(password, user.password_hash):
        _ip_fail(ip)
        detail: dict = {"email": email_n}
        if user is not None and user.is_active:
            user.failed_logins = (user.failed_logins or 0) + 1
            detail["fails_in_a_row"] = user.failed_logins
            if user.failed_logins >= MAX_FAILS:
                user.locked_until = _now() + timedelta(minutes=LOCK_MINUTES)
                user.failed_logins = 0
                detail["locked_until"] = user.locked_until.isoformat()
        audit(db, "login_failed", detail=detail, request=request)
        db.commit()
        if "locked_until" in detail:
            raise LoginRefused(f"Wrong password {MAX_FAILS} times: this account is locked for {LOCK_MINUTES} minutes.", 423)
        raise LoginRefused(GENERIC, 401)
    if user.failed_logins or user.locked_until:
        user.failed_logins, user.locked_until = 0, None
    audit(db, "login", user=user, request=request)
    db.commit()
    return user


def unlock(user: User) -> None:
    user.failed_logins, user.locked_until = 0, None
