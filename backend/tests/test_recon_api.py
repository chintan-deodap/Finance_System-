"""Read-only reconciliation and disputes API for the React app. Test runs (synthetic bookings) are kept apart."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.models import Dispute, ReconRow, ReconRun


def _local():
    from app.main import app

    return TestClient(app, base_url="http://127.0.0.1:5180", client=("127.0.0.1", 50123))


def _mk(db, test=False, label="Sep real"):
    run = ReconRun(label=label, period="2026-09", status="draft", is_test_data=test, total_rows=4, total_billed=400, total_expected=300, total_overbilled=90)
    db.add(run)
    db.flush()
    rows = [
        ReconRow(run_id=run.id, courier_code="DTDC", awb="A1", billed_amount=100, expected_amount=40, amount_overbilled=60, dispute_type="weight",
                 weight_overbilled_kg=1.0, billed_weight_kg=1.5, booked_weight_kg=0.4, flags=["PROVISIONAL_RATE"], invoice_no="INV1"),
        ReconRow(run_id=run.id, courier_code="DTDC", awb="A2", billed_amount=100, expected_amount=70, amount_overbilled=30, dispute_type="rate", flags=[]),
        ReconRow(run_id=run.id, courier_code="DTDC", awb="A2", billed_amount=100, expected_amount=70, amount_overbilled=30, dispute_type="rate", flags=["DUPLICATE_AWB"]),
        ReconRow(run_id=run.id, courier_code="EKART", awb="B1", billed_amount=100, expected_amount=100, dispute_type="none", flags=["SHIPMENT_NOT_FOUND", "NO_BOOKED_WEIGHT"]),
    ]
    db.add_all(rows)
    db.flush()
    db.add_all([Dispute(recon_row_id=rows[0].id, run_id=run.id, courier_code="DTDC", awb="A1", dispute_type="weight", disputed_amount=60, is_provisional=True, invoice_no="INV1", billed_amount=100),
                Dispute(recon_row_id=rows[1].id, run_id=run.id, courier_code="DTDC", awb="A2", dispute_type="rate", disputed_amount=30, is_provisional=False, billed_amount=100)])
    db.commit()
    return run


def test_summary_rows_and_disputes_use_the_latest_real_run(db):
    real = _mk(db)
    test = _mk(db, test=True, label="[TEST DATA: synthetic bookings]")
    c = _local()
    runs = c.get("/api/recon/runs").json()
    assert runs["latest_real"] == real.id and {r["id"] for r in runs["runs"]} == {real.id, test.id}
    s = c.get("/api/recon/summary").json()
    assert s["run"]["id"] == real.id and s["run"]["is_test_data"] is False
    d, e = s["couriers"]["DTDC"], s["couriers"]["EKART"]
    assert d["rows"] == 3 and d["matched"] == 3 and d["unmatched"] == 0 and d["weight_disputes"] == 1 and d["rate_disputes"] == 1 and d["duplicate_rows"] == 1
    assert d["overbilled"] == 90 and d["heavier_billed"] == 1 and d["weight_over_kg"] == 1.0 and d["provisional_disputes"] == 1 and d["provisional_amount"] == 60
    assert d["disputes"] == 2 and d["disputed_amount"] == 90 and d["awbs"] == 2
    assert e["unmatched"] == 1 and e["matched"] == 0 and e["no_booked_weight"] == 1 and e["disputes"] == 0
    assert s["total"]["rows"] == 4 and s["total"]["unmatched"] == 1 and s["total"]["disputes"] == 2
    r = c.get("/api/recon/rows", params={"courier": "DTDC", "view": "weight"}).json()
    assert r["total"] == 1 and r["rows"][0]["awb"] == "A1" and r["rows"][0]["provisional"] and r["rows"][0]["weight_over_kg"] == 1.0
    assert c.get("/api/recon/rows", params={"view": "unmatched"}).json()["total"] == 1
    assert c.get("/api/recon/rows", params={"view": "disputed"}).json()["total"] == 2  # the duplicate line is not a second dispute
    assert c.get("/api/recon/rows", params={"q": "INV1"}).json()["total"] == 1
    assert c.get("/api/recon/rows", params={"view": "nope"}).status_code == 400
    # the register lists real runs only, unless a run is asked for by id
    reg = c.get("/api/disputes").json()
    assert reg["total"] == 2 and reg["amount"] == 90 and {x["run_id"] for x in reg["rows"]} == {real.id}
    assert reg["by_courier"] == [{"courier": "DTDC", "disputes": 2, "amount": 90.0, "provisional": 1}]
    assert reg["rows"][0]["awb"] == "A1" and reg["rows"][0]["billed_kg"] == 1.5 and reg["rows"][0]["emailed"] is None
    assert c.get("/api/disputes", params={"provisional": "false"}).json()["total"] == 1
    assert c.get("/api/disputes", params={"run_id": test.id}).json()["total"] == 2
    assert c.get(f"/api/recon/summary?run_id={test.id}").json()["run"]["is_test_data"] is True


def test_empty_and_access(db):
    c = _local()
    assert c.get("/api/recon/summary").json() == {"run": None, "couriers": {}, "total": {}}
    assert c.get("/api/recon/rows").json()["total"] == 0 and c.get("/api/disputes").json()["total"] == 0
    from app.main import app

    away = TestClient(app)
    for p in ("/api/recon/runs", "/api/recon/summary", "/api/recon/rows", "/api/disputes"):
        assert away.get(p).status_code == 401


DELHIVERY_CSV = """waybill_num,client,pickup_date,package_type,cod_amount,status,charged_weight,zone,charge_DL,charge_RTO,charge_COD,charge_DPH,charge_PEAK,IGST,CGST,SGST/UGST,gross_amount,total_amount,destination_pin,order_id
="DLV001",DEODAP1 SURFACE,="2026-09-11",Pre-paid,0.0,Delivered,1092.4,D1,85.0,0.0,0.0,2.82,1.0,0.0,8.0,8.0,88.82,104.81,323603,O1
="DLV002",DEODAP1 SURFACE,="2026-09-12",Pre-paid,0.0,RTO,354.0,D2,31.0,31.0,0.0,0.51,0.5,0.0,5.58,5.58,63.01,74.35,524409,O2
"""


def test_upload_on_a_courier_page_reconciles_and_lists_the_file(db):
    from app.models import AuditLog, Shipment, UploadBatch

    db.add(Shipment(awb="DLV001", booked_weight_kg=0.5, dest_pincode="323603", source="ship_portal", review_flags=[]))
    db.commit()
    older = _mk(db)  # an earlier real run with DTDC and EKART lines only
    c = _local()
    files = {"files": ("delhivery.csv", DELHIVERY_CSV.encode(), "text/csv")}
    assert c.post("/api/recon/upload", data={"courier": "DELHIVERY", "period": "Sept"}, files=files, headers={"Origin": "http://127.0.0.1:5180"}).status_code == 400
    r = c.post("/api/recon/upload", data={"courier": "DELHIVERY", "period": "2026-09"}, files=files, headers={"Origin": "http://127.0.0.1:5180"})
    assert r.status_code == 200, r.text
    run_id = r.json()["run"]["id"]
    p = c.get(f"/api/recon/runs/{run_id}/progress").json()  # TestClient ran the reconciliation before answering
    assert p["progress"]["done"] and p["run"]["rows"] == 2 and p["run"]["is_test_data"] is False
    # each courier page shows the newest real run that has its lines
    assert c.get("/api/recon/summary", params={"courier": "DELHIVERY"}).json()["run"]["id"] == run_id
    assert c.get("/api/recon/summary", params={"courier": "DTDC"}).json()["run"]["id"] == older.id
    s = c.get("/api/recon/summary", params={"courier": "DELHIVERY"}).json()["couriers"]["DELHIVERY"]
    assert s["rows"] == 2 and s["matched"] == 1 and s["unmatched"] == 1
    assert c.get("/api/recon/rows", params={"courier": "DELHIVERY", "view": "unmatched"}).json()["rows"][0]["awb"] == "DLV002"
    log = c.get("/api/recon/uploads", params={"courier": "DELHIVERY"}).json()["rows"]
    assert len(log) == 1 and log[0]["file"] == "delhivery.csv" and log[0]["rows"] == 2 and log[0]["by"] == "local user" and log[0]["run_id"] == run_id
    assert c.get("/api/recon/uploads", params={"courier": "DTDC"}).json()["rows"] == []
    d = c.get(f"/api/recon/uploads/{log[0]['id']}/download")
    assert d.status_code == 200 and d.content == DELHIVERY_CSV.encode()
    assert db.scalar(__import__("sqlalchemy").select(AuditLog).where(AuditLog.action == "recon_upload")).detail["by"] == "local user"
    # the original booking was not changed by the run
    db.expire_all()
    assert float(db.scalar(__import__("sqlalchemy").select(Shipment)).booked_weight_kg) == 0.5
    # a stored path outside the upload folder is never served
    up = db.get(UploadBatch, log[0]["id"])
    up.stored_path = __file__
    db.commit()
    assert c.get(f"/api/recon/uploads/{up.id}/download").status_code == 404


def test_upload_refused_for_viewers_other_websites_and_other_files(db):
    from app.main import app
    from app.services.security import hash_password
    from app.models import User

    files = {"files": ("delhivery.csv", DELHIVERY_CSV.encode(), "text/csv")}
    c = _local()
    assert c.post("/api/recon/upload", data={"period": "2026-09"}, files=files).status_code == 401  # no Origin: not proven to come from this PC
    assert c.post("/api/recon/upload", data={"period": "2026-09"}, files=files, headers={"Origin": "https://evil.example"}).status_code == 401
    assert c.post("/api/recon/upload", data={"period": "2026-09"}, files={"files": ("x.pdf", b"%PDF", "application/pdf")}, headers={"Origin": "http://127.0.0.1:5180"}).status_code == 400
    db.add(User(email="v2@example.com", name="V", password_hash=hash_password("viewer-pass-1"), role="viewer", is_active=True))
    db.commit()
    away = TestClient(app)
    assert away.post("/api/auth/login", json={"email": "v2@example.com", "password": "viewer-pass-1"}).status_code == 200
    assert away.post("/api/recon/upload", data={"period": "2026-09"}, files=files).status_code == 403
    assert away.get("/api/recon/uploads").status_code == 200


def test_rows_and_disputes_filter_by_shipped_date(db):
    from datetime import datetime

    from app.models import Shipment

    run = _mk(db)
    a1 = Shipment(awb="A1", source="ship_portal", booked_weight_kg=0.5, shipped_at=datetime(2026, 9, 10, 18, 30))
    a2 = Shipment(awb="A2", source="ship_portal", booked_weight_kg=0.5, shipped_at=datetime(2026, 9, 20, 9, 0))
    db.add_all([a1, a2])
    db.flush()
    for r in db.query(ReconRow).filter(ReconRow.run_id == run.id):
        r.shipment_id = {"A1": a1.id, "A2": a2.id}.get(r.awb)
    db.commit()
    c = _local()
    rows = lambda **p: c.get("/api/recon/rows", params=p).json()["total"]  # noqa: E731
    disputes = lambda **p: c.get("/api/disputes", params=p).json()  # noqa: E731
    assert rows() == 4
    assert rows(date_from="2026-09-10", date_to="2026-09-10") == 1  # the whole last day counts (18:30 on the 10th)
    assert rows(date_from="2026-09-11") == 2 and rows(date_to="2026-09-15") == 1
    assert rows(date_from="2026-10-01") == 0  # the unmatched line has no shipped date, so any date filter leaves it out
    d = disputes(date_from="2026-09-15", date_to="2026-09-30")
    assert d["total"] == 1 and d["amount"] == 30 and d["rows"][0]["awb"] == "A2"
    assert disputes(date_from="2026-09-01", date_to="2026-09-30")["total"] == 2
    assert c.get("/api/disputes", params={"date_from": "2026-09-30", "date_to": "2026-09-01"}).status_code == 400
    assert c.get("/api/recon/rows", params={"date_from": "not-a-date"}).status_code == 422
