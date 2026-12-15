"""Header detection, courier detection and normalisation on small synthetic fixtures shaped like the real
invoices (Amazon preamble + multi-line, Maruti preamble/footer + '0.105 Kg', Delhivery grams + ="awb",
Shiprocket plan column, Trackon camelCase headers, DTDC credit lines). No real customer data."""
from __future__ import annotations

import io

import pandas as pd
import pytest

from app.core.detect import CourierProfile, detect_row_courier, detect_sheet_courier, find_courier_column, summarise_detection
from app.core.normalize import CourierUnitConfig, expected_zone_label, normalize_sheet, parse_amount, parse_weight, resolve_columns
from app.services.excel import clean_cell, find_header_row, normalise_header, read_sheets, to_table
from app.services.seed import COMMON_MAPPING, COURIERS, validate_seed


@pytest.fixture(scope="module")
def profiles() -> list[CourierProfile]:
    return [CourierProfile(code=c["code"], name=c["name"], signature=c["detection_signature"], column_mapping=c["column_mapping"], unit_config=c["unit_config"]) for c in COURIERS]


@pytest.fixture(scope="module")
def vocab(profiles) -> set[str]:
    v: set[str] = set()
    for p in profiles:
        v |= p.header_vocabulary()
    for syns in COMMON_MAPPING.values():
        v.update(syns)
    return v


def _xlsx_bytes(rows: list[list], sheet: str = "Sheet1") -> bytes:
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as xw:
        pd.DataFrame(rows).to_excel(xw, sheet_name=sheet, header=False, index=False)
    return buf.getvalue()


def _csv_bytes(text: str) -> bytes:
    return text.strip().encode("utf-8")


def _run(data: bytes, name: str, profiles, vocab):
    raw = read_sheets(data, name)[0]
    hdr = find_header_row(raw.frame, vocab)
    assert hdr is not None, "header row not found"
    table = to_table(raw, hdr)
    det = detect_sheet_courier(profiles, table.columns, name, table.preamble_text)
    assert det is not None, f"no courier detected for {name}: {table.columns}"
    prof = next(p for p in profiles if p.code == det.code)
    return det, table, normalize_sheet(table, prof)


# ---------------------------------------------------------------- helpers


def test_seed_configs_validate():
    validate_seed()


def test_normalise_header_variants():
    assert normalise_header("Billable Weight (kg)") == "billable weight kg"
    assert normalise_header("AwbNo") == "awb no"
    assert normalise_header("GRAmount") == "gr amount"
    assert normalise_header("SPChg") == "sp chg"
    assert normalise_header("SGST/UGST") == "sgst ugst"
    assert normalise_header("waybill_num") == "waybill num"
    assert normalise_header(None) == ""


def test_clean_cell_strips_excel_wrappers():
    assert clean_cell('="31150310673186"') == "31150310673186"
    assert clean_cell("'34791185591482'") == "34791185591482"
    assert clean_cell("360003.0") == "360003"
    assert clean_cell("  nan ") is None


@pytest.mark.parametrize("txt,val", [(".64", 0.64), ("-22.1", -22.1), ("(15.00)", -15.0), ("1,092.4", 1092.4), ("₹ 1,234.50", 1234.5), ("abc", None)])
def test_parse_amount(txt, val):
    assert parse_amount(txt) == val


def test_parse_weight_units():
    assert parse_weight("0.105 Kg") == (0.105, False)
    assert parse_weight("550", "g") == (0.55, True)
    assert parse_weight("1092.4", "g") == (1.0924, True)
    assert parse_weight("1450", "auto") == (1.45, True)  # certainly grams
    assert parse_weight("450", "auto") == (450.0, False)  # ambiguous: kept, flagged by callers
    assert parse_weight("2.5", "auto") == (2.5, False)
    assert parse_weight(None) == (None, False)


def test_resolve_columns_exact_beats_tolerant():
    headers = ["zone", "zone type", "cod amount", "total amount", "amount"]
    m = resolve_columns(headers, {"zone_raw": ["zone"], "billed_amount": ["total amount", "amount"], "cod_collect": ["cod amount"]})
    assert m == {"zone_raw": "zone", "billed_amount": "total amount", "cod_collect": "cod amount"}


def test_expected_zone_courier_rules_override_canonical():
    cfg = CourierUnitConfig(zone_rules=[{"prefixes": ["3600"], "zone": "LOCAL"}, {"prefixes": ["40", "41"], "zone": "REGIONAL"}, {"prefixes": [], "zone": "ROI"}])
    assert expected_zone_label("400001", None, None, cfg) == ("REGIONAL", "METRO")  # Mumbai: courier says regional, we report metro
    assert expected_zone_label("110001", None, None, cfg) == ("ROI", "METRO")
    assert expected_zone_label("360003", None, None, cfg) == ("LOCAL", "LOCAL")
    assert expected_zone_label(None, "Surat", "Gujarat", CourierUnitConfig()) == ("REGIONAL", "REGIONAL")
    assert expected_zone_label(None, "JAMNAGAR", None, CourierUnitConfig()) == ("REGIONAL", "REGIONAL")  # Gujarat town, no state given


# ---------------------------------------------------------------- per-courier fixtures


def test_amazon_preamble_and_multi_row(profiles, vocab):
    rows = [
        [None, None, None, None, None, None, None, None, "Invoice Annexure"],
        ["Account name:", "ACME", None, None, None, "Invoice number:", "279451014271", None, None, None, "Total Tax-Inclusive Charge (INR):", "100.00"],
        ["Service period:", "01-Aug-2026 to 31-Aug-2026"],
        ["Child Account Id", "Tracking Number", "Order ID", "Reference", "From", "From Zip", "To", "To Zip", "Date Label Printed", "Date of Charge", "Shipping Service", "Leg Type", "Charge Type", "Charge Code", "Comments", "Tax Exclusive Charge Value (INR)", "Tax Amount (INR)", "Tax Inclusive Charge Value (INR)", "Zone", "Billable Weight (kg)", "Length (cm)", "Width (cm)", "Height (cm)"],
        ["1", "372103713379", None, "262734296", "Rajkot", "360003", "Kasargod", "671124", "28-Aug-2026", "29-Aug-2026", "STANDARD", "FORWARD", "Collect on Delivery Charge", "Collect on Delivery Charge", None, "16", "2.88", "18.88", "Remote", "0.5", "24", "20", "5"],
        ["1", "372103713379", None, "262734296", "Rajkot", "360003", "Kasargod", "671124", "28-Aug-2026", "29-Aug-2026", "STANDARD", "FORWARD", "Shipping Charge", "Base Charge", None, "31", "5.58", "36.58", "Remote", "0.5", "24", "20", "5"],
        ["1", "372103713379", None, "262734296", "Rajkot", "360003", "Kasargod", "671124", None, None, "STANDARD", "FORWARD", "Total", None, None, "47", "8.46", "55.46", "Remote", "0.5", "24", "20", "5"],
        ["1", "515208672688", None, "402-1", "Tikri", "250626", "Rajkot", "360003", "30-Aug-2026", "30-Aug-2026", "STANDARD", "REVERSE", "Shipping Charge", "Base Charge", None, "18.5", "3.33", "21.83", "National", "0.16", "20", "8", "5"],
        ["1", "515208672688", None, "402-1", "Tikri", "250626", "Rajkot", "360003", None, None, "STANDARD", "REVERSE", "Total", None, None, "18.5", "3.33", "21.83", "National", "0.16", "20", "8", "5"],
    ]
    det, table, rep = _run(_xlsx_bytes(rows, "Details of charges"), "Amazon.XLSX", profiles, vocab)
    assert det.code == "AMAZON_ATS" and det.strong
    assert table.header_row == 3
    assert rep.invoice_no == "279451014271" and rep.period == "01-Aug-2026 to 31-Aug-2026"
    assert len(rep.rows) == 2 and rep.skipped_rows == 0
    fwd = next(r for r in rep.rows if r.awb == "372103713379")
    assert fwd.billed_amount == 55.46 and fwd.freight_amount == 31.0 and fwd.cod_fee == 16.0 and fwd.is_cod
    assert fwd.zone == "SPECIAL" and fwd.dest_pincode == "671124" and fwd.dims_cm == (24.0, 20.0, 5.0) and fwd.billed_weight == 0.5
    rev = next(r for r in rep.rows if r.awb == "515208672688")
    assert rev.leg == "reverse" and rev.billed_amount == 21.83 and rev.zone == "ROI"


def test_delhivery_grams_and_excel_formula_awb(profiles, vocab):
    csv = """waybill_num,client,pickup_date,package_type,cod_amount,status,charged_weight,zone,charge_DL,charge_RTO,charge_COD,charge_DPH,charge_PEAK,IGST,CGST,SGST/UGST,gross_amount,total_amount,destination_pin,order_id
="31150310673186",DEODAP1 SURFACE,="2026-08-11 05:06:25",Pre-paid,0.0,RTO,1092.4,D1,85.0,85.0,0.0,2.82,1.0,0.0,15.64,15.64,173.82,205.10,323603,405-1
="31150310692322",DEODAP1 SURFACE,="2026-08-27 09:04:59",COD,699.0,Delivered,354.0,D2,31.0,0.0,35.0,0.51,0.5,0.0,2.93,2.93,67.51,73.37,524409,262723963
="31150310694315",DEODAP1 SURFACE,="2026-09-08",Pre-paid,0.0,DTO,2073.8,F,139.0,0.0,0.0,2.30,1.0,0.0,12.90,12.90,143.30,169.10,744103,2627-22703
"""
    det, table, rep = _run(_csv_bytes(csv), "delhivery.csv", profiles, vocab)
    assert det.code == "DELHIVERY"
    assert [r.awb for r in rep.rows] == ["31150310673186", "31150310692322", "31150310694315"]
    r0, r1, r2 = rep.rows
    assert r0.billed_weight == 1.0924 and r0.leg == "rto" and r0.is_rto and r0.rto_amount == 85.0 and r0.zone == "ROI"
    assert r0.gst_amount == pytest.approx(31.28)  # derived sum igst+cgst+sgst
    assert r1.is_cod and r1.cod_fee == 35.0 and r1.cod_collect == 699.0 and r1.billed_amount == 73.37
    assert r2.leg == "reverse" and r2.zone == "SPECIAL" and r2.dest_pincode == "744103"


def test_dtdc_credit_lines_custom_zones_and_reverse(profiles, vocab):
    rows = [
        ["INVOICE_NO", "INVOICE DATE", "CONSIGNMENT_NO", "MOVEMENT_TYPE", "BOOKING_BRANCH", "BRANCH_CITY", "DELIVERY_CITY", "SUB_PRODUCT", "ZCUST_REF", "ZZINV_VALUE", "DESTINATION_CATEGORY", "CHARGED_WEIGHT", "BASIC_FREIGHT", "FUEL_SURCHARGE", "COD_FOD_CHARGE", "SUB_TOTAL", "GST", "TOTAL"],
        ["GJ1", "2026-09-30", "000059291871", "FORWARD", "A03", "RAJKOT", "DELHI", "B2C SMART EXPRESS", "7D1", "0", "04_ROI_TO_METRO", "0.65", "44", "0", "11", "55", "9.9", "64.9"],
        ["GJ1", "2026-09-30", "000060079295", "FORWARD", "M07", "MUMBAI", "RAJKOT", "B2C PRIORITY", "7X1", "0", "03_WITHIN_ZONE", "0.342", "-22.1", "0", "0", "-22.1", "-3.98", "-26.08"],
        ["GJ1", "2026-09-30", "000061325010", "FORWARD", "A03", "RAJKOT", "COCHIN", "B2C SMART EXPRESS", "7D2", "0", "05_ROIA", "0.88", "44", "0", "0", "44", "7.92", "51.92"],
    ]
    det, table, rep = _run(_xlsx_bytes(rows, "September 2026 Invocies"), "DTDC (2).xlsx", profiles, vocab)
    assert det.code == "DTDC"
    a, b, c = rep.rows
    assert a.zone == "METRO" and a.service == "B2C SMART EXPRESS" and a.is_cod and a.cod_fee == 11.0 and a.invoice_no == "GJ1"
    assert b.is_credit and "CREDIT_LINE" in b.flags and b.leg == "reverse" and b.zone == "WITHIN_ZONE" and b.billed_amount == -26.08
    assert c.zone == "ROI_A" and c.dest_city == "COCHIN" and c.dest_pincode is None and "NO_DESTINATION" not in c.flags


def test_ekart_ceil_weight_rto_and_leading_dot_decimals(profiles, vocab):
    csv = """TRACKING_ID,MERCHANT_ID,PICKUP_DATE,SHIPMENT_STATUS,SHIPMENT_TYPE,ZONE,ZONE_TYPE,BILLEABLE_WEIGHT,CEIL_WEIGHT,PAYMENT_TYPE,MOVEMENT_TYPE,FWD_REVENUE,RTO_REVENUE,COD_REVENUE,DIESEL_HIKE,NET_REVENUE,TOTAL_TAX,TOTAL_AMT,AMOUNT_TO_COLLECT,SOURCE_PINCODE,DESTINATION_PINCODE,DESTINATION_STATE
DBTC0000028575,DBTC0000028575,2026-08-08,returned_to_seller,RTO,ROI,ROI-STD,550,1000,COD,ECONOMY,32,21,-17.0,.64,36.64,6.5952,43.2352,939,360003,431131,Maharashtra
DBTP0000039479,DBTP0000039479,2026-08-10,delivered,FORWARD,NE J&K,NE J&K-STD,1000,1000,PREPAID,ECONOMY,32,0,0,.64,32.64,5.8752,38.5152,0,360003,781001,Assam
"""
    det, table, rep = _run(_csv_bytes(csv), "ekart.csv", profiles, vocab)
    assert det.code == "EKART"
    r0, r1 = rep.rows
    assert r0.billed_weight == 1.0 and r0.measured_weight == 0.55 and r0.leg == "rto" and r0.is_cod and r0.fuel_amount == 0.64
    assert r0.zone == "ROI" and r1.zone == "SPECIAL" and r1.dest_pincode == "781001" and r1.billed_amount == 38.5152


def test_maruti_deep_preamble_footer_and_weight_strings(profiles, vocab):
    rows = [["SHREE MARUTI INTEGRATED LOGISTICS LIMITED"], ["TAX INVOICE"], ["Invoice No :", "2627/242967/0027", None, "Period:", "2026-09-01 TO 2026-09-30"]]
    rows += [[None]] * 10
    rows += [
        ["Sr. No", "Invoice Date", "Department", "Consignee", "Address of Delivery", "Doc No.", "Product", "Goods Value", "Freight Charges", "Weight", "Remarks"],
        ["1", "2026-09-30", None, "A", "SURAT", "26022370059486", "P", "364.00", "20.36", "0.105 Kg", "Non-Dox"],
        ["2", "2026-09-30", None, "B", "JAMNAGAR", "26022300230743", "P", "283.00", "57.28", "2.288 Kg", "Non-Dox"],
        [None],
        ["* Note: D= Dox, P= Parcel"],
        ["Gross Total ++", "77.64"],
        ["10% Fuel Surcharge", "7.76"],
        ["Total value of supply", "85.40"],
    ]
    det, table, rep = _run(_xlsx_bytes(rows, "Client Invoice"), "Maruti.xlsx", profiles, vocab)
    assert det.code == "SHREE_MARUTI" and "sheet text mentions ['shree maruti']" in det.reasons
    assert rep.invoice_no == "2627/242967/0027" and rep.period == "2026-09-01 TO 2026-09-30"
    assert len(rep.rows) == 2 and rep.skipped_rows == 4  # note + 3 footer total rows
    assert rep.rows[0].awb == "26022370059486" and rep.rows[0].billed_weight == 0.105 and rep.rows[0].billed_amount == 20.36 and rep.rows[0].dest_city == "SURAT"
    assert rep.rows[1].billed_weight == 2.288


def test_shiprocket_plan_as_service_not_courier(profiles, vocab):
    csv = """AWB Code,Order ID,Courier,Applied Weight,Freight Cost (Exclusive GST),GST,Billing Amount (Inclusive GST),Forward charges,RTO Charges,COD Charges,Shipping City,Shipping State,Shipping Pincode,Payment Method,Zone,Description,Pickup Pincode,Awb Assigned Date,Awb Status,Order Value
'34791185591482',262554364,Delhivery 250gm,0.25,25,4.5,29.5,29.5,0,0,Pune,Maharashtra,411001,prepaid,z_d,Forward charges,360003,2026-09-01,DELIVERED,159
'SSRP4263234141',262554365,Ekart Surface 250 gm,0.05,50,9,59,29.5,29.5,0,Kochi,Kerala,682001,cod,z_e,Forward and RTO charges,360003,2026-09-02,RTO DELIVERED,499
"""
    det, table, rep = _run(_csv_bytes(csv), "Shiprocket.csv", profiles, vocab)
    assert det.code == "SHIPROCKET" and det.strong
    # the explicit 'courier' column exists but names the plan; sheet-level signature must win over row-level detection
    assert find_courier_column(table.columns, profiles) == "courier"
    assert detect_row_courier("Delhivery 250gm", profiles) == "DELHIVERY"  # row-level would mislead -> only used when sheet detection is weak
    r0, r1 = rep.rows
    assert r0.awb == "34791185591482" and r0.service == "Delhivery 250gm" and r0.zone == "ROI" and r0.billed_weight == 0.25
    assert r1.leg == "rto" and r1.rto_amount == 29.5 and r1.is_cod and r1.zone == "SPECIAL" and r1.billed_amount == 59.0


def test_trackon_camel_case_headers_no_zone(profiles, vocab):
    rows = [
        ["AwbNo", "EntryDate", "ClientCode", "ClientName", "OriginHub", "Pin", "DestinationName", "StateCode", "Mode", "DocType", "PCS", "Weight", "ActAmount", "SPChg", "GRAmount", "Consignee", "InvoiceNo"],
        [500711621885, "28/09/2026", "A21162", "X", "RKTH", 152116, "ABOHAR", "PUN", "A", "N", 1, 0.176, 27, 2.7, 29.7, "Y", "GUJ/2627/D11015"],
        [500704282601, "11/09/2026", "A21162", "X", "RKTH", 401107, "THANE", "MAH", "S", "N", 1, 1.52, 46, 0, 46, "Z", "GUJ/2627/D11015"],
    ]
    det, table, rep = _run(_xlsx_bytes(rows), "Trackon.xlsx", profiles, vocab)
    assert det.code == "TRACKON"
    r0, r1 = rep.rows
    assert r0.awb == "500711621885" and r0.service == "A" and r0.fuel_amount == 2.7 and r0.billed_amount == 29.7 and r0.freight_amount == 27.0
    assert r0.zone is None and r0.dest_pincode == "152116" and r0.dest_state == "PUN" and r0.invoice_no == "GUJ/2627/D11015"
    assert r1.service == "S" and r1.billed_weight == 1.52 and r1.dest_city == "THANE"


def test_unknown_sheet_not_detected(profiles, vocab):
    csv = "Name,Phone,Address\nA,1,B\n"
    raw = read_sheets(_csv_bytes(csv), "contacts.csv")[0]
    assert find_header_row(raw.frame, vocab) is None
    assert detect_sheet_courier(profiles, ["name", "phone", "address"], "contacts.csv", "") is None


def test_mixed_sheet_row_level_detection(profiles):
    assert detect_row_courier("DTDC", profiles) == "DTDC"
    assert detect_row_courier("Ekart Logistics", profiles) == "EKART"
    assert detect_row_courier("Shree Maruti", profiles) == "SHREE_MARUTI"
    assert detect_row_courier("Bluedart", profiles) is None
    assert summarise_detection(["DTDC", "DTDC", None, "EKART"]) == {"DTDC": 2, "UNKNOWN": 1, "EKART": 1}
