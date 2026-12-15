"""Unit tests for app.core.recon.reconcile_row: weight vs rate disputes, credit lines, reverse legs, missing
bookings, provisional flags, pass-through surcharges, compare bases, and hand-checked samples from the real
invoices (values typed in from sample_data; nothing is read from the files here)."""
from __future__ import annotations

import pytest

from app.core.normalize import NormalizedRow
from app.core.recon import Thresholds, reconcile_row, severity_for, summarise
from app.models import Courier, RateCard, Shipment

T = Thresholds(green_max_pct=2, orange_max_pct=10, min_dispute_amount=1.0)


def mk_courier(code="TESTC", unit_config=None, cards=None) -> Courier:
    c = Courier(code=code, name=code, detection_signature={}, column_mapping={}, unit_config=unit_config or {}, contacts={})
    c.id = 1
    for i, card in enumerate(cards or []):
        rc = RateCard(name=card.get("name", "card"), price_model=card["price_model"], config=card["config"], extras=card.get("extras", {}),
                      service_pattern=card.get("service_pattern"), is_active=True, is_verified=card.get("is_verified", False))
        rc.id = 100 + i
        rc.courier = c
        c.rate_cards.append(rc)
    return c


def mk_row(**kw) -> NormalizedRow:
    base = dict(courier="TESTC", awb="AWB1", source_file="f.xlsx", source_sheet="s", row_no=2, billed_amount=0.0)
    base.update(kw)
    return NormalizedRow(**base)


def mk_ship(**kw) -> Shipment:
    s = Shipment(awb=kw.pop("awb", "AWB1"), booked_weight_kg=kw.pop("booked_weight_kg", 0.5), **kw)
    s.id = 7
    return s


BASE_ADD = {"zones": {"DEFAULT": {"base_charge": 31, "base_weight_kg": 0.5, "additional_rate": 27}}}
EXTRAS18 = {"gst_pct": 18, "rto": {"mode": "multiplier", "value": 1.0}, "cod_fee": {"flat": 35, "pct": 1.5, "mode": "max"}}


def test_no_dispute_when_billed_matches_expected():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18, "is_verified": True}])
    # booked 0.9 kg -> slab 1.0 -> 31 + 27 = 58 + 18% = 68.44
    r = reconcile_row(mk_row(billed_weight=1.0, billed_amount=68.44, dest_pincode="302001"), c, mk_ship(booked_weight_kg=0.9), thresholds=T)
    assert r["dispute_type"] == "none" and r["amount_overbilled"] == 0.0 and r["severity"] == "green"
    assert r["expected_slab_kg"] == 1.0 and r["billed_slab_kg"] == 1.0 and r["weight_overbilled_kg"] == 0.0
    assert "PROVISIONAL_RATE" not in r["flags"] and r["expected_zone"] == "ROI" and r["canonical_zone"] == "ROI"
    assert r["formula"]["compare"]["basis"] == "total" and r["formula"]["rate_card"]["is_verified"] is True


def test_weight_dispute_only():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    # booked 0.4 (slab 0.5 -> 31) but billed 1.5 kg (slab 1.5 -> 85); courier charged exactly its own rate for 1.5 kg
    r = reconcile_row(mk_row(billed_weight=1.5, billed_amount=100.30), c, mk_ship(booked_weight_kg=0.4), thresholds=T)
    assert r["dispute_type"] == "weight"
    assert r["weight_overbilled_kg"] == 1.0
    assert r["expected_amount"] == 36.58 and r["amount_overbilled"] == pytest.approx(63.72)
    assert r["formula"]["compare"]["weight_overcharge"] == pytest.approx(63.72) and r["formula"]["compare"]["rate_overcharge"] == 0.0
    assert r["severity"] == "red" and "PROVISIONAL_RATE" in r["flags"]


def test_rate_dispute_only():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    # correct slab (0.5) but billed 50 instead of 36.58
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=50.0), c, mk_ship(booked_weight_kg=0.4), thresholds=T)
    assert r["dispute_type"] == "rate" and r["weight_overbilled_kg"] == 0.0
    assert r["amount_overbilled"] == pytest.approx(13.42) and r["formula"]["compare"]["rate_overcharge"] == pytest.approx(13.42)


def test_both_dispute_types_split_correctly():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    # booked 0.4 -> expected 36.58 ; billed slab 1.0 -> expected at billed slab 68.44 ; billed 80
    r = reconcile_row(mk_row(billed_weight=1.0, billed_amount=80.0), c, mk_ship(booked_weight_kg=0.4), thresholds=T)
    assert r["dispute_type"] == "both"
    cmp = r["formula"]["compare"]
    assert cmp["weight_overcharge"] == pytest.approx(31.86) and cmp["rate_overcharge"] == pytest.approx(11.56)
    assert r["amount_overbilled"] == pytest.approx(43.42)


def test_underbilled_is_never_a_dispute():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=20.0), c, mk_ship(booked_weight_kg=1.2), thresholds=T)
    assert r["dispute_type"] == "none" and r["amount_overbilled"] < 0 and "UNDERBILLED_WEIGHT" in r["flags"] and r["severity"] == "green"


def test_below_min_dispute_amount_ignored():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=37.2), c, mk_ship(booked_weight_kg=0.4), thresholds=T)  # 0.62 over
    assert r["dispute_type"] == "none"


def test_missing_booking_reports_separately_and_allows_rate_dispute_only():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    r = reconcile_row(mk_row(billed_weight=1.0, billed_amount=90.0, dest_pincode="110001"), c, None, thresholds=T)
    assert "SHIPMENT_NOT_FOUND" in r["flags"] and "NO_BOOKED_WEIGHT" in r["flags"]
    assert r["expected_slab_kg"] == r["billed_slab_kg"] == 1.0 and r["weight_overbilled_kg"] == 0.0
    assert r["dispute_type"] == "rate" and r["amount_overbilled"] == pytest.approx(90 - 68.44)
    assert r["booked_weight_kg"] is None and r["shipment_id"] is None


def test_credit_line_preserved_but_not_disputed():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=-26.08, is_credit=True, flags=["CREDIT_LINE"]), c, mk_ship(), thresholds=T)
    assert r["is_credit"] and r["dispute_type"] == "none" and r["billed_amount"] == -26.08 and r["notes"] == "credit line"


def test_reverse_leg_uses_reverse_rate_card():
    cards = [
        {"name": "fwd", "price_model": "base_add", "config": BASE_ADD, "extras": {"gst_pct": 18}},
        {"name": "rev", "price_model": "weight_slabs", "config": {"zones": {"DEFAULT": {"slabs": [{"up_to": 0.5, "charge": 18.5}]}}}, "extras": {"gst_pct": 18}, "service_pattern": "reverse"},
    ]
    c = mk_courier(cards=cards)
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=21.83, leg="reverse", service="STANDARD"), c, mk_ship(booked_weight_kg=0.16), thresholds=T)
    assert r["leg"] == "reverse" and r["formula"]["rate_card"]["name"] == "rev" and r["dispute_type"] == "none"


def test_rto_leg_adds_rto_charge_and_cod_refund_rule():
    extras = {"gst_pct": 18, "rto": {"mode": "flat", "value": 21}, "cod_fee": {"flat": 17, "mode": "flat", "on_rto": "refund"}}
    c = mk_courier(cards=[{"price_model": "weight_slabs", "config": {"zones": {"DEFAULT": {"slabs": [{"up_to": 2, "charge": 32}]}}}, "extras": extras}])
    # Ekart RTO: 32 + 21 - 17 = 36 ; +18% = 42.48
    r = reconcile_row(mk_row(billed_weight=1.0, billed_amount=42.48, leg="rto", is_rto=True, is_cod=True, cod_collect=939), c, mk_ship(booked_weight_kg=0.55), thresholds=T)
    assert r["expected_extras"]["rto"] == 21.0 and r["expected_extras"]["cod_fee"] == -17.0
    assert r["expected_amount"] == 42.48 and r["dispute_type"] == "none"


def test_passthrough_surcharges_not_disputed():
    """Delhivery row: freight 85 + RTO 85 + DPH 2.82 + PEAK 1.0 -> gross 173.82 ; GST 18% -> 205.11."""
    c = mk_courier(unit_config={"passthrough_fields": ["fuel_amount", "peak_amount"]}, cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    row = mk_row(billed_weight=1.0924, billed_amount=205.11, leg="rto", is_rto=True, fuel_amount=2.82, extra_amounts={"peak_amount": 1.0})
    r = reconcile_row(row, c, mk_ship(booked_weight_kg=1.05), thresholds=T)
    assert "PASSTHROUGH_SURCHARGE" in r["flags"]
    assert r["formula"]["passthrough"]["sum"] == 3.82 and r["formula"]["passthrough"]["added_to_expected"] == pytest.approx(4.51)
    assert r["expected_amount"] == pytest.approx(205.11, abs=0.02) and r["dispute_type"] == "none"


def test_zone_mismatch_prices_at_expected_zone_and_flags():
    cfg = {"zones": {"REGIONAL": {"rate_per_500g": 20}, "ROI": {"rate_per_500g": 30}}}
    c = mk_courier(unit_config={"zone_rules": [{"prefixes": ["36", "38", "39"], "zone": "REGIONAL"}, {"prefixes": [], "zone": "ROI"}]},
                   cards=[{"price_model": "per_500g", "config": cfg, "extras": {"gst_pct": 0}}])
    # destination 395003 (Surat) is REGIONAL by the courier's rules, but the invoice billed ROI (30)
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=30.0, zone="ROI", dest_pincode="395003"), c, mk_ship(booked_weight_kg=0.3), thresholds=T)
    assert "ZONE_MISMATCH" in r["flags"] and r["expected_zone"] == "REGIONAL" and r["billed_zone"] == "ROI"
    assert r["expected_amount"] == 20.0 and r["dispute_type"] == "rate" and r["amount_overbilled"] == 10.0


def test_zone_override_wins():
    cfg = {"zones": {"REGIONAL": {"rate_per_500g": 20}, "ROI": {"rate_per_500g": 30}}}
    c = mk_courier(cards=[{"price_model": "per_500g", "config": cfg, "extras": {"gst_pct": 0}}])
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=30.0, zone="ROI", dest_pincode="395003"), c, mk_ship(booked_weight_kg=0.3), thresholds=T, zone_override="ROI")
    assert r["formula"]["zone"]["used"] == "ROI" and r["dispute_type"] == "none"


def test_unverified_destination_uses_billed_zone_with_flag():
    cfg = {"zones": {"ROI": {"rate_per_500g": 30}}}
    c = mk_courier(cards=[{"price_model": "per_500g", "config": cfg, "extras": {"gst_pct": 0}}])
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=30.0, zone="ROI"), c, None, thresholds=T)
    assert "ZONE_UNVERIFIED" in r["flags"] and r["formula"]["zone"]["used"] == "ROI" and r["dispute_type"] == "none"


def test_compare_basis_ex_gst_and_freight():
    # Trackon style: invoice is ex-GST; card gst 0
    c = mk_courier(unit_config={"compare_basis": "ex_gst", "amount_includes_gst": False},
                   cards=[{"price_model": "per_500g", "config": {"zones": {"DEFAULT": {"rate_per_500g": 27}}}, "extras": {"gst_pct": 0, "fuel_surcharge_pct": 10}}])
    r = reconcile_row(mk_row(billed_weight=0.176, billed_amount=29.7, freight_amount=27, fuel_amount=2.7, service="A"), c, mk_ship(booked_weight_kg=0.15), thresholds=T)
    assert r["expected_amount"] == 29.7 and r["dispute_type"] == "none"
    # Maruti style: freight only
    c2 = mk_courier(unit_config={"compare_basis": "freight"}, cards=[{"price_model": "weight_slabs", "config": {"zones": {"DEFAULT": {"slabs": [{"up_to": 1, "charge": 20}, {"up_to": 2, "charge": 38}], "per_kg_after": 19}}}, "extras": {"gst_pct": 0}}])
    r2 = reconcile_row(mk_row(billed_weight=2.288, billed_amount=57.28), c2, mk_ship(booked_weight_kg=2.2), thresholds=T)
    assert r2["expected_amount"] == 57.0 and r2["dispute_type"] == "none"  # 0.28 below threshold


def test_no_rate_card_and_rate_error_are_safe():
    r = reconcile_row(mk_row(billed_weight=0.5, billed_amount=30.0), mk_courier(cards=[]), mk_ship(), thresholds=T)
    assert "NO_RATE_CARD" in r["flags"] and r["dispute_type"] == "none" and r["expected_amount"] == 30.0
    c = mk_courier(cards=[{"price_model": "per_500g", "config": {"zones": {"LOCAL": {"rate_per_500g": 20}}}, "extras": {}}])
    r2 = reconcile_row(mk_row(billed_weight=0.5, billed_amount=30.0, zone="ROI"), c, None, thresholds=T)
    assert "RATE_ERROR" in r2["flags"] and r2["dispute_type"] == "none"


def test_invoice_dims_used_when_shipment_has_none():
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": {"gst_pct": 0}}])
    # dead 0.2 kg but 24x20x5 cm -> 0.48 vol -> slab 0.5 ; billed 1.0 -> weight dispute of 27
    r = reconcile_row(mk_row(billed_weight=1.0, billed_amount=58.0, dims_cm=(24, 20, 5)), c, mk_ship(booked_weight_kg=0.2), thresholds=T)
    assert r["volumetric_kg"] == 0.48 and r["expected_slab_kg"] == 0.5 and r["dispute_type"] == "weight" and r["amount_overbilled"] == 27.0


def test_severity_thresholds():
    assert severity_for(1.5, 10, T) == "green" and severity_for(5, 10, T) == "orange" and severity_for(25, 10, T) == "red" and severity_for(50, 0, T) == "green"


def test_summarise_counts():
    rows = [
        {"courier_code": "A", "billed_amount": 100, "expected_amount": 90, "amount_overbilled": 10, "dispute_type": "weight", "is_credit": False, "flags": ["PROVISIONAL_RATE"], "leg": "forward"},
        {"courier_code": "A", "billed_amount": 50, "expected_amount": 50, "amount_overbilled": 0, "dispute_type": "none", "is_credit": False, "flags": ["SHIPMENT_NOT_FOUND"], "leg": "rto"},
        {"courier_code": "B", "billed_amount": -20, "expected_amount": -20, "amount_overbilled": 0, "dispute_type": "none", "is_credit": True, "flags": ["CREDIT_LINE"], "leg": "reverse"},
        {"courier_code": "B", "billed_amount": 80, "expected_amount": 60, "amount_overbilled": 20, "dispute_type": "both", "is_credit": False, "flags": ["DUPLICATE_AWB"], "leg": "forward"},
    ]
    total, per = summarise(rows)
    # B's 'both' row is a DUPLICATE_AWB line: billed is still counted, but its overcharge and dispute counts are not
    assert total["rows"] == 4 and total["overbilled"] == 10.0 and total["weight_disputes"] == 1 and total["rate_disputes"] == 0
    assert total["provisional_rows"] == 1 and total["provisional_overbilled"] == 10.0 and total["unmatched_shipments"] == 1 and total["duplicate_rows"] == 1
    assert total["credit_rows"] == 1 and total["reverse_rows"] == 1 and total["rto_rows"] == 1
    assert per["A"]["overbilled"] == 10.0 and per["B"]["overbilled"] == 0.0 and per["B"]["credit_rows"] == 1 and list(per) == ["A", "B"]  # sorted by overbilled desc


# ---------------------------------------------------------------- hand-checked samples from the real invoices
# (billed values copied from sample_data; expected computed by hand from the inferred PROVISIONAL cards)

DELHIVERY_CARD = {"price_model": "base_add", "config": BASE_ADD, "extras": {"cod_fee": {"flat": 35, "pct": 1.5, "mode": "max"}, "rto": {"mode": "multiplier", "value": 1.0}, "gst_pct": 18}}
DELHIVERY_CFG = {"passthrough_fields": ["fuel_amount", "peak_amount"], "zone_rules": [{"prefixes": ["3600"], "zone": "LOCAL"}, {"prefixes": ["17", "18", "19", "74", "78", "79"], "zone": "SPECIAL"}, {"prefixes": ["30", "31", "32", "33", "34", "36", "37", "38", "39"], "zone": "REGIONAL"}, {"prefixes": [], "zone": "ROI"}]}


def test_manual_delhivery_row_31150310692322():
    """delhivery.csv row 2: 354 g, D2, Delivered, charge_DL 31, DPH 0.51, PEAK 1.0 -> gross 32.51, total 38.37."""
    c = mk_courier("DELHIVERY", DELHIVERY_CFG, [DELHIVERY_CARD])
    row = mk_row(courier="DELHIVERY", awb="31150310692322", billed_weight=0.354, billed_amount=38.37, freight_amount=31.0, fuel_amount=0.51, extra_amounts={"peak_amount": 1.0}, zone="ROI", dest_pincode="524409")
    r = reconcile_row(row, c, mk_ship(awb="31150310692322", booked_weight_kg=0.34), thresholds=T)
    # 31 freight + 1.51 passthrough = 32.51 ; x1.18 = 38.36
    assert r["expected_amount"] == pytest.approx(38.36, abs=0.01) and r["dispute_type"] == "none" and r["expected_zone"] == "ROI"


def test_manual_delhivery_row_31150310694315_overweight_booking_scenario():
    """delhivery.csv row 4: 2073.8 g billed (slab 2.5 -> 31 + 4x27 = 139 freight, matches charge_DL 139).
    If the booking says 1.2 kg (slab 1.5 -> 85), the weight dispute is (139-85) x 1.18 = 63.72."""
    c = mk_courier("DELHIVERY", DELHIVERY_CFG, [DELHIVERY_CARD])
    row = mk_row(courier="DELHIVERY", awb="31150310694315", billed_weight=2.0738, billed_amount=169.10, freight_amount=139.0, fuel_amount=2.30, extra_amounts={"peak_amount": 2.0}, zone="ROI", dest_pincode="263139")
    r = reconcile_row(row, c, mk_ship(awb="31150310694315", booked_weight_kg=1.2), thresholds=T)
    assert r["billed_slab_kg"] == 2.5 and r["expected_slab_kg"] == 1.5 and r["weight_overbilled_kg"] == 1.0
    assert r["formula"]["compare"]["weight_overcharge"] == pytest.approx(63.72, abs=0.01)
    assert r["dispute_type"] == "weight" and r["amount_overbilled"] == pytest.approx(63.72, abs=0.05)


def test_manual_trackon_air_row_500711621885():
    """Trackon row 1: Air, 0.176 kg, ActAmount 27, SPChg 2.7, GRAmount 29.7 (ex-GST). Card: 27/500g + 10% fuel."""
    c = mk_courier("TRACKON", {"compare_basis": "ex_gst", "amount_includes_gst": False},
                   [{"price_model": "per_500g", "config": {"zones": {"DEFAULT": {"rate_per_500g": 27}, "SPECIAL": {"rate_per_500g": 30}}}, "extras": {"gst_pct": 0, "fuel_surcharge_pct": 10}, "service_pattern": r"^A\b|air"}])
    row = mk_row(courier="TRACKON", awb="500711621885", service="A", billed_weight=0.176, billed_amount=29.7, freight_amount=27.0, fuel_amount=2.7, dest_pincode="152116", dest_state="PUN")
    r = reconcile_row(row, c, mk_ship(awb="500711621885", booked_weight_kg=0.15), thresholds=T)
    assert r["expected_amount"] == 29.7 and r["dispute_type"] == "none" and r["canonical_zone"] == "ROI"


def test_manual_trackon_surface_row_500704282601():
    """Trackon row 4: Surface, 1.52 kg to Abohar (ROI), ActAmount 46, no fuel. Card: 46 flat up to 3 kg for ROI."""
    c = mk_courier("TRACKON", {"compare_basis": "ex_gst", "amount_includes_gst": False},
                   [{"price_model": "surface_min3", "config": {"zones": {"ROI": {"min_charge": 46, "min_weight_kg": 3, "per_kg_after": 14, "first_slab_kg": 0.5, "first_slab_charge": 25}}}, "extras": {"gst_pct": 0}, "service_pattern": r"^S\b"}])
    row = mk_row(courier="TRACKON", awb="500704282601", service="S", billed_weight=1.52, billed_amount=46.0, freight_amount=46.0, fuel_amount=0.0, dest_pincode="152116")
    r = reconcile_row(row, c, mk_ship(awb="500704282601", booked_weight_kg=1.4), thresholds=T)
    assert r["expected_amount"] == 46.0 and r["dispute_type"] == "none"
    # had the booking been 0.4 kg, the first slab (25) applies and the 21 difference is a weight dispute
    r2 = reconcile_row(row, c, mk_ship(awb="500704282601", booked_weight_kg=0.4), thresholds=T)
    assert r2["dispute_type"] == "weight" and r2["amount_overbilled"] == 21.0


def test_manual_amazon_row_372103713379():
    """Amazon row: 0.5 kg Remote (Kasargod 671124), base 31 ex-GST, 36.58 incl GST; COD 16 on another line."""
    cfg = {"zone_map": {"Remote": "SPECIAL"}, "zone_rules": [{"prefixes": ["3600"], "zone": "LOCAL"}, {"prefixes": ["17", "18", "19", "67", "68", "69", "73", "74", "78", "79"], "zone": "SPECIAL"}, {"prefixes": [], "zone": "ROI"}]}
    card = {"price_model": "weight_slabs", "config": {"zones": {"SPECIAL": {"slabs": [{"up_to": 0.5, "charge": 31}, {"up_to": 1, "charge": 44.5}], "per_kg_after": 14}, "ROI": {"slabs": [{"up_to": 0.5, "charge": 29}], "per_kg_after": 14}}},
            "extras": {"cod_fee": {"flat": 16, "mode": "flat"}, "rto": {"mode": "none"}, "gst_pct": 18}}
    c = mk_courier("AMAZON_ATS", cfg, [card])
    row = mk_row(courier="AMAZON_ATS", awb="372103713379", billed_weight=0.5, billed_amount=36.58, freight_amount=31.0, zone="SPECIAL", dest_pincode="671124", dims_cm=(24, 20, 5))
    r = reconcile_row(row, c, mk_ship(awb="372103713379", booked_weight_kg=0.2), thresholds=T)
    assert r["volumetric_kg"] == 0.48 and r["expected_slab_kg"] == 0.5 and r["expected_amount"] == 36.58 and r["dispute_type"] == "none"
    # with COD: 31 + 16 = 47 ; x1.18 = 55.46 (matches the invoice's Total line for a COD shipment)
    row_cod = mk_row(courier="AMAZON_ATS", awb="372103713379", billed_weight=0.5, billed_amount=55.46, cod_fee=16.0, is_cod=True, cod_collect=599, zone="SPECIAL", dest_pincode="671124")
    r2 = reconcile_row(row_cod, c, mk_ship(awb="372103713379", booked_weight_kg=0.4), thresholds=T)
    assert r2["expected_amount"] == 55.46 and r2["dispute_type"] == "none"


def test_manual_ekart_row_DBTC0000028575():
    """Ekart RTO COD row: ceil 1000 g, FWD 32, RTO 21, COD -17, diesel 0.64 -> net 36.64 ; tax 6.5952 ; total 43.2352."""
    card = {"price_model": "weight_slabs", "config": {"zones": {"DEFAULT": {"slabs": [{"up_to": 2, "charge": 32}, {"up_to": 3, "charge": 52}], "per_kg_after": 20}}},
            "extras": {"cod_fee": {"flat": 17, "mode": "flat", "on_rto": "refund"}, "rto": {"mode": "flat", "value": 21}, "fuel_surcharge_pct": 2, "gst_pct": 18}}
    c = mk_courier("EKART", {"zone_map": {"ROI": "ROI"}}, [card])
    row = mk_row(courier="EKART", awb="DBTC0000028575", billed_weight=1.0, billed_amount=43.2352, leg="rto", is_rto=True, is_cod=True, cod_collect=939, zone="ROI", dest_pincode="431131")
    r = reconcile_row(row, c, mk_ship(awb="DBTC0000028575", booked_weight_kg=0.55), thresholds=T)
    # 32 + 21 (rto) - 17 (cod refund) + fuel 2% of (32+21)=1.06 -> 37.06 ; GST on all = 6.67 ; total 43.73 vs billed 43.24 -> underbilled (fuel base differs), no dispute
    assert r["expected_extras"]["cod_fee"] == -17.0 and r["expected_extras"]["rto"] == 21.0
    assert r["dispute_type"] == "none" and r["amount_overbilled"] < 0


def test_manual_dtdc_priority_row_000060079295_credit():
    """DTDC credit line (-22.1 freight, -26.08 total) must be preserved and never disputed."""
    c = mk_courier("DTDC", {}, [{"price_model": "weight_slabs", "config": {"zones": {"DEFAULT": {"slabs": [{"up_to": 3, "charge": 34}]}}}, "extras": {"gst_pct": 18}, "service_pattern": "PRIORITY"}])
    row = mk_row(courier="DTDC", awb="000060079295", service="B2C PRIORITY", leg="reverse", billed_weight=0.342, billed_amount=-26.08, freight_amount=-22.1, gst_amount=-3.98, is_credit=True, flags=["CREDIT_LINE"], zone="WITHIN_ZONE", dest_city="RAJKOT")
    r = reconcile_row(row, c, None, thresholds=T)
    assert r["is_credit"] and r["billed_amount"] == -26.08 and r["billed_gst"] == -3.98 and r["leg"] == "reverse" and r["dispute_type"] == "none"


def test_reverse_leg_zones_from_pickup_origin():
    cfg = {"zone_rules": [{"prefixes": ["3600"], "zone": "LOCAL"}, {"prefixes": [], "zone": "ROI"}]}
    card = {"price_model": "weight_slabs", "config": {"zones": {"LOCAL": {"slabs": [{"up_to": 0.5, "charge": 15.5}]}, "ROI": {"slabs": [{"up_to": 0.5, "charge": 18.5}]}}}, "extras": {"gst_pct": 18}, "service_pattern": "reverse"}
    c = mk_courier("AMAZON_ATS", cfg, [card])
    # customer in 250626 sends back to Rajkot 360003: Amazon bills National (18.5 -> 21.83), zone must come from the pickup origin
    row = mk_row(courier="AMAZON_ATS", awb="AMZ002", leg="reverse", billed_weight=0.16, billed_amount=21.83, dest_pincode="360003", origin_pincode="250626", zone="ROI")
    r = reconcile_row(row, c, None, thresholds=T)
    assert r["expected_zone"] == "ROI" and r["dest_pincode"] == "250626" and r["dispute_type"] == "none" and r["formula"]["destination"]["source"] == "invoice origin (reverse leg)"


def test_zero_kg_booking_is_not_a_weight_dispute():
    """A Ship Portal booking without line weights is saved with 0 kg and NO_WEIGHT: treat it as no booked weight."""
    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    r = reconcile_row(mk_row(billed_weight=1.5, billed_amount=100.30), c, mk_ship(booked_weight_kg=0, review_flags=["NO_WEIGHT"], source="ship_portal"), thresholds=T)
    assert r["dispute_type"] not in ("weight", "both") and r["weight_overbilled_kg"] == 0.0
    assert "NO_BOOKED_WEIGHT" in r["flags"] and "NO_WEIGHT" in r["flags"] and "SHIPMENT_NOT_FOUND" not in r["flags"]
    # ... but the invoice's own declared weight is still used when there is one
    r2 = reconcile_row(mk_row(billed_weight=1.5, billed_amount=100.30, booked_weight=0.4), c, mk_ship(booked_weight_kg=0, source="ship_portal"), thresholds=T)
    assert r2["dispute_type"] == "weight" and r2["formula"]["weight"]["source"] == "invoice_declared"


def test_billed_amount_keeps_the_invoice_precision():
    """Ekart bills to 4 decimals: each line keeps them, so line totals equal the invoice; disputed amounts stay in paisa."""
    from app.core.recon import summarise

    c = mk_courier(cards=[{"price_model": "base_add", "config": BASE_ADD, "extras": EXTRAS18}])
    rows = [reconcile_row(mk_row(billed_weight=0.5, billed_amount=5.2156), c, mk_ship(booked_weight_kg=0.5), thresholds=T) for _ in range(3)]
    assert rows[0]["billed_amount"] == 5.2156  # was rounded to 5.22 before
    total, _ = summarise(rows)
    assert total["billed"] == 15.65  # 3 × 5.2156 = 15.6468 → rounded once; per-line rounding gave 15.66
    big = reconcile_row(mk_row(billed_weight=1.5, billed_amount=100.30456), c, mk_ship(booked_weight_kg=0.4), thresholds=T)
    assert big["billed_amount"] == 100.3046 and big["amount_overbilled"] == round(big["amount_overbilled"], 2)
