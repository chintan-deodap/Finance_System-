import pytest

from app.core.weight import (
    chargeable_weight,
    compute_weight,
    looks_like_grams,
    round_up_to_slab,
    slab_count,
    volumetric_weight,
)


def test_volumetric_basic():
    assert volumetric_weight(20, 20, 25) == 2.0  # 10000/5000
    assert volumetric_weight(10, 10, 10) == 0.2


def test_volumetric_missing_or_zero_dims():
    assert volumetric_weight(None, 10, 10) is None
    assert volumetric_weight(0, 10, 10) is None


def test_chargeable_is_max():
    assert chargeable_weight(1.2, 0.8) == 1.2
    assert chargeable_weight(0.4, 0.9) == 0.9
    assert chargeable_weight(None, 0.9) == 0.9
    assert chargeable_weight(None, None) == 0.0


@pytest.mark.parametrize(
    "w,expected",
    [(0, 0.0), (0.1, 0.5), (0.5, 0.5), (0.51, 1.0), (1.0, 1.0), (1.01, 1.5), (1.5, 1.5), (2.49, 2.5), (2.5, 2.5), (10.000000001, 10.0)],
)
def test_round_up_to_half_kg(w, expected):
    assert round_up_to_slab(w) == expected


def test_slab_count():
    assert slab_count(1.2) == 3
    assert slab_count(0.5) == 1
    assert slab_count(0) == 0


def test_grams_guard_classification():
    from app.core.weight import classify_weight

    assert classify_weight(25, None) == "kg"  # below 30 never grams
    assert classify_weight(350, 0.4) == "grams"  # 350 'kg' in a 0.4 kg box: grams
    assert classify_weight(1092.4, None) == "grams"  # >= 1000 certainly grams even without a box
    assert classify_weight(35, 30) == "kg"  # heavy AND bulky: a real 35 kg shipment
    assert classify_weight(500, None) == "ambiguous"  # 30..999 with no volumetric reference: human decides
    assert classify_weight(65, 5) == "ambiguous"  # 13x the box: suspicious but not certain
    assert looks_like_grams(500, None) is False and looks_like_grams(350, 0.4) is True


def test_compute_weight_keeps_genuine_heavy_and_flags_ambiguous():
    heavy = compute_weight(35, 50, 40, 40)  # 32 kg volumetric: real heavy item
    assert heavy.dead_kg == 35 and not heavy.flags
    amb = compute_weight(65, None, None, None)  # no box: kept as 65 kg, flagged
    assert amb.dead_kg == 65 and amb.flags == ["MANUAL_REVIEW"] and amb.steps["weight_classification"] == "ambiguous"
    sure = compute_weight(1250, None, None, None)
    assert sure.dead_kg == 1.25 and sure.flags == ["GRAMS_GUARD"]


def test_compute_weight_full_trail():
    r = compute_weight(0.45, 20, 20, 25)
    assert r.volumetric_kg == 2.0
    assert r.chargeable_kg == 2.0
    assert r.slab_kg == 2.0
    assert r.grams_corrected is False
    assert r.steps["chargeable_formula"] == "max(0.45, 2.0)"


def test_compute_weight_corrects_grams():
    r = compute_weight(450, 10, 10, 10)  # 450 g labelled as kg; vol 0.2
    assert r.grams_corrected is True
    assert "GRAMS_GUARD" in r.flags
    assert r.dead_kg == 0.45
    assert r.chargeable_kg == 0.45
    assert r.slab_kg == 0.5
