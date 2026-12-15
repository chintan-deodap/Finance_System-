"""Combined courier invoice extraction: upload many files -> courier-wise Excel + combined workbook + zip.
Uses the synthetic seven-courier fixtures from test_pipeline (no real customer data)."""
from __future__ import annotations

import io
import zipfile
from pathlib import Path
from urllib.parse import unquote

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.models import Dispute, EmailLog, ReconRow, ReconRun, UploadBatch
from app.services import extract as ex
from tests.test_pipeline import _csv, _xlsx, invoice_files  # noqa: F401  (fixture re-used)


@pytest.fixture(autouse=True)
def _fresh_extractions_dir():
    """Each test starts with no previous extraction jobs (duplicate detection looks at earlier jobs)."""
    import shutil

    shutil.rmtree(ex.jobs_root(), ignore_errors=True)
    yield


@pytest.fixture
def client(db):
    from app.main import app

    c = TestClient(app)
    c.post("/login", data={"email": "admin@example.com", "password": "admin123"})
    return c


def _upload(client, paths: list[Path]) -> str:
    r = client.post("/extract", files=[("files", (p.name, p.read_bytes(), "application/octet-stream")) for p in paths], follow_redirects=False)
    assert r.status_code == 303, r.text
    return r.headers["location"].rsplit("/", 1)[1].split("?")[0]


def test_seven_couriers_end_to_end(client, db, invoice_files):  # noqa: F811
    job = _upload(client, list(invoice_files.values()))
    s = ex.load_summary(job)
    assert s["status"] == "done"
    codes = {c["code"] for c in s["couriers"]}
    assert codes == {"AMAZON_ATS", "DELHIVERY", "DTDC", "EKART", "SHREE_MARUTI", "SHIPROCKET", "TRACKON"}
    by = {c["code"]: c for c in s["couriers"]}
    assert all(c["control_ok"] for c in s["couriers"]), [(c["code"], c["billed_total"], c["control_original_total"]) for c in s["couriers"]]
    # Amazon: 2 AWBs from 4 charge lines; Delhivery: 3 lines (one repeated AWB kept, counted); Maruti footer ignored
    assert by["AMAZON_ATS"]["records"] == 2 and by["AMAZON_ATS"]["source_lines"] == 4
    assert by["DELHIVERY"]["records"] == 3 and by["DELHIVERY"]["duplicate_awb_lines"] == 1
    assert by["SHREE_MARUTI"]["records"] == 1 and by["SHREE_MARUTI"]["ignored"] == 1 and by["SHREE_MARUTI"]["failed"] == 0
    assert by["DTDC"]["credit_lines"] == 1 and by["DTDC"]["reverse"] == 1
    out = ex.job_dir(job) / "out"
    # one file per courier with the four sheets; Original holds ONLY that courier's own invoice headers
    headers_by_courier = {}
    for c in s["couriers"]:
        xl = pd.ExcelFile(out / c["file"])
        assert xl.sheet_names == ["Summary", "Extracted", "Original", "Failed rows", "Duplicate rows"]
        ext = pd.read_excel(xl, "Extracted", dtype={"AWB": str})
        orig = pd.read_excel(xl, "Original", dtype=str)
        assert set(ext["Courier"]) == {c["code"]} and len(ext) == c["records"] and len(orig) == c["source_lines"]
        headers_by_courier[c["code"]] = set(orig.columns) - {"Source file", "Sheet", "Sheet row"}
    assert "TRACKING_ID" in headers_by_courier["EKART"] and "TRACKING_ID" not in headers_by_courier["DTDC"]
    assert "CONSIGNMENT_NO" in headers_by_courier["DTDC"] and "CONSIGNMENT_NO" not in headers_by_courier["EKART"]
    assert "AwbNo" in headers_by_courier["TRACKON"] and not any("AwbNo" in h for k, h in headers_by_courier.items() if k != "TRACKON")
    # original values preserved: grams stay grams in Original, kg in Extracted; Excel ="..." wrapper removed from AWB
    dl = pd.ExcelFile(out / by["DELHIVERY"]["file"])
    o = pd.read_excel(dl, "Original", dtype=str)
    e = pd.read_excel(dl, "Extracted", dtype={"AWB": str})
    assert o.loc[0, "charged_weight"] == "1092.4" and float(e.loc[0, "Billed weight (kg)"]) == 1.0924
    assert o.loc[0, "waybill_num"] == "DLV001" and e.loc[0, "AWB"] == "DLV001"
    assert float(e.loc[0, "GST"]) == 16.0 and float(e.loc[0, "Fuel / diesel surcharge"]) == 2.82 and "peak_amount=1" in e.loc[0, "Other mapped charges"]
    # combined workbook: all records + one original sheet per courier
    xl = pd.ExcelFile(out / s["combined_file"])
    assert xl.sheet_names[:2] == ["Summary", "All extracted"] and "DTDC original" in xl.sheet_names and xl.sheet_names[-3:] == ["Failed rows", "Duplicate rows", "Unrecognised"]
    assert len(pd.read_excel(xl, "All extracted")) == s["totals"]["records"]
    # zip has everything
    names = zipfile.ZipFile(out / s["zip_file"]).namelist()
    assert sorted(names) == sorted([c["file"] for c in s["couriers"]] + [s["combined_file"]])


def test_pages_and_downloads(client, db, invoice_files):  # noqa: F811
    assert client.get("/extract").status_code == 200
    job = _upload(client, [invoice_files["trackon"], invoice_files["dtdc"]])
    page = client.get(f"/extract/jobs/{job}/status").text
    assert "Courier-wise files" in page and "Trackon" in page and "DTDC" in page and "Download everything" in page
    assert client.get(f"/extract/jobs/{job}").status_code == 200
    assert job in client.get("/extract").text
    s = ex.load_summary(job)
    for name in [c["file"] for c in s["couriers"]] + [s["combined_file"], s["zip_file"]]:
        r = client.get(f"/extract/jobs/{job}/download/{name}")
        assert r.status_code == 200 and len(r.content) > 1000, name
    z = zipfile.ZipFile(io.BytesIO(client.get(f"/extract/jobs/{job}/download/{s['zip_file']}").content))
    assert set(z.namelist()) == {"DTDC_extracted.xlsx", "TRACKON_extracted.xlsx", "ALL_COURIERS_combined.xlsx"}
    # only listed files can be downloaded; bad job ids are rejected
    r = client.get(f"/extract/jobs/{job}/download/summary.json", follow_redirects=False)
    assert r.status_code == 303 and "not available" in unquote(r.headers["location"])
    assert client.get("/extract/jobs/..%2F..%2Fetc/download/x", follow_redirects=False).status_code in (303, 404)
    assert client.get("/extract/jobs/not-a-job", follow_redirects=False).status_code == 303


def test_failed_ignored_and_unrecognised_rows(client, db, tmp_path):
    bad = _csv(tmp_path / "Trackon_bad.csv", "AwbNo,EntryDate,Pin,DestinationName,StateCode,Mode,Weight,ActAmount,SPChg,GRAmount,InvoiceNo\n"
               "500711621885,28/09/2026,152116,ABOHAR,PUN,A,0.176,27,2.7,29.7,GUJ/1\n"
               ",28/09/2026,152116,ABOHAR,PUN,A,0.5,27,2.7,29.7,GUJ/1\n"          # AWB missing but has data -> failed
               "##,28/09/2026,152116,ABOHAR,PUN,A,0.5,27,2.7,29.7,GUJ/1\n"        # malformed AWB -> failed
               ",,,,,,,,,,\n"                                                       # blank -> dropped
               "Total,,,,,,,,,1000,\n")                                             # totals line -> ignored? has amount
    junk = _csv(tmp_path / "contacts.csv", "Name,Phone\nA,1\nB,2\n")
    job = _upload(client, [bad, junk])
    s = ex.load_summary(job)
    tr = next(c for c in s["couriers"] if c["code"] == "TRACKON")
    assert tr["records"] == 1 and tr["failed"] == 3  # missing AWB, malformed AWB, 'Total' line (has an amount)
    xl = pd.ExcelFile(ex.job_dir(job) / "out" / tr["file"])
    failed = pd.read_excel(xl, "Failed rows", dtype=str)
    assert len(failed) == 3 and set(failed["Reason"]) >= {"AWB missing"} and failed["GRAmount"].tolist() == ["29.7", "29.7", "1000"]
    assert any(u["file"] == "contacts.csv" for u in s["unrecognised"])
    st = {f["file"]: f for f in s["files"]}
    assert st["contacts.csv"]["status"] == "not recognised" and st["Trackon_bad.csv"]["status"] == "partial"
    assert s["totals"]["failed"] == 3 + 3  # Trackon failed rows + every non-blank line of the unrecognised sheet (header included)


def test_mixed_courier_sheet_is_split_never_mixed(client, db, tmp_path):
    mixed = _xlsx(tmp_path / "mixed.xlsx", [
        ["Courier", "AWB No", "Charged Weight", "Total Amount", "Pincode"],
        ["DTDC", "D0001", "0.5", "30", "110001"],
        ["Ekart", "E0001", "1.0", "40", "400001"],
        ["DTDC", "D0002", "1.0", "45", "560001"],
        ["Unknown Co", "U0001", "1.0", "50", "600001"],
    ])
    job = _upload(client, [mixed])
    s = ex.load_summary(job)
    by = {c["code"]: c for c in s["couriers"]}
    assert set(by) == {"DTDC", "EKART"} and by["DTDC"]["records"] == 2 and by["EKART"]["records"] == 1
    assert any("not recognised" in u["reason"] for u in s["unrecognised"])
    ext = pd.read_excel(ex.job_dir(job) / "out" / by["DTDC"]["file"], "Extracted", dtype={"AWB": str})
    assert ext["AWB"].tolist() == ["D0001", "D0002"]


def test_extraction_never_touches_reconciliation_or_email(client, db, invoice_files, tmp_path):  # noqa: F811
    lock = tmp_path / "~$Amazon.xlsx"
    lock.write_bytes(b"lock")
    before = [db.scalar(select(func.count(m.id))) for m in (ReconRun, ReconRow, Dispute, EmailLog)]
    job = _upload(client, [invoice_files["ekart"], lock])
    db.expire_all()
    assert [db.scalar(select(func.count(m.id))) for m in (ReconRun, ReconRow, Dispute, EmailLog)] == before
    assert ex.load_summary(job)["inputs"] == ["ekart.csv"]  # Excel lock file skipped
    assert db.scalar(select(func.count(UploadBatch.id)).where(UploadBatch.kind == "extract")) == 1  # upload log entry


def test_full_precision_kept():
    from app.core.normalize import parse_weight

    assert parse_weight("1092.4", "g") == (1.0924, True)



# ---------------------------------------------------------------- history, dashboard, re-download, duplicates


def test_history_dashboard_and_redownload(client, db, invoice_files):  # noqa: F811
    job1 = _upload(client, [invoice_files["trackon"], invoice_files["ekart"]])
    job2 = _upload(client, [invoice_files["dtdc"]])
    hist = client.get("/extract/history").text
    assert job1 in hist and job2 in hist and hist.index(job2) < hist.index(job1)  # newest first
    for needle in ("Detected courier", "Successful", "Ignored", "Failed", "Trackon.xlsx", "ekart.csv", "DTDC.xlsx"):
        assert needle in hist, needle
    assert job1 in client.get("/extract/history?courier=EKART").text and job2 not in client.get("/extract/history?courier=EKART").text
    dash = client.get("/").text
    assert "Invoice extraction" in dash and job2 in dash and "ALL_COURIERS_combined.xlsx" in dash
    # re-download any earlier run's files, any number of times
    s1 = ex.load_summary(job1)
    for _ in range(2):
        for name in [c["file"] for c in s1["couriers"]] + [s1["combined_file"], s1["zip_file"]]:
            r = client.get(f"/extract/jobs/{job1}/download/{name}")
            assert r.status_code == 200 and len(r.content) > 1000, name
    # a file removed from disk shows a message instead of an error
    (ex.job_dir(job1) / "out" / s1["combined_file"]).unlink()
    r = client.get(f"/extract/jobs/{job1}/download/{s1['combined_file']}", follow_redirects=False)
    assert r.status_code == 303 and "no longer on disk" in unquote(r.headers["location"])
    assert "Combined workbook" not in client.get("/extract/history?view=runs&courier=EKART").text.split(job1)[1].split("</div>")[0]


def test_same_file_again_is_not_reextracted_unless_forced(client, db, invoice_files):  # noqa: F811
    job1 = _upload(client, [invoice_files["trackon"]])
    n_jobs = ex.count_jobs()
    r = client.post("/extract", files=[("files", ("Trackon copy.xlsx", invoice_files["trackon"].read_bytes(), "application/octet-stream"))], follow_redirects=False)
    assert r.headers["location"].startswith(f"/extract/jobs/{job1}") and "Already extracted" in unquote(r.headers["location"])
    assert ex.count_jobs() == n_jobs  # no new run, no duplicate records
    # mixed upload: the already-extracted file is skipped, the new one is processed
    job2 = _upload(client, [invoice_files["trackon"], invoice_files["ekart"]])
    s2 = ex.load_summary(job2)
    assert s2["inputs"] == ["ekart.csv"] and s2["skipped_already_extracted"][0]["job_id"] == job1
    assert {c["code"] for c in s2["couriers"]} == {"EKART"}
    assert "not processed again" in client.get(f"/extract/jobs/{job2}/status").text.lower()
    # explicit re-extraction creates a new run, labelled as such
    r = client.post("/extract", files=[("files", (invoice_files["trackon"].name, invoice_files["trackon"].read_bytes(), "application/octet-stream"))], data={"force": "on"}, follow_redirects=False)
    job3 = r.headers["location"].rsplit("/", 1)[1].split("?")[0]
    assert job3 not in (job1, job2) and ex.load_summary(job3)["reextraction_of"] == [job1]
    # upload log records the skipped duplicate
    from app.models import UploadBatch as UB

    assert db.scalar(select(func.count(UB.id)).where(UB.kind == "extract", UB.outcome.like("duplicate:%"))) >= 2


def test_same_file_twice_in_one_upload_processed_once(client, db, invoice_files):  # noqa: F811
    data = invoice_files["ekart"].read_bytes()
    r = client.post("/extract", files=[("files", ("ekart.csv", data, "text/csv")), ("files", ("ekart (copy).csv", data, "text/csv"))], follow_redirects=False)
    job = r.headers["location"].rsplit("/", 1)[1].split("?")[0]
    s = ex.load_summary(job)
    assert s["inputs"] == ["ekart.csv"] and "ekart (copy).csv" in s["skipped_same_upload"][0]
    assert s["totals"]["records"] == 1


def test_overlapping_files_kept_once_and_in_file_repeats_flagged(client, db, tmp_path):
    hdr = "AwbNo,EntryDate,Pin,DestinationName,StateCode,Mode,Weight,ActAmount,SPChg,GRAmount,InvoiceNo\n"
    line = lambda awb, amt: f"50071{awb},28/09/2026,152116,ABOHAR,PUN,A,0.176,27,2.7,{amt},GUJ/1\n"  # noqa: E731
    week1 = _csv(tmp_path / "trackon_week1.csv", hdr + line(5001, 29.7) + line(5002, 29.7) + line(5003, 29.7))
    month = _csv(tmp_path / "trackon_month.csv", hdr + line(5002, 29.7) + line(5003, 29.7) + line(5004, 29.7) + line(5004, 29.7))
    job = _upload(client, [week1, month])
    s = ex.load_summary(job)
    c = s["couriers"][0]
    assert c["records"] == 5 and c["duplicates_removed"] == 2 and c["in_file_duplicates"] == 1  # 5001-5004 once each + the in-file repeat of 5004
    assert c["control_ok"] and c["billed_total"] == round(29.7 * 5, 2)
    xl = pd.ExcelFile(ex.job_dir(job) / "out" / c["file"])
    dups = pd.read_excel(xl, "Duplicate rows", dtype=str)
    assert sorted(dups["AwbNo"]) == ["500715002", "500715003"] and set(dups["Source file"]) == {"trackon_month.csv"}
    ext = pd.read_excel(xl, "Extracted", dtype={"AWB": str})
    assert sorted(ext["AWB"]) == ["500715001", "500715002", "500715003", "500715004", "500715004"]
    assert ext["Flags"].fillna("").str.contains("DUPLICATE_LINE_IN_FILE").sum() == 1
    per_file = {f["file"]: f for f in s["files"]}
    assert per_file["trackon_month.csv"]["duplicates"] == 2 and per_file["trackon_month.csv"]["successful"] == 2
    assert s["totals"]["duplicates_removed"] == 2


def test_original_input_files_never_modified(client, db, invoice_files):  # noqa: F811
    paths = [invoice_files["amazon"], invoice_files["delhivery"], invoice_files["maruti"]]
    before = {p.name: ex.sha256_file(p) for p in paths}
    job = _upload(client, paths)
    s = ex.load_summary(job)
    assert s["inputs_unchanged"] is True and s["inputs_changed"] == []
    assert s["input_hashes"] == before  # stored copies are byte-identical to what was uploaded
    assert {p.name: ex.sha256_file(p) for p in paths} == before  # and the user's files were not touched
    assert "Original invoice files unchanged" in client.get(f"/extract/jobs/{job}/status").text
    assert "originals unchanged" in client.get("/extract/history").text
