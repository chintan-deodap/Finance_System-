"""New layout: sidebar, Extract Invoices page, Upload History table, Courier Invoices, dashboard test-data handling."""
from __future__ import annotations

import re
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.models import Dispute, EmailLog, ReconRow, ReconRun
from app.services import extract as ex
from app.services import extract_views as xv
from tests.test_pipeline import invoice_files  # noqa: F401  (fixture re-used)

SIDEBAR = ["Dashboard", "Extract Invoices", "Courier Invoices", "Reconciliation", "Disputes", "Vendor Payments", "Profitability",
           "Loss-Making Products", "Courier Rates", "Dimensions", "Upload History", "Audit Log", "Settings"]
PAGES = ["/", "/extract", "/extract/history", "/extract/history?view=runs", "/courier-invoices", "/results", "/upload", "/upload/shipments", "/disputes",
         "/payments", "/profitability", "/loss-making-products", "/ratecards", "/dimensions", "/logs?tab=audit", "/logs", "/settings", "/emails",
         "/couriers", "/emails/history", "/emails/schedule", "/emails/review", "/emails/config/1", "/ratecards/1", "/couriers/1", "/payments/new"]


@pytest.fixture(autouse=True)
def _fresh_extractions_dir():
    shutil.rmtree(ex.jobs_root(), ignore_errors=True)
    yield


@pytest.fixture
def client(db):
    from app.main import app

    c = TestClient(app)
    c.post("/login", data={"email": "admin@example.com", "password": "admin123"})
    return c


def _upload(client, paths: list[Path], **data) -> str:
    r = client.post("/extract", files=[("files", (p.name, p.read_bytes(), "application/octet-stream")) for p in paths], data=data, follow_redirects=False)
    assert r.status_code == 303, r.text
    return r.headers["location"].rsplit("/", 1)[1].split("?")[0]


def _nav(html: str) -> str:
    return html.split('aria-label="Main"')[1].split("</nav>")[0]


def test_sidebar_has_requested_sections_in_order_and_every_page_renders(client, db):
    html = client.get("/").text
    nav = _nav(html)
    positions = [nav.index(f">{label}</span>") for label in SIDEBAR]
    assert positions == sorted(positions), "sidebar order"
    for url in PAGES:
        r = client.get(url)
        assert r.status_code == 200, url
        assert 'aria-label="Main"' in r.text, url  # every page has the sidebar


@pytest.mark.parametrize("url,label", [("/extract", "Extract Invoices"), ("/extract/history", "Upload History"), ("/courier-invoices", "Courier Invoices"),
                                       ("/upload", "Reconciliation"), ("/results", "Reconciliation"), ("/logs", "Audit Log"), ("/ratecards", "Courier Rates"),
                                       ("/payments", "Vendor Payments"), ("/", "Dashboard")])
def test_active_sidebar_item(client, db, url, label):
    nav = _nav(client.get(url).text)
    current = re.findall(r'aria-current="page"[^>]*>.*?<span class="truncate">([^<]+)</span>', nav, re.DOTALL)
    assert current == [label], (url, current)


def test_not_built_sections_show_no_figures(client, db):
    for url in ("/profitability", "/loss-making-products", "/dimensions"):
        body = client.get(url).text.split("<main")[1]
        assert "Not built yet" in body and "₹" not in body and not re.search(r"\d{1,3}(,\d{2,3})+", body), url


def test_extract_page_upload_area_and_latest_result(client, db, invoice_files):  # noqa: F811
    page = client.get("/extract").text
    for needle in ('type="file"', "multiple", "Upload &amp; Extract", 'id="upload-progress"', "No extraction yet"):
        assert needle in page, needle
    job = _upload(client, [invoice_files["trackon"], invoice_files["ekart"]])
    s = ex.load_summary(job)
    page = client.get("/extract").text
    for needle in ("Uploaded files", "Detected couriers", "Extracted rows", "Failed rows", "Courier-wise files", "Combined workbook", "Download everything (.zip)", job):
        assert needle in page, needle
    for name in [c["file"] for c in s["couriers"]] + [s["combined_file"], s["zip_file"]]:
        href = f"/extract/jobs/{job}/download/{name}"
        assert href in page, name
        assert client.get(href).status_code == 200, name
    # figures on the page are the run's own numbers
    assert f"{s['totals']['successful']:,}" in page
    # the job page shows the same result once finished, with the progress endpoint
    status = client.get(f"/extract/jobs/{job}/status").text
    assert "Per file and sheet" in status and "Courier-wise files" in status


def test_upload_history_table_search_filter_sort_paginate(client, db, invoice_files):  # noqa: F811
    job1 = _upload(client, [invoice_files["trackon"], invoice_files["ekart"]])
    job2 = _upload(client, [invoice_files["dtdc"], invoice_files["trackon"]])  # trackon is skipped as already extracted
    rows = xv.history_rows()
    assert {(r["job_id"], r["file"], r["status"]) for r in rows} >= {(job1, "Trackon.xlsx", "ok"), (job1, "ekart.csv", "ok"), (job2, "DTDC.xlsx", "ok"), (job2, "Trackon.xlsx", "skipped")}
    html = client.get("/extract/history").text
    for needle in ("Uploaded", "Original filename", "Detected courier", "Successful", "Ignored", "Failed", "Download", "Skipped · duplicate file"):
        assert needle in html, needle
    # every successful file has its courier Excel download, and it works
    for r in rows:
        if r["status"] == "ok":
            href = f"/extract/jobs/{r['job_id']}/download/{r['download']}"
            assert href in html and client.get(href).status_code == 200
    # search, filters
    assert "ekart.csv" in client.get("/extract/history?q=EKART").text and "DTDC.xlsx" not in client.get("/extract/history?q=ekart").text.split("<tbody")[1]
    body = client.get("/extract/history?courier=DTDC").text.split("<tbody")[1]
    assert "DTDC.xlsx" in body and "ekart.csv" not in body
    body = client.get("/extract/history?status=skipped").text.split("<tbody")[1]
    assert "Trackon.xlsx" in body and "ekart.csv" not in body
    assert "No uploads match" in client.get("/extract/history?date_from=2999-01-01").text
    # sorting
    body = client.get("/extract/history?sort=file&dir=asc").text.split("<tbody")[1]
    assert body.index("DTDC.xlsx") < body.index("ekart.csv") < body.index("Trackon.xlsx")  # case-insensitive A-Z
    body = client.get("/extract/history?sort=successful&dir=desc").text.split("<tbody")[1]
    counts = [int(x.replace(",", "")) for x in re.findall(r'font-medium text-green-700">([\d,]+)<', body)]
    assert counts == sorted(counts, reverse=True)
    # pagination keeps the filters
    tp = xv.paginate(rows, per=25, page=99)
    assert tp.page == tp.pages == 1
    many = [dict(rows[0], file=f"f{i}.csv") for i in range(60)]
    tp = xv.paginate(many, per=25, page=3, sort="file", sortable={"file": lambda r: r["file"]}, direction="asc")
    assert (tp.total, tp.pages, len(tp.rows)) == (60, 3, 10)
    assert 'href="/extract/history?courier=DTDC&amp;sort=date&amp;dir=asc' in client.get("/extract/history?courier=DTDC").text  # sortable header keeps filter


def test_courier_invoices_one_row_per_invoice_file(client, db, invoice_files):  # noqa: F811
    job1 = _upload(client, [invoice_files["trackon"], invoice_files["ekart"]])
    job2 = _upload(client, [invoice_files["trackon"]], force="on")  # deliberate re-extraction
    latest = xv.courier_invoice_rows()
    assert sorted((r["courier"], r["job_id"]) for r in latest) == [("EKART", job1), ("TRACKON", job2)]
    assert len(xv.courier_invoice_rows(latest_only=False)) == 3
    s1 = ex.load_summary(job1)
    ek = next(c for c in s1["couriers"] if c["code"] == "EKART")
    html = client.get("/courier-invoices").text
    assert "Ekart" in html and "Trackon" in html and "Matches invoice" in html
    from app.templating import inr

    assert inr(ek["billed_total"]) in html  # the invoice's own total, not a made-up figure
    assert f"/extract/jobs/{job1}/download/{ek['file']}" in html
    assert "earlier run" in client.get("/courier-invoices?all_runs=1").text
    assert "Trackon" not in client.get("/courier-invoices?courier=EKART").text.split("<tbody")[1]


def test_dashboard_leaves_out_synthetic_test_runs_by_default(client, db):
    db.add(ReconRun(label="[TEST DATA: synthetic bookings]", period="2026-09", is_test_data=True, total_rows=5, total_billed=98765.43, total_overbilled=4321.0))
    db.commit()
    html = client.get("/").text
    assert "No reconciliation with real booking data yet" in html and "₹98,765" not in html and "synthetic test bookings" in html
    html = client.get("/?include_test=1").text
    assert "₹98,765" in html and "Including TEST DATA" in html
    live = ReconRun(label="real", period="2026-10", is_test_data=False, total_rows=2, total_billed=500, total_overbilled=10)
    db.add(live)
    db.commit()
    html = client.get("/").text
    assert "₹500" in html and "₹98,765" not in html


def test_layout_change_starts_no_reconciliation_disputes_or_emails(client, db, invoice_files):  # noqa: F811
    before = [db.scalar(select(func.count(m.id))) for m in (ReconRun, ReconRow, Dispute, EmailLog)]
    _upload(client, [invoice_files["dtdc"]])
    for url in PAGES:
        client.get(url)
    assert [db.scalar(select(func.count(m.id))) for m in (ReconRun, ReconRow, Dispute, EmailLog)] == before
