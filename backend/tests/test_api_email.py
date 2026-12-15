"""JSON email API for the React pages: SMTP status and test (no email sent), courier email settings,
drafts, dry run / send, history, retry, two couriers in one run, and who may do what.
Sending is always mocked; EMAIL_SENDING_ENABLED is false in tests unless a test switches it on itself."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.config import get_settings
from app.models import AuditLog, Courier, EmailLog, ReconRun, User
from app.services import email as email_svc
from app.services.pipeline import create_run_from_files, run_pipeline
from app.services.security import hash_password
from app.services.shipments import import_shipments_file
from tests.test_pipeline import SHIPMENTS_CSV, _csv, invoice_files  # noqa: F401  (fixture)

ADDR = {"AMAZON_ATS": "billing@amz-billing.in", "DELHIVERY": "billing@dlv-billing.in"}


@pytest.fixture
def app_client():
    from app.main import app

    return TestClient(app)


def _login(client, email, password):
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return client


@pytest.fixture
def admin(db, app_client):
    return _login(app_client, "admin@example.com", "admin123")


@pytest.fixture
def people(db):
    db.add_all([User(email="viewer@example.com", name="V", password_hash=hash_password("view-123456"), role="viewer"),
                User(email="fin@example.com", name="F", password_hash=hash_password("fin-123456"), role="finance")])
    db.commit()


@pytest.fixture
def run2(db, tmp_path, invoice_files):  # noqa: F811
    """A run with one verified (non-provisional) dispute for Amazon and one for Delhivery, approved for emails."""
    import_shipments_file(db, _csv(tmp_path / "ship.csv", SHIPMENTS_CSV))
    for c in db.scalars(select(Courier).where(Courier.code.in_(list(ADDR)))):
        for rc in c.rate_cards:
            rc.is_verified = True
        c.email_config.to_addresses, c.email_config.is_enabled = [ADDR[c.code]], True
    db.commit()
    run = create_run_from_files(db, [invoice_files["amazon"], invoice_files["delhivery"]], period="2026-09", label="emails api")
    run_pipeline(run.id, db)
    run = db.get(ReconRun, run.id)
    run.status = "ready_to_dispute"
    db.commit()
    return run


def _sending_on(monkeypatch, sent: list):
    s = get_settings()
    monkeypatch.setattr(s, "email_sending_enabled", True)
    monkeypatch.setattr(s, "email_from", "finance.logistic@deodap.com")

    async def fake_send(msg, **kw):
        sent.append(msg)

    import aiosmtplib

    monkeypatch.setattr(aiosmtplib, "send", fake_send)


# ---------------------------------------------------------------- status and SMTP test


def test_status_never_shows_the_password(app_client, admin, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "smtp_host", "smtp.gmail.com")
    monkeypatch.setattr(s, "smtp_user", "finance.logistic@deodap.com")
    monkeypatch.setattr(s, "smtp_pass", "secretapppassword")
    monkeypatch.setattr(s, "email_from", "finance.logistic@deodap.com")
    r = admin.get("/api/email/status")
    body = r.json()
    assert r.status_code == 200 and "secretapppassword" not in r.text
    assert body["password_set"] is True and body["configured"] is True and body["sending_enabled"] is False and body["can_send"] is True
    assert body["user"] == "f***@deodap.com"


class _FakeSMTP:
    mode = "ok"

    def __init__(self, **kw):
        self.kw, self.is_connected = kw, False

    async def connect(self):
        import aiosmtplib

        if self.mode == "auth":
            raise aiosmtplib.SMTPAuthenticationError(535, "bad credentials")
        if self.mode == "down":
            raise ConnectionRefusedError("refused")
        self.is_connected = True

    async def quit(self):
        self.is_connected = False

    async def sendmail(self, *a, **k):  # must never be called by the test
        raise AssertionError("the SMTP test must not send an email")


@pytest.mark.parametrize("mode,ok,text", [("ok", True, "No email was sent"), ("auth", False, "refused the sign-in"), ("down", False, "Could not connect")])
def test_smtp_test_signs_in_without_sending(db, app_client, admin, monkeypatch, mode, ok, text):
    import aiosmtplib

    s = get_settings()
    for k, v in {"smtp_host": "smtp.gmail.com", "smtp_port": 587, "smtp_user": "finance.logistic@deodap.com", "smtp_pass": "secretapppassword"}.items():
        monkeypatch.setattr(s, k, v)
    _FakeSMTP.mode = mode
    monkeypatch.setattr(aiosmtplib, "SMTP", _FakeSMTP)
    r = admin.post("/api/email/smtp-test")
    assert r.status_code == 200 and r.json()["ok"] is ok and text in r.json()["message"] and "secretapppassword" not in r.text
    assert db.scalar(select(func.count(EmailLog.id))) == 0
    assert db.scalar(select(AuditLog).where(AuditLog.action == "smtp_test")) is not None


def test_smtp_test_without_settings_says_what_is_missing(admin, monkeypatch):
    monkeypatch.setattr(get_settings(), "smtp_host", "localhost")
    r = admin.post("/api/email/smtp-test")
    assert r.json()["ok"] is False and "SMTP_HOST" in r.json()["message"]


# ---------------------------------------------------------------- courier email settings


def test_configs_list_and_save_rules(db, admin):
    rows = admin.get("/api/email/configs").json()["rows"]
    assert len(rows) == 7 and all(r["to"] == [] and not r["enabled"] and "no billing (To) address yet" in r["problems"] for r in rows)
    put = lambda body: admin.put("/api/email/configs/DTDC", json=body)  # noqa: E731
    assert "Placeholder address" in put({"to": ["billing@dtdc.example.com"]}).json()["detail"]
    assert "Placeholder address" in put({"to": ["a@dtdc.in"], "reply_to": "finance@example.com"}).json()["detail"]
    assert "Not a valid email" in put({"to": ["not-an-email"]}).json()["detail"]
    assert "before switching emails on" in put({"to": [], "enabled": True}).json()["detail"]
    r = put({"contact_name": "DTDC Billing", "to": ["billing@dtdc-billing.in"], "cc": ["acc@dtdc-billing.in"], "reply_to": "finance.logistic@deodap.com", "enabled": True})
    assert r.status_code == 200 and r.json()["row"]["to"] == ["billing@dtdc-billing.in"] and r.json()["row"]["problems"] == []
    assert db.scalar(select(AuditLog).where(AuditLog.action == "edit_email_config")) is not None


# ---------------------------------------------------------------- drafts, sending, two couriers


def test_drafts_show_emails_and_attachment(admin, run2):
    body = admin.get(f"/api/email/drafts?run_id={run2.id}").json()
    assert {d["courier"] for d in body["drafts"]} == set(ADDR) and all(d["sendable"] for d in body["drafts"]), body["drafts"]
    assert body["run"]["sendable"] and body["can_send"] and body["sending_enabled"] is False
    r = admin.get(f"/api/email/drafts/{run2.id}/DELHIVERY/attachment")
    assert r.status_code == 200 and r.content[:2] == b"PK"


def test_send_rules_and_kill_switch(db, admin, run2):
    assert admin.post("/api/email/send", json={"run_id": run2.id, "mode": "dry_run"}).json()["results"][0]["status"] == "dry_run"
    assert "Type SEND" in admin.post("/api/email/send", json={"run_id": run2.id, "mode": "send"}).json()["detail"]
    r = admin.post("/api/email/send", json={"run_id": run2.id, "courier": "DELHIVERY", "mode": "send", "confirm": "SEND"})
    assert r.json()["results"] == [{"courier": "DELHIVERY", "status": "skipped", "error": "EMAIL_SENDING_ENABLED is false (global kill-switch)", "log_id": r.json()["results"][0]["log_id"]}]
    run2.status = "draft"
    db.commit()
    assert "ready to dispute" in admin.post("/api/email/send", json={"run_id": run2.id, "mode": "send", "confirm": "SEND"}).json()["detail"]


def test_sending_one_courier_does_not_block_the_others(db, admin, run2, monkeypatch):
    sent = []
    _sending_on(monkeypatch, sent)
    r = admin.post("/api/email/send", json={"run_id": run2.id, "courier": "DELHIVERY", "mode": "send", "confirm": "SEND"})
    assert r.json()["results"][0]["status"] == "sent" and r.json()["run"]["status"] == "disputed" and len(sent) == 1
    drafts = admin.get(f"/api/email/drafts?run_id={run2.id}").json()
    assert [d["courier"] for d in drafts["drafts"]] == ["AMAZON_ATS"] and drafts["drafts"][0]["sendable"]  # Delhivery's dispute was emailed
    assert drafts["excluded"]["DELHIVERY"] == {"already emailed": 1}
    r = admin.post("/api/email/send", json={"run_id": run2.id, "courier": "AMAZON_ATS", "mode": "send", "confirm": "SEND"})
    assert r.json()["results"][0]["status"] == "sent" and len(sent) == 2
    # nothing is ever sent twice
    assert "Nothing to send" in admin.post("/api/email/send", json={"run_id": run2.id, "mode": "send", "confirm": "SEND"}).json()["detail"]


# ---------------------------------------------------------------- history and retry


def test_history_pending_and_retry_of_a_failed_email(db, admin, run2, monkeypatch):
    h = admin.get("/api/email/history").json()
    assert h["total"] == 0 and {(p["courier"], p["disputes"]) for p in h["pending"]} == {("AMAZON_ATS", 1), ("DELHIVERY", 1)}
    s = get_settings()
    monkeypatch.setattr(s, "email_sending_enabled", True)
    monkeypatch.setattr(s, "email_from", "finance.logistic@deodap.com")
    import aiosmtplib

    async def boom(*a, **k):
        raise ConnectionRefusedError("smtp down")

    monkeypatch.setattr(aiosmtplib, "send", boom)
    failed = admin.post("/api/email/send", json={"run_id": run2.id, "courier": "DELHIVERY", "mode": "send", "confirm": "SEND"}).json()["results"][0]
    assert failed["status"] == "failed" and "smtp down" in failed["error"]
    h = admin.get("/api/email/history?status=failed").json()
    assert h["total"] == 1 and h["counts"] == {"failed": 1} and h["rows"][0]["has_attachment"] and h["can_retry"]
    assert "Type SEND" in admin.post(f"/api/email/history/{failed['log_id']}/retry", json={}).json()["detail"]
    sent = []
    _sending_on(monkeypatch, sent)
    r = admin.post(f"/api/email/history/{failed['log_id']}/retry", json={"confirm": "SEND"})
    assert r.status_code == 200 and r.json()["row"]["status"] == "sent" and r.json()["row"]["trigger"] == "retry" and len(sent) == 1
    assert "Only a failed email" in admin.post(f"/api/email/history/{r.json()['row']['id']}/retry", json={"confirm": "SEND"}).json()["detail"]
    assert admin.get(f"/api/email/history/{failed['log_id']}").json()["row"]["body_html"]
    assert admin.get(f"/api/email/history/{failed['log_id']}/attachment").status_code == 200


# ---------------------------------------------------------------- permissions


def test_viewer_and_this_pc_can_read_but_not_change_or_send(db, app_client, people, run2):
    from app.main import app

    calls = [("post", "/api/email/smtp-test", None), ("put", "/api/email/configs/DTDC", {"to": ["a@dtdc-billing.in"]}),
             ("post", "/api/email/send", {"run_id": run2.id, "mode": "dry_run"}), ("post", "/api/email/history/1/retry", {"confirm": "SEND"})]
    this_pc = TestClient(app, base_url="http://127.0.0.1:5180", client=("127.0.0.1", 50123))  # this PC, no sign-in: may read, not change or send
    assert this_pc.get(f"/api/email/drafts?run_id={run2.id}").json()["can_send"] is False
    for m, url, body in calls:
        assert getattr(this_pc, m)(url, json=body).status_code == 401, url
    viewer = _login(TestClient(app), "viewer@example.com", "view-123456")
    assert viewer.get("/api/email/status").json()["can_send"] is False and viewer.get("/api/email/history").status_code == 200
    for m, url, body in calls:
        assert getattr(viewer, m)(url, json=body).status_code == 403, url
    fin = _login(TestClient(app), "fin@example.com", "fin-123456")
    assert fin.get("/api/email/status").json()["can_send"] is True
    assert fin.post("/api/email/send", json={"run_id": run2.id, "mode": "dry_run"}).status_code == 200
    assert db.scalar(select(func.count(EmailLog.id)).where(EmailLog.status == "sent")) == 0


def test_held_and_provisional_disputes_never_reach_the_api_drafts(db, admin, run2):
    from app.models import ReconRow

    for r in db.scalars(select(ReconRow).where(ReconRow.run_id == run2.id, ReconRow.dispute_type != "none")):
        r.flags = sorted(set(r.flags or []) | ({"HOLD_TEST"} if r.courier_code == "DELHIVERY" else {"PROVISIONAL_RATE"}))
    db.commit()
    body = admin.get(f"/api/email/drafts?run_id={run2.id}").json()
    assert body["drafts"] == [] and body["excluded"] == {"DELHIVERY": {"on hold": 1}, "AMAZON_ATS": {"provisional (rate card not verified)": 1}}
    assert admin.get("/api/email/history").json()["pending"] == []
    assert email_svc.drafts_for_run(db, run2) == []
