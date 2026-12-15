"""Step 8 pages: rate cards (edit validation, PROVISIONAL/VERIFIED lifecycle), couriers (config validation),
logs, vendor payments, settings/users. Runs on the disposable test database."""
from __future__ import annotations

import json
from urllib.parse import unquote

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.models import AuditLog, Courier, RateCard, User, VendorPayment


@pytest.fixture
def client(db):
    from app.main import app

    c = TestClient(app)
    c.post("/login", data={"email": "admin@example.com", "password": "admin123"})
    return c


def test_pages_render(client):
    for url in ("/ratecards", "/couriers", "/couriers/new", "/logs", "/logs?tab=audit", "/payments", "/payments/new", "/settings", "/emails", "/emails/schedule", "/emails/history"):
        assert client.get(url).status_code == 200, url


def test_ratecard_provisional_badge_edit_validation_and_verify_lifecycle(client, db):
    card = db.scalar(select(RateCard).join(Courier).where(Courier.code == "TRACKON", RateCard.name == "Air"))
    assert not card.is_verified
    page = client.get("/ratecards").text
    assert page.count("PROVISIONAL") >= 14  # every seeded card is provisional
    r = client.get(f"/ratecards/{card.id}")
    assert r.status_code == 200 and "Sample totals" in r.text and "Mark verified" in r.text
    base = {"card_id": card.id, "courier_id": card.courier_id, "name": "Air", "price_model": "per_500g", "service_pattern": r"^A\b|air", "extras": json.dumps(card.extras), "is_active": "on", "config": json.dumps(card.config)}
    # invalid JSON and invalid config are refused with a readable message
    r = client.post("/ratecards/save", data={**base, "config": "{not json"}, follow_redirects=False)
    assert "invalid JSON" in unquote(r.headers["location"])
    r = client.post("/ratecards/save", data={**base, "config": json.dumps({"zones": {"DEFAULT": {"rate_per_500g": -1}}})}, follow_redirects=False)
    assert "invalid rate card" in unquote(r.headers["location"])
    r = client.post("/ratecards/save", data={**base, "service_pattern": "(unclosed"}, follow_redirects=False)
    assert "err=1" in r.headers["location"]
    # valid edit saves and is audited
    r = client.post("/ratecards/save", data={**base, "config": json.dumps({"zones": {"DEFAULT": {"rate_per_500g": 28}}})}, follow_redirects=False)
    assert r.status_code == 303 and "Saved" in unquote(r.headers["location"])
    db.expire_all()
    assert card.config["zones"]["DEFAULT"]["rate_per_500g"] == 28
    # verify needs the typed word; then VERIFIED; editing pricing afterwards makes it PROVISIONAL again
    r = client.post(f"/ratecards/{card.id}/verify", data={"action": "verify", "confirm": "no"}, follow_redirects=False)
    assert "Type VERIFIED" in unquote(r.headers["location"])
    r = client.post(f"/ratecards/{card.id}/verify", data={"action": "verify", "confirm": "VERIFIED", "note": "contract 2026/04"}, follow_redirects=False)
    db.expire_all()
    assert card.is_verified and card.verified_by == "admin@example.com" and "contract 2026/04" in card.source_note
    assert "VERIFIED" in client.get(f"/ratecards/{card.id}").text
    r = client.post("/ratecards/save", data={**base, "config": json.dumps({"zones": {"DEFAULT": {"rate_per_500g": 29}}})}, follow_redirects=False)
    db.expire_all()
    assert not card.is_verified and "re-verify" in card.source_note and "PROVISIONAL" in unquote(r.headers["location"])
    assert db.scalar(select(AuditLog).where(AuditLog.action == "verify_rate_card")) is not None
    # non-admin cannot verify
    db.add(User(email="fin@example.com", password_hash=__import__("app.services.security", fromlist=["hash_password"]).hash_password("finance123"), role="finance"))
    db.commit()
    c2 = TestClient(client.app)
    c2.post("/login", data={"email": "fin@example.com", "password": "finance123"})
    r = c2.post(f"/ratecards/{card.id}/verify", data={"action": "verify", "confirm": "VERIFIED"}, follow_redirects=False)
    assert "Only an admin" in unquote(r.headers["location"])


def test_new_ratecard_and_courier_save_validation(client, db):
    courier = db.scalar(select(Courier).where(Courier.code == "DTDC"))
    assert client.get(f"/ratecards/new?courier_id={courier.id}").status_code == 200
    r = client.post("/ratecards/save", data={"card_id": 0, "courier_id": courier.id, "name": "Test", "price_model": "surface_min3", "service_pattern": "", "config": json.dumps({"zones": {"DEFAULT": {"min_charge": 40, "per_kg_after": 10}}}), "extras": "{}"}, follow_redirects=False)
    assert r.status_code == 303
    db.expire_all()
    assert any(rc.name == "Test" and not rc.is_verified and not rc.is_active for rc in courier.rate_cards)
    # courier config validation
    base = {"courier_id": courier.id, "code": "DTDC", "name": "DTDC", "is_active": "on", "detection_signature": json.dumps(courier.detection_signature), "column_mapping": json.dumps(courier.column_mapping), "contacts": "{}"}
    r = client.post("/couriers/save", data={**base, "unit_config": json.dumps({"weight_unit": "lbs"})}, follow_redirects=False)
    assert "err=1" in r.headers["location"]
    r = client.post("/couriers/save", data={**base, "unit_config": json.dumps(courier.unit_config), "column_mapping": json.dumps({"awb": "not a list"})}, follow_redirects=False)
    assert "must be a list" in unquote(r.headers["location"])
    r = client.post("/couriers/save", data={**base, "unit_config": json.dumps({**courier.unit_config, "compare_basis": "ex_gst"}), "notes": "edited"}, follow_redirects=False)
    assert "Saved" in unquote(r.headers["location"])
    db.expire_all()
    assert courier.unit_config["compare_basis"] == "ex_gst" and courier.notes == "edited"
    # new courier with duplicate code refused
    r = client.post("/couriers/save", data={"courier_id": 0, "code": "dtdc", "name": "Dup", "detection_signature": "{}", "column_mapping": "{}", "unit_config": "{}", "contacts": "{}"}, follow_redirects=False)
    assert "already exists" in unquote(r.headers["location"])
    r = client.post("/couriers/save", data={"courier_id": 0, "code": "bluedart", "name": "Blue Dart", "detection_signature": json.dumps({"required_headers": ["awb no"]}), "column_mapping": json.dumps({"awb": ["awb no"]}), "unit_config": "{}", "contacts": "{}", "is_active": "on"}, follow_redirects=False)
    assert db.scalar(select(Courier).where(Courier.code == "BLUEDART")) is not None


def test_vendor_payments_status_and_summary(client, db):
    courier = db.scalar(select(Courier).where(Courier.code == "EKART"))
    r = client.post("/payments/save", data={"payment_id": 0, "courier_id": courier.id, "invoice_no": "EK-1", "invoice_date": "2026-09-30", "period": "2026-09", "invoice_amount": "1000", "disputed_amount": "100", "credit_note_amount": "100", "paid_amount": "0"}, follow_redirects=False)
    assert r.status_code == 303
    p = db.scalar(select(VendorPayment).where(VendorPayment.invoice_no == "EK-1"))
    assert p.status == "pending" and p.payable_amount == 900.0
    client.post("/payments/save", data={"payment_id": p.id, "courier_id": courier.id, "invoice_no": "EK-1", "invoice_amount": "1000", "disputed_amount": "100", "credit_note_amount": "100", "paid_amount": "400"}, follow_redirects=False)
    db.expire_all()
    assert p.status == "partial"
    client.post("/payments/save", data={"payment_id": p.id, "courier_id": courier.id, "invoice_no": "EK-1", "invoice_amount": "1000", "disputed_amount": "100", "credit_note_amount": "100", "paid_amount": "900", "paid_on": "2026-10-15"}, follow_redirects=False)
    db.expire_all()
    assert p.status == "paid"
    page = client.get("/payments").text
    assert "EK-1" in page and "₹900" in page
    assert client.get(f"/payments/{p.id}").status_code == 200


def test_logs_and_settings_users(client, db):
    assert "login" in client.get("/logs?tab=audit&action=login").text
    r = client.post("/settings/users", data={"email": "New@Example.com", "name": "N", "password": "short", "role": "viewer"}, follow_redirects=False)
    assert "at least 8" in unquote(r.headers["location"])
    r = client.post("/settings/users", data={"email": "New@Example.com", "name": "N", "password": "longenough1", "role": "viewer"}, follow_redirects=False)
    u = db.scalar(select(User).where(User.email == "new@example.com"))
    assert u is not None and u.role == "viewer"
    assert "new@example.com" in client.get("/settings").text
    assert "***" in client.get("/settings").text or "sqlite" in client.get("/settings").text
