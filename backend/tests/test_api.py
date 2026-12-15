"""JSON API used by the React frontend (app/routers/api.py). Uses the synthetic seven-courier fixtures from
test_pipeline (no real customer data) and the seeded admin. The API must give the same results as the HTML pages."""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.models import AuditLog, Dispute, EmailLog, ReconRun, UploadBatch, User
from app.services import extract as ex
from app.services import extract_views as xv
from app.services.security import hash_password
from tests.test_pipeline import invoice_files  # noqa: F401  (fixture re-used)


@pytest.fixture(autouse=True)
def _fresh_extractions_dir():
    import shutil

    shutil.rmtree(ex.jobs_root(), ignore_errors=True)
    yield


@pytest.fixture
def anon(db):
    from app.main import app

    return TestClient(app)


@pytest.fixture
def api(db):
    from app.main import app

    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": "admin@example.com", "password": "admin123"})
    assert r.status_code == 200, r.text
    return c


def _files(paths: list[Path]):
    return [("files", (p.name, p.read_bytes(), "application/octet-stream")) for p in paths]


def test_health_is_public_and_shows_email_off(anon):
    r = anon.get("/api/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True and r.json()["email_sending_enabled"] is False and r.json()["api_version"] == 1


def test_every_data_endpoint_needs_login(anon):
    for path in ("/api/auth/me", "/api/extract/jobs", "/api/extract/jobs/20261208-095123-78c4da", "/api/extract/history", "/api/courier-invoices",
                 "/api/extract/jobs/20261208-095123-78c4da/download/x.xlsx"):
        r = anon.get(path)
        assert r.status_code == 401, path
        assert r.json() == {"detail": "Not authenticated"}
    assert anon.post("/api/extract", files=[("files", ("a.csv", b"x", "text/csv"))]).status_code == 401


def test_login_logout_me_and_audit(anon, db):
    r = anon.post("/api/auth/login", json={"email": "admin@example.com", "password": "wrong"})
    assert r.status_code == 401 and r.json()["detail"] == "Invalid email or password"
    r = anon.post("/api/auth/login", json={"email": " ADMIN@example.com ", "password": "admin123"})
    assert r.status_code == 200 and r.json()["user"]["email"] == "admin@example.com" and r.json()["user"]["role"] == "admin"
    assert "password_hash" not in r.json()["user"]
    cookie = r.headers["set-cookie"]
    assert "HttpOnly" in cookie and "samesite=lax" in cookie.lower()
    assert anon.get("/api/auth/me").json()["user"]["email"] == "admin@example.com"
    actions = [a for (a,) in db.execute(select(AuditLog.action).order_by(AuditLog.id)).all()]
    assert actions[-2:] == ["login_failed", "login"]
    anon.post("/api/auth/logout")
    assert anon.get("/api/auth/me").status_code == 401


def test_inactive_user_cannot_log_in(anon, db):
    db.add(User(email="gone@example.com", name="Gone", password_hash=hash_password("pw-123456"), role="finance", is_active=False))
    db.commit()
    assert anon.post("/api/auth/login", json={"email": "gone@example.com", "password": "pw-123456"}).status_code == 401


def test_upload_extract_download_history_and_invoices(api, db, invoice_files):  # noqa: F811
    r = api.post("/api/extract", files=_files(list(invoice_files.values())))
    assert r.status_code == 200, r.text
    body = r.json()
    job_id = body["job_id"]
    assert job_id and body["already_extracted"] == [] and body["notes"] == []
    # Background extraction runs inline in TestClient: the job is finished when the response returns.
    j = api.get(f"/api/extract/jobs/{job_id}").json()["job"]
    s = ex.load_summary(job_id)
    assert j["status"] == "done" and j["progress"]["pct"] == 100
    assert j["couriers"] == s["couriers"] and j["totals"] == s["totals"]  # exactly the stored summary
    assert {c["code"] for c in j["couriers"]} == {"AMAZON_ATS", "DELHIVERY", "DTDC", "EKART", "SHREE_MARUTI", "SHIPROCKET", "TRACKON"}
    assert all(c["control_ok"] for c in j["couriers"])
    assert set(j["files_available"]) >= {c["file"] for c in j["couriers"]} | {j["combined_file"], j["zip_file"]}
    # list
    jobs = api.get("/api/extract/jobs").json()["jobs"]
    assert [x["job_id"] for x in jobs] == [job_id]
    # downloads: every courier file, the combined workbook and the zip, byte-identical to disk, each audited
    before = db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "export"))
    for name in [c["file"] for c in j["couriers"]] + [j["combined_file"], j["zip_file"]]:
        d = api.get(f"/api/extract/jobs/{job_id}/download/{name}")
        assert d.status_code == 200, name
        assert d.content == (ex.job_dir(job_id) / "out" / name).read_bytes()
    assert db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "export")) == before + len(j["couriers"]) + 2
    with zipfile.ZipFile(io.BytesIO(api.get(f"/api/extract/jobs/{job_id}/download/{j['zip_file']}").content)) as z:
        assert j["combined_file"] in z.namelist()
    # files outside the summary are refused (no path traversal)
    for bad in ("..%2Fsummary.json", "summary.json", "not-there.xlsx"):
        assert api.get(f"/api/extract/jobs/{job_id}/download/{bad}").status_code == 404
    assert api.get("/api/extract/jobs/not-a-job").status_code == 404
    # history and courier invoices = the same helper functions the HTML pages use
    assert api.get("/api/extract/history").json()["rows"] == xv.history_rows()
    rows = api.get("/api/courier-invoices").json()["rows"]
    assert rows == xv.courier_invoice_rows() and len(rows) == 7
    # nothing else started: no reconciliation, disputes or emails
    assert db.scalar(select(func.count()).select_from(ReconRun)) == 0
    assert db.scalar(select(func.count()).select_from(Dispute)) == 0
    assert db.scalar(select(func.count()).select_from(EmailLog)) == 0
    assert db.scalar(select(func.count()).select_from(UploadBatch).where(UploadBatch.kind == "extract")) == len(invoice_files)


def test_duplicate_protection_and_force(api, invoice_files):  # noqa: F811
    one = [invoice_files["delhivery"]] if "delhivery" in invoice_files else [next(iter(invoice_files.values()))]
    first = api.post("/api/extract", files=_files(one)).json()["job_id"]
    again = api.post("/api/extract", files=_files(one)).json()
    assert again["job_id"] is None and again["already_extracted"][0]["job_id"] == first
    assert again["notes"] and "Already extracted before" in again["notes"][0]
    twice = api.post("/api/extract", files=_files(one + one)).json()
    assert twice["job_id"] is None and twice["same_upload_duplicates"]
    forced = api.post("/api/extract", files=_files(one), data={"force": "true"}).json()
    assert forced["job_id"] and forced["job_id"] != first and forced["reextraction_of"] == [first]
    assert len(api.get("/api/extract/jobs?limit=0").json()["jobs"]) == 2
    assert len(api.get("/api/courier-invoices").json()["rows"]) == 1
    assert len(api.get("/api/courier-invoices?all_runs=true").json()["rows"]) == 2


def test_non_spreadsheet_upload_refused(api):
    r = api.post("/api/extract", files=[("files", ("notes.txt", b"hello", "text/plain")), ("files", ("~$lock.xlsx", b"x", "application/octet-stream"))])
    assert r.status_code == 400 and set(r.json()["rejected"]) == {"notes.txt", "_lock.xlsx"}  # names are sanitised as on the HTML page
    assert api.get("/api/extract/jobs").json()["jobs"] == []


def test_viewer_can_read_but_not_upload(anon, db, invoice_files):  # noqa: F811
    db.add(User(email="viewer@example.com", name="Viewer", password_hash=hash_password("view-123456"), role="viewer"))
    db.commit()
    assert anon.post("/api/auth/login", json={"email": "viewer@example.com", "password": "view-123456"}).status_code == 200
    assert anon.get("/api/extract/jobs").status_code == 200
    r = anon.post("/api/extract", files=_files([next(iter(invoice_files.values()))]))
    assert r.status_code == 403 and r.json() == {"detail": "Read-only account"}
    assert anon.post("/api/auth/logout").status_code == 200  # logging out is allowed for viewers


def test_html_pages_still_work_alongside_the_api(api, invoice_files):  # noqa: F811
    """The original server-rendered pages keep working with the same session."""
    for page in ("/", "/extract", "/extract/history", "/courier-invoices"):
        assert api.get(page).status_code == 200, page
    r = api.post("/extract", files=_files(list(invoice_files.values())), follow_redirects=False)
    assert r.status_code == 303 and "/extract/jobs/" in r.headers["location"]


# ---------- Users (admin only) ----------

def _login(client, email, password):
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return client


def test_users_list_create_update_and_audit(api, anon, db):
    r = api.get("/api/users")
    assert r.status_code == 200
    body = r.json()
    assert body["roles"] == ["admin", "finance", "viewer"] and body["min_password"] == 8
    admin = next(u for u in body["users"] if u["email"] == "admin@example.com")
    assert admin["role"] == "admin" and admin["is_active"] is True and admin["last_login"]  # the api fixture signed in
    assert all("password" not in k for u in body["users"] for k in u)
    # create: email trimmed + lower case, password checked, role checked, duplicates refused
    assert api.post("/api/users", json={"email": "x@deodap.com", "password": "short", "role": "finance"}).json()["detail"] == "Password must be at least 8 characters"
    assert api.post("/api/users", json={"email": "x@deodap.com", "password": "long-enough-1", "role": "owner"}).status_code == 400
    assert api.post("/api/users", json={"email": "not-an-email", "password": "long-enough-1"}).status_code == 400
    r = api.post("/api/users", json={"email": " Kiran@DeoDap.com ", "name": " Kiran ", "password": "long-enough-1", "role": "finance"})
    assert r.status_code == 200, r.text
    new = r.json()["user"]
    assert new["email"] == "kiran@deodap.com" and new["name"] == "Kiran" and new["role"] == "finance" and new["is_active"] and new["last_login"] is None
    assert api.post("/api/users", json={"email": "KIRAN@deodap.com", "password": "long-enough-1"}).status_code == 409
    # the new account can sign in
    other = TestClient(api.app)
    _login(other, "kiran@deodap.com", "long-enough-1")
    # change role and name; reset password; switch off; switch on
    uid = new["id"]
    assert api.patch(f"/api/users/{uid}", json={"role": "viewer", "name": "Kiran Shah"}).json()["user"]["role"] == "viewer"
    assert api.patch(f"/api/users/{uid}", json={"password": "short"}).status_code == 400
    assert api.patch(f"/api/users/{uid}", json={"password": "new-password-2"}).status_code == 200
    assert anon.post("/api/auth/login", json={"email": "kiran@deodap.com", "password": "long-enough-1"}).status_code == 401
    assert anon.post("/api/auth/login", json={"email": "kiran@deodap.com", "password": "new-password-2"}).status_code == 200
    assert api.patch(f"/api/users/{uid}", json={"is_active": False}).json()["user"]["is_active"] is False
    assert anon.get("/api/auth/me").status_code == 401  # a switched-off account's open session stops working at once
    assert anon.post("/api/auth/login", json={"email": "kiran@deodap.com", "password": "new-password-2"}).status_code == 401
    assert api.patch(f"/api/users/{uid}", json={"is_active": True}).json()["user"]["is_active"] is True
    assert api.patch("/api/users/99999", json={"role": "viewer"}).status_code == 404
    # edit the email: checked, unique, lower case; the account signs in with the new one
    assert api.patch(f"/api/users/{uid}", json={"email": "admin@example.com"}).status_code == 409
    assert api.patch(f"/api/users/{uid}", json={"email": "bad"}).status_code == 400
    assert api.patch(f"/api/users/{uid}", json={"email": " K.Shah@DeoDap.com "}).json()["user"]["email"] == "k.shah@deodap.com"
    assert anon.post("/api/auth/login", json={"email": "k.shah@deodap.com", "password": "new-password-2"}).status_code == 200
    api.patch(f"/api/users/{uid}", json={"email": "kiran@deodap.com"})
    # the account is still there: switched off, never deleted
    assert db.scalar(select(func.count()).select_from(User).where(User.email == "kiran@deodap.com")) == 1
    # audit: one edit_user per change, never the password
    db.expire_all()
    logs = db.scalars(select(AuditLog).where(AuditLog.action == "edit_user", AuditLog.entity_id == str(uid)).order_by(AuditLog.id)).all()
    assert [a.detail["changed"] for a in logs] == [["created"], ["name", "role"], ["password_reset"], ["deactivated"], ["activated"], ["email"], ["email"]]
    assert logs[-2].detail["old_email"] == "kiran@deodap.com" and logs[-2].detail["email"] == "k.shah@deodap.com"
    assert all(a.user_email == "admin@example.com" for a in logs)
    assert not any("new-password-2" in str(a.detail) or "long-enough-1" in str(a.detail) for a in logs)


def test_users_admin_cannot_lock_themselves_or_the_last_admin_out(api, db):
    me_id = api.get("/api/auth/me").json()["user"]["id"]
    assert api.patch(f"/api/users/{me_id}", json={"role": "finance"}).json()["detail"].startswith("You cannot")
    assert api.patch(f"/api/users/{me_id}", json={"is_active": False}).status_code == 400
    assert api.patch(f"/api/users/{me_id}", json={"name": "Admin", "password": "changed-pass-1"}).status_code == 200  # own name / password is fine
    second = api.post("/api/users", json={"email": "admin2@deodap.com", "password": "long-enough-1", "role": "admin"}).json()["user"]
    assert api.patch(f"/api/users/{second['id']}", json={"role": "finance"}).status_code == 200  # another admin remains (me)
    # admin2 switches the first admin off; admin2 is then the last active admin and cannot be demoted
    other = TestClient(api.app)
    api.patch(f"/api/users/{second['id']}", json={"role": "admin"})
    _login(other, "admin2@deodap.com", "long-enough-1")
    assert other.patch(f"/api/users/{me_id}", json={"is_active": False}).status_code == 200
    assert other.patch(f"/api/users/{second['id']}", json={"role": "viewer"}).status_code == 400
    db.expire_all()
    assert db.scalar(select(func.count()).select_from(User).where(User.role == "admin", User.is_active.is_(True))) == 1


def test_users_need_an_admin(anon, db):
    for path in ("/api/users",):
        assert anon.get(path).status_code == 401
    assert anon.post("/api/users", json={"email": "a@b.co", "password": "long-enough-1"}).status_code == 401
    db.add(User(email="fin@example.com", name="Fin", password_hash=hash_password("fin-123456"), role="finance"))
    db.add(User(email="view@example.com", name="View", password_hash=hash_password("view-123456"), role="viewer"))
    db.commit()
    fin = _login(TestClient(anon.app), "fin@example.com", "fin-123456")
    assert fin.get("/api/users").status_code == 403
    assert fin.post("/api/users", json={"email": "a@b.co", "password": "long-enough-1"}).status_code == 403
    view = _login(TestClient(anon.app), "view@example.com", "view-123456")
    assert view.get("/api/users").status_code == 403
    r = view.patch("/api/users/1", json={"role": "admin"})
    assert r.status_code == 403 and r.json() == {"detail": "Read-only account"}
    assert db.scalar(select(func.count()).select_from(User).where(User.email == "a@b.co")) == 0


def test_settings_form_keeps_a_switched_off_account_off(api, db):
    uid = api.post("/api/users", json={"email": "off@deodap.com", "password": "long-enough-1", "role": "finance"}).json()["user"]["id"]
    api.patch(f"/api/users/{uid}", json={"is_active": False})
    r = api.post("/settings/users", data={"email": "off@deodap.com", "name": "Off", "password": "", "role": "viewer"}, follow_redirects=False)
    assert r.status_code == 303 and "err" not in r.headers["location"]
    db.expire_all()
    u = db.get(User, uid)
    assert u.role == "viewer" and u.name == "Off" and u.is_active is False
    me_id = api.get("/api/auth/me").json()["user"]["id"]
    r = api.post("/settings/users", data={"email": "admin@example.com", "role": "finance"}, follow_redirects=False)
    assert "err=1" in r.headers["location"]  # the Settings form cannot demote your own admin account either
    db.expire_all()
    assert db.get(User, me_id).role == "admin"


def _local(**kw):
    from app.main import app

    return TestClient(app, base_url="http://127.0.0.1:5180", client=("127.0.0.1", 50123), **kw)


def test_users_page_works_without_sign_in_from_this_pc_only(db):
    pc = _local()
    r = pc.get("/api/users")
    assert r.status_code == 200 and r.json()["me"] is None and any(u["email"] == "admin@example.com" for u in r.json()["users"])
    new = pc.post("/api/users", json={"email": "local@deodap.com", "password": "long-enough-1", "role": "finance"}, headers={"Origin": "http://127.0.0.1:5180"})
    assert new.status_code == 200, new.text
    uid = new.json()["user"]["id"]
    assert pc.patch(f"/api/users/{uid}", json={"role": "viewer"}).json()["user"]["role"] == "viewer"
    db.expire_all()
    a = db.scalars(select(AuditLog).where(AuditLog.action == "edit_user", AuditLog.entity_id == str(uid)).order_by(AuditLog.id)).all()
    assert [x.detail["by"] for x in a] == ["local user"] * 2 and all(x.user_id is None for x in a)
    # the last active admin is still protected without a sign-in
    admin_id = next(u["id"] for u in pc.get("/api/users").json()["users"] if u["email"] == "admin@example.com")
    assert pc.patch(f"/api/users/{admin_id}", json={"is_active": False}).json()["detail"] == "At least one active admin must remain"
    # the invoice data is open on this PC too (Upload Invoice needs no sign-in); a non-API page still asks
    assert pc.get("/api/extract/jobs").status_code == 200
    assert pc.get("/disputes", follow_redirects=False).status_code == 303
    # signed in as an admin on this PC: changes are logged under that account
    _login(pc, "admin@example.com", "admin123")
    assert pc.get("/api/users").json()["me"] == admin_id


def test_users_without_sign_in_refused_when_not_from_this_pc(db):
    from app.main import app

    assert TestClient(app, client=("192.168.1.20", 50000), base_url="http://127.0.0.1:5180").get("/api/users").status_code == 401  # another computer
    assert TestClient(app, client=("127.0.0.1", 50000), base_url="http://evil.example").get("/api/users").status_code == 401  # another name (DNS rebinding)
    pc = _local()
    assert pc.post("/api/users", json={"email": "x@deodap.com", "password": "long-enough-1"}, headers={"Origin": "https://evil.example"}).status_code == 401  # another website
    assert pc.post("/api/users", content='{"email":"x@deodap.com","password":"long-enough-1"}', headers={"Content-Type": "text/plain"}).status_code == 401  # a plain form post
    assert db.scalar(select(func.count()).select_from(User).where(User.email == "x@deodap.com")) == 0


def test_users_five_app_roles_set_the_access_level(api, db):
    body = api.get("/api/users").json()
    assert list(body["app_roles"]) == ["Super Admin", "Finance Manager", "Logistics Accounts Executive", "Logistics Manager", "Viewer / Management"]
    assert next(u for u in body["users"] if u["email"] == "admin@example.com")["app_role"] == "Super Admin"  # older account: shown from its level
    expect = {"Super Admin": "admin", "Finance Manager": "finance", "Logistics Accounts Executive": "finance", "Logistics Manager": "finance", "Viewer / Management": "viewer"}
    ids = {}
    for i, (app_role, level) in enumerate(expect.items()):
        u = api.post("/api/users", json={"email": f"r{i}@deodap.com", "password": "long-enough-1", "app_role": app_role}).json()["user"]
        assert (u["app_role"], u["role"]) == (app_role, level)
        ids[app_role] = u["id"]
    assert api.post("/api/users", json={"email": "bad@deodap.com", "password": "long-enough-1", "app_role": "Owner"}).status_code == 400
    lm = ids["Logistics Manager"]
    u = api.patch(f"/api/users/{lm}", json={"app_role": "Viewer / Management"}).json()["user"]
    assert (u["app_role"], u["role"]) == ("Viewer / Management", "viewer")
    u = api.patch(f"/api/users/{lm}", json={"app_role": "Logistics Accounts Executive"}).json()["user"]
    assert (u["app_role"], u["role"]) == ("Logistics Accounts Executive", "finance")
    # the Settings page form (access levels only) keeps an app role that still fits, and replaces one that does not
    api.post("/settings/users", data={"email": "r3@deodap.com", "name": "LM", "role": "finance"}, follow_redirects=False)
    api.post("/settings/users", data={"email": "r4@deodap.com", "name": "V", "role": "finance"}, follow_redirects=False)
    rows = {u["email"]: u for u in api.get("/api/users").json()["users"]}
    assert (rows["r3@deodap.com"]["app_role"], rows["r3@deodap.com"]["role"]) == ("Logistics Accounts Executive", "finance")
    assert (rows["r4@deodap.com"]["app_role"], rows["r4@deodap.com"]["role"]) == ("Finance Manager", "finance")
    db.expire_all()
    a = db.scalars(select(AuditLog).where(AuditLog.action == "edit_user", AuditLog.entity_id == str(lm)).order_by(AuditLog.id)).all()
    assert [x.detail["app_role"] for x in a] == ["Logistics Manager", "Viewer / Management", "Logistics Accounts Executive", "Logistics Accounts Executive"]  # last: the form renamed it


def test_invoices_endpoint_splits_by_invoice_and_ties_to_the_extraction(api, invoice_files):  # noqa: F811
    from app.services.invoice_index import parse_date

    job_id = api.post("/api/extract", files=_files(list(invoice_files.values()))).json()["job_id"]
    rows = api.get("/api/invoices").json()["rows"]
    per = {c["courier"]: c for c in api.get("/api/courier-invoices").json()["rows"]}
    assert rows and {r["courier"] for r in rows} == set(per)
    for code, c in per.items():
        mine = [r for r in rows if r["courier"] == code]
        assert sum(r["lines"] for r in mine) == c["records"], code
        assert abs(sum(r["billed"] for r in mine) - c["billed_total"]) < 0.05, code
        assert all(r["job_id"] == job_id for r in mine)
    assert (ex.job_dir(job_id) / "invoice_index.json").exists()
    assert api.get("/api/invoices").json()["rows"] == rows  # second call from the cache, same answer
    from datetime import date
    assert parse_date("19-Aug-2026") == parse_date("19/08/2026") == parse_date("2026-08-19") == parse_date("19 Aug 2026") == date(2026, 8, 19)
    assert parse_date("") is None and parse_date("not a date") is None


def test_audit_endpoint_local_or_admin_and_never_passwords(api, db):
    api.post("/api/users", json={"email": "aud@deodap.com", "password": "long-enough-1"})
    rows = _local().get("/api/audit").json()["rows"]
    assert rows[0]["action"] == "edit_user" and rows[0]["by"] == "admin@example.com"
    assert not any("password" in k.lower() for r in rows for k in r["detail"])
    from app.main import app
    assert TestClient(app, client=("192.168.1.20", 50000), base_url="http://127.0.0.1:5180").get("/api/audit").status_code == 401
    assert api.get("/api/audit?limit=1").status_code == 200 and len(api.get("/api/audit?limit=1").json()["rows"]) == 1


def test_upload_and_invoice_data_without_sign_in_from_this_pc_only(db, invoice_files):  # noqa: F811
    from app.main import app

    pc = _local()
    acc = pc.get("/api/access").json()
    assert acc == {"local": True, "user": None}
    one = [next(iter(invoice_files.values()))]
    r = pc.post("/api/extract", files=_files(one), headers={"Origin": "http://127.0.0.1:5180"})
    assert r.status_code == 200, r.text
    job_id = r.json()["job_id"]
    assert pc.get(f"/api/extract/jobs/{job_id}").json()["job"]["status"] == "done"
    assert pc.get("/api/extract/jobs").status_code == pc.get("/api/extract/history").status_code == pc.get("/api/courier-invoices").status_code == pc.get("/api/invoices").status_code == 200
    f = pc.get(f"/api/extract/jobs/{job_id}").json()["job"]["couriers"][0]["file"]
    assert pc.get(f"/api/extract/jobs/{job_id}/download/{f}").status_code == 200
    db.expire_all()
    assert db.scalar(select(UploadBatch).where(UploadBatch.kind == "extract")).uploaded_by_id is None
    exp = db.scalar(select(AuditLog).where(AuditLog.action == "export"))
    assert exp.user_id is None and exp.detail["by"] == "local user"
    # an upload from another website, a form post without Origin, or from another computer is refused
    assert pc.post("/api/extract", files=_files(one), headers={"Origin": "https://evil.example"}, data={"force": "true"}).status_code == 401
    assert pc.post("/api/extract", files=_files(one), data={"force": "true"}).status_code == 401
    far = TestClient(app, client=("192.168.1.20", 50000), base_url="http://127.0.0.1:5180")
    assert far.get("/api/access").json()["local"] is False
    assert far.get("/api/invoices").status_code == 401 and far.post("/api/extract", files=_files(one)).status_code == 401
