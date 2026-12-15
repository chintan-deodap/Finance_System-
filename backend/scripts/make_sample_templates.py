"""Write one SAMPLE invoice file per courier, in the exact layout Finance_System's extractor recognises.

Run from backend/:  .venv\\Scripts\\python.exe scripts/make_sample_templates.py

Every row is fictional (AWBs start with SAMPLE or 9999…); no customer data. The headers are the ones each
courier's real invoice uses (see the courier's detection rules and column mapping in the `couriers` table).
Output: backend/sample_templates/ and a copy in frontend/public/samples/ for the app's download buttons.
tests/test_sample_templates.py checks that every file is detected as the right courier and extracts cleanly.
"""
from __future__ import annotations

import csv
import shutil
from pathlib import Path

from openpyxl import Workbook

BACKEND = Path(__file__).resolve().parents[1]
OUT = BACKEND / "sample_templates"
WEB = BACKEND.parent / "frontend" / "public" / "samples"

# file name, courier code, format
FILES = {
    "AMAZON_ATS": "AMAZON_ATS_sample_invoice.xlsx",
    "DELHIVERY": "DELHIVERY_sample_invoice.csv",
    "DTDC": "DTDC_sample_invoice.xlsx",
    "EKART": "EKART_sample_invoice.csv",
    "SHIPROCKET": "SHIPROCKET_sample_invoice.csv",
    "SHREE_MARUTI": "SHREE_MARUTI_sample_invoice.xlsx",
    "TRACKON": "TRACKON_sample_invoice.xlsx",
}


def _xlsx(path: Path, rows: list[list], sheet: str) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = sheet
    for r in rows:
        ws.append(r)
    wb.save(path)


def _csv(path: Path, header: list[str], rows: list[list]) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def amazon(path: Path) -> None:
    """Amazon Shipping (ATS) invoice annexure: three header lines, then charge lines + a Total line per AWB."""
    head = ["Child Account Id", "Tracking Number", "Order ID", "Reference", "From", "From Zip", "To", "To Zip", "Date Label Printed", "Date of Charge",
            "Shipping Service", "Leg Type", "Charge Type", "Charge Code", "Comments", "Tax Exclusive Charge Value (INR)", "Tax Amount (INR)",
            "Tax Inclusive Charge Value (INR)", "Zone", "Billable Weight (kg)", "Length (cm)", "Width (cm)", "Height (cm)"]
    rows = [
        [None, None, None, None, None, None, None, None, "Invoice Annexure"],
        ["Account name:", "SAMPLE ACCOUNT", None, None, None, "Invoice number:", "SAMPLE-AMZ-INV-1"],
        ["Service period:", "01-Nov-2026 to 30-Nov-2026"],
        head,
    ]
    lines = [  # awb, ref, from, from zip, to, to zip, date, leg, ex-gst, gst, zone, weight, dims
        ("SAMPLEAMZ0001", "ORDER-1001", "Rajkot", "360003", "Pune", "411001", "03-Nov-2026", "FORWARD", 44.50, 8.01, "National", 0.5, (24, 20, 5)),
        ("SAMPLEAMZ0002", "ORDER-1002", "Rajkot", "360003", "Rajkot", "360005", "04-Nov-2026", "FORWARD", 24.00, 4.32, "Local", 0.25, (15, 10, 5)),
        ("SAMPLEAMZ0003", "ORDER-1003", "Surat", "395007", "Rajkot", "360003", "05-Nov-2026", "REVERSE", 18.50, 3.33, "Regional", 0.5, (20, 15, 8)),
    ]
    for awb, ref, fr, fz, to, tz, dt, leg, ex, gst, zone, wt, (l, w, h) in lines:
        common = ["SAMPLE", awb, None, ref, fr, fz, to, tz]
        tail = [zone, wt, l, w, h]
        rows.append(common + [dt, dt, "STANDARD", leg, "Shipping Charge", "Base Charge", None, ex, gst, round(ex + gst, 2)] + tail)
        rows.append(common + [None, None, "STANDARD", leg, "Total", None, None, ex, gst, round(ex + gst, 2)] + tail)
    _xlsx(path, rows, "Details of charges")


def delhivery(path: Path) -> None:
    """Delhivery: one CSV line per shipment; charged_weight is in GRAMS; total_amount includes GST."""
    head = ["waybill_num", "client", "pickup_date", "package_type", "cod_amount", "status", "charged_weight", "zone", "charge_DL", "charge_RTO",
            "charge_COD", "charge_DPH", "charge_PEAK", "IGST", "CGST", "SGST/UGST", "gross_amount", "total_amount", "destination_pin", "order_id"]
    rows = []
    for awb, dt, pkg, cod, st, grams, zone, dl, rto, codf, pin, order in [
        ("SAMPLEDLV0001", "2026-11-03", "Pre-paid", 0, "Delivered", 480, "D1", 31.0, 0.0, 0.0, "411001", "ORDER-2001"),
        ("SAMPLEDLV0002", "2026-11-04", "COD", 799, "Delivered", 950, "B", 58.0, 0.0, 35.0, "380001", "ORDER-2002"),
        ("SAMPLEDLV0003", "2026-11-05", "Pre-paid", 0, "RTO", 500, "D2", 31.0, 31.0, 0.0, "524409", "ORDER-2003"),
    ]:
        gross = round(dl + rto + codf, 2)
        half = round(gross * 0.09, 2)
        rows.append([awb, "SAMPLE SURFACE", dt, pkg, cod, st, grams, zone, dl, rto, codf, 0.0, 0.0, 0.0, half, half, gross, round(gross + 2 * half, 2), pin, order])
    _csv(path, head, rows)


def dtdc(path: Path) -> None:
    """DTDC billing Excel: kg weights; TOTAL = SUB_TOTAL + GST. A negative line is a credit."""
    head = ["INVOICE_NO", "INVOICE DATE", "CONSIGNMENT_NO", "MOVEMENT_TYPE", "BOOKING_BRANCH", "BRANCH_CITY", "DELIVERY_CITY", "SUB_PRODUCT", "ZCUST_REF",
            "ZZINV_VALUE", "DESTINATION_CATEGORY", "CHARGED_WEIGHT", "BASIC_FREIGHT", "FUEL_SURCHARGE", "COD_FOD_CHARGE", "SUB_TOTAL", "GST", "TOTAL"]
    rows = [head]
    for awb, branch, city, dest, sub, ref, val, cat, wt, fr, fuel, cod in [
        ("SAMPLEDTDC0001", "RAJKOT", "RAJKOT", "DELHI", "B2C SMART EXPRESS", "ORDER-3001", 0, "04_ROI_TO_METRO", 0.5, 25.0, 0.0, 0.0),
        ("SAMPLEDTDC0002", "RAJKOT", "RAJKOT", "AHMEDABAD", "B2C SMART EXPRESS", "ORDER-3002", 1299, "02_WITHIN_STATE", 1.0, 44.0, 0.0, 11.0),
        ("SAMPLEDTDC0003", "RAJKOT", "RAJKOT", "GUWAHATI", "B2C PRIORITY", "ORDER-3003", 0, "07_SPL_DEST", 0.5, 34.0, 0.0, 0.0),
    ]:
        subtotal = round(fr + fuel + cod, 2)
        gst = round(subtotal * 0.18, 2)
        rows.append(["SAMPLE-DTDC-INV-1", "2026-11-30", awb, "FORWARD", "A03", branch, dest, sub, ref, val, cat, wt, fr, fuel, cod, subtotal, gst, round(subtotal + gst, 2)])
    _xlsx(path, rows, "Sheet1")


def ekart(path: Path) -> None:
    """Ekart (Instakart): BILLEABLE_WEIGHT and CEIL_WEIGHT are in GRAMS; TOTAL_AMT includes TOTAL_TAX."""
    head = ["TRACKING_ID", "MERCHANT_ID", "PICKUP_DATE", "SHIPMENT_STATUS", "SHIPMENT_TYPE", "ZONE", "ZONE_TYPE", "BILLEABLE_WEIGHT", "CEIL_WEIGHT",
            "PAYMENT_TYPE", "MOVEMENT_TYPE", "FWD_REVENUE", "RTO_REVENUE", "COD_REVENUE", "DIESEL_HIKE", "NET_REVENUE", "TOTAL_TAX", "TOTAL_AMT",
            "AMOUNT_TO_COLLECT", "SOURCE_PINCODE", "DESTINATION_PINCODE", "DESTINATION_STATE"]
    rows = []
    for awb, dt, st, typ, zone, ztype, g, ceil, pay, fwd, rto, cod, collect, pin, state in [
        ("SAMPLEEK0001", "2026-11-03", "delivered", "FORWARD", "ROI", "ROI-STD", 480, 500, "PREPAID", 32.0, 0.0, 0.0, 0, "431131", "Maharashtra"),
        ("SAMPLEEK0002", "2026-11-04", "delivered", "FORWARD", "ZONAL", "ZONAL-STD", 1200, 2000, "COD", 32.0, 0.0, 17.0, 999, "380015", "Gujarat"),
        ("SAMPLEEK0003", "2026-11-05", "rto", "FORWARD", "ROI", "ROI-STD", 900, 1000, "PREPAID", 32.0, 32.0, 0.0, 0, "560001", "Karnataka"),
    ]:
        diesel = round(fwd * 0.02, 2)
        net = round(fwd + rto + cod + diesel, 2)
        tax = round(net * 0.18, 4)
        rows.append([awb, "SAMPLE-MERCHANT", dt, st, typ, zone, ztype, g, ceil, pay, "ECONOMY", fwd, rto, cod, diesel, net, tax, round(net + tax, 4), collect, "360003", pin, state])
    _csv(path, head, rows)


def shiprocket(path: Path) -> None:
    """Shiprocket: kg weights; the Courier column is the plan used (it is not the invoicing courier)."""
    head = ["AWB Code", "Order ID", "Courier", "Applied Weight", "Freight Cost (Exclusive GST)", "GST", "Billing Amount (Inclusive GST)", "Forward charges",
            "RTO Charges", "COD Charges", "Shipping City", "Shipping State", "Shipping Pincode", "Payment Method", "Zone", "Description", "Pickup Pincode",
            "Awb Assigned Date", "Awb Status", "Order Value"]
    rows = []
    for awb, order, plan, wt, fwd, rto, cod, city, state, pin, pay, zone, desc, dt, st, val in [
        ("SAMPLESR0001", "ORDER-4001", "Delhivery 250gm", 0.25, 25.0, 0.0, 0.0, "Pune", "Maharashtra", "411001", "prepaid", "z_d", "Forward charges", "2026-11-03", "DELIVERED", 159),
        ("SAMPLESR0002", "ORDER-4002", "Xpressbees Surface 0.5kg", 0.5, 28.0, 0.0, 18.0, "Ahmedabad", "Gujarat", "380001", "cod", "z_b", "Forward charges", "2026-11-04", "DELIVERED", 499),
        ("SAMPLESR0003", "ORDER-4003", "Delhivery 250gm", 0.25, 25.0, 25.0, 0.0, "Jaipur", "Rajasthan", "302001", "prepaid", "z_d", "RTO charges", "2026-11-05", "RTO DELIVERED", 249),
    ]:
        ex = round(fwd + rto + cod, 2)
        gst = round(ex * 0.18, 2)
        rows.append([awb, order, plan, wt, ex, gst, round(ex + gst, 2), fwd, rto, cod, city, state, pin, pay, zone, desc, "360003", dt, st, val])
    _csv(path, head, rows)


def maruti(path: Path) -> None:
    """Shree Maruti client invoice: title lines above the table, a footer total; amounts are freight ex GST."""
    rows = [["SHREE MARUTI INTEGRATED LOGISTICS LIMITED"], ["Invoice No :", "SAMPLE-M-1", None, "Period:", "2026-11-01 TO 2026-11-30"], *([[None]] * 5),
            ["Sr. No", "Invoice Date", "Department", "Consignee", "Address of Delivery", "Doc No.", "Product", "Goods Value", "Freight Charges", "Weight", "Remarks"]]
    lines = [("99990000000001", "SAMPLE CUSTOMER A", "SURAT", "364.00", 20.0, "0.105 Kg"),
             ("99990000000002", "SAMPLE CUSTOMER B", "AHMEDABAD", "799.00", 25.0, "0.480 Kg"),
             ("99990000000003", "SAMPLE CUSTOMER C", "MUMBAI", "1299.00", 50.0, "1.000 Kg")]
    for n, (doc, who, city, goods, fr, wt) in enumerate(lines, 1):
        rows.append([str(n), "2026-11-30", None, who, city, doc, "Non-Dox", goods, f"{fr:.2f}", wt, "SAMPLE"])
    rows.append(["Gross Total ++", f"{sum(x[4] for x in lines):.2f}"])
    _xlsx(path, rows, "Client Invoice")


def trackon(path: Path) -> None:
    """Trackon: kg weights; GRAmount = ActAmount + SPChg (fuel, included in Trackon rates); GST not on the lines."""
    head = ["AwbNo", "EntryDate", "ClientCode", "ClientName", "OriginHub", "Pin", "DestinationName", "StateCode", "Mode", "DocType", "PCS", "Weight",
            "ActAmount", "SPChg", "GRAmount", "Consignee", "InvoiceNo"]
    rows = [head]
    for awb, dt, pin, dest, state, mode, wt, act, sp in [
        ("SAMPLETRK0001", "03/11/2026", 152116, "ABOHAR", "PUN", "A", 0.5, 27.0, 2.7),
        ("SAMPLETRK0002", "04/11/2026", 401107, "THANE", "MAH", "S", 3.0, 46.0, 0.0),
        ("SAMPLETRK0003", "05/11/2026", 380001, "AHMEDABAD", "GUJ", "A", 0.5, 25.0, 0.0),
    ]:
        rows.append([awb, dt, "SAMPLE01", "SAMPLE CLIENT", "RKTH", pin, dest, state, mode, "N", 1, wt, act, sp, round(act + sp, 2), "SAMPLE CONSIGNEE", "SAMPLE/TRK/1"])
    _xlsx(path, rows, "Sheet1")


BUILDERS = {"AMAZON_ATS": amazon, "DELHIVERY": delhivery, "DTDC": dtdc, "EKART": ekart, "SHIPROCKET": shiprocket, "SHREE_MARUTI": maruti, "TRACKON": trackon}


def build(out: Path = OUT, web: Path | None = WEB) -> dict[str, Path]:
    out.mkdir(parents=True, exist_ok=True)
    made = {}
    for code, name in FILES.items():
        BUILDERS[code](out / name)
        made[code] = out / name
    if web is not None:
        web.mkdir(parents=True, exist_ok=True)
        for p in made.values():
            shutil.copyfile(p, web / p.name)
    return made


if __name__ == "__main__":
    for code, p in build().items():
        print(f"{code:13s} {p.relative_to(BACKEND)}")
    print(f"copied to {WEB}")
