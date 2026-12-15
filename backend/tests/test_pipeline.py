"""End-to-end pipeline tests on a temp SQLite DB: all seven courier formats in one run, shipments import,
duplicate file / duplicate AWB / duplicate import protection, missing bookings, credit notes, reverse legs,
provisional flags, summaries and the Excel exports."""
from __future__ import annotations

import io
from pathlib import Path

import pandas as pd
import pytest
from sqlalchemy import func, select

from app.models import Dispute, RateCard, ReconRow, ReconRun, Shipment, UploadBatch
from app.services.pipeline import create_run_from_files, group_disputes_by_courier, run_pipeline, unmatched_rows
from app.services.reports import build_dispute_workbook, build_run_workbook
from app.services.shipments import import_shipments_file, read_shipment_file


def _xlsx(path: Path, rows: list[list], sheet: str = "Sheet1") -> Path:
    with pd.ExcelWriter(path, engine="openpyxl") as xw:
        pd.DataFrame(rows).to_excel(xw, sheet_name=sheet, header=False, index=False)
    return path


def _csv(path: Path, text: str) -> Path:
    path.write_text(text.strip() + "\n", encoding="utf-8")
    return path


@pytest.fixture
def invoice_files(tmp_path: Path) -> dict[str, Path]:
    f: dict[str, Path] = {}
    f["amazon"] = _xlsx(tmp_path / "Amazon.xlsx", [
        [None, None, None, None, None, None, None, None, "Invoice Annexure"],
        ["Account name:", "ACME", None, None, None, "Invoice number:", "INV-AMZ-1"],
        ["Service period:", "01-Sep-2026 to 30-Sep-2026"],
        ["Child Account Id", "Tracking Number", "Order ID", "Reference", "From", "From Zip", "To", "To Zip", "Date Label Printed", "Date of Charge", "Shipping Service", "Leg Type", "Charge Type", "Charge Code", "Comments", "Tax Exclusive Charge Value (INR)", "Tax Amount (INR)", "Tax Inclusive Charge Value (INR)", "Zone", "Billable Weight (kg)", "Length (cm)", "Width (cm)", "Height (cm)"],
        ["1", "AMZ001", None, "R1", "Rajkot", "360003", "Kasargod", "671124", "28-Aug-2026", "29-Aug-2026", "STANDARD", "FORWARD", "Shipping Charge", "Base Charge", None, "44.5", "8.01", "52.51", "Remote", "1.0", "24", "20", "5"],
        ["1", "AMZ001", None, "R1", "Rajkot", "360003", "Kasargod", "671124", None, None, "STANDARD", "FORWARD", "Total", None, None, "44.5", "8.01", "52.51", "Remote", "1.0", "24", "20", "5"],
        ["1", "AMZ002", None, "R2", "Tikri", "250626", "Rajkot", "360003", "30-Aug-2026", "30-Aug-2026", "STANDARD", "REVERSE", "Shipping Charge", "Base Charge", None, "18.5", "3.33", "21.83", "National", "0.16", "20", "8", "5"],
        ["1", "AMZ002", None, "R2", "Tikri", "250626", "Rajkot", "360003", None, None, "STANDARD", "REVERSE", "Total", None, None, "18.5", "3.33", "21.83", "National", "0.16", "20", "8", "5"],
    ], "Details of charges")
    f["delhivery"] = _csv(tmp_path / "delhivery.csv", """waybill_num,client,pickup_date,package_type,cod_amount,status,charged_weight,zone,charge_DL,charge_RTO,charge_COD,charge_DPH,charge_PEAK,IGST,CGST,SGST/UGST,gross_amount,total_amount,destination_pin,order_id
="DLV001",DEODAP1 SURFACE,="2026-09-11",Pre-paid,0.0,Delivered,1092.4,D1,85.0,0.0,0.0,2.82,1.0,0.0,8.0,8.0,88.82,104.81,323603,O1
="DLV002",DEODAP1 SURFACE,="2026-09-12",Pre-paid,0.0,RTO,354.0,D2,31.0,31.0,0.0,0.51,0.5,0.0,5.58,5.58,63.01,74.35,524409,O2
="DLV002",DEODAP1 SURFACE,="2026-09-12",Pre-paid,0.0,RTO,354.0,D2,31.0,31.0,0.0,0.51,0.5,0.0,5.58,5.58,63.01,74.35,524409,O2
""")
    f["dtdc"] = _xlsx(tmp_path / "DTDC.xlsx", [
        ["INVOICE_NO", "INVOICE DATE", "CONSIGNMENT_NO", "MOVEMENT_TYPE", "BOOKING_BRANCH", "BRANCH_CITY", "DELIVERY_CITY", "SUB_PRODUCT", "ZCUST_REF", "ZZINV_VALUE", "DESTINATION_CATEGORY", "CHARGED_WEIGHT", "BASIC_FREIGHT", "FUEL_SURCHARGE", "COD_FOD_CHARGE", "SUB_TOTAL", "GST", "TOTAL"],
        ["GJ1", "2026-09-30", "DTDC001", "FORWARD", "A03", "RAJKOT", "DELHI", "B2C SMART EXPRESS", "7D1", "0", "04_ROI_TO_METRO", "1.0", "44", "0", "0", "44", "7.92", "51.92"],
        ["GJ1", "2026-09-30", "DTDC002", "FORWARD", "M07", "MUMBAI", "RAJKOT", "B2C PRIORITY", "7X1", "0", "03_WITHIN_ZONE", "0.342", "-22.1", "0", "0", "-22.1", "-3.98", "-26.08"],
    ])
    f["ekart"] = _csv(tmp_path / "ekart.csv", """TRACKING_ID,MERCHANT_ID,PICKUP_DATE,SHIPMENT_STATUS,SHIPMENT_TYPE,ZONE,ZONE_TYPE,BILLEABLE_WEIGHT,CEIL_WEIGHT,PAYMENT_TYPE,MOVEMENT_TYPE,FWD_REVENUE,RTO_REVENUE,COD_REVENUE,DIESEL_HIKE,NET_REVENUE,TOTAL_TAX,TOTAL_AMT,AMOUNT_TO_COLLECT,SOURCE_PINCODE,DESTINATION_PINCODE,DESTINATION_STATE
EK001,EK001,2026-09-08,delivered,FORWARD,ROI,ROI-STD,1000,1000,PREPAID,ECONOMY,32,0,0,.64,32.64,5.8752,38.5152,0,360003,431131,Maharashtra
""")
    f["maruti"] = _xlsx(tmp_path / "Maruti.xlsx", [["SHREE MARUTI INTEGRATED LOGISTICS LIMITED"], ["Invoice No :", "M-1", None, "Period:", "2026-09-01 TO 2026-09-30"], *([[None]] * 5),
        ["Sr. No", "Invoice Date", "Department", "Consignee", "Address of Delivery", "Doc No.", "Product", "Goods Value", "Freight Charges", "Weight", "Remarks"],
        ["1", "2026-09-30", None, "A", "SURAT", "26022370059486", "P", "364.00", "20.00", "0.105 Kg", "Non-Dox"],
        ["Gross Total ++", "20.00"]], "Client Invoice")
    f["shiprocket"] = _csv(tmp_path / "Shiprocket.csv", """AWB Code,Order ID,Courier,Applied Weight,Freight Cost (Exclusive GST),GST,Billing Amount (Inclusive GST),Forward charges,RTO Charges,COD Charges,Shipping City,Shipping State,Shipping Pincode,Payment Method,Zone,Description,Pickup Pincode,Awb Assigned Date,Awb Status,Order Value
'SR001',1,Delhivery 250gm,0.25,25,4.5,29.5,29.5,0,0,Pune,Maharashtra,411001,prepaid,z_d,Forward charges,360003,2026-09-01,DELIVERED,159
""")
    f["trackon"] = _xlsx(tmp_path / "Trackon.xlsx", [
        ["AwbNo", "EntryDate", "ClientCode", "ClientName", "OriginHub", "Pin", "DestinationName", "StateCode", "Mode", "DocType", "PCS", "Weight", "ActAmount", "SPChg", "GRAmount", "Consignee", "InvoiceNo"],
        ["TRK001", "28/09/2026", "A21162", "X", "RKTH", 152116, "ABOHAR", "PUN", "A", "N", 1, 0.176, 27, 2.7, 29.7, "Y", "GUJ/1"],
        ["TRK002", "11/09/2026", "A21162", "X", "RKTH", 401107, "THANE", "MAH", "S", "N", 1, 1.52, 46, 0, 46, "Z", "GUJ/1"],
    ])
    return f


SHIPMENTS_CSV = """Order No,AWB No,Courier,Weight (kg),Length,Width,Height,Pincode,City,State,Payment Mode,COD Amount,Ship Date,Status
R1,AMZ001,Amazon,0.2,10,10,10,671124,Kasargod,Kerala,Prepaid,,2026-08-28,Delivered
O1,DLV001,Delhivery,0.4,10,10,10,323603,,Rajasthan,Prepaid,,2026-09-11,Delivered
O2,DLV002,Delhivery,0.3,10,10,10,524409,,AP,Prepaid,,2026-09-12,RTO
7D1,DTDC001,DTDC,0.9,10,10,10,110001,Delhi,Delhi,Prepaid,,2026-09-14,Delivered
EK001,EK001,Ekart,0.95,10,10,10,431131,,Maharashtra,Prepaid,,2026-09-08,Delivered
1,SR001,Shiprocket,0.2,10,10,10,411001,Pune,Maharashtra,Prepaid,,2026-09-01,Delivered
X,TRK001,Trackon,0.15,10,10,10,152116,Abohar,Punjab,Prepaid,,2026-09-28,Delivered
X,TRK002,Trackon,1.4,10,10,10,401107,Thane,Maharashtra,Prepaid,,2026-09-11,Delivered
"""


def test_shipments_import_and_upsert(db, tmp_path):
    p = _csv(tmp_path / "ship.csv", SHIPMENTS_CSV)
    rep = import_shipments_file(db, p)
    db.commit()
    assert rep.rows_read == 8 and rep.imported == 8 and rep.updated == 0 and rep.skipped == 0
    assert rep.column_map["awb"] == "awb no" and rep.column_map["weight"] == "weight kg"
    s = db.scalar(select(Shipment).where(Shipment.awb == "AMZ001"))
    assert float(s.booked_weight_kg) == 0.2 and s.dest_pincode == "671124" and s.zone == "ROI" and float(s.volumetric_kg) == 0.2
    assert db.scalar(select(Shipment).where(Shipment.awb == "DLV002")).is_rto is True
    # re-import updates, never duplicates
    rep2 = import_shipments_file(db, p)
    assert rep2.imported == 0 and rep2.updated == 8 and db.scalar(select(func.count(Shipment.id))) == 8


def test_file_upload_never_overwrites_ship_portal_bookings(db, tmp_path):
    """Genuine Ship Portal bookings win: a file (real-looking or synthetic) with the same AWB leaves them unchanged."""
    p = _csv(tmp_path / "ship.csv", SHIPMENTS_CSV)
    import_shipments_file(db, p)
    s = db.scalar(select(Shipment).where(Shipment.awb == "AMZ001"))
    s.source, s.booked_weight_kg, s.dest_pincode = "ship_portal", 0.35, "110001"  # as if synced from the portal
    db.commit()
    for name in ("ship.csv", "shipments_SYNTHETIC.csv"):
        rep = import_shipments_file(db, _csv(tmp_path / name, SHIPMENTS_CSV))
        db.commit()
        assert rep.protected == 1 and rep.updated == 7 and rep.imported == 0
        assert any("left unchanged" in w and "AMZ001" in w for w in rep.warnings)
        s = db.scalar(select(Shipment).where(Shipment.awb == "AMZ001"))
        assert s.source == "ship_portal" and float(s.booked_weight_kg) == 0.35 and s.dest_pincode == "110001"
    # a Ship Portal sync may still update its own booking, and replaces a file booking with the real one
    from app.services.shipments import ShipmentRecord, upsert_shipments
    kept: list[str] = []
    assert upsert_shipments(db, [ShipmentRecord(awb="AMZ001", booked_weight_kg=0.4), ShipmentRecord(awb="DLV002", booked_weight_kg=0.9)], source="ship_portal", protected=kept) == (0, 2)
    db.commit()
    assert kept == [] and float(db.scalar(select(Shipment).where(Shipment.awb == "AMZ001")).booked_weight_kg) == 0.4
    assert db.scalar(select(Shipment).where(Shipment.awb == "DLV002")).source == "ship_portal"
    assert db.scalar(select(func.count(Shipment.id))) == 8


def test_shipment_file_without_required_columns_warns(tmp_path):
    p = _csv(tmp_path / "bad.csv", "Name,Phone\nA,1\n")
    recs, rep = read_shipment_file(p)
    assert recs == [] and rep.warnings


def test_full_run_all_seven_formats(db, tmp_path, invoice_files):
    import_shipments_file(db, _csv(tmp_path / "ship.csv", SHIPMENTS_CSV))
    db.commit()
    run = create_run_from_files(db, list(invoice_files.values()), period="2026-09", label="test")
    run_pipeline(run.id, db)
    db.refresh(run)

    uploads = db.scalars(select(UploadBatch).where(UploadBatch.run_id == run.id)).all()
    assert len(uploads) == 7 and all(u.status == "done" for u in uploads)
    detected = {code for u in uploads for code in u.couriers_detected}
    assert detected == {"AMAZON_ATS", "DELHIVERY", "DTDC", "EKART", "SHREE_MARUTI", "SHIPROCKET", "TRACKON"}
    assert all(u.file_sha256 and u.duplicate_of_id is None for u in uploads)
    assert uploads[0].meta["sheets"][0]["groups"][0]["invoice_no"] == "INV-AMZ-1"

    rows = {r.awb: r for r in db.scalars(select(ReconRow).where(ReconRow.run_id == run.id))}
    assert run.total_rows == 12 and len(rows) == 11  # DLV002 appears twice (duplicate AWB), dict keeps one
    assert run.provisional_rows == 11 and run.duplicate_rows == 1  # credit line is not priced
    # raw invoice data preserved on every row
    assert rows["AMZ001"].raw["Tracking Number"] == "AMZ001" and rows["TRK001"].raw["SPChg"] in ("2.7", "2.7")

    # Amazon forward: booked 0.2 kg / 24x20x5 dims on invoice -> volumetric 0.48 -> slab 0.5 (31 + 18% = 36.58) but billed 1.0 kg slab -> weight dispute
    a = rows["AMZ001"]
    assert a.leg == "forward" and float(a.expected_slab_kg) == 0.5 and float(a.billed_slab_kg) == 1.0 and a.dispute_type == "weight"
    assert a.expected_zone == "SPECIAL" and a.billed_zone == "SPECIAL" and "PROVISIONAL_RATE" in a.flags
    assert float(a.amount_overbilled) == pytest.approx(52.51 - 36.58, abs=0.02)
    # Amazon reverse: no booking (reverse pickups are not in the ship panel) -> reported, priced on reverse card, no dispute
    rv = rows["AMZ002"]
    assert rv.leg == "reverse" and "SHIPMENT_NOT_FOUND" in rv.flags and rv.dispute_type == "none"
    # Delhivery: grams converted, passthrough surcharges, duplicate AWB flagged on 2nd line
    d1 = rows["DLV001"]
    assert float(d1.billed_weight_kg) == 1.092 and float(d1.billed_slab_kg) == 1.5 and "PASSTHROUGH_SURCHARGE" in d1.flags
    assert d1.dispute_type == "weight" and float(d1.expected_slab_kg) == 0.5
    dups = [r for r in db.scalars(select(ReconRow).where(ReconRow.run_id == run.id, ReconRow.awb == "DLV002"))]
    assert len(dups) == 2 and sum("DUPLICATE_AWB" in r.flags for r in dups) == 1
    assert all(r.leg == "rto" and r.is_rto for r in dups)
    # DTDC credit line preserved, never disputed; reverse leg detected
    c = rows["DTDC002"]
    assert c.is_credit and c.leg == "reverse" and c.dispute_type == "none" and float(c.billed_amount) == -26.08 and float(c.billed_gst) == -3.98
    # Ekart / Shiprocket / Trackon / Maruti priced without dispute (billed == courier's own maths)
    assert rows["EK001"].dispute_type == "none" and rows["SR001"].dispute_type == "none"
    assert rows["TRK001"].dispute_type == "none" and rows["TRK002"].dispute_type == "none"
    m = rows["26022370059486"]
    assert m.dispute_type == "none" and "SHIPMENT_NOT_FOUND" in m.flags and m.canonical_zone == "REGIONAL"

    # summaries
    assert set(run.courier_summary) == detected
    assert run.courier_summary["DELHIVERY"]["rows"] == 3 and run.courier_summary["DELHIVERY"]["duplicate_rows"] == 1
    assert run.unmatched_rows == len(unmatched_rows(db, run.id)) == 3  # AMZ002 reverse, Maruti doc, DTDC credit line
    # disputes: one per (courier, awb, leg); the duplicate DLV002 line raises none
    disputes = db.scalars(select(Dispute).where(Dispute.run_id == run.id)).all()
    assert {d.awb for d in disputes} == {"AMZ001", "DLV001"} and all(d.is_provisional for d in disputes)
    grouped, excluded = group_disputes_by_courier(db, run.id)
    # all disputes are provisional (unverified seed cards), so none may be emailed yet
    assert grouped == {} and excluded == {"AMAZON_ATS": {"provisional (rate card not verified)": 1}, "DELHIVERY": {"provisional (rate card not verified)": 1}}

    # exports build and contain the expected sheets
    wb = build_run_workbook(run, list(db.scalars(select(ReconRow).where(ReconRow.run_id == run.id))))
    sheets = pd.ExcelFile(io.BytesIO(wb)).sheet_names
    assert sheets[:2] == ["Summary", "All rows"] and "Booking data unavailable" in sheets and "DELHIVERY" in sheets
    um = pd.read_excel(io.BytesIO(wb), sheet_name="Booking data unavailable")
    assert set(um["AWB"].astype(str)) == {"AMZ002", "26022370059486", "DTDC002"}
    att = build_dispute_workbook("DELHIVERY", run, list(db.scalars(select(ReconRow).where(ReconRow.run_id == run.id, ReconRow.courier_code == "DELHIVERY", ReconRow.dispute_type != "none"))))
    assert pd.read_excel(io.BytesIO(att), sheet_name="Disputes").iloc[0]["AWB"] == "DLV001"


def test_duplicate_import_does_not_duplicate_disputes(db, tmp_path, invoice_files):
    import_shipments_file(db, _csv(tmp_path / "ship.csv", SHIPMENTS_CSV))
    db.commit()
    files = [invoice_files["delhivery"], invoice_files["amazon"]]
    run1 = create_run_from_files(db, files, period="2026-09")
    run_pipeline(run1.id, db)
    n1 = db.scalar(select(func.count(Dispute.id)))
    assert n1 == 2

    run2 = create_run_from_files(db, files, period="2026-09", label="re-upload")
    ups = db.scalars(select(UploadBatch).where(UploadBatch.run_id == run2.id)).all()
    assert all(u.duplicate_of_id is not None for u in ups)  # same bytes as before
    run_pipeline(run2.id, db)
    db.refresh(run2)
    rows2 = db.scalars(select(ReconRow).where(ReconRow.run_id == run2.id, ReconRow.dispute_type != "none")).all()
    assert rows2 and all("DUPLICATE_DISPUTE" in r.flags for r in rows2)
    assert db.scalar(select(func.count(Dispute.id))) == n1  # no new disputes
    assert run2.duplicate_rows >= 2 and "already disputed in run #%d" % run1.id in rows2[0].notes


def test_corrected_invoice_creates_linked_new_dispute(db, tmp_path, invoice_files):
    import_shipments_file(db, _csv(tmp_path / "ship.csv", SHIPMENTS_CSV))
    db.commit()
    run1 = create_run_from_files(db, [invoice_files["delhivery"]], period="2026-09")
    run_pipeline(run1.id, db)
    first = db.scalar(select(Dispute).where(Dispute.awb == "DLV001"))
    assert first is not None and first.previous_dispute_id is None and float(first.billed_amount) == 104.81
    # courier re-issues the line with a different amount (still overbilled): legitimate new dispute, linked to the old one
    corrected = invoice_files["delhivery"].read_text(encoding="utf-8").replace("88.82,104.81", "80.00,94.40")
    f2 = _csv(tmp_path / "delhivery_corrected.csv", corrected)
    run2 = create_run_from_files(db, [f2], period="2026-10", label="corrected")
    run_pipeline(run2.id, db)
    row = db.scalar(select(ReconRow).where(ReconRow.run_id == run2.id, ReconRow.awb == "DLV001"))
    assert "REDISPUTE" in row.flags and "DUPLICATE_DISPUTE" not in row.flags
    second = db.scalar(select(Dispute).where(Dispute.run_id == run2.id, Dispute.awb == "DLV001"))
    assert second is not None and second.previous_dispute_id == first.id and float(second.billed_amount) == 94.40
    assert db.scalar(select(func.count(Dispute.id)).where(Dispute.awb == "DLV001")) == 2  # history preserved


def test_synthetic_bookings_are_labelled_test_data(db, tmp_path, invoice_files):
    rep = import_shipments_file(db, _csv(tmp_path / "shipments_synthetic.csv", SHIPMENTS_CSV))
    db.commit()
    assert rep.data_source == "synthetic" and db.scalar(select(Shipment).where(Shipment.awb == "DLV001")).source == "synthetic"
    run = create_run_from_files(db, [invoice_files["delhivery"]], period="2026-09", label="demo")
    run_pipeline(run.id, db)
    db.refresh(run)
    assert run.is_test_data and run.label.startswith("[TEST DATA")
    assert "SYNTHETIC_BOOKING" in db.scalar(select(ReconRow).where(ReconRow.run_id == run.id, ReconRow.awb == "DLV001")).flags


def test_ambiguous_booked_weight_gets_manual_review(db, tmp_path, invoice_files):
    csv = SHIPMENTS_CSV.replace("O1,DLV001,Delhivery,0.4,10,10,10,", "O1,DLV001,Delhivery,65,,,,")  # 65 'kg', no box dims
    rep = import_shipments_file(db, _csv(tmp_path / "ship.csv", csv))
    db.commit()
    assert rep.manual_review == 1 and rep.grams_corrected == 0
    s = db.scalar(select(Shipment).where(Shipment.awb == "DLV001"))
    assert float(s.booked_weight_kg) == 65.0 and s.review_flags == ["MANUAL_REVIEW"]  # NOT converted to 0.065
    run = create_run_from_files(db, [invoice_files["delhivery"]], period="2026-09")
    run_pipeline(run.id, db)
    row = db.scalar(select(ReconRow).where(ReconRow.run_id == run.id, ReconRow.awb == "DLV001"))
    assert "MANUAL_REVIEW" in row.flags and float(row.booked_weight_kg) == 65.0


def test_verified_rate_card_clears_provisional_flag(db, tmp_path, invoice_files):
    for rc in db.scalars(select(RateCard)):
        rc.is_verified = True
    db.commit()
    run = create_run_from_files(db, [invoice_files["trackon"]], period="2026-09")
    run_pipeline(run.id, db)
    db.refresh(run)
    assert run.provisional_rows == 0 and all("PROVISIONAL_RATE" not in r.flags for r in db.scalars(select(ReconRow).where(ReconRow.run_id == run.id)))


def test_unknown_file_is_logged_not_fatal(db, tmp_path, invoice_files):
    junk = _csv(tmp_path / "contacts.csv", "Name,Phone\nA,1\n")
    run = create_run_from_files(db, [junk, invoice_files["ekart"]], period="2026-09")
    run_pipeline(run.id, db)
    db.refresh(run)
    ups = {u.filename: u for u in db.scalars(select(UploadBatch).where(UploadBatch.run_id == run.id))}
    assert ups["contacts.csv"].status == "done" and ups["contacts.csv"].row_count == 0 and ups["contacts.csv"].meta["sheets"][0]["error"] == "no header row found"
    assert ups["ekart.csv"].row_count == 1 and run.total_rows == 1
