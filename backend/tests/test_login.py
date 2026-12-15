"""Sign-in for everyone: LOCAL_NO_SIGNIN is off by default, never trusted behind a proxy, and the login page's public
summary shows counts only."""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.config import Settings


def _local(**kw):
    from app.main import app

    return TestClient(app, base_url="http://127.0.0.1:5180", client=("127.0.0.1", 50123), **kw)


@pytest.fixture
def signin_required(monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "local_no_signin", False)


def test_default_is_everyone_signs_in():
    assert Settings.model_fields["local_no_signin"].default is False


def test_this_pc_needs_sign_in_when_the_setting_is_off(db, signin_required):
    c = _local()
    assert c.get("/api/access").json() == {"local": False, "user": None}
    for path in ("/api/users", "/api/invoices", "/api/sync", "/api/recon/summary", "/api/disputes", "/api/extract/jobs"):
        assert c.get(path).status_code == 401, path
    assert c.post("/api/users", json={"email": "x@deodap.com", "password": "long-enough-1", "app_role": "Viewer / Management"}).status_code == 401
    assert c.post("/api/recon/upload", data={"period": "2026-09"}, files={"files": ("a.csv", b"x", "text/csv")}, headers={"Origin": "http://127.0.0.1:5180"}).status_code == 401
    # signing in opens them
    assert c.post("/api/auth/login", json={"email": "admin@example.com", "password": "admin123"}).status_code == 200
    assert c.get("/api/access").json()["user"]["email"] == "admin@example.com"
    assert c.get("/api/users").status_code == 200 and c.get("/api/invoices").status_code == 200


def test_proxy_requests_are_never_this_pc(db):
    c = _local()
    assert c.get("/api/access").json()["local"] is True  # setting on (test default), straight from this PC
    for h in ({"X-Forwarded-For": "203.0.113.9"}, {"Forwarded": "for=203.0.113.9"}, {"Via": "1.1 proxy"}, {"X-Real-IP": "203.0.113.9"}, {"X-Forwarded-Host": "finance.example"}):
        assert c.get("/api/access", headers=h).json()["local"] is False, h
        assert c.get("/api/users", headers=h).status_code == 401, h


def test_public_summary_has_counts_only(db, signin_required):
    from app.models import Shipment

    db.add(Shipment(awb="P1", booked_weight_kg=0.5, source="ship_portal", review_flags=[], cod_amount=999))
    db.commit()
    s = _local().get("/api/public/summary")
    assert s.status_code == 200
    j = s.json()
    assert set(j) == {"couriers", "invoices", "invoice_lines", "latest_month", "bookings", "last_sync", "last_reconciliation"}
    assert j["bookings"] == 1 and isinstance(j["couriers"], list)
    text = json.dumps(j)
    assert "admin@example.com" not in text and "999" not in text and "billed" not in text


def test_admin_login_from_env_is_created_and_repaired(db, monkeypatch):
    from sqlalchemy import select

    from app.config import get_settings
    from app.models import AuditLog, User
    from app.services.users import ensure_env_admin

    s = get_settings()
    monkeypatch.setattr(s, "admin_email", "admin@example.com")
    monkeypatch.setattr(s, "admin_password", "admin123")
    assert ensure_env_admin(db) is None  # the built-in defaults are never applied
    monkeypatch.setattr(s, "admin_email", "Admin@DeoDap.local")
    monkeypatch.setattr(s, "admin_password", "short")
    assert ensure_env_admin(db) is None  # too short
    monkeypatch.setattr(s, "admin_password", "Env-Pass-2026!")
    assert ensure_env_admin(db) == "created"
    u = db.scalar(select(User).where(User.email == "admin@deodap.local"))
    assert u.role == "admin" and u.is_active and u.app_role == "Super Admin"
    assert ensure_env_admin(db) is None  # nothing to change
    u.is_active, u.role = False, "viewer"
    db.commit()
    assert ensure_env_admin(db) == "updated"
    db.refresh(u)
    assert u.is_active and u.role == "admin"
    monkeypatch.setattr(s, "admin_password", "Changed-In-Env-1")
    assert ensure_env_admin(db) == "updated"
    c = _local()
    assert c.post("/api/auth/login", json={"email": "admin@deodap.local", "password": "Env-Pass-2026!"}).status_code == 401
    assert c.post("/api/auth/login", json={"email": "ADMIN@deodap.local", "password": "Changed-In-Env-1"}).status_code == 200
    logs = db.scalars(select(AuditLog).where(AuditLog.action == "edit_user")).all()
    assert [l.detail["changed"] for l in logs] == [["created"], ["role", "active"], ["password"]]
    assert "Changed-In-Env-1" not in str([l.detail for l in logs]) and "Env-Pass-2026!" not in str([l.detail for l in logs])
