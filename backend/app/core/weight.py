"""Weight maths shared by the reconciliation pipeline and the rate engine.

All weights in kilograms, all dimensions in centimetres.

    volumetric_kg   = L x W x H / 5000
    chargeable_kg   = max(dead_weight_kg, volumetric_kg)
    slab_kg         = chargeable rounded UP to the next 0.5 kg

The grams guard: couriers (and some ship-panel exports) sometimes record a declared weight in grams while
labelling it kg. Genuine heavy shipments must NOT be silently converted, so a value is classified as:

    "kg"        < 30                                    -> taken as kilograms
    "grams"     >= 1000                                 -> certainly grams (no parcel weighs a tonne); converted, GRAMS_GUARD
    "grams"     30..999 and >= 20x the volumetric kg    -> implausibly dense for its box; converted, GRAMS_GUARD
    "ambiguous" 30..999 and no volumetric reference,    -> kept as kilograms, flagged MANUAL_REVIEW
                or 30..999 with 5x..20x the volumetric
    "kg"        30..999 and < 5x the volumetric         -> a real heavy, bulky shipment
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

VOLUMETRIC_DIVISOR = 5000.0
SLAB_KG = 0.5
GRAMS_GUARD_MIN = 30.0
GRAMS_GUARD_RATIO = 20.0  # >= this many times the volumetric weight -> certainly grams
GRAMS_CERTAIN = 1000.0  # >= this -> certainly grams regardless of volumetric
AMBIGUOUS_RATIO = 5.0  # between 5x and 20x the volumetric -> ambiguous (density > 1 kg/litre is unlikely)
_EPS = 1e-9


def volumetric_weight(length_cm: float | None, width_cm: float | None, height_cm: float | None, divisor: float = VOLUMETRIC_DIVISOR) -> float | None:
    """L x W x H / 5000. Returns None when any dimension is missing or non-positive."""
    if length_cm is None or width_cm is None or height_cm is None:
        return None
    l, w, h = float(length_cm), float(width_cm), float(height_cm)
    if l <= 0 or w <= 0 or h <= 0:
        return None
    return round(l * w * h / divisor, 3)


def chargeable_weight(dead_weight_kg: float | None, volumetric_kg: float | None) -> float:
    """max(dead, volumetric); tolerates either side being None."""
    candidates = [float(x) for x in (dead_weight_kg, volumetric_kg) if x is not None]
    if not candidates:
        return 0.0
    return max(candidates)


def round_up_to_slab(weight_kg: float, slab_kg: float = SLAB_KG) -> float:
    """Round UP to the next multiple of slab_kg (0.5 by default). 1.01 -> 1.5, 1.5 -> 1.5, 0 -> 0."""
    if weight_kg is None or weight_kg <= 0:
        return 0.0
    # Decimal avoids 1.0000000001 -> 1.5 due to float noise
    w = Decimal(str(weight_kg))
    s = Decimal(str(slab_kg))
    slabs = (w / s).quantize(Decimal("1E-6"))
    n = math.ceil(slabs - Decimal(str(_EPS)))
    return float((Decimal(n) * s).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP))


def slab_count(weight_kg: float, slab_kg: float = SLAB_KG) -> int:
    """How many slabs of slab_kg are needed to cover weight_kg. 1.2 -> 3 (for 0.5 slabs)."""
    if weight_kg is None or weight_kg <= 0:
        return 0
    return int(round(round_up_to_slab(weight_kg, slab_kg) / slab_kg))


def classify_weight(declared: float | None, volumetric_kg: float | None = None) -> str:
    """'kg' | 'grams' | 'ambiguous' for a weight value labelled as kg. See module docstring."""
    if declared is None:
        return "kg"
    d = float(declared)
    if d < GRAMS_GUARD_MIN:
        return "kg"
    if d >= GRAMS_CERTAIN:
        return "grams"
    if volumetric_kg is None or volumetric_kg <= 0:
        return "ambiguous"
    ratio = d / float(volumetric_kg)
    if ratio >= GRAMS_GUARD_RATIO:
        return "grams"
    if ratio >= AMBIGUOUS_RATIO:
        return "ambiguous"
    return "kg"


def looks_like_grams(declared: float | None, volumetric_kg: float | None = None) -> bool:
    """True only when the value is certainly grams (never for ambiguous heavy values)."""
    return classify_weight(declared, volumetric_kg) == "grams"


@dataclass
class WeightResult:
    dead_kg: float | None
    volumetric_kg: float | None
    chargeable_kg: float
    slab_kg: float
    grams_corrected: bool = False
    flags: list[str] = field(default_factory=list)
    steps: dict = field(default_factory=dict)  # auditable formula trail


def compute_weight(
    dead_weight: float | None,
    length_cm: float | None = None,
    width_cm: float | None = None,
    height_cm: float | None = None,
    *,
    slab: float = SLAB_KG,
    apply_grams_guard: bool = True,
) -> WeightResult:
    """One-stop calculation used for both booked and billed sides.

    Returns the chargeable weight, its 0.5 kg slab and an auditable `steps` dict.
    """
    flags: list[str] = []
    vol = volumetric_weight(length_cm, width_cm, height_cm)
    dead = float(dead_weight) if dead_weight is not None else None
    grams_corrected = False
    if apply_grams_guard and dead is not None:
        kind = classify_weight(dead, vol)
        if kind == "grams":
            dead = round(dead / 1000.0, 3)
            grams_corrected = True
            flags.append("GRAMS_GUARD")
        elif kind == "ambiguous":
            flags.append("MANUAL_REVIEW")  # heavy value kept as kg; a human must confirm it is not grams
    charge = chargeable_weight(dead, vol)
    slab_val = round_up_to_slab(charge, slab)
    steps = {
        "dead_kg": dead,
        "dims_cm": [length_cm, width_cm, height_cm] if vol is not None else None,
        "volumetric_kg": vol,
        "volumetric_formula": f"{length_cm}x{width_cm}x{height_cm}/{int(VOLUMETRIC_DIVISOR)}" if vol is not None else None,
        "chargeable_kg": charge,
        "chargeable_formula": f"max({dead}, {vol})",
        "slab_kg": slab_val,
        "slab_formula": f"ceil({charge}/{slab})*{slab}",
        "grams_corrected": grams_corrected,
        "weight_classification": classify_weight(float(dead_weight), vol) if dead_weight is not None and apply_grams_guard else None,
    }
    return WeightResult(dead_kg=dead, volumetric_kg=vol, chargeable_kg=charge, slab_kg=slab_val, grams_corrected=grams_corrected, flags=flags, steps=steps)
