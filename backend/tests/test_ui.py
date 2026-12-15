"""HTTP-level tests of the pages (FastAPI TestClient; background tasks run inline). Uses the `db` fixture's temp
database through the same engine the app uses."""
from __future__ import annotations

import io
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.models import Dispute, ReconRow, ReconRun, Shipment


@pytest.fixture
def client(db):
    from app.main import app

    c = TestClient(app)
    r = c.post("/login", data={"email": "admin@example.com", "password": "admin123"}, follow_redirects=False)
    assert r.status_code == 303
    return c


DELHIVERY_CSV = """waybill_num,client,pickup_date,package_type,cod_amount,status,charged_weight,zone,charge_DL,charge_RTO,charge_COD,charge_DPH,charge_PEAK,IGST,CGST,SGST/UGST,gross_amount,total_amount,destination_pin,order_id
="DLV001",DEODAP1 SURFACE,="2026-09-11",Pre-paid,0.0,Delivered,1092.4,D1,85.0,0.0,0.0,2.82,1.0,0.0,8.0,8.0,88.82,104.81,323603,O1
="DLV002",DEODAP1 SURFACE,="2026-09-12",Pre-paid,0.0,Delivered,354.0,D2,31.0,0.0,0.0,0.51,0.5,0.0,2.9,2.9,32.01,37.81,524409,O2
"""
SHIP_CSV = "Order No,AWB No,Weight (kg),Length,Width,Height,Pincode\nO1,DLV001,0.4,10,10,10,323603\nO2,DLV002,0.3,10,10,10,524409\n"


def test_login_required_and_pages_render(client):
    anon = TestClient(client.app)
    assert anon.get("/", follow_redirects=False).status_code == 303
    assert anon.get("/results/table", headers={"HX-Request": "true"}).status_code == 401
    for url in ("/", "/upload", "/upload/shipments", "/results", "/disputes"):
        assert client.get(url).status_code == 200, url


def test_upload_flow_results_export_and_zone_override(client, db):
    # 1. bookings
    r = client.post("/upload/shipments", files={"file": ("shippanel.csv", SHIP_CSV.encode(), "text/csv")}, data={"data_source": "excel"})
    assert r.status_code == 200 and "Imported" in r.text and db.scalar(select(func.count(Shipment.id))) == 2
    # 2. combined upload -> background pipeline runs inline under TestClient
    r = client.post("/upload", files=[("files", ("delhivery.csv", DELHIVERY_CSV.encode(), "text/csv"))], data={"period": "2026-09", "label": "ui test"}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"].startswith("/upload/runs/")
    run_id = int(r.headers["location"].rsplit("/", 1)[1])
    prog = client.get(f"/upload/runs/{run_id}/progress")
    assert prog.status_code == 200 and "View results" in prog.text
    run = db.get(ReconRun, run_id)
    db.refresh(run)
    assert run.total_rows == 2 and run.weight_disputes == 1
    # 3. results page, filters, table partial, detail
    r = client.get(f"/results?run_id={run_id}&only_disputes=1")
    assert r.status_code == 200 and "DLV001" in r.text and "DLV002" not in r.text.split("results-table")[1]
    r = client.get(f"/results/table?run_id={run_id}&flag=PROVISIONAL_RATE")
    assert "DLV001" in r.text and "DLV002" in r.text
    row = db.scalar(select(ReconRow).where(ReconRow.run_id == run_id, ReconRow.awb == "DLV001"))
    r = client.get(f"/results/row/{row.id}")
    assert r.status_code == 200 and "Formula trail" in r.text and "1092.4" in r.text  # original invoice cell preserved
    # 4. zone override recomputes and is audited; dispute register follows the row
    before = float(row.expected_amount)
    r = client.post(f"/results/row/{row.id}/zone", data={"zone_override": "LOCAL"})
    assert r.status_code == 200 and r.headers.get("HX-Trigger") == "rowChanged"
    db.refresh(row)
    assert row.zone_override == "LOCAL" and "zone override LOCAL" in row.notes and row.formula["zone"]["used"] == "LOCAL"
    assert float(row.expected_amount) == before  # DEFAULT zone card: same price, dispute unchanged
    assert db.scalar(select(Dispute).where(Dispute.recon_row_id == row.id)) is not None
    # 5. export
    r = client.get(f"/results/export?run_id={run_id}")
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    sheets = pd.ExcelFile(io.BytesIO(r.content)).sheet_names
    assert "DELHIVERY" in sheets and "Booking data unavailable" in sheets
    r = client.get(f"/results/export?run_id={run_id}&courier=DELHIVERY")
    assert r.status_code == 200 and "_DELHIVERY_" in r.headers["content-disposition"]
    # 6. run status
    r = client.post(f"/results/runs/{run_id}/status", data={"status": "ready_to_dispute"}, follow_redirects=False)
    assert r.status_code == 303
    db.refresh(run)
    assert run.status == "ready_to_dispute"


def test_disputes_register_edit_bulk_and_history(client, db):
    client.post("/upload/shipments", files={"file": ("shippanel.csv", SHIP_CSV.encode(), "text/csv")}, data={"data_source": "excel"})
    r = client.post("/upload", files=[("files", ("delhivery.csv", DELHIVERY_CSV.encode(), "text/csv"))], data={"period": "2026-09"}, follow_redirects=False)
    run_id = int(r.headers["location"].rsplit("/", 1)[1])
    d = db.scalar(select(Dispute).where(Dispute.run_id == run_id))
    assert d is not None and d.status == "raised" and d.is_provisional
    r = client.get("/disputes?provisional=1")
    assert r.status_code == 200 and f"/disputes/{d.id}" in r.text and "PROVISIONAL" in r.text
    r = client.get(f"/disputes/{d.id}")
    assert r.status_code == 200 and "History for this AWB" in r.text
    r = client.post(f"/disputes/{d.id}", data={"status": "accepted", "courier_reference": "TKT-77", "credited_amount": "", "notes": "courier agreed", "next_follow_up": "2026-12-20T10:00", "followup_note": "called billing"}, follow_redirects=False)
    assert r.status_code == 303
    db.refresh(d)
    assert d.status == "accepted" and d.courier_reference == "TKT-77" and d.next_follow_up is not None and len(d.followups) == 1
    r = client.post(f"/disputes/{d.id}", data={"status": "credited", "courier_reference": "CN-9", "credited_amount": "50.5", "notes": "", "next_follow_up": "", "followup_note": ""}, follow_redirects=False)
    db.refresh(d)
    assert d.status == "credited" and float(d.credited_amount) == 50.5 and len(d.followups) == 2
    r = client.post("/disputes/bulk", data={"status": "rejected", "ids": [str(d.id)], "note": "bulk"}, follow_redirects=False)
    assert r.status_code == 303
    db.refresh(d)
    assert d.status == "rejected" and d.followups[-1].note == "bulk"
    assert client.get("/disputes?status=rejected").text.count(f"/disputes/{d.id}") >= 1
    assert client.get(f"/disputes/{d.id}?msg=Saved").status_code == 200
