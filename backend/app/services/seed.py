"""Seed data: admin user, the seven real couriers (detection signatures, column mappings, unit config),
one or more rate cards each, email configs and the scheduler row.

Rate values were INFERRED from the sample invoices in sample_data/ (Aug-Sep 2026). They are a starting point,
not the contract: review them on the Rate Cards page. Run:  python -m app.services.seed  [--reset]
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.normalize import CourierUnitConfig
from app.core.rate_engine import validate_rate_card
from app.models import Courier, EmailConfig, RateCard, ScheduleSetting, User
from app.services.security import hash_password

# Generic header vocabulary, used only to locate the header row in unknown layouts.
COMMON_MAPPING: dict[str, list[str]] = {
    "awb": ["awb", "awb no", "awb number", "awb code", "waybill", "waybill num", "tracking id", "tracking number", "consignment no", "docket no", "doc no", "shipment id"],
    "billed_weight": ["charged weight", "chargeable weight", "billed weight", "billable weight", "applied weight", "ceil weight", "weight"],
    "zone_raw": ["zone", "destination category", "zone type"],
    "billed_amount": ["total amount", "total", "amount", "net amount", "grand total", "total amt", "gr amount", "freight charges", "billing amount inclusive gst", "tax inclusive charge value inr"],
    "pincode": ["destination pincode", "destination pin", "pincode", "pin", "to zip", "shipping pincode"],
}

# Pincode-prefix zone schemes observed in the invoices (first matching rule wins; empty prefixes = default).
_RAJKOT = ["3600"]
_GUJ = ["36", "37", "38", "39"]
_WEST = _GUJ + ["40", "41", "42", "43", "44", "45", "46", "47", "48", "49"]  # Gujarat + Maharashtra/Goa belt
_SPECIAL_NE_JK_HP = ["17", "18", "19", "73", "78", "79"]
_SPECIAL_PLUS_KERALA_ANDAMAN = ["17", "18", "19", "67", "68", "69", "73", "74", "78", "79"]


def _rules(*pairs: tuple[list[str], str]) -> list[dict[str, Any]]:
    return [{"prefixes": p, "zone": z} for p, z in pairs]


def _slabs(*pairs: tuple[float, float]) -> list[dict[str, float]]:
    return [{"up_to": u, "charge": c} for u, c in pairs]


PROVISIONAL_NOTE = "PROVISIONAL: inferred from Aug/Sep-2026 sample invoices, not from the signed contract"
DTDC_SMART_NOTE = ("From the DTDC 2-year rate-freeze agreement (Dtdc_2_Year_Rate_Freez_Aggriment) and the May-2025 new-slab agreement "
                   "(Dtdc_New_agreement_For_New_slab), as compiled in Dabster_Courier_Rate_Comparison.xlsx 'DTDC Card'; slabs match the Sep-2026 invoice. "
                   "Not yet signed off: check against the PDFs")
EKART_NOTE = ("From the Ekart final rate card (Ekart_final_rate_Card), as compiled in Dabster_Courier_Rate_Comparison.xlsx 'Ekart Card'; "
              "forward, RTO and COD match the Sep-2026 invoice; fuel 2% is taken from the invoice. Not yet signed off: check against the PDF")
_SR_EXTRAS = {"cod_fee": {"flat": 35, "pct": 1.75, "mode": "max"}, "rto": {"mode": "multiplier", "value": 1.0}, "gst_pct": 18}

COURIERS: list[dict[str, Any]] = [
    # ------------------------------------------------------------------ Amazon Shipping (ATS)
    {
        "code": "AMAZON_ATS", "name": "Amazon Shipping (ATS)",
        "detection_signature": {
            "required_headers": ["tracking number", "billable weight kg", "charge type"],
            "any_headers": ["leg type", "charge code", "to zip", "tax inclusive charge value inr"],
            "text_keywords": ["invoice annexure"], "filename_keywords": ["amazon", "ats"],
            "courier_column_values": ["amazon", "amazon shipping", "ats"],
        },
        "column_mapping": {
            "awb": ["tracking number"], "order_ref": ["reference", "order id"], "service": ["shipping service"], "leg": ["leg type"],
            "charge_type": ["charge type"], "charge_code": ["charge code"],
            "billed_weight": ["billable weight kg"], "length": ["length cm"], "width": ["width cm"], "height": ["height cm"],
            "zone_raw": ["zone"], "pincode": ["to zip"], "origin_pincode": ["from zip"], "city": ["to"],
            "billed_amount": ["tax inclusive charge value inr"], "amount_ex_gst": ["tax exclusive charge value inr"], "gst_amount": ["tax amount inr"],
            "invoice_date": ["date of charge"],
        },
        "unit_config": {
            "weight_unit": "kg", "amount_includes_gst": True, "compare_basis": "total",
            "zone_map": {"Local": "LOCAL", "Regional": "REGIONAL", "National": "ROI", "Remote": "SPECIAL"},
            "zone_rules": _rules((_RAJKOT, "LOCAL"), (_SPECIAL_PLUS_KERALA_ANDAMAN, "SPECIAL"), (_WEST, "REGIONAL"), ([], "ROI")),
            "leg_rules": [{"field": "leg", "equals": "REVERSE", "leg": "reverse"}],
            "multi_row": {
                "total_row": {"field": "charge_type", "equals": "Total"},
                "components": {
                    "freight_amount": {"field": "charge_code", "equals": "Base Charge", "value_field": "amount_ex_gst"},
                    "cod_fee": {"field": "charge_code", "equals": "Collect on Delivery Charge", "value_field": "amount_ex_gst"},
                },
            },
        },
        "rate_cards": [
            {"name": "Forward", "service_pattern": None, "price_model": "weight_slabs",
             "config": {"zones": {
                 "LOCAL": {"slabs": _slabs((0.5, 25), (1, 41.5), (2, 44.5), (3, 57), (4, 72.5), (5, 88)), "per_kg_after": 14},
                 "REGIONAL": {"slabs": _slabs((0.5, 28), (1, 41.5), (2, 44.5), (3, 57), (4, 72.5), (5, 88)), "per_kg_after": 14},
                 "ROI": {"slabs": _slabs((0.5, 29), (1, 44.5), (2, 44.5), (3, 57), (4, 72.5), (5, 88)), "per_kg_after": 14},
                 "SPECIAL": {"slabs": _slabs((0.5, 31), (1, 44.5), (2, 44.5), (3, 57), (4, 72.5), (5, 88)), "per_kg_after": 14},
             }},
             "extras": {"cod_fee": {"flat": 16, "mode": "flat"}, "rto": {"mode": "none"}, "gst_pct": 18}},
            {"name": "Reverse pickup", "service_pattern": "reverse", "price_model": "weight_slabs",
             "config": {"zones": {
                 "LOCAL": {"slabs": _slabs((0.5, 15.5), (2, 28), (3, 36)), "per_kg_after": 10},
                 "REGIONAL": {"slabs": _slabs((0.5, 17.5), (1, 26), (2, 28), (3, 36)), "per_kg_after": 10},
                 "ROI": {"slabs": _slabs((0.5, 18.5), (2, 28), (3, 36)), "per_kg_after": 10},
                 "SPECIAL": {"slabs": _slabs((0.5, 19.5), (2, 28), (3, 36)), "per_kg_after": 10},
             }},
             "extras": {"rto": {"mode": "none"}, "gst_pct": 18}},
        ],
    },
    # ------------------------------------------------------------------ Delhivery (direct account)
    {
        "code": "DELHIVERY", "name": "Delhivery",
        "detection_signature": {
            "required_headers": ["waybill num", "charged weight", "charge dl"],
            "any_headers": ["charge rto", "charge cod", "destination pin", "gross amount"],
            "filename_keywords": ["delhivery"], "courier_column_values": ["delhivery", "dlv"],
        },
        "column_mapping": {
            "awb": ["waybill num", "waybill", "waybill no"], "order_ref": ["order id"], "service": ["client"], "status": ["status"], "payment_mode": ["package type"],
            "billed_weight": ["charged weight"], "zone_raw": ["zone"], "pincode": ["destination pin"], "invoice_date": ["pickup date"],
            "billed_amount": ["total amount"], "amount_ex_gst": ["gross amount"], "freight_amount": ["charge dl"], "rto_amount": ["charge rto"],
            "cod_fee": ["charge cod"], "fuel_amount": ["charge dph"], "peak_amount": ["charge peak"], "cod_collect": ["cod amount"],
            "igst": ["igst"], "cgst": ["cgst"], "sgst": ["sgst ugst"],
        },
        "unit_config": {
            "weight_unit": "g", "amount_includes_gst": True, "compare_basis": "total",
            "zone_map": {"A": "LOCAL", "B": "REGIONAL", "C": "METRO", "D": "ROI", "D1": "ROI", "D2": "ROI", "E": "SPECIAL", "F": "SPECIAL"},
            "zone_rules": _rules((_RAJKOT, "LOCAL"), (["17", "18", "19", "74", "78", "79"], "SPECIAL"), (["30", "31", "32", "33", "34", "36", "37", "38", "39"], "REGIONAL"), ([], "ROI")),
            "leg_rules": [{"field": "status", "equals": "RTO", "leg": "rto"}, {"field": "status", "equals": "DTO", "leg": "reverse"}],
            "cod_rules": {"field": "payment_mode", "values": ["cod"]},
            "derived": {"gst_amount": {"sum": ["igst", "cgst", "sgst"]}},
            # DPH (diesel price hike) and PEAK surcharges vary per row (1.6-6.5% of freight): passed through, not disputed
            "passthrough_fields": ["fuel_amount", "peak_amount"],
        },
        "rate_cards": [
            {"name": "Surface 500g", "service_pattern": None, "price_model": "base_add",
             "config": {"zones": {"DEFAULT": {"base_charge": 31, "base_weight_kg": 0.5, "additional_rate": 27, "step_kg": 0.5}}},
             "extras": {"cod_fee": {"flat": 35, "pct": 1.5, "mode": "max"}, "rto": {"mode": "multiplier", "value": 1.0}, "fuel_surcharge_pct": 0, "gst_pct": 18}},
        ],
    },
    # ------------------------------------------------------------------ DTDC
    {
        "code": "DTDC", "name": "DTDC",
        "detection_signature": {
            "required_headers": ["consignment no", "destination category", "charged weight"],
            "any_headers": ["sub product", "basic freight", "zcust ref", "booking branch"],
            "filename_keywords": ["dtdc"], "courier_column_values": ["dtdc"],
        },
        "column_mapping": {
            "awb": ["consignment no"], "invoice_no": ["invoice no"], "invoice_date": ["invoice date"], "order_ref": ["zcust ref"], "service": ["sub product"],
            "origin_city": ["branch city"], "city": ["delivery city"], "zone_raw": ["destination category"], "billed_weight": ["charged weight"],
            "freight_amount": ["basic freight"], "fuel_amount": ["fuel surcharge"], "cod_fee": ["cod fod charge"], "amount_ex_gst": ["sub total"],
            "gst_amount": ["gst"], "billed_amount": ["total"], "cod_collect": ["zzinv value"],
        },
        "unit_config": {
            "weight_unit": "kg", "amount_includes_gst": True, "compare_basis": "total",
            "zone_map": {"01_LOCAL": "LOCAL", "02_WITHIN_STATE": "REGIONAL", "03_WITHIN_ZONE": "WITHIN_ZONE", "04_ROI_TO_METRO": "METRO",
                         "05_ROIA": "ROI_A", "06_ROIB": "ROI", "07_SPL_DEST": "SPECIAL"},
            "leg_rules": [{"field": "origin_city", "not_in": ["RAJKOT"], "leg": "reverse"}],
        },
        "rate_cards": [
            {"name": "B2C Smart Express", "service_pattern": "SMART", "price_model": "weight_slabs",
             # 7D Ground Express, same price in every zone (2-year rate freeze 01-Jan-2025 to 31-Dec-2026 + May-2025 new-slab addendum)
             "config": {"zones": {"DEFAULT": {"slabs": _slabs((0.5, 25), (1, 44), (2, 56), (3, 67)), "per_kg_after": 14}}},
             "extras": {"cod_fee": {"flat": 11, "mode": "flat"}, "rto": {"mode": "none"}, "gst_pct": 18},
             "source_note": DTDC_SMART_NOTE},
            {"name": "B2C Priority", "service_pattern": "PRIORITY", "price_model": "weight_slabs",
             "config": {"zones": {
                 "LOCAL": {"slabs": _slabs((0.5, 22.1), (1, 44.2), (1.5, 66.3), (2, 88.4), (3, 132.6)), "per_kg_after": 44.2},
                 **{z: {"slabs": _slabs((3, 34)), "per_kg_after": 34} for z in ("REGIONAL", "WITHIN_ZONE")},
                 **{z: {"slabs": _slabs((0.5, 35.5), (1, 74), (1.5, 111), (2, 148), (3, 222)), "per_kg_after": 74} for z in ("METRO", "ROI_A", "ROI", "SPECIAL")},
             }},
             "extras": {"cod_fee": {"flat": 11, "mode": "flat"}, "rto": {"mode": "none"}, "gst_pct": 18}},
        ],
    },
    # ------------------------------------------------------------------ Ekart
    {
        "code": "EKART", "name": "Ekart Logistics",
        "detection_signature": {
            "required_headers": ["tracking id", "billeable weight", "ceil weight"],
            "any_headers": ["fwd revenue", "rto revenue", "zone type", "total amt"],
            "filename_keywords": ["ekart"], "courier_column_values": ["ekart", "ekart logistics"],
        },
        "column_mapping": {
            "awb": ["tracking id"], "order_ref": ["merchant id"], "invoice_date": ["pickup date"], "status": ["shipment status"], "leg": ["shipment type"],
            "service": ["movement type"], "payment_mode": ["payment type"], "zone_raw": ["zone"],
            "measured_weight": ["billeable weight"], "billed_weight": ["ceil weight"],
            "freight_amount": ["fwd revenue"], "rto_amount": ["rto revenue"], "cod_fee": ["cod revenue"], "fuel_amount": ["diesel hike"],
            "amount_ex_gst": ["net revenue"], "gst_amount": ["total tax"], "billed_amount": ["total amt"], "cod_collect": ["amount to collect"],
            "pincode": ["destination pincode"], "state": ["destination state"], "origin_pincode": ["source pincode"],
        },
        "unit_config": {
            "weight_unit": "g", "amount_includes_gst": True, "compare_basis": "total",
            "zone_map": {"LOCAL": "LOCAL", "ZONAL": "REGIONAL", "ROI": "ROI", "NE J&K": "SPECIAL"},
            "zone_rules": _rules((_RAJKOT, "LOCAL"), (_SPECIAL_NE_JK_HP, "SPECIAL"), (_WEST, "REGIONAL"), ([], "ROI")),
            "leg_rules": [{"field": "leg", "equals": "RTO", "leg": "rto"}],
            "cod_rules": {"field": "payment_mode", "values": ["cod"]},
        },
        "rate_cards": [
            {"name": "Economy", "service_pattern": None, "price_model": "weight_slabs",
             "config": {"zones": {"DEFAULT": {"slabs": _slabs((2, 32), (3, 52)), "per_kg_after": 15}}},
             "extras": {"cod_fee": {"flat": 17, "pct": 1.5, "mode": "max", "on_rto": "none"},
                        "rto": {"mode": "slabs", "slabs": _slabs((2, 21), (3, 34)), "per_kg_after": 10}, "fuel_surcharge_pct": 2, "gst_pct": 18},
             "source_note": EKART_NOTE},
        ],
    },
    # ------------------------------------------------------------------ Shree Maruti (Gujarat regional)
    {
        "code": "SHREE_MARUTI", "name": "Shree Maruti Courier",
        "detection_signature": {
            "required_headers": ["doc no", "freight charges", "address of delivery"],
            "any_headers": ["consignee", "goods value", "sr no", "remarks"],
            "text_keywords": ["shree maruti"], "filename_keywords": ["maruti"], "courier_column_values": ["shree maruti", "maruti"],
        },
        "column_mapping": {
            "awb": ["doc no"], "invoice_date": ["invoice date"], "city": ["address of delivery"], "service": ["product"],
            "billed_weight": ["weight"], "billed_amount": ["freight charges"], "cod_collect": ["goods value"],
        },
        "unit_config": {
            "weight_unit": "auto", "amount_includes_gst": False, "compare_basis": "freight",
            "awb_regex": r"^\d{8,}$",
        },
        "rate_cards": [
            {"name": "Parcel (Gujarat)", "service_pattern": None, "price_model": "weight_slabs",
             "config": {"zones": {"DEFAULT": {"slabs": _slabs((1, 20), (2, 38), (3, 57)), "per_kg_after": 19}}},
             # 10% fuel surcharge and GST are charged at invoice level on Maruti bills, so per-row comparison is freight only.
             "extras": {"rto": {"mode": "none"}, "fuel_surcharge_pct": 0, "gst_pct": 0}},
        ],
    },
    # ------------------------------------------------------------------ Shiprocket (aggregator; 'Courier' column = plan)
    {
        "code": "SHIPROCKET", "name": "Shiprocket",
        "detection_signature": {
            "required_headers": ["awb code", "applied weight", "billing amount inclusive gst"],
            "any_headers": ["freight cost exclusive gst", "forward charges", "rto charges", "shipping pincode"],
            "filename_keywords": ["shiprocket"], "courier_column_values": ["shiprocket"],
        },
        "column_mapping": {
            "awb": ["awb code"], "order_ref": ["order id"], "service": ["courier"], "billed_weight": ["applied weight"],
            "amount_ex_gst": ["freight cost exclusive gst"], "gst_amount": ["gst"], "billed_amount": ["billing amount inclusive gst"],
            "freight_amount": ["forward charges"], "rto_amount": ["rto charges"], "cod_fee": ["cod charges"],
            "city": ["shipping city"], "state": ["shipping state"], "pincode": ["shipping pincode"], "origin_pincode": ["pickup pincode"],
            "payment_mode": ["payment method"], "status": ["awb status"], "leg": ["description"], "zone_raw": ["zone"],
            "invoice_date": ["awb assigned date"], "cod_collect": ["order value"],
        },
        "unit_config": {
            "weight_unit": "kg", "amount_includes_gst": True, "compare_basis": "total",
            "zone_map": {"z_a": "LOCAL", "z_b": "REGIONAL", "z_c": "METRO", "z_d": "ROI", "z_e": "SPECIAL"},
            "zone_rules": _rules((_RAJKOT, "LOCAL"), (_SPECIAL_PLUS_KERALA_ANDAMAN, "SPECIAL"), (_GUJ, "REGIONAL"), ([], "ROI")),
            "leg_rules": [{"field": "leg", "contains": "rto", "leg": "rto"}],
            "cod_rules": {"field": "payment_mode", "values": ["cod"]},
        },
        "rate_cards": [
            {"name": "250gm plans", "service_pattern": r"250\s*gm", "price_model": "weight_slabs",
             "config": {"zones": {"DEFAULT": {"slabs": _slabs((0.5, 25)), "per_kg_after": 50}}}, "extras": _SR_EXTRAS},
            {"name": "Surface per-500g plans", "service_pattern": r"10K Surface|Logistics Surface", "price_model": "per_500g",
             "config": {"zones": {"DEFAULT": {"rate_per_500g": 27.97}}}, "extras": _SR_EXTRAS},
            {"name": "Surface 2 kg", "service_pattern": r"Surface 2\s*Kgs?", "price_model": "weight_slabs",
             "config": {"zones": {"DEFAULT": {"slabs": _slabs((2, 65)), "per_kg_after": 18}}}, "extras": _SR_EXTRAS},
            {"name": "Surface 5 kg", "service_pattern": r"Surface 5\s*kg", "price_model": "weight_slabs",
             "config": {"zones": {"DEFAULT": {"slabs": _slabs((5, 101.02)), "per_kg_after": 18}}}, "extras": _SR_EXTRAS},
            {"name": "Surface 10 kg", "service_pattern": r"Surface 10\s*kg", "price_model": "weight_slabs",
             "config": {"zones": {"DEFAULT": {"slabs": _slabs((10, 191.02)), "per_kg_after": 18}}}, "extras": _SR_EXTRAS},
        ],
    },
    # ------------------------------------------------------------------ Trackon
    {
        "code": "TRACKON", "name": "Trackon Couriers",
        "detection_signature": {
            "required_headers": ["awb no", "act amount", "gr amount"],
            "any_headers": ["sp chg", "origin hub", "destination name", "state code", "entry date"],
            "filename_keywords": ["trackon"], "courier_column_values": ["trackon"],
        },
        "column_mapping": {
            "awb": ["awb no"], "invoice_date": ["entry date"], "invoice_no": ["invoice no"], "service": ["mode"],
            "pincode": ["pin"], "city": ["destination name"], "state": ["state code"], "billed_weight": ["weight"],
            "freight_amount": ["act amount"], "fuel_amount": ["sp chg"], "billed_amount": ["gr amount"],
        },
        "unit_config": {"weight_unit": "kg", "amount_includes_gst": False, "compare_basis": "ex_gst"},
        "rate_cards": [
            {"name": "Surface", "service_pattern": r"^S\b|surface", "price_model": "surface_min3",
             "config": {"zones": {
                 **{z: {"min_charge": 38, "min_weight_kg": 3, "per_kg_after": 12, "first_slab_kg": 0.5, "first_slab_charge": 25} for z in ("LOCAL", "REGIONAL")},
                 **{z: {"min_charge": 46, "min_weight_kg": 3, "per_kg_after": 14, "first_slab_kg": 0.5, "first_slab_charge": 25} for z in ("METRO", "ROI", "SPECIAL")},
             }},
             "extras": {"rto": {"mode": "none"}, "fuel_surcharge_pct": 0, "gst_pct": 0}},
            {"name": "Air", "service_pattern": r"^A\b|air", "price_model": "per_500g",
             "config": {"zones": {"DEFAULT": {"rate_per_500g": 27}, "SPECIAL": {"rate_per_500g": 30}}},
             "extras": {"rto": {"mode": "none"}, "fuel_surcharge_pct": 10, "gst_pct": 0}},
        ],
    },
]

DEFAULT_BODY_TEMPLATE = """<p>Dear {{ contact_name or courier_name + ' billing team' }},</p>
<p>On reconciling your invoice for <b>{{ period }}</b> against our booking data (origin Rajkot 360003), we found
<b>{{ dispute_count }}</b> shipments overcharged by a total of <b>₹{{ total_disputed_amount }}</b>.</p>
<p>Top disputes are summarised below; the complete list is attached as <b>{{ attachment_name }}</b>.</p>
{{ top_disputes_table }}
<p>Please review and issue a credit note for the disputed amount, or share supporting weight/zone evidence within 7 working days.</p>
<p>Regards,<br>Finance Team</p>"""


def validate_seed() -> None:
    """Fail loudly if any seed config is malformed (run by tests too)."""
    for c in COURIERS:
        CourierUnitConfig.model_validate(c["unit_config"])
        for rc in c["rate_cards"]:
            validate_rate_card(rc["price_model"], rc["config"], rc["extras"])


def seed(db: Session, *, reset: bool = False) -> dict[str, int]:
    """Idempotent. With reset=True, courier configs and rate cards are overwritten from this file."""
    validate_seed()
    settings = get_settings()
    created = {"users": 0, "couriers": 0, "rate_cards": 0, "email_configs": 0, "updated_couriers": 0}

    if db.scalar(select(User).where(User.email == settings.admin_email.lower())) is None:
        db.add(User(email=settings.admin_email.lower(), name="Admin", password_hash=hash_password(settings.admin_password), role="admin"))
        created["users"] += 1

    for c in COURIERS:
        courier = db.scalar(select(Courier).where(Courier.code == c["code"]))
        if courier is None:
            courier = Courier(code=c["code"], name=c["name"], detection_signature=c["detection_signature"], column_mapping=c["column_mapping"], unit_config=c["unit_config"], contacts={})
            db.add(courier)
            db.flush()
            created["couriers"] += 1
        elif reset:
            courier.name, courier.detection_signature, courier.column_mapping, courier.unit_config = c["name"], c["detection_signature"], c["column_mapping"], c["unit_config"]
            created["updated_couriers"] += 1
        if reset or not any(rc.is_active for rc in courier.rate_cards):
            for rc in courier.rate_cards:
                rc.is_active = False
            for rc in c["rate_cards"]:
                db.add(RateCard(courier_id=courier.id, name=rc["name"], service_pattern=rc["service_pattern"], price_model=rc["price_model"], config=rc["config"], extras=rc["extras"],
                                is_active=True, is_verified=False, source_note=rc.get("source_note", PROVISIONAL_NOTE)))
                created["rate_cards"] += 1
        if courier.email_config is None:
            # No made-up addresses: the courier's real billing address is entered on the Courier Emails page.
            # Until then the config is off and has no recipients, so nothing can be sent to this courier.
            db.add(EmailConfig(courier_id=courier.id, contact_name=f"{c['name']} Billing", to_addresses=[], cc_addresses=[], reply_to=None,
                               is_enabled=False, body_template=DEFAULT_BODY_TEMPLATE))
            created["email_configs"] += 1

    if db.get(ScheduleSetting, 1) is None:
        db.add(ScheduleSetting(id=1, enabled=False, day_of_month=5, hour=10, minute=0, send_on_ready=False))
    db.commit()
    return created


if __name__ == "__main__":
    import sys

    from app.db import SessionLocal

    with SessionLocal() as session:
        print(seed(session, reset="--reset" in sys.argv))
