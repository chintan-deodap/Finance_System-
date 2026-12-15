"""The courier SAMPLE invoice files (scripts/make_sample_templates.py) must be recognised as the right courier
and extract with 0 failed rows and a matching control total, exactly as a real invoice would."""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

import pytest

from app.services import extract as ex

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND / "scripts"))
import make_sample_templates as mk  # noqa: E402

EXPECTED_ROWS = {"AMAZON_ATS": 3, "DELHIVERY": 3, "DTDC": 3, "EKART": 3, "SHIPROCKET": 3, "SHREE_MARUTI": 3, "TRACKON": 3}


@pytest.fixture(autouse=True)
def _fresh_extractions_dir():
    shutil.rmtree(ex.jobs_root(), ignore_errors=True)
    yield


@pytest.fixture
def templates(tmp_path):
    return mk.build(out=tmp_path / "t", web=None)


def test_every_template_is_detected_and_extracts_cleanly(db, templates):
    job = ex.prepare_job([(p.name, p) for p in templates.values()], force=True)
    s = ex.run_extraction(job.job_id)
    assert s["status"] == "done"
    by_file = {f["file"]: f for f in s["files"]}
    for code, p in templates.items():
        f = by_file[p.name]
        assert f["courier"] == code, (p.name, f.get("courier"), f.get("note"))
        assert f["status"] == "ok" and f["failed"] == 0, (p.name, f)
    by = {c["code"]: c for c in s["couriers"]}
    assert set(by) == set(EXPECTED_ROWS)
    for code, n in EXPECTED_ROWS.items():
        assert by[code]["records"] == n, (code, by[code]["records"])
        assert by[code]["failed"] == 0 and by[code]["control_ok"], (code, by[code]["billed_total"], by[code]["control_original_total"])
    assert s["unrecognised"] == []


def test_templates_hold_no_real_data(templates):
    """Every AWB is fictional: SAMPLE… or the 9999… numbers Maruti needs (its AWBs must be all digits)."""
    import pandas as pd


    job = ex.prepare_job([(p.name, p) for p in templates.values()], force=True)
    ex.run_extraction(job.job_id)
    for c in ex.load_summary(job.job_id)["couriers"]:
        df = pd.read_excel(ex.job_dir(job.job_id) / "out" / c["file"], sheet_name="Extracted", dtype=str)
        assert all(a.startswith("SAMPLE") or a.startswith("9999") for a in df["AWB"]), (c["code"], list(df["AWB"]))


def test_web_copies_match(tmp_path):
    """The copies served by the frontend (frontend/public/samples) are the generated files, byte for byte."""
    web = BACKEND.parent / "frontend" / "public" / "samples"
    if not web.exists():
        pytest.skip("frontend/public/samples not generated yet")
    for name in mk.FILES.values():
        assert (web / name).exists(), name
    fresh = mk.build(out=tmp_path / "fresh", web=None)
    for p in fresh.values():
        if p.suffix == ".csv":  # xlsx files carry a creation timestamp, so compare CSVs byte for byte
            assert (web / p.name).read_bytes() == p.read_bytes(), p.name
