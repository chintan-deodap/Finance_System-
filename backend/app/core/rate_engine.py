"""Data-driven rate engine.

One RateCard per courier is stored in the DB as JSON (`RateCard.config` + `RateCard.extras`), selected by
`RateCard.price_model`. This module validates those JSON blobs (pydantic) and computes the expected charge
for a shipment, returning an auditable step-by-step formula trail.

    expected_amount = freight + cod_fee + rto_charge + fuel_surcharge + gst

Supported price models and the shape of `config`. Zone keys are free-form labels (case-insensitive) produced by
the courier's zone scheme, normally LOCAL/REGIONAL/METRO/ROI/SPECIAL, plus an optional DEFAULT fallback.
DTDC-style contracts with more bands can use their own labels (e.g. "ROI_A", "WITHIN_ZONE"):

base_add
    { "zones": { "LOCAL": {"base_charge": 30, "base_weight_kg": 0.5, "additional_rate": 25, "step_kg": 0.5}, ... } }
    freight = base_charge + ceil((w - base_weight_kg) / step_kg) * additional_rate

weight_slabs
    { "zones": { "LOCAL": {"slabs": [{"up_to": 0.5, "charge": 30}, {"up_to": 1, "charge": 45}, {"up_to": 2, "charge": 70}],
                           "per_kg_after": 20}, ... } }
    freight = charge of first slab with up_to >= w, else last slab charge + ceil(w - last.up_to) * per_kg_after

per_500g
    { "zones": { "LOCAL": {"rate_per_500g": 22, "first_500g_rate": 30}, ... } }
    freight = first_500g_rate (or rate_per_500g) + (ceil(w / 0.5) - 1) * rate_per_500g

surface_min3
    { "zones": { "LOCAL": {"min_charge": 90, "min_weight_kg": 3, "per_kg_after": 18,
                           "first_slab_kg": 0.5, "first_slab_charge": 25}, ... } }        # first_slab_* optional
    freight = first_slab_charge if w <= first_slab_kg
            else min_charge if w <= 3 else min_charge + ceil(w - 3) * per_kg_after

per_kg_tiers
    { "zones": { "LOCAL": {"tiers": [{"up_to_kg": 5, "rate_per_kg": 24}, {"up_to_kg": 10, "rate_per_kg": 20}, {"up_to_kg": null, "rate_per_kg": 17}]}, ... } }
    freight = ceil(w) * rate_per_kg of the tier containing ceil(w)

`extras` (all optional):
    { "cod_fee": {"flat": 30, "pct": 1.5, "mode": "max", "on_rto": "charge"},   # max(flat, pct% of COD amount); "sum" adds; "flat" ignores pct
                                                            # on_rto: charge | refund (fee reversed on RTO) | none
      "rto": {"mode": "multiplier", "value": 1.0},           # RTO charge = freight * value ; or {"mode": "flat", "value": 60}
                                                            # or {"mode": "slabs", "slabs": [{"up_to": 2, "charge": 21}, ...], "per_kg_after": 10}
      "fuel_surcharge_pct": 0,                               # % of (freight + rto)
      "gst_pct": 18,
      "gst_on": ["freight", "cod_fee", "rto", "fuel"] }      # components GST applies to
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from functools import lru_cache
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Callable, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.weight import SLAB_KG, round_up_to_slab
from app.models.base import PriceModel, Zone

_EPS = 1e-9


def _ceil(x: float) -> int:
    return int(math.ceil(x - _EPS)) if x > 0 else 0


def rupees(x: float) -> float:
    return float(Decimal(str(x)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


# ----------------------------------------------------------------------------------------------
# Config schemas (pydantic v2). Each per-zone block is strict so admin typos fail loudly.
# ----------------------------------------------------------------------------------------------


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BaseAddZone(_Strict):
    base_charge: float = Field(ge=0)
    base_weight_kg: float = Field(gt=0, default=0.5)
    additional_rate: float = Field(ge=0)
    step_kg: float = Field(gt=0, default=0.5)


class Slab(_Strict):
    up_to: float = Field(gt=0)
    charge: float = Field(ge=0)


class WeightSlabsZone(_Strict):
    slabs: list[Slab] = Field(min_length=1)
    per_kg_after: float = Field(ge=0, default=0)

    @field_validator("slabs")
    @classmethod
    def _sorted(cls, v: list[Slab]) -> list[Slab]:
        v = sorted(v, key=lambda s: s.up_to)
        for a, b in zip(v, v[1:]):
            if math.isclose(a.up_to, b.up_to):
                raise ValueError(f"duplicate slab up_to={a.up_to}")
        return v


class Per500gZone(_Strict):
    rate_per_500g: float = Field(ge=0)
    first_500g_rate: float | None = Field(ge=0, default=None)


class SurfaceMin3Zone(_Strict):
    min_charge: float = Field(ge=0)
    min_weight_kg: float = Field(gt=0, default=3.0)
    per_kg_after: float = Field(ge=0)
    first_slab_kg: float | None = Field(gt=0, default=None)  # optional cheaper sub-slab (e.g. <= 0.5 kg)
    first_slab_charge: float | None = Field(ge=0, default=None)

    @model_validator(mode="after")
    def _first_slab_pair(self):
        if (self.first_slab_kg is None) != (self.first_slab_charge is None):
            raise ValueError("first_slab_kg and first_slab_charge must be given together")
        if self.first_slab_kg is not None and self.first_slab_kg >= self.min_weight_kg:
            raise ValueError("first_slab_kg must be below min_weight_kg")
        return self


class Tier(_Strict):
    up_to_kg: float | None = Field(gt=0, default=None)  # None = open-ended last tier
    rate_per_kg: float = Field(ge=0)


class PerKgTiersZone(_Strict):
    tiers: list[Tier] = Field(min_length=1)

    @field_validator("tiers")
    @classmethod
    def _sorted(cls, v: list[Tier]) -> list[Tier]:
        bounded = sorted([t for t in v if t.up_to_kg is not None], key=lambda t: t.up_to_kg)  # type: ignore[arg-type]
        open_ended = [t for t in v if t.up_to_kg is None]
        if len(open_ended) > 1:
            raise ValueError("only one open-ended tier allowed")
        return bounded + open_ended


ZoneKey = str  # free-form label, upper-cased on validation; "DEFAULT" is the fallback


class _ZonedConfig(_Strict):
    zones: dict[ZoneKey, Any]

    @field_validator("zones", mode="before")
    @classmethod
    def _upper_keys(cls, v):
        if not isinstance(v, dict):
            raise ValueError("zones must be a mapping of zone label -> config")
        out = {}
        for k, val in v.items():
            key = str(k).strip().upper()
            if not key:
                raise ValueError("empty zone label")
            if key in out:
                raise ValueError(f"duplicate zone label {key}")
            out[key] = val
        return out

    @model_validator(mode="after")
    def _non_empty(self):
        if not self.zones:
            raise ValueError("at least one zone (or DEFAULT) required")
        return self

    def zone_block(self, zone: Zone | str | None):
        key = zone.value if isinstance(zone, Zone) else (str(zone).strip().upper() if zone else "")
        if key and key in self.zones:
            return key, self.zones[key]
        if "DEFAULT" in self.zones:
            return "DEFAULT", self.zones["DEFAULT"]
        raise RateCardError(f"no rate configured for zone {key or '<none>'} (and no DEFAULT)")


class BaseAddConfig(_ZonedConfig):
    zones: dict[ZoneKey, BaseAddZone]


class WeightSlabsConfig(_ZonedConfig):
    zones: dict[ZoneKey, WeightSlabsZone]


class Per500gConfig(_ZonedConfig):
    zones: dict[ZoneKey, Per500gZone]


class SurfaceMin3Config(_ZonedConfig):
    zones: dict[ZoneKey, SurfaceMin3Zone]


class PerKgTiersConfig(_ZonedConfig):
    zones: dict[ZoneKey, PerKgTiersZone]


class CodFee(_Strict):
    flat: float = Field(ge=0, default=0)
    pct: float = Field(ge=0, default=0)
    mode: Literal["max", "sum", "flat"] = "max"
    on_rto: Literal["charge", "refund", "none"] = "charge"  # what happens to the COD fee when the shipment is returned


class RtoRule(_Strict):
    mode: Literal["multiplier", "flat", "none", "slabs"] = "multiplier"
    value: float = Field(ge=0, default=1.0)
    # mode "slabs": the RTO charge has its own weight slabs (Ekart: <=2 kg 21, <=3 kg 34, +10 per kg after)
    slabs: list[Slab] | None = None
    per_kg_after: float = Field(ge=0, default=0)

    @model_validator(mode="after")
    def _slabs_for_slab_mode(self):
        if self.mode == "slabs":
            if not self.slabs:
                raise ValueError("rto mode 'slabs' needs at least one slab")
            self.slabs = WeightSlabsZone(slabs=self.slabs, per_kg_after=self.per_kg_after).slabs  # sorted, no duplicates
        return self

    def charge(self, freight: float, slab_kg: float) -> float:
        if self.mode == "none":
            return 0.0
        if self.mode == "multiplier":
            return freight * self.value
        if self.mode == "flat":
            return self.value
        return _price_weight_slabs(WeightSlabsZone(slabs=self.slabs or [], per_kg_after=self.per_kg_after), slab_kg)[0]


class Extras(_Strict):
    cod_fee: CodFee = Field(default_factory=CodFee)
    rto: RtoRule = Field(default_factory=RtoRule)
    fuel_surcharge_pct: float = Field(ge=0, default=0)
    gst_pct: float = Field(ge=0, default=18)
    gst_on: list[Literal["freight", "cod_fee", "rto", "fuel"]] = Field(default_factory=lambda: ["freight", "cod_fee", "rto", "fuel"])


CONFIG_SCHEMAS: dict[PriceModel, type[_ZonedConfig]] = {
    PriceModel.BASE_ADD: BaseAddConfig,
    PriceModel.WEIGHT_SLABS: WeightSlabsConfig,
    PriceModel.PER_500G: Per500gConfig,
    PriceModel.SURFACE_MIN3: SurfaceMin3Config,
    PriceModel.PER_KG_TIERS: PerKgTiersConfig,
}


class RateCardError(ValueError):
    """Raised when a rate card is malformed or lacks a zone."""


def validate_rate_card(price_model: str | PriceModel, config: dict[str, Any], extras: dict[str, Any] | None = None) -> tuple[_ZonedConfig, Extras]:
    """Parse + validate JSON blobs from the DB. Raises RateCardError with a readable message.
    Cached on the JSON text so pricing 100k rows against the same card validates once."""
    pm_value = price_model.value if isinstance(price_model, PriceModel) else str(price_model)
    return _validate_cached(pm_value, json.dumps(config, sort_keys=True, default=str), json.dumps(extras or {}, sort_keys=True, default=str))


@lru_cache(maxsize=256)
def _validate_cached(price_model: str, config_json: str, extras_json: str) -> tuple[_ZonedConfig, Extras]:
    config = json.loads(config_json)
    extras = json.loads(extras_json)
    try:
        pm = PriceModel(price_model)
    except ValueError as e:
        raise RateCardError(f"unknown price_model {price_model!r}; expected one of {[m.value for m in PriceModel]}") from e
    try:
        cfg = CONFIG_SCHEMAS[pm].model_validate(config)
        ex = Extras.model_validate(extras or {})
    except Exception as e:  # pydantic.ValidationError
        raise RateCardError(f"invalid rate card for {pm.value}: {e}") from e
    return cfg, ex


# ----------------------------------------------------------------------------------------------
# Freight pricers: (zone_block, slab_weight_kg) -> (freight, steps)
# ----------------------------------------------------------------------------------------------

Pricer = Callable[[Any, float], tuple[float, dict[str, Any]]]


def _price_base_add(z: BaseAddZone, w: float) -> tuple[float, dict[str, Any]]:
    extra_kg = max(0.0, w - z.base_weight_kg)
    steps_n = _ceil(extra_kg / z.step_kg)
    freight = z.base_charge + steps_n * z.additional_rate
    return freight, {
        "model": "base_add",
        "formula": f"{z.base_charge} + ceil(({w} - {z.base_weight_kg}) / {z.step_kg}) x {z.additional_rate}",
        "additional_steps": steps_n,
        "freight": rupees(freight),
    }


def _price_weight_slabs(z: WeightSlabsZone, w: float) -> tuple[float, dict[str, Any]]:
    for s in z.slabs:
        if w <= s.up_to + _EPS:
            return s.charge, {"model": "weight_slabs", "formula": f"slab up_to {s.up_to} kg -> {s.charge}", "slab_up_to": s.up_to, "freight": rupees(s.charge)}
    last = z.slabs[-1]
    extra_kg = _ceil(w - last.up_to)
    freight = last.charge + extra_kg * z.per_kg_after
    return freight, {
        "model": "weight_slabs",
        "formula": f"{last.charge} (slab {last.up_to} kg) + ceil({w} - {last.up_to}) x {z.per_kg_after}",
        "extra_kg": extra_kg,
        "freight": rupees(freight),
    }


def _price_per_500g(z: Per500gZone, w: float) -> tuple[float, dict[str, Any]]:
    n = _ceil(w / SLAB_KG)
    first = z.first_500g_rate if z.first_500g_rate is not None else z.rate_per_500g
    freight = first + max(0, n - 1) * z.rate_per_500g if n > 0 else 0.0
    return freight, {
        "model": "per_500g",
        "formula": f"{first} + (ceil({w}/0.5) - 1) x {z.rate_per_500g}" if z.first_500g_rate is not None else f"ceil({w}/0.5) x {z.rate_per_500g}",
        "half_kg_units": n,
        "freight": rupees(freight),
    }


def _price_surface_min3(z: SurfaceMin3Zone, w: float) -> tuple[float, dict[str, Any]]:
    if z.first_slab_kg is not None and w <= z.first_slab_kg + _EPS:
        return z.first_slab_charge, {"model": "surface_min3", "formula": f"first slab <= {z.first_slab_kg} kg", "freight": rupees(z.first_slab_charge)}  # type: ignore[arg-type]
    if w <= z.min_weight_kg + _EPS:
        return z.min_charge, {"model": "surface_min3", "formula": f"min charge for <= {z.min_weight_kg} kg", "freight": rupees(z.min_charge)}
    extra_kg = _ceil(w - z.min_weight_kg)
    freight = z.min_charge + extra_kg * z.per_kg_after
    return freight, {
        "model": "surface_min3",
        "formula": f"{z.min_charge} + ceil({w} - {z.min_weight_kg}) x {z.per_kg_after}",
        "extra_kg": extra_kg,
        "freight": rupees(freight),
    }


def _price_per_kg_tiers(z: PerKgTiersZone, w: float) -> tuple[float, dict[str, Any]]:
    kg = _ceil(w)
    rate = None
    tier_label = None
    for t in z.tiers:
        if t.up_to_kg is None or kg <= t.up_to_kg + _EPS:
            rate = t.rate_per_kg
            tier_label = f"<= {t.up_to_kg} kg" if t.up_to_kg is not None else "open-ended"
            break
    if rate is None:  # weight beyond the last bounded tier with no open-ended tier: use last tier
        rate = z.tiers[-1].rate_per_kg
        tier_label = f"beyond {z.tiers[-1].up_to_kg} kg (last tier reused)"
    freight = kg * rate
    return freight, {"model": "per_kg_tiers", "formula": f"ceil({w}) = {kg} kg x {rate} ({tier_label})", "billable_kg": kg, "freight": rupees(freight)}


PRICERS: dict[PriceModel, Pricer] = {
    PriceModel.BASE_ADD: _price_base_add,
    PriceModel.WEIGHT_SLABS: _price_weight_slabs,
    PriceModel.PER_500G: _price_per_500g,
    PriceModel.SURFACE_MIN3: _price_surface_min3,
    PriceModel.PER_KG_TIERS: _price_per_kg_tiers,
}


# ----------------------------------------------------------------------------------------------
# Public API
# ----------------------------------------------------------------------------------------------


@dataclass
class RateInput:
    weight_kg: float  # chargeable weight (will be slab-rounded unless already a slab)
    zone: Zone | str | None
    is_cod: bool = False
    cod_amount: float = 0.0
    is_rto: bool = False


@dataclass
class RateResult:
    slab_kg: float
    zone: str
    freight: float
    cod_fee: float
    rto_charge: float
    fuel_surcharge: float
    gst: float
    total: float
    steps: dict[str, Any] = field(default_factory=dict)

    def as_extras(self) -> dict[str, float]:
        return {"cod_fee": self.cod_fee, "rto": self.rto_charge, "fuel": self.fuel_surcharge, "gst": self.gst}


def compute_freight(price_model: str | PriceModel, config: dict[str, Any], weight_kg: float, zone: Zone | str) -> tuple[float, dict[str, Any]]:
    """Freight only (no extras). Useful for 'what would zone X have cost' comparisons."""
    cfg, _ = validate_rate_card(price_model, config, None)
    pm = PriceModel(price_model)
    slab = round_up_to_slab(weight_kg)
    zone_key, block = cfg.zone_block(zone)
    freight, steps = PRICERS[pm](block, slab)
    steps["zone_used"] = zone_key
    steps["slab_kg"] = slab
    return rupees(freight), steps


def compute_expected(price_model: str | PriceModel, config: dict[str, Any], extras: dict[str, Any] | None, inp: RateInput) -> RateResult:
    """Expected charge = freight + COD fee + RTO charge + fuel surcharge + GST. Every step is recorded."""
    cfg, ex = validate_rate_card(price_model, config, extras)
    pm = PriceModel(price_model)
    slab = round_up_to_slab(inp.weight_kg)
    zone_key, block = cfg.zone_block(inp.zone)
    freight, steps = PRICERS[pm](block, slab)
    freight = rupees(freight)

    # COD fee
    cod_fee = 0.0
    if inp.is_cod:
        pct_part = (ex.cod_fee.pct / 100.0) * float(inp.cod_amount or 0)
        if ex.cod_fee.mode == "max":
            cod_fee = max(ex.cod_fee.flat, pct_part)
        elif ex.cod_fee.mode == "sum":
            cod_fee = ex.cod_fee.flat + pct_part
        else:
            cod_fee = ex.cod_fee.flat
        if inp.is_rto and ex.cod_fee.on_rto == "refund":
            cod_fee = -cod_fee  # courier reverses the COD fee on RTO (Ekart)
        elif inp.is_rto and ex.cod_fee.on_rto == "none":
            cod_fee = 0.0
        cod_fee = rupees(cod_fee)

    # RTO
    rto_charge = 0.0
    if inp.is_rto and ex.rto.mode != "none":
        rto_charge = rupees(ex.rto.charge(freight, slab))

    # Fuel surcharge on (freight + rto)
    fuel = rupees((freight + rto_charge) * ex.fuel_surcharge_pct / 100.0) if ex.fuel_surcharge_pct else 0.0

    # GST
    components = {"freight": freight, "cod_fee": cod_fee, "rto": rto_charge, "fuel": fuel}
    gst_base = sum(v for k, v in components.items() if k in ex.gst_on)
    gst = rupees(gst_base * ex.gst_pct / 100.0) if ex.gst_pct else 0.0

    total = rupees(freight + cod_fee + rto_charge + fuel + gst)

    steps.update(
        {
            "zone_used": zone_key,
            "slab_kg": slab,
            "cod_fee": {"applied": inp.is_cod, "rule": ex.cod_fee.model_dump(), "cod_amount": inp.cod_amount, "value": cod_fee},
            "rto": {"applied": inp.is_rto, "rule": ex.rto.model_dump(), "value": rto_charge},
            "fuel": {"pct": ex.fuel_surcharge_pct, "value": fuel},
            "gst": {"pct": ex.gst_pct, "on": ex.gst_on, "base": rupees(gst_base), "value": gst},
            "total_formula": f"{freight} + {cod_fee} + {rto_charge} + {fuel} + {gst} = {total}",
        }
    )
    return RateResult(slab_kg=slab, zone=zone_key, freight=freight, cod_fee=cod_fee, rto_charge=rto_charge, fuel_surcharge=fuel, gst=gst, total=total, steps=steps)
