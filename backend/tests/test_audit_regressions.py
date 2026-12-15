"""Regression tests for defects found in the final audit (2026-12-08). Each test names the bug it pins."""
from __future__ import annotations

import io
import time
from urllib.parse import unquote

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.normalize import NormalizedRow
from app.core.recon import Thresholds, reconcile_row, summarise
from app.models import Courier, Dispute, DisputeFollowUp, RateCard, ReconRow, ReconRun, Shipment, User
from app.services.security import hash_password
from tests.test_ui import DELHIVERY_CSV, SHIP_CSV


@pytest.fixture
def client(db):
    from app.main import app

    c = TestClient(app)
    c.post("/login", data={"email": "admin@example.com", "password": "admin123"})
    return c


def _run(client, db) -> int:
    client.post("/upload/shipments", files={"file": ("shippanel.csv", SHIP_CSV.encode(), "text/csv")}, data={"data_source": "excel"})
    r = client.post("/upload", files=[("files", ("delhivery.csv", DELHIVERY_CSV.encode(), "text/csv"))], data={"period": "2026-09"}, follow_redirects=False)
    return int(r.headers["location"].rsplit("/", 1)[1])


# ---------------------------------------------------------------- routing / security


def test_bug_admin_routers_were_not_mounted(client):
    """main.py had lost the config and ops routers: /ratecards, /couriers, /payments, /logs, /settings returned 404."""
    for url in ("/ratecards", "/couriers", "/payments", "/logs", "/settings"):
        assert client.get(url).status_code == 200, url


def test_bug_login_open_redirect(db):
    from app.main import app

    c = TestClient(app)
    for evil in ("//evil.example.com", "/\\evil.example.com", "https://evil.example.com"):
        r = c.post("/login", data={"email": "admin@example.com", "password": "admin123", "next": evil}, follow_redirects=False)
        assert r.headers["location"] == "/", evil
    r = c.post("/login", data={"email": "admin@example.com", "password": "admin123", "next": "/disputes?status=raised"}, follow_redirects=False)
    assert r.headers["location"] == "/disputes?status=raised"


def test_bug_badge_did_not_escape_labels():
    from app.templating import badge, flags_html

    assert "<script>" not in str(badge("<script>alert(1)</script>"))
    assert "&lt;img" in str(flags_html(["<img src=x onerror=alert(1)>"]))


def test_bug_viewer_role_could_write(client, db):
    db.add(User(email="viewer@example.com", name="V", password_hash=hash_password("viewer1234"), role="viewer"))
    db.commit()
    from app.main import app

    v = TestClient(app)
    v.post("/login", data={"email": "viewer@example.com", "password": "viewer1234"})
    assert v.get("/disputes").status_code == 200
    for url, data in (("/disputes/bulk", {"status": "accepted", "ids": ["1"]}), ("/payments/save", {"courier_id": 1, "invoice_no": "X"}), ("/ratecards/1/verify", {"action": "verify", "confirm": "VERIFIED"}), ("/emails/dispatch", {"run_id": 1})):
        assert v.post(url, data=data, follow_redirects=False).status_code == 403, url
    assert v.post("/logout", follow_redirects=False).status_code == 303  # logout still allowed


def test_bug_sqladmin_could_bypass_verification_and_schedule(client, db):
    """sqladmin allowed editing RateCard.is_verified and ScheduleSetting.enabled without the typed confirmations."""
    from app.admin import CourierAdmin, DisputeAdmin, RateCardAdmin, ScheduleAdmin, UserAdmin, VendorPaymentAdmin

    for view in (RateCardAdmin, ScheduleAdmin, CourierAdmin, DisputeAdmin, VendorPaymentAdmin, UserAdmin):
        assert view.can_edit is False and view.can_create is False and view.can_delete is False, view.__name__
    card = db.scalar(select(RateCard))
    r = client.post(f"/admin/rate-card/edit/{card.id}", data={"is_verified": "y"}, follow_redirects=False)
    db.expire_all()
    assert r.status_code in (302, 303, 403, 404, 405) and card.is_verified is False


def test_bug_default_session_secret_accepted_in_production(monkeypatch):
    import importlib

    import app.config as config_mod

    monkeypatch.setenv("DEBUG", "false")
    monkeypatch.setenv("SESSION_SECRET", "change-me-to-a-long-random-string")
    config_mod.get_settings.cache_clear()
    try:
        import app.main as main_mod

        with pytest.raises(RuntimeError, match="SESSION_SECRET"):
            importlib.reload(main_mod)
    finally:
        monkeypatch.setenv("DEBUG", "true")
        monkeypatch.setenv("SESSION_SECRET", "test-secret-test-secret")
        config_mod.get_settings.cache_clear()
        importlib.reload(importlib.import_module("app.main"))


# ---------------------------------------------------------------- 500s on bad input


def test_bug_bad_input_caused_500s(client, db):
    assert client.get("/results?page=abc").status_code == 200
    assert client.get("/disputes?page=x").status_code == 200
    assert client.get("/upload/runs/999999/progress").status_code == 404
    run_id = _run(client, db)
    d = db.scalar(select(Dispute).where(Dispute.run_id == run_id))
    r = client.post(f"/disputes/{d.id}", data={"status": "raised", "next_follow_up": "not-a-date"}, follow_redirects=False)
    assert r.status_code == 303 and "not valid" in unquote(r.headers["location"])
    r = client.post("/payments/save", data={"courier_id": 999999, "invoice_no": "X"}, follow_redirects=False)
    assert "Unknown courier" in unquote(r.headers["location"])
    courier = db.scalar(select(Courier))
    r = client.post("/payments/save", data={"courier_id": courier.id, "invoice_no": "X", "invoice_date": "31/31/2026"}, follow_redirects=False)
    assert "Invalid date" in unquote(r.headers["location"])
    r = client.post("/payments/save", data={"courier_id": courier.id, "invoice_no": "X", "paid_amount": "-5"}, follow_redirects=False)
    assert "negative" in unquote(r.headers["location"])
    row = db.scalar(select(ReconRow).where(ReconRow.run_id == run_id))
    assert client.post(f"/results/row/{row.id}/zone", data={"zone_override": "<b>x</b>"}).status_code == 400


# ---------------------------------------------------------------- financial correctness


def _courier(cards):
    c = Courier(code="T", name="T", detection_signature={}, column_mapping={}, unit_config={}, contacts={})
    c.id = 1
    for i, card in enumerate(cards):
        rc = RateCard(name="c", price_model=card["price_model"], config=card["config"], extras=card.get("extras", {}), is_active=True, is_verified=False)
        rc.id = 10 + i
        rc.courier = c
        c.rate_cards.append(rc)
    return c


def test_bug_small_split_overcharge_was_missed():
    """Weight part 0.60 + rate part 0.60 = 1.20 >= threshold 1.00, but neither alone reached it: was 'none'."""
    card = {"price_model": "per_500g", "config": {"zones": {"DEFAULT": {"rate_per_500g": 0.6}}}, "extras": {"gst_pct": 0}}
    row = NormalizedRow(courier="T", awb="A", source_file="f", source_sheet="s", row_no=1, billed_weight=1.0, billed_amount=1.8)
    ship = Shipment(awb="A", booked_weight_kg=0.4)
    ship.id = 1
    r = reconcile_row(row, _courier([card]), ship, thresholds=Thresholds(min_dispute_amount=1.0))
    assert r["formula"]["compare"]["weight_overcharge"] == 0.6 and r["formula"]["compare"]["rate_overcharge"] == 0.6
    assert r["dispute_type"] == "weight" and r["amount_overbilled"] == 1.2


def test_bug_duplicate_lines_inflated_run_overbilled():
    rows = [
        {"courier_code": "A", "billed_amount": 100, "expected_amount": 60, "amount_overbilled": 40, "dispute_type": "weight", "is_credit": False, "flags": [], "leg": "forward"},
        {"courier_code": "A", "billed_amount": 100, "expected_amount": 60, "amount_overbilled": 40, "dispute_type": "weight", "is_credit": False, "flags": ["DUPLICATE_AWB"], "leg": "forward"},
        {"courier_code": "A", "billed_amount": 100, "expected_amount": 60, "amount_overbilled": 40, "dispute_type": "rate", "is_credit": False, "flags": ["DUPLICATE_DISPUTE"], "leg": "forward"},
    ]
    total, per = summarise(rows)
    assert total["overbilled"] == 40.0 and total["weight_disputes"] == 1 and total["rate_disputes"] == 0 and total["duplicate_rows"] == 2
    assert total["billed"] == 300.0  # every invoice line is still counted as billed


# ---------------------------------------------------------------- data preservation


def test_bug_zone_override_deleted_worked_disputes(client, db):
    """Overriding the zone of a row whose dispute had been worked on deleted the dispute and its history."""
    run_id = _run(client, db)
    row = db.scalar(select(ReconRow).where(ReconRow.run_id == run_id, ReconRow.dispute_type != "none"))
    d = row.dispute
    client.post(f"/disputes/{d.id}", data={"status": "accepted", "credited_amount": "", "notes": "agreed", "next_follow_up": "", "followup_note": "called"}, follow_redirects=False)
    before_amount = float(d.disputed_amount)
    # force the row to 'no dispute' by pretending it was billed at the expected amount, then recompute via override
    row.billed_amount = row.expected_amount
    row.billed_weight_kg = row.expected_slab_kg
    db.commit()
    r = client.post(f"/results/row/{row.id}/zone", data={"zone_override": "ROI"})
    assert r.status_code == 200
    db.expire_all()
    d2 = db.get(Dispute, d.id)
    assert d2 is not None and d2.status == "accepted" and float(d2.disputed_amount) == before_amount  # history kept, amount untouched
    notes = [f.note for f in db.scalars(select(DisputeFollowUp).where(DisputeFollowUp.dispute_id == d.id))]
    assert any("recomputed after zone override ROI" in n for n in notes)


def test_bug_email_marked_excluded_disputes_as_emailed(db):
    from app.services.email import EmailDraft

    assert "row_ids" in EmailDraft.__dataclass_fields__


# ---------------------------------------------------------------- export performance


def test_bug_full_export_was_minutes_and_gigabytes(db):
    """build_run_workbook used pandas + per-cell styling: 77k rows took ~200 s and 3.8 GB. Now streamed."""
    from app.services.reports import build_run_workbook

    run = ReconRun(id=1, period="2026-09", label="perf", status="draft", total_rows=0, total_billed=0, total_expected=0, total_overbilled=0, weight_disputes=0, rate_disputes=0,
                   courier_summary={}, provisional_rows=0, unmatched_rows=0, duplicate_rows=0, is_test_data=True)
    rows = []
    for i in range(20000):
        r = ReconRow(run_id=1, courier_code="DTDC" if i % 2 else "EKART", awb=f"AWB{i}", source_file="f", source_sheet="s", row_no=i, billed_amount=50.0, expected_amount=40.0,
                     amount_overbilled=10.0, dispute_type="weight", severity="red" if i % 3 else "green", flags=["PROVISIONAL_RATE"] + (["SHIPMENT_NOT_FOUND"] if i % 10 == 0 else []),
                     billed_weight_kg=1.0, billed_slab_kg=1.0, expected_slab_kg=0.5, weight_overbilled_kg=0.5)
        rows.append(r)
    t = time.time()
    data = build_run_workbook(run, rows)
    took = time.time() - t
    assert took < 20, f"export took {took:.1f}s"
    xl = pd.ExcelFile(io.BytesIO(data))
    assert xl.sheet_names == ["Summary", "All rows", "DTDC", "EKART", "Booking data unavailable"]
    assert len(pd.read_excel(xl, "All rows")) == 20000 and len(pd.read_excel(xl, "Booking data unavailable")) == 2000
    summary = pd.read_excel(xl, "Summary", header=None)
    assert summary.astype(str).apply(lambda c: c.str.contains("TEST DATA")).any().any()
