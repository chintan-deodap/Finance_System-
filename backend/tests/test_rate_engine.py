import pytest

from app.core.rate_engine import RateCardError, RateInput, compute_expected, compute_freight, validate_rate_card
from app.models.base import PriceModel, Zone

NO_EXTRAS = {"gst_pct": 0}


# ---------------- base_add ----------------
BASE_ADD = {"zones": {"LOCAL": {"base_charge": 30, "base_weight_kg": 0.5, "additional_rate": 25}, "DEFAULT": {"base_charge": 50, "base_weight_kg": 0.5, "additional_rate": 40}}}


def test_base_add_within_base():
    assert compute_freight("base_add", BASE_ADD, 0.3, Zone.LOCAL)[0] == 30.0


def test_base_add_additional_steps():
    # 1.2 kg -> slab 1.5 -> (1.5-0.5)/0.5 = 2 steps -> 30 + 2*25 = 80
    f, steps = compute_freight("base_add", BASE_ADD, 1.2, Zone.LOCAL)
    assert f == 80.0
    assert steps["additional_steps"] == 2
    assert steps["slab_kg"] == 1.5


def test_base_add_default_zone_fallback():
    f, steps = compute_freight("base_add", BASE_ADD, 0.5, Zone.ROI)
    assert f == 50.0 and steps["zone_used"] == "DEFAULT"


# ---------------- weight_slabs ----------------
SLABS = {"zones": {"METRO": {"slabs": [{"up_to": 2, "charge": 70}, {"up_to": 0.5, "charge": 30}, {"up_to": 1, "charge": 45}], "per_kg_after": 20}}}


def test_weight_slabs_sorted_and_picked():
    assert compute_freight("weight_slabs", SLABS, 0.4, "METRO")[0] == 30.0
    assert compute_freight("weight_slabs", SLABS, 0.6, "METRO")[0] == 45.0  # slab 1.0
    assert compute_freight("weight_slabs", SLABS, 1.2, "METRO")[0] == 70.0  # slab 1.5 <= 2


def test_weight_slabs_per_kg_after_last():
    # 3.2 kg -> slab 3.5 -> 70 + ceil(1.5)*20 = 110
    f, steps = compute_freight("weight_slabs", SLABS, 3.2, "METRO")
    assert f == 110.0 and steps["extra_kg"] == 2


# ---------------- per_500g ----------------
PER500 = {"zones": {"ROI": {"rate_per_500g": 22}, "LOCAL": {"rate_per_500g": 18, "first_500g_rate": 25}}}


def test_per_500g_simple():
    # 1.2 kg -> 3 units x 22 = 66
    f, steps = compute_freight("per_500g", PER500, 1.2, Zone.ROI)
    assert f == 66.0 and steps["half_kg_units"] == 3


def test_per_500g_with_first_slab_rate():
    # 1.2 kg -> 25 + 2*18 = 61
    assert compute_freight("per_500g", PER500, 1.2, Zone.LOCAL)[0] == 61.0
    assert compute_freight("per_500g", PER500, 0.2, Zone.LOCAL)[0] == 25.0


# ---------------- surface_min3 ----------------
SURF = {"zones": {"REGIONAL": {"min_charge": 90, "per_kg_after": 18}}}


def test_surface_min3_flat_under_3kg():
    assert compute_freight("surface_min3", SURF, 0.7, "REGIONAL")[0] == 90.0
    assert compute_freight("surface_min3", SURF, 3.0, "REGIONAL")[0] == 90.0


def test_surface_min3_per_kg_after():
    # 4.2 kg -> slab 4.5 -> 90 + ceil(1.5)*18 = 126
    assert compute_freight("surface_min3", SURF, 4.2, "REGIONAL")[0] == 126.0


# ---------------- per_kg_tiers ----------------
TIERS = {"zones": {"SPECIAL": {"tiers": [{"up_to_kg": 5, "rate_per_kg": 24}, {"up_to_kg": 10, "rate_per_kg": 20}, {"up_to_kg": None, "rate_per_kg": 17}]}}}


def test_per_kg_tiers():
    assert compute_freight("per_kg_tiers", TIERS, 2.3, "SPECIAL")[0] == 72.0  # 3 kg x 24
    assert compute_freight("per_kg_tiers", TIERS, 7.0, "SPECIAL")[0] == 140.0  # 7 x 20
    assert compute_freight("per_kg_tiers", TIERS, 12.1, "SPECIAL")[0] == 221.0  # 13 x 17


# ---------------- extras ----------------
EXTRAS = {"cod_fee": {"flat": 30, "pct": 1.5, "mode": "max"}, "rto": {"mode": "multiplier", "value": 1.0}, "fuel_surcharge_pct": 10, "gst_pct": 18}


def test_expected_with_all_extras_prepaid():
    r = compute_expected("base_add", BASE_ADD, EXTRAS, RateInput(weight_kg=1.2, zone=Zone.LOCAL))
    # freight 80, fuel 8, gst 18% of 88 = 15.84 -> 103.84
    assert r.freight == 80.0 and r.cod_fee == 0.0 and r.rto_charge == 0.0
    assert r.fuel_surcharge == 8.0
    assert r.gst == 15.84
    assert r.total == 103.84


def test_expected_cod_fee_max_rule():
    r = compute_expected("base_add", BASE_ADD, EXTRAS, RateInput(weight_kg=0.5, zone=Zone.LOCAL, is_cod=True, cod_amount=4000))
    # pct 1.5% of 4000 = 60 > flat 30
    assert r.cod_fee == 60.0
    r2 = compute_expected("base_add", BASE_ADD, EXTRAS, RateInput(weight_kg=0.5, zone=Zone.LOCAL, is_cod=True, cod_amount=500))
    assert r2.cod_fee == 30.0


def test_expected_rto_multiplier_and_gst_scope():
    ex = {"rto": {"mode": "multiplier", "value": 1.0}, "gst_pct": 18, "gst_on": ["freight", "rto"]}
    r = compute_expected("base_add", BASE_ADD, ex, RateInput(weight_kg=0.5, zone=Zone.LOCAL, is_rto=True))
    assert r.rto_charge == 30.0  # same as forward freight
    assert r.gst == 10.8  # 18% of 60
    assert r.total == 70.8
    assert "total_formula" in r.steps


def test_expected_rto_flat():
    ex = {"rto": {"mode": "flat", "value": 55}, "gst_pct": 0}
    r = compute_expected("base_add", BASE_ADD, ex, RateInput(weight_kg=0.5, zone=Zone.LOCAL, is_rto=True))
    assert r.rto_charge == 55.0 and r.total == 85.0


# Ekart card as the agreement and the Sep-2026 invoice show it
EKART_CFG = {"zones": {"DEFAULT": {"slabs": [{"up_to": 2, "charge": 32}, {"up_to": 3, "charge": 52}], "per_kg_after": 15}}}
EKART_EX = {"cod_fee": {"flat": 17, "pct": 1.5, "mode": "max", "on_rto": "none"},
            "rto": {"mode": "slabs", "slabs": [{"up_to": 2, "charge": 21}, {"up_to": 3, "charge": 34}], "per_kg_after": 10},
            "fuel_surcharge_pct": 2, "gst_pct": 18}


@pytest.mark.parametrize("kg,freight,rto", [(1.0, 32, 21), (2.0, 32, 21), (2.5, 52, 34), (3.0, 52, 34), (3.5, 67, 44), (4.2, 82, 54)])
def test_expected_rto_slabs_ekart(kg, freight, rto):
    r = compute_expected("weight_slabs", EKART_CFG, EKART_EX, RateInput(weight_kg=kg, zone="ROI", is_rto=True, is_cod=True, cod_amount=939))
    assert (r.freight, r.rto_charge, r.cod_fee) == (freight, rto, 0.0)  # no COD fee is charged or refunded on an RTO line
    assert r.fuel_surcharge == round((freight + rto) * 0.02, 2)


def test_ekart_cod_fee_is_17_or_1_5_pct_whichever_higher():
    # invoice line: amount to collect 1398 -> COD revenue 20.97
    r = compute_expected("weight_slabs", EKART_CFG, EKART_EX, RateInput(weight_kg=1.0, zone="ROI", is_cod=True, cod_amount=1398))
    assert r.cod_fee == 20.97
    assert compute_expected("weight_slabs", EKART_CFG, EKART_EX, RateInput(weight_kg=1.0, zone="ROI", is_cod=True, cod_amount=500)).cod_fee == 17.0


def test_rto_slab_mode_needs_slabs():
    with pytest.raises(RateCardError):
        validate_rate_card("weight_slabs", EKART_CFG, {"rto": {"mode": "slabs"}})


# DTDC B2C Smart Express (7D Ground Express), flat in every zone, per the 2-year rate-freeze agreement
DTDC_CFG = {"zones": {"DEFAULT": {"slabs": [{"up_to": 0.5, "charge": 25}, {"up_to": 1, "charge": 44}, {"up_to": 2, "charge": 56}, {"up_to": 3, "charge": 67}], "per_kg_after": 14}}}


@pytest.mark.parametrize("kg,freight", [(0.25, 25), (0.5, 25), (1.0, 44), (1.5, 56), (2.0, 56), (2.2, 67), (3.0, 67), (4.0, 81), (5.0, 95), (8.024, 151), (10.0, 165)])
def test_dtdc_contract_slabs_match_invoice(kg, freight):
    assert compute_freight("weight_slabs", DTDC_CFG, kg, "ROI")[0] == freight


# ---------------- validation ----------------
def test_unknown_model_rejected():
    with pytest.raises(RateCardError):
        validate_rate_card("magic", {"zones": {}})


def test_missing_zone_without_default_rejected():
    with pytest.raises(RateCardError):
        compute_freight("per_500g", PER500, 1, Zone.METRO)


def test_typo_in_config_rejected():
    with pytest.raises(RateCardError):
        validate_rate_card(PriceModel.BASE_ADD, {"zones": {"LOCAL": {"base_charg": 30, "additional_rate": 25}}})


def test_every_model_has_pricer():
    from app.core.rate_engine import CONFIG_SCHEMAS, PRICERS

    assert set(PRICERS) == set(PriceModel) == set(CONFIG_SCHEMAS)


# ---------------- data-driven additions ----------------
def test_surface_min3_first_slab():
    cfg = {"zones": {"ROI": {"min_charge": 46, "min_weight_kg": 3, "per_kg_after": 14, "first_slab_kg": 0.5, "first_slab_charge": 25}}}
    assert compute_freight("surface_min3", cfg, 0.3, "ROI")[0] == 25.0  # Trackon surface <= 500 g
    assert compute_freight("surface_min3", cfg, 1.2, "ROI")[0] == 46.0
    assert compute_freight("surface_min3", cfg, 3.4, "ROI")[0] == 60.0  # 46 + ceil(0.5) x 14


def test_surface_min3_first_slab_must_be_paired():
    with pytest.raises(RateCardError):
        validate_rate_card("surface_min3", {"zones": {"ROI": {"min_charge": 46, "per_kg_after": 14, "first_slab_kg": 0.5}}})


def test_custom_zone_labels_and_case_insensitive():
    cfg = {"zones": {"roi_a": {"rate_per_500g": 37}, "Within_Zone": {"rate_per_500g": 34}}}
    assert compute_freight("per_500g", cfg, 1.0, "ROI_A")[0] == 74.0
    assert compute_freight("per_500g", cfg, 1.0, "within_zone")[0] == 68.0
    with pytest.raises(RateCardError):
        compute_freight("per_500g", cfg, 1.0, "SPECIAL")


def test_none_zone_falls_back_to_default():
    cfg = {"zones": {"DEFAULT": {"rate_per_500g": 20}}}
    r = compute_expected("per_500g", cfg, {"gst_pct": 0}, RateInput(weight_kg=0.4, zone=None))
    assert r.freight == 20.0 and r.zone == "DEFAULT"
