"""Finance records API (payments, requests, manual disputes, refunds, CN, reminders, invoice state, settings),
files, rate cards, marking a run ready to dispute, backups, wrong-password lockout, security headers and
Ship Portal resume / new-only sync. No email is sent and no network is used."""
from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.models import Attachment, AuditLog, FinanceRecord, RateCard, ReconRun, Shipment, SyncRun, User
from app.services import login_guard
from app.services.security import hash_password


@pytest.fixture
def app_client():
    from app.main import app

    return TestClient(app)


def _login(c, email, password):
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def people(db):
    db.add_all([User(email="viewer@example.com", name="V", password_hash=hash_password("view-123456"), role="viewer", app_role="Viewer / Management"),
                User(email="fin@example.com", name="F", password_hash=hash_password("fin-123456"), role="finance", app_role="Finance Manager"),
                User(email="lae@example.com", name="L", password_hash=hash_password("lae-123456"), role="finance", app_role="Logistics Accounts Executive")])
    db.commit()


@pytest.fixture
def admin(db, app_client):
    return _login(app_client, "admin@example.com", "admin123")


def _client(email, password):
    from app.main import app

    return _login(TestClient(app), email, password)


def _upload(c, purpose, name, content=b"x"):
    r = c.post("/api/files", data={"purpose": purpose}, files={"file": (name, io.BytesIO(content))})
    assert r.status_code == 200, r.text
    return r.json()["file"]


def _dispute(key="WD-SR-DIPL-SEP26-01", file=None, **kw):
    d = {"id": key, "mod": "wd", "cr": "SR", "co": "DIPL", "m": "Sep 2026", "inv": [], "awb": 3, "amt": 300.0, "st": "New", "acc": None, "rej": None,
         "recv": None, "cn": None, "held": False, "rejPaid": False, "dates": {"New": "15 Dec 2026"}, "rem": None, "file": "x.xlsx", "ref": "", "awbs": ["A1", "A2", "A3"],
         "files": {"file": file} if file else {}}
    d.update(kw)
    return d


def _save(c, *changes):
    return c.put("/api/records", json={"changes": list(changes)})


# ---------- wrong-password lockout ----------

def test_five_wrong_passwords_lock_the_account_and_admin_reset_unlocks(db, app_client, people):
    for i in range(4):
        r = app_client.post("/api/auth/login", json={"email": "fin@example.com", "password": f"wrong-{i}"})
        assert r.status_code == 401 and r.json()["detail"] == "Invalid email or password"
    r = app_client.post("/api/auth/login", json={"email": "fin@example.com", "password": "wrong-5"})
    assert r.status_code == 423 and "locked" in r.json()["detail"]
    # locked: even the right password is refused
    r = app_client.post("/api/auth/login", json={"email": "fin@example.com", "password": "fin-123456"})
    assert r.status_code == 423
    db.expire_all()
    u = db.scalar(select(User).where(User.email == "fin@example.com"))
    assert u.locked_until is not None
    assert db.scalar(select(func.count(AuditLog.id)).where(AuditLog.action == "login_locked")) == 1
    assert "password" not in str([a.detail for a in db.scalars(select(AuditLog))]).replace("password_reset", "")
    # an admin password reset unlocks at once
    adm = _client("admin@example.com", "admin123")
    rows = adm.get("/api/users").json()["users"]
    row = next(x for x in rows if x["email"] == "fin@example.com")
    assert row["locked_until"]
    assert adm.patch(f"/api/users/{row['id']}", json={"password": "fin-new-123456"}).status_code == 200
    _login(TestClient(app_client.app), "fin@example.com", "fin-new-123456")


def test_lock_expires_and_success_resets_the_count(db, app_client, people):
    u = db.scalar(select(User).where(User.email == "fin@example.com"))
    u.locked_until = datetime.now(timezone.utc) - timedelta(minutes=1)
    u.failed_logins = 3
    db.commit()
    _login(app_client, "fin@example.com", "fin-123456")
    db.expire_all()
    u = db.scalar(select(User).where(User.email == "fin@example.com"))
    assert u.failed_logins == 0 and u.locked_until is None


def test_many_wrong_sign_ins_from_one_computer_are_blocked(db, app_client, people):
    for i in range(login_guard.IP_MAX_FAILS):
        assert app_client.post("/api/auth/login", json={"email": f"nobody{i}@example.com", "password": "x"}).status_code == 401
    r = app_client.post("/api/auth/login", json={"email": "admin@example.com", "password": "admin123"})
    assert r.status_code == 429
    # the HTML sign-in form uses the same guard
    r = app_client.post("/login", data={"email": "admin@example.com", "password": "admin123"})
    assert r.status_code == 429


def test_security_headers(db, app_client):
    r = app_client.get("/api/health")
    assert r.headers["x-frame-options"] == "DENY" and r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["cache-control"] == "no-store"


def test_cookie_secure_setting():
    from app.config import Settings

    # _env_file=None: the rule itself, not whatever backend/.env sets (it has COOKIE_SECURE=false for plain http)
    assert Settings(_env_file=None, debug=False).cookie_secure_effective is True
    assert Settings(_env_file=None, debug=True).cookie_secure_effective is False
    assert Settings(_env_file=None, debug=False, cookie_secure=False).cookie_secure_effective is False


# ---------- records ----------

def test_dispute_lifecycle_new_raised_final_cn(db, app_client, people):
    lae = _client("lae@example.com", "lae-123456")
    f = _upload(lae, "dispute_file", "dispute.xlsx")
    assert _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 0, "data": _dispute(file=f)}).status_code == 200
    r = lae.get("/api/records").json()["records"]
    rec = next(x for x in r if x["key"] == "WD-SR-DIPL-SEP26-01")
    assert rec["version"] == 1 and rec["data"]["st"] == "New"
    raised = _dispute(file=f, st="Dispute Raised", dates={"New": "15 Dec 2026", "Raised": "15 Dec 2026"},
                      rem={"freq": 3, "time": "10:00", "skip": True, "paused": False, "log": [], "next": "18 Dec 2026"})
    assert _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 1, "data": raised}).status_code == 200
    # skipping a step and going back are refused
    cn_now = {**raised, "st": "CN Received"}
    assert _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 2, "data": cn_now}).status_code == 422
    final_bad = {**raised, "st": "Dispute Final", "acc": 250.0, "rej": 100.0}
    r = _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 2, "data": final_bad})
    assert r.status_code == 422 and "accepted + rejected" in r.json()["detail"]
    final = {**raised, "st": "Dispute Final", "acc": 200.0, "rej": 100.0}
    assert _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 2, "data": final}).status_code == 200
    # a credit note needs its PDF
    cn = {**final, "st": "CN Received", "cn": {"no": "CN-1", "d": "16 Dec 2026", "amt": 200.0, "xls": 0}}
    r = _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 3, "data": cn})
    assert r.status_code == 422 and "PDF" in r.json()["detail"]
    pdf = _upload(lae, "cn_pdf", "cn.pdf", b"%PDF-1.4")
    cn["files"] = {**cn["files"], "cnPdf": pdf}
    assert _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 3, "data": cn}).status_code == 200
    back = {**cn, "st": "Dispute Raised"}
    r = _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 4, "data": back})
    assert r.status_code == 422 and "cannot go back" in r.json()["detail"]
    db.expire_all()
    row = db.scalar(select(FinanceRecord).where(FinanceRecord.key == "WD-SR-DIPL-SEP26-01"))
    assert row.status == "CN Received" and row.version == 4 and float(row.amount) == 300.0 and row.courier == "SR"
    att = db.scalar(select(Attachment).where(Attachment.uid == pdf["uid"]))
    assert att.ref == "weight_dispute:WD-SR-DIPL-SEP26-01"
    acts = [a.action for a in db.scalars(select(AuditLog).where(AuditLog.entity_id == "WD-SR-DIPL-SEP26-01"))]
    assert acts == ["record_create", "record_update", "record_update", "record_update"]


def test_role_permissions_from_the_matrix(db, app_client, people):
    fin = _client("fin@example.com", "fin-123456")  # Finance Manager: may pay, may not create disputes
    f = _upload(fin, "dispute_file", "d.xlsx")
    r = _save(fin, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 0, "data": _dispute(file=f)})
    assert r.status_code == 403 and "Upload-Edit" in r.json()["detail"]
    pay = {"id": "PAY-SR-DIPL-2612-01", "cr": "SR", "co": "DIPL", "d": "15 Dec 2026", "inv": ["INV1"], "gross": 1000, "wd": 0, "extra": 0, "tds": 16.95,
           "other": 0, "paid": 983.05, "utr": "UTR123", "bank": "HDFC", "shot": 0, "adv": 0, "mail": "", "mailInt": "", "by": "F", "alloc": {"INV1": 983.05}}
    assert _save(fin, {"kind": "payment", "key": pay["id"], "base": 0, "data": pay},
                 {"kind": "invoice_state", "key": "INV1", "base": 0, "data": {"paid": 983.05, "ded": 16.95, "st": "Payment Done", "rem": [], "act": []}}).status_code == 200
    lae = _client("lae@example.com", "lae-123456")  # no "Make payment"
    r = _save(lae, {"kind": "payment", "key": "PAY-SR-DIPL-2612-02", "base": 0, "data": {**pay, "id": "PAY-SR-DIPL-2612-02"}})
    assert r.status_code == 403
    # settings are admin only, and a changed matrix is used at once
    assert _save(fin, {"kind": "setting", "key": "banks", "base": 0, "data": {"value": [{"n": "HDFC", "co": "DIPL", "b": "x"}]}}).status_code == 403
    adm = _client("admin@example.com", "admin123")
    m = adm.get("/api/records").json()["default_perm"]
    m["Logistics Accounts Executive"]["Payments"]["Make payment"] = True
    assert _save(adm, {"kind": "setting", "key": "perm", "base": 0, "data": {"value": m}}).status_code == 200
    assert _save(lae, {"kind": "payment", "key": "PAY-SR-DIPL-2612-02", "base": 0, "data": {**pay, "id": "PAY-SR-DIPL-2612-02"}}).status_code == 200
    m["Super Admin"]["Payments"]["Delete"] = False
    r = _save(adm, {"kind": "setting", "key": "perm", "base": 1, "data": {"value": m}})
    assert r.status_code == 422 and "Super Admin" in r.json()["detail"]


def test_payment_rules_and_payments_never_change(db, app_client, people):
    adm = _client("admin@example.com", "admin123")
    pay = {"id": "PAY-1", "cr": "SR", "co": "DIPL", "d": "15 Dec 2026", "inv": ["INV1"], "gross": 1000, "wd": 0, "extra": 0, "tds": 0, "other": 0,
           "paid": 1000, "utr": "–", "bank": "", "shot": 0, "adv": 0, "mail": "", "mailInt": "", "by": "A", "alloc": {"INV1": 1000}}
    r = _save(adm, {"kind": "payment", "key": "PAY-1", "base": 0, "data": pay})
    assert r.status_code == 422 and "UTR" in r.json()["detail"]
    pay["utr"] = "UTR1"
    assert _save(adm, {"kind": "payment", "key": "PAY-1", "base": 0, "data": pay}).status_code == 200
    r = _save(adm, {"kind": "payment", "key": "PAY-1", "base": 1, "data": {**pay, "paid": 1}})
    assert r.status_code == 422 and "cannot be changed" in r.json()["detail"]
    assert _save(adm, {"kind": "payment", "key": "PAY-1", "base": 1, "data": {**pay, "mail": "Saved"}}).status_code == 200
    neg = {**pay, "id": "PAY-2", "paid": -5}
    assert _save(adm, {"kind": "payment", "key": "PAY-2", "base": 0, "data": neg}).status_code == 422


def test_conflicting_saves_are_refused_and_nothing_partial_is_saved(db, app_client, people):
    a = _client("admin@example.com", "admin123")
    b = _client("fin@example.com", "fin-123456")
    req = {"id": "REQ-1", "cr": "SR", "co": "DIPL", "d": "15 Dec 2026", "by": "A", "inv": ["INV1"], "note": "", "st": "Pending", "pay": ""}
    assert _save(a, {"kind": "payment_request", "key": "REQ-1", "base": 0, "data": req}).status_code == 200
    assert _save(a, {"kind": "payment_request", "key": "REQ-1", "base": 1, "data": {**req, "note": "a"}}).status_code == 200
    r = _save(b, {"kind": "payment_request", "key": "REQ-1", "base": 1, "data": {**req, "note": "b"}},
              {"kind": "invoice_state", "key": "INV9", "base": 0, "data": {"paid": 1, "ded": 0, "st": "New", "rem": [], "act": []}})
    assert r.status_code == 409 and r.json()["conflicts"][0]["version"] == 2
    db.expire_all()
    assert db.scalar(select(FinanceRecord).where(FinanceRecord.key == "INV9")) is None
    # one bad record: none saved
    r = _save(a, {"kind": "invoice_state", "key": "INV9", "base": 0, "data": {"paid": 1, "ded": 0, "st": "New", "rem": [], "act": []}},
              {"kind": "payment_request", "key": "REQ-2", "base": 0, "data": {**req, "id": "REQ-2", "st": "Weird"}})
    assert r.status_code == 422
    db.expire_all()
    assert db.scalar(select(FinanceRecord).where(FinanceRecord.key == "INV9")) is None
    # removing keeps the row (deleted) and the history
    assert _save(a, {"kind": "payment_request", "key": "REQ-1", "base": 2, "data": None}).status_code == 200
    db.expire_all()
    row = db.scalar(select(FinanceRecord).where(FinanceRecord.key == "REQ-1"))
    assert row.deleted and row.version == 3
    assert all(x["key"] != "REQ-1" for x in a.get("/api/records").json()["records"])


def test_a_new_dispute_may_not_repeat_awbs_of_another_one(db, app_client, people):
    lae = _client("lae@example.com", "lae-123456")
    f = _upload(lae, "dispute_file", "dispute.xlsx")
    assert _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 0, "data": _dispute(file=f)}).status_code == 200
    # same courier, one AWB again (other case / spaces): refused, nothing saved
    again = _dispute("WD-SR-DIPL-SEP26-02", file=f, awbs=["X9", " a2 "])
    r = _save(lae, {"kind": "weight_dispute", "key": again["id"], "base": 0, "data": again})
    assert r.status_code == 422 and "already in weight dispute WD-SR-DIPL-SEP26-01" in r.json()["detail"] and "A2" in r.json()["detail"]
    # other AWBs, another courier, or a refund claim on the same AWBs: allowed
    assert _save(lae, {"kind": "weight_dispute", "key": again["id"], "base": 0, "data": {**again, "awbs": ["X9"]}}).status_code == 200
    other = _dispute("WD-DT-DIPL-SEP26-01", file=f, cr="DT")
    assert _save(lae, {"kind": "weight_dispute", "key": other["id"], "base": 0, "data": other}).status_code == 200
    rf = _dispute("RF-SR-DIPL-SEP26-01", file=f, mod="rf", rtype="Lost")
    assert _save(lae, {"kind": "refund", "key": rf["id"], "base": 0, "data": rf}).status_code == 200
    # the first dispute can still be edited (the rule is for new ones)
    assert _save(lae, {"kind": "weight_dispute", "key": "WD-SR-DIPL-SEP26-01", "base": 1, "data": _dispute(file=f, rem="checked")}).status_code == 200


def test_new_payment_request_needs_a_company_but_an_old_one_can_still_be_paid(db, app_client, people):
    a = _client("admin@example.com", "admin123")
    req = {"id": "REQ-DT--2612-01", "cr": "DT", "co": "", "d": "15 Dec 2026", "by": "A", "inv": ["INV1"], "note": "", "st": "Pending", "pay": ""}
    r = _save(a, {"kind": "payment_request", "key": req["id"], "base": 0, "data": req})
    assert r.status_code == 422 and "company" in r.json()["detail"]
    # a request saved before this rule (no company) can still move to Paid
    db.add(FinanceRecord(kind="payment_request", key=req["id"], data=req, courier="DT", company="", status="Pending", version=1))
    db.commit()
    assert _save(a, {"kind": "payment_request", "key": req["id"], "base": 1, "data": {**req, "st": "Paid", "pay": "PAY-1"}}).status_code == 200


def test_viewer_reads_but_cannot_save_or_upload(db, app_client, people):
    v = _client("viewer@example.com", "view-123456")
    assert v.get("/api/records").status_code == 200
    assert _save(v, {"kind": "invoice_state", "key": "INV1", "base": 0, "data": {"paid": 1, "ded": 0, "st": "New", "rem": [], "act": []}}).status_code == 403
    assert v.post("/api/files", data={"purpose": "proof"}, files={"file": ("a.pdf", io.BytesIO(b"x"))}).status_code == 403
    assert TestClient(app_client.app).get("/api/records").status_code == 401


def test_files_types_download_and_dispute_excel_read(db, app_client, people, tmp_path):
    import openpyxl

    adm = _client("admin@example.com", "admin123")
    r = adm.post("/api/files", data={"purpose": "cn_pdf"}, files={"file": ("cn.exe", io.BytesIO(b"x"))})
    assert r.status_code == 400
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "SRF27HR000688962"
    ws.append(["Dispute report"])
    ws.append(["AWB No", "Charged Weight", "Weight difference charge", "Remarks"])
    ws.append(["14344912345", 1.5, 120.5, "x"])
    ws.append([14344912346, 2.0, "79.50", "y"])
    ws.append(["14344912346", 2.0, 0, "dup"])
    ws2 = wb.create_sheet("Notes")
    ws2.append(["nothing here"])
    p = tmp_path / "d.xlsx"
    wb.save(p)
    f = _upload(adm, "dispute_file", "dispute.xlsx", p.read_bytes())
    out = adm.post(f"/api/files/{f['uid']}/read-dispute").json()["sheets"]
    s1 = out[0]
    assert s1["name"] == "SRF27HR000688962" and s1["awb"] == 2 and s1["duplicates"] == 1 and s1["awb_column"] == "AWB No"
    assert {c["name"]: c["total"] for c in s1["columns"]}["Weight difference charge"] == 200.0
    assert out[1]["awb"] == 0 and "No AWB column" in out[1]["note"]
    d = adm.get(f"/api/files/{f['uid']}")
    assert d.status_code == 200 and d.content == p.read_bytes()
    assert adm.get("/api/files/" + "0" * 24).status_code == 404
    assert adm.get("/api/files/../../etc").status_code == 404


# ---------- rate cards ----------

def test_rate_cards_list_and_admin_only_verify(db, app_client, people):
    fin = _client("fin@example.com", "fin-123456")
    cards = fin.get("/api/ratecards").json()["cards"]
    assert cards and all("config" in c and "is_verified" in c for c in cards)
    cid = cards[0]["id"]
    assert fin.post(f"/api/ratecards/{cid}/verify", json={"action": "verify", "confirm": "VERIFIED"}).status_code == 403
    adm = _client("admin@example.com", "admin123")
    assert adm.post(f"/api/ratecards/{cid}/verify", json={"action": "verify", "confirm": "yes"}).status_code == 400
    before = db.get(RateCard, cid).config
    r = adm.post(f"/api/ratecards/{cid}/verify", json={"action": "verify", "confirm": "VERIFIED", "note": "matches contract"})
    assert r.status_code == 200 and r.json()["card"]["is_verified"] is True
    db.expire_all()
    assert db.get(RateCard, cid).config == before  # prices untouched


# ---------- run status ----------

def test_mark_ready_to_dispute_needs_finance_and_confirmation(db, app_client, people):
    run = ReconRun(label="t", period="2026-09", status="draft", total_rows=5)
    test_run = ReconRun(label="synthetic", period="2026-09", status="draft", total_rows=5, is_test_data=True)
    db.add_all([run, test_run])
    db.commit()
    v = _client("viewer@example.com", "view-123456")
    assert v.post(f"/api/recon/runs/{run.id}/status", json={"status": "ready_to_dispute", "confirm": "READY"}).status_code == 403
    fin = _client("fin@example.com", "fin-123456")
    assert fin.get(f"/api/recon/runs/{run.id}/readiness").json()["counts"] == {}
    assert fin.post(f"/api/recon/runs/{run.id}/status", json={"status": "ready_to_dispute", "confirm": ""}).status_code == 400
    assert fin.post(f"/api/recon/runs/{test_run.id}/status", json={"status": "ready_to_dispute", "confirm": "READY"}).status_code == 409
    r = fin.post(f"/api/recon/runs/{run.id}/status", json={"status": "ready_to_dispute", "confirm": "READY"})
    assert r.status_code == 200 and r.json()["run"]["status"] == "ready_to_dispute"
    assert fin.post(f"/api/recon/runs/{run.id}/status", json={"status": "disputed"}).status_code == 409
    assert fin.post(f"/api/recon/runs/{run.id}/status", json={"status": "draft"}).status_code == 200
    a = db.scalar(select(AuditLog).where(AuditLog.action == "run_status").order_by(AuditLog.id))
    assert a.detail["to"] == "ready_to_dispute" and a.user_email == "fin@example.com"


# ---------- backups ----------

def test_backup_now_list_and_restore_test(db, app_client, people, monkeypatch, tmp_path):
    from app.config import get_settings
    from app.services import backup

    monkeypatch.setattr(get_settings(), "backup_dir", tmp_path / "bk")
    monkeypatch.setattr(get_settings(), "backup_keep_manual", 2)
    fin = _client("fin@example.com", "fin-123456")
    assert fin.get("/api/backups").status_code == 403
    adm = _client("admin@example.com", "admin123")
    names = []
    for i in range(3):
        r = adm.post("/api/backups", json={"reason": f"test {i}"})
        assert r.status_code == 200, r.text
        b = r.json()["backup"]
        assert b["ok"] and b["integrity"] == "ok" and b["rows"] > 0
        names.append(b["name"])
        import time

        time.sleep(1.1)  # folder names have seconds
    listed = [b["name"] for b in adm.get("/api/backups").json()["backups"]]
    assert listed == names[:0:-1]  # only the newest 2 manual copies are kept
    t = adm.post(f"/api/backups/{names[-1]}/test").json()["result"]
    assert t["ok"] and t["same_counts"] and t["integrity"] == "ok"
    assert adm.post("/api/backups/..%2F..%2Fx/test").status_code in (400, 404)
    # a damaged copy is found
    p = tmp_path / "bk" / names[-1] / "courier_recon.db"
    with p.open("r+b") as f:
        f.seek(5000)
        f.write(b"\x00garbage\x00" * 50)
    assert adm.post(f"/api/backups/{names[-1]}/test").status_code == 400  # SHA-256 differs
    assert backup.daily_due(datetime(2030, 1, 1, 23, 0)) is True


# ---------- Ship Portal: resume and new-only ----------

def test_sync_resume_continues_from_the_saved_page_and_new_only_keeps_saved_bookings(db, monkeypatch):
    from pydantic import SecretStr

    from app.config import get_settings
    from app.services import sync_ship_portal as sp
    from tests.test_sync import KEY, FakePortal, _order

    monkeypatch.setattr(get_settings(), "ship_portal_api_key", SecretStr(KEY))
    monkeypatch.setattr(sp, "RETRY_WAITS", (0,))
    pages = [[_order(i) for i in range(p * 3, p * 3 + 3)] for p in range(4)]
    fail_on = {"page": 3}

    def handler(request):
        if int(request.url.params["page"]) == fail_on["page"]:
            raise httpx.ConnectError("down")
        return FakePortal(pages)(request)

    start, end = sp.parse_range("2026-09")
    run = sp.start(db, None, start, end)
    sp.run(run.id, sp.ShipPortalClient(KEY, KEY, transport=httpx.MockTransport(handler), pause=0))
    db.expire_all()
    run = db.get(SyncRun, run.id)
    assert run.status == "failed" and run.pages == 2 and "Resume" in run.error
    assert db.scalar(select(func.count(Shipment.id))) == 6
    fail_on["page"] = 0
    seen = []

    def handler2(request):
        seen.append(int(request.url.params["page"]))
        return FakePortal(pages)(request)

    again = sp.resume(db, None, run.id)
    sp.run(again.id, sp.ShipPortalClient(KEY, KEY, transport=httpx.MockTransport(handler2), pause=0))
    db.expire_all()
    again = db.get(SyncRun, again.id)
    assert again.status == "done" and seen[0] == 2 and again.meta["resumed_from"] == run.id
    assert db.scalar(select(func.count(Shipment.id))) == 12
    # new-only: a saved booking is left exactly as it is
    s = db.scalar(select(Shipment).where(Shipment.awb == "AWB00000"))
    s.booked_weight_kg = 9.99
    db.commit()
    pages[0][0]["order_lines"] = [{"weight_kg": "0.10"}]
    pages[3].append(_order(99))
    n = sp.start(db, None, start, end, mode="new_only")
    sp.run(n.id, sp.ShipPortalClient(KEY, KEY, transport=httpx.MockTransport(FakePortal(pages)), pause=0))
    db.expire_all()
    n = db.get(SyncRun, n.id)
    assert n.status == "done" and n.inserted == 1 and n.updated == 0 and n.meta["skipped"]["already saved"] == 12
    assert float(db.scalar(select(Shipment).where(Shipment.awb == "AWB00000")).booked_weight_kg) == 9.99
    with pytest.raises(sp.SyncError):
        sp.resume(db, None, n.id)  # only a failed or stopped sync can be resumed


# ---------- Courier Mail IDs and Mail Templates ----------

def _ids(pay_to):
    empty = {"primary": [], "add": [], "cc": [], "internal": []}
    return {"DT": {"pay": {**empty, "primary": pay_to}, "wd": dict(empty), "rf": dict(empty), "edited": ""}}


def test_mail_settings_finance_may_save_real_addresses_only(db, app_client, people):
    fin, viewer = _client("fin@example.com", "fin-123456"), _client("viewer@example.com", "view-123456")
    ok = {"kind": "setting", "key": "mailIds", "base": 0, "data": {"value": _ids(["accounts@dtdc.com"])}}
    assert _save(viewer, ok).status_code == 403
    r = _save(fin, {**ok, "data": {"value": _ids(["billing@courier.example"])}})
    assert r.status_code == 422 and "placeholder" in r.text
    r = _save(fin, {**ok, "data": {"value": _ids(["not an address"])}})
    assert r.status_code == 422 and "not a valid email" in r.text
    assert _save(fin, ok).status_code == 200
    tpl = {"kind": "setting", "key": "tpl", "base": 0, "data": {"value": {"payc": {"n": "Payment", "subj": "Paid {utr}", "body": "Dear Team", "att": ""}}}}
    assert _save(fin, tpl).status_code == 200
    assert _save(fin, {"kind": "setting", "key": "tpl", "base": 1, "data": {"value": {"payc": {"n": "x", "subj": 5, "body": ""}}}}).status_code == 422
    # other settings stay admin only
    assert _save(fin, {"kind": "setting", "key": "tds", "base": 0, "data": {"value": {"DT": 1}}}).status_code == 403


def test_dispute_template_preview_renders_unsaved_text_and_saves_nothing(db, app_client, people):
    viewer = _client("viewer@example.com", "view-123456")
    from app.models import EmailConfig

    before = [(c.subject_template, c.body_template) for c in db.scalars(select(EmailConfig))]
    r = viewer.get("/api/email/configs/DTDC/preview", params={"subject": "Dispute {{ courier_name }} {{ period }}", "body": "<p>{{ dispute_count }} AWBs, Rs {{ total_disputed_amount }}</p>"})
    assert r.status_code == 200
    j = r.json()
    assert j["ok"] and j["subject"].startswith("Dispute DTDC") and "0 AWBs" in j["body_html"] and "sample" in j["sample"]
    bad = viewer.get("/api/email/configs/DTDC/preview", params={"subject": "{{ oops", "body": ""}).json()
    assert not bad["ok"] and bad["error"].startswith("Template error")
    unsafe = viewer.get("/api/email/configs/DTDC/preview", params={"body": "{{ ''.__class__.__mro__ }}"}).json()
    assert "object" not in unsafe["body_html"]
    assert viewer.get("/api/email/configs/NOPE/preview").status_code == 404
    db.expire_all()
    assert [(c.subject_template, c.body_template) for c in db.scalars(select(EmailConfig))] == before
