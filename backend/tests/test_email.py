"""Email building (recipients, subject/body templates, xlsx attachment), dispatch with the kill-switch, SMTP
mocked, the scheduler job, and the Review & send / schedule pages."""
from __future__ import annotations

import io
from types import SimpleNamespace
from urllib.parse import unquote

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.models import Courier, Dispute, EmailConfig, EmailLog, ReconRow, ReconRun, ScheduleSetting, User
from app.services import email as email_svc
from app.services import scheduler as sched_svc
from app.services.email import dispatch, drafts_for_run, is_placeholder_email
from app.services.security import hash_password
from app.services.pipeline import create_run_from_files, run_pipeline
from app.services.shipments import import_shipments_file
from tests.test_ui import DELHIVERY_CSV, SHIP_CSV


TO, CC = "billing@dlv-billing.in", "accounts@finance-team.in"  # made up for tests, but not reserved placeholder domains


def _reconcile(db, tmp_path, verified=True):
    (tmp_path / "ship.csv").write_text(SHIP_CSV, encoding="utf-8")
    import_shipments_file(db, tmp_path / "ship.csv")
    courier = db.scalar(select(Courier).where(Courier.code == "DELHIVERY"))
    for rc in courier.rate_cards:
        rc.is_verified = verified  # a verified card -> non-provisional disputes, the only ones that may be emailed
    cfg = courier.email_config
    cfg.to_addresses, cfg.cc_addresses, cfg.reply_to, cfg.is_enabled = [TO], [CC], CC, True
    db.commit()
    f = tmp_path / "delhivery.csv"
    f.write_text(DELHIVERY_CSV, encoding="utf-8")
    run = create_run_from_files(db, [f], period="2026-09", label="emails")
    run_pipeline(run.id, db)
    db.refresh(run)
    return run


@pytest.fixture
def run_with_disputes(db, tmp_path):
    """A reconciled run with one non-provisional Delhivery dispute, approved for emails (ready to dispute)."""
    run = _reconcile(db, tmp_path)
    run.status = "ready_to_dispute"
    db.commit()
    return run


def _settings(**over):
    from app.config import get_settings

    base = get_settings().model_dump()
    base.update(over)
    return SimpleNamespace(**base)


def test_draft_has_recipients_subject_body_and_attachment(db, run_with_disputes):
    drafts = drafts_for_run(db, run_with_disputes)
    assert len(drafts) == 1
    d = drafts[0]
    assert d.courier_code == "DELHIVERY" and d.to == [TO] and d.cc == [CC] and d.reply_to == CC
    assert "Delhivery" in d.subject and "2026-09" in d.subject and "1 AWBs" in d.subject
    assert "DLV001" in d.body_html and "<table" in d.body_html and "PROVISIONAL" not in d.body_html
    assert d.dispute_count == 1 and d.provisional_count == 0 and d.total_disputed > 0
    df = pd.read_excel(io.BytesIO(d.attachment_bytes), sheet_name="Disputes")
    assert df.iloc[0]["AWB"] == "DLV001" and not d.attachment_name.endswith("_PROVISIONAL.xlsx")
    assert d.sendable, d.problems


def test_draft_problems_block_sending(db, run_with_disputes):
    courier = db.scalar(select(Courier).where(Courier.code == "DELHIVERY"))
    courier.email_config.to_addresses = ["not-an-email"]
    courier.email_config.is_enabled = False
    db.flush()
    d = drafts_for_run(db, run_with_disputes)[0]
    assert not d.sendable and "no valid To address" in d.problems and "disabled" in " ".join(d.problems)


@pytest.mark.asyncio
async def test_dispatch_dry_run_logs_but_never_sends(db, run_with_disputes, monkeypatch):
    called = []
    monkeypatch.setattr(email_svc, "send_draft", lambda *a, **k: called.append(1))
    d = drafts_for_run(db, run_with_disputes)[0]
    entry = await dispatch(db, d, dry_run=True, trigger="manual", settings=_settings(email_sending_enabled=True))
    assert entry.status == "dry_run" and entry.dry_run and not called and entry.attachment_path and entry.recipients == d.to


@pytest.mark.asyncio
async def test_dispatch_respects_kill_switch(db, run_with_disputes, monkeypatch):
    called = []
    monkeypatch.setattr(email_svc, "send_draft", lambda *a, **k: called.append(1))
    d = drafts_for_run(db, run_with_disputes)[0]
    entry = await dispatch(db, d, dry_run=False, trigger="manual", settings=_settings(email_sending_enabled=False))
    assert entry.status == "skipped" and "kill-switch" in entry.error and not called


@pytest.mark.asyncio
async def test_dispatch_sends_over_mocked_smtp(db, run_with_disputes, monkeypatch):
    sent = {}

    async def fake_send(msg, **kw):
        sent["msg"], sent["kw"] = msg, kw

    import aiosmtplib

    monkeypatch.setattr(aiosmtplib, "send", fake_send)
    d = drafts_for_run(db, run_with_disputes)[0]
    entry = await dispatch(db, d, dry_run=False, trigger="manual", settings=_settings(email_sending_enabled=True, smtp_host="smtp.test", smtp_port=587, email_from="fin@test.com"))
    assert entry.status == "sent" and entry.smtp_message_id
    msg = sent["msg"]
    assert msg["To"] == TO and msg["Cc"] == CC and msg["From"].endswith("<fin@test.com>")
    attachments = [p for p in msg.iter_attachments()]
    assert len(attachments) == 1 and attachments[0].get_filename() == d.attachment_name
    assert sent["kw"]["hostname"] == "smtp.test" and sent["kw"]["start_tls"] is True
    db.refresh(run_with_disputes)
    assert db.scalar(select(EmailLog).where(EmailLog.status == "sent")).courier_code == "DELHIVERY"


@pytest.mark.asyncio
async def test_smtp_failure_is_logged_not_raised(db, run_with_disputes, monkeypatch):
    import aiosmtplib

    async def boom(*a, **k):
        raise ConnectionRefusedError("smtp down")

    monkeypatch.setattr(aiosmtplib, "send", boom)
    d = drafts_for_run(db, run_with_disputes)[0]
    entry = await dispatch(db, d, dry_run=False, trigger="scheduled", settings=_settings(email_sending_enabled=True, email_from="fin@test.com"))
    assert entry.status == "failed" and "smtp down" in entry.error


def test_test_data_runs_are_never_sendable(db, run_with_disputes):
    run_with_disputes.is_test_data = True
    db.flush()
    d = drafts_for_run(db, run_with_disputes)[0]
    assert not d.sendable and any("TEST DATA" in p for p in d.problems) and "TEST DATA" in d.body_html


def test_scheduler_disabled_is_a_noop_and_enabled_respects_kill_switch(db, run_with_disputes, monkeypatch):
    run_with_disputes.status = "ready_to_dispute"
    db.commit()
    monkeypatch.setattr(sched_svc, "SessionLocal", lambda: db.__class__(bind=db.get_bind(), expire_on_commit=False))
    counts = sched_svc.run_scheduled_send("test")
    assert counts == {"runs": 0, "sent": 0, "skipped": 0, "failed": 0, "dry_run": 0}
    assert "disabled" in db.get(ScheduleSetting, 1).last_result
    db.get(ScheduleSetting, 1).enabled = True
    db.commit()
    counts = sched_svc.run_scheduled_send("test")  # EMAIL_SENDING_ENABLED=false in tests -> dry-run logged, nothing sent
    assert counts["runs"] == 1 and counts["dry_run"] == 1 and counts["sent"] == 0
    db.expire_all()
    assert db.get(ReconRun, run_with_disputes.id).status == "ready_to_dispute"
    assert db.scalar(select(func.count(EmailLog.id)).where(EmailLog.triggered_by == "scheduled")) == 1


def test_apply_schedule_registers_jobs_only_when_enabled(db, monkeypatch):
    monkeypatch.setattr(sched_svc, "SessionLocal", lambda: db.__class__(bind=db.get_bind(), expire_on_commit=False))
    if not sched_svc.scheduler.running:
        sched_svc.scheduler.start(paused=True)
    assert sched_svc.apply_schedule() == {"monthly": "off", "ready_poll": "off"}
    s = db.get(ScheduleSetting, 1)
    s.enabled, s.send_on_ready, s.day_of_month, s.hour, s.minute = True, True, 5, 10, 0
    db.commit()
    jobs = sched_svc.apply_schedule()
    assert jobs["monthly"].startswith("day 5 at 10:00") and jobs["ready_poll"] == "every 5 minutes"
    s.enabled = False
    db.commit()
    assert sched_svc.apply_schedule()["monthly"] == "off" and sched_svc.scheduler.get_job("monthly_disputes") is None


def test_review_page_dispatch_and_schedule_ui(db, run_with_disputes, monkeypatch):
    from app.main import app

    c = TestClient(app)
    c.post("/login", data={"email": "admin@example.com", "password": "admin123"})
    assert c.get("/emails").status_code == 200
    r = c.get(f"/emails/review?run_id={run_with_disputes.id}")
    assert r.status_code == 200 and TO in r.text
    assert "<table" in c.get(f"/emails/preview/{run_with_disputes.id}/DELHIVERY").text
    # dry run from the UI
    r = c.post("/emails/dispatch", data={"run_id": run_with_disputes.id, "courier_code": "DELHIVERY", "mode": "dry_run"}, follow_redirects=False)
    assert r.status_code == 303 and "Dry run" in unquote(r.headers["location"])
    # real send without the confirm word is refused; with it, the kill-switch (off in tests) logs skipped
    r = c.post("/emails/dispatch", data={"run_id": run_with_disputes.id, "courier_code": "DELHIVERY", "mode": "send", "confirm": "nope"}, follow_redirects=False)
    assert "Type SEND" in unquote(r.headers["location"])
    r = c.post("/emails/dispatch", data={"run_id": run_with_disputes.id, "courier_code": "DELHIVERY", "mode": "send", "confirm": "SEND"}, follow_redirects=False)
    assert "skipped" in unquote(r.headers["location"])
    db.expire_all()
    assert [l.status for l in db.scalars(select(EmailLog).order_by(EmailLog.id))] == ["dry_run", "skipped"]
    assert c.get("/emails/history?status=skipped").text.count("kill-switch") >= 1
    log = db.scalar(select(EmailLog).order_by(EmailLog.id.desc()))
    assert c.get(f"/emails/attachment/{log.id}").status_code == 200
    # config edit validation
    courier = db.scalar(select(Courier).where(Courier.code == "DELHIVERY"))
    r = c.post(f"/emails/config/{courier.id}", data={"contact_name": "X", "to_addresses": "bad address", "subject_template": "s", "body_template": "b", "top_n_in_body": "10"}, follow_redirects=False)
    assert "Invalid address" in unquote(r.headers["location"])
    r = c.post(f"/emails/config/{courier.id}", data={"contact_name": "X", "to_addresses": "a@b.com; c@d.com", "cc_addresses": "", "subject_template": "s {{ period }}", "body_template": "b", "top_n_in_body": "10", "is_enabled": "on"}, follow_redirects=False)
    db.expire_all()
    assert courier.email_config.to_addresses == ["a@b.com", "c@d.com"] and courier.email_config.is_enabled
    # schedule: enabling requires typing ENABLE; defaults stay off
    monkeypatch.setattr(sched_svc, "SessionLocal", lambda: db.__class__(bind=db.get_bind(), expire_on_commit=False))
    r = c.post("/emails/schedule", data={"enabled": "on", "day_of_month": "5", "hour": "10", "minute": "0", "timezone": "Asia/Kolkata"}, follow_redirects=False)
    assert "Type ENABLE" in unquote(r.headers["location"])
    db.expire_all()
    assert db.get(ScheduleSetting, 1).enabled is False
    assert c.get("/emails/schedule").status_code == 200


# ---------------------------------------------------------------- safety rules (15 Dec 2026)


def _only_row(db, run):
    return db.scalar(select(ReconRow).where(ReconRow.run_id == run.id, ReconRow.dispute_type != "none"))


def test_held_disputes_are_never_in_a_draft(db, run_with_disputes):
    row = _only_row(db, run_with_disputes)
    row.flags = sorted(set(row.flags or []) | {"HOLD_EKART_POS_COD_FEE"})
    db.commit()
    assert drafts_for_run(db, run_with_disputes) == []
    from app.services.pipeline import group_disputes_by_courier

    assert group_disputes_by_courier(db, run_with_disputes.id)[1] == {"DELHIVERY": {"on hold": 1}}


def test_provisional_disputes_are_never_in_a_draft(db, tmp_path):
    run = _reconcile(db, tmp_path, verified=False)  # unverified card -> provisional dispute
    run.status = "ready_to_dispute"
    db.commit()
    assert "PROVISIONAL_RATE" in (_only_row(db, run).flags or [])
    assert drafts_for_run(db, run) == []


@pytest.mark.parametrize("status,emailed", [("accepted", False), ("rejected", False), ("credited", False), ("raised", True)])
def test_closed_or_already_emailed_disputes_are_not_emailed_again(db, run_with_disputes, status, emailed):
    disp = db.scalar(select(Dispute).where(Dispute.run_id == run_with_disputes.id))
    disp.status = status
    if emailed:
        disp.emailed_at = __import__("datetime").datetime(2026, 12, 1)
    db.commit()
    assert drafts_for_run(db, run_with_disputes) == []


@pytest.mark.parametrize("addr,fake", [("billing@dtdc.example.com", True), ("finance@example.com", True), ("a@example.org", True), ("x@shop.test", True),
                                       ("x@host.invalid", True), ("billing@dtdc.com", False), ("ops@ekartlogistics.com", False), ("fin@test.com", False)])
def test_placeholder_addresses_are_recognised(addr, fake):
    assert is_placeholder_email(addr) is fake


def test_placeholder_addresses_block_a_draft(db, run_with_disputes):
    cfg = db.scalar(select(Courier).where(Courier.code == "DELHIVERY")).email_config
    cfg.to_addresses, cfg.cc_addresses = ["billing@delhivery.example.com"], ["finance@example.com"]
    db.commit()
    d = drafts_for_run(db, run_with_disputes)[0]
    assert not d.sendable and d.to == [] and d.cc == [] and any("placeholder address blocked" in p for p in d.problems)


def test_seed_creates_no_placeholder_addresses(db):
    for cfg in db.scalars(select(EmailConfig)):
        assert cfg.to_addresses == [] and cfg.cc_addresses == [] and not cfg.reply_to and cfg.is_enabled is False


@pytest.mark.asyncio
async def test_placeholder_sender_blocks_a_real_send(db, run_with_disputes, monkeypatch):
    called = []
    monkeypatch.setattr(email_svc, "send_draft", lambda *a, **k: called.append(1))
    d = drafts_for_run(db, run_with_disputes)[0]
    for sender in ("finance@example.com", ""):
        entry = await dispatch(db, d, dry_run=False, trigger="manual", settings=_settings(email_sending_enabled=True, email_from=sender))
        assert entry.status == "skipped" and "EMAIL_FROM" in entry.error
    assert not called


@pytest.mark.asyncio
async def test_real_send_needs_the_run_ready_to_dispute(db, run_with_disputes, monkeypatch):
    called = []
    monkeypatch.setattr(email_svc, "send_draft", lambda *a, **k: called.append(1))
    run_with_disputes.status = "draft"
    db.commit()
    d = drafts_for_run(db, run_with_disputes)[0]
    assert not d.sendable and any("not marked ready to dispute" in p for p in d.problems)
    entry = await dispatch(db, d, dry_run=False, trigger="manual", settings=_settings(email_sending_enabled=True, email_from="fin@test.com"))
    assert entry.status == "skipped" and not called
    # a dry run is still allowed for a draft run (nothing is sent)
    assert (await dispatch(db, d, dry_run=True, trigger="manual")).status == "dry_run"
    db.commit()
    # and the page refuses the real send with a clear message
    from app.main import app

    c = TestClient(app)
    c.post("/login", data={"email": "admin@example.com", "password": "admin123"})
    r = c.post("/emails/dispatch", data={"run_id": run_with_disputes.id, "mode": "send", "confirm": "SEND"}, follow_redirects=False)
    assert "ready to dispute" in unquote(r.headers["location"])


def test_only_admin_or_finance_can_change_settings_or_send(db, run_with_disputes):
    from app.main import app

    db.add_all([User(email="viewer@example.com", password_hash=hash_password("view-123456"), role="viewer"),
                User(email="fin@example.com", password_hash=hash_password("fin-123456"), role="finance")])
    db.commit()
    courier = db.scalar(select(Courier).where(Courier.code == "DELHIVERY"))
    posts = [
        (f"/emails/config/{courier.id}", {"contact_name": "X", "to_addresses": "a@b.com", "subject_template": "s", "body_template": "b", "top_n_in_body": "10", "is_enabled": "on"}),
        ("/emails/dispatch", {"run_id": run_with_disputes.id, "mode": "dry_run"}),
        ("/emails/dispatch", {"run_id": run_with_disputes.id, "mode": "send", "confirm": "SEND"}),
        ("/emails/schedule", {"day_of_month": "5", "hour": "10", "minute": "0", "timezone": "Asia/Kolkata"}),
        ("/emails/schedule/run-now", {}),
        (f"/results/runs/{run_with_disputes.id}/status", {"status": "ready_to_dispute"}),
    ]
    viewer = TestClient(app)
    viewer.post("/login", data={"email": "viewer@example.com", "password": "view-123456"})
    assert viewer.get(f"/emails/review?run_id={run_with_disputes.id}").status_code == 200  # reading is fine
    for url, data in posts:
        assert viewer.post(url, data=data, follow_redirects=False).status_code == 403, url
    db.expire_all()
    assert db.scalar(select(func.count(EmailLog.id))) == 0 and courier.email_config.to_addresses == [TO]
    fin = TestClient(app)
    fin.post("/login", data={"email": "fin@example.com", "password": "fin-123456"})
    for url, data in posts:
        assert fin.post(url, data=data, follow_redirects=False).status_code == 303, url
    db.expire_all()
    assert db.scalar(select(func.count(EmailLog.id)).where(EmailLog.status == "sent")) == 0  # kill-switch off in tests


def test_config_page_refuses_placeholder_addresses(db, run_with_disputes):
    from app.main import app

    c = TestClient(app)
    c.post("/login", data={"email": "admin@example.com", "password": "admin123"})
    courier = db.scalar(select(Courier).where(Courier.code == "DELHIVERY"))
    for field in ("to_addresses", "cc_addresses", "reply_to"):
        data = {"contact_name": "X", "to_addresses": "billing@dlv.in", "subject_template": "s", "body_template": "b", "top_n_in_body": "10", field: "billing@delhivery.example.com"}
        r = c.post(f"/emails/config/{courier.id}", data=data, follow_redirects=False)
        assert "Placeholder address not allowed" in unquote(r.headers["location"]), field
    db.expire_all()
    assert courier.email_config.to_addresses == [TO]
