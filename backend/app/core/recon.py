"""Reconciliation of normalised invoice rows against booked shipments and rate cards.

For every row:
  1. Booked side : shipment.booked_weight_kg + dims  ->  compute_weight()  ->  expected_slab_kg
                   (falls back to invoice-declared weight / invoice dims; if nothing, expected = billed and the row
                    is flagged NO_BOOKED_WEIGHT so only a rate dispute can be raised)
  2. Billed side : billed_weight_kg -> billed_slab_kg
  3. Zone        : expected zone from the destination via the courier's own zone rules; billed zone from the
                   invoice; manual override wins. Zone used for pricing = override > expected > billed.
  4. Rate        : rate card picked by (service, leg); compute_expected() at expected_slab and at billed_slab.
  5. Compare     : on the courier's compare_basis (total / ex_gst / freight).
        weight_overbilled_kg  = billed_slab - expected_slab
        weight_overcharge     = expected(billed_slab) - expected(expected_slab)   (what the extra kg cost)
        rate_overcharge       = billed - expected(billed_slab)                    (wrong rate/zone for the billed kg)
        amount_overbilled     = billed - expected(expected_slab) = weight_overcharge + rate_overcharge
  6. Verdict     : dispute_type none/weight/rate/both, severity green/orange/green by overcharge %.
Everything is written into `formula` so a number can be audited later.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Callable

from app.core.normalize import CourierUnitConfig, NormalizedRow, expected_zone_label
from app.core.rate_engine import RateCardError, RateInput, RateResult, compute_expected, rupees
from app.core.weight import compute_weight, round_up_to_slab
from app.models import Courier, RateCard, Shipment


@dataclass
class Thresholds:
    green_max_pct: float = 2.0
    orange_max_pct: float = 10.0
    min_dispute_amount: float = 1.0


RateCardPicker = Callable[[Courier, str | None], RateCard | None]


def default_picker(courier: Courier, service_key: str | None) -> RateCard | None:
    return courier.active_rate_card(service=service_key)


@lru_cache(maxsize=64)
def _unit_config(unit_config_json: str) -> CourierUnitConfig:
    return CourierUnitConfig.model_validate(json.loads(unit_config_json))


def severity_for(pct: float, overbilled: float, t: Thresholds) -> str:
    if overbilled <= 0:
        return "green"
    if pct <= t.green_max_pct:
        return "green"
    if pct <= t.orange_max_pct:
        return "orange"
    return "red"


def _billed_for_basis(row: NormalizedRow, basis: str) -> tuple[float, str]:
    if basis == "freight":
        if row.freight_amount is not None:
            return row.freight_amount, "freight_amount"
        return row.billed_amount, "billed_amount (no freight column)"
    if basis == "ex_gst":
        if row.amount_ex_gst is not None:
            return row.amount_ex_gst, "amount_ex_gst"
        if row.gst_amount is not None:
            return rupees(row.billed_amount - row.gst_amount), "billed_amount - gst_amount"
        return row.billed_amount, "billed_amount (invoice is ex-GST)"
    return row.billed_amount, "billed_amount"


def _expected_for_basis(r: RateResult, basis: str) -> float:
    if basis == "freight":
        return r.freight
    if basis == "ex_gst":
        return rupees(r.total - r.gst)
    return r.total


def reconcile_row(
    row: NormalizedRow,
    courier: Courier | None,
    shipment: Shipment | None,
    *,
    picker: RateCardPicker = default_picker,
    thresholds: Thresholds = Thresholds(),
    zone_override: str | None = None,
) -> dict[str, Any]:
    """Return a dict of ReconRow column values (plus nothing else) for one normalised invoice row."""
    flags: list[str] = list(row.flags)
    formula: dict[str, Any] = {}
    out: dict[str, Any] = {
        "courier_code": row.courier,
        "courier_id": courier.id if courier else None,
        "shipment_id": shipment.id if shipment else None,
        "awb": row.awb,
        "order_ref": row.order_ref,
        "invoice_no": row.invoice_no,
        "service": row.service,
        "leg": row.leg,
        "source_file": row.source_file,
        "source_sheet": row.source_sheet,
        "row_no": row.row_no,
        "raw": row.raw,
        "zone_raw": row.zone_raw,
        "billed_zone": row.zone,
        "zone_override": zone_override,
        # the invoice's own precision (Ekart bills to 4 decimals): rounding each line to the paisa overstated the Ekart total
        "billed_amount": round(float(row.billed_amount), 4),
        "billed_freight": row.freight_amount,
        "billed_cod_fee": row.cod_fee,
        "billed_rto": row.rto_amount,
        "billed_fuel": row.fuel_amount,
        "billed_gst": row.gst_amount,
        "is_cod": row.is_cod,
        "cod_amount": row.cod_collect,
        "is_rto": row.is_rto,
        "is_credit": row.is_credit,
        "billed_weight_kg": row.billed_weight,
    }
    cfg = _unit_config(json.dumps(courier.unit_config or {}, sort_keys=True)) if courier else CourierUnitConfig()

    # ---- destination (for a reverse pickup the courier zones by the customer's location = invoice origin)
    if row.leg == "reverse" and (row.origin_pincode or row.origin_city):
        pincode, city, state = row.origin_pincode, row.origin_city, None
        formula["destination"] = {"source": "invoice origin (reverse leg)", "pincode": pincode, "city": city}
    else:
        pincode = (shipment.dest_pincode if shipment and shipment.dest_pincode else None) or row.dest_pincode
        city = (shipment.dest_city if shipment and shipment.dest_city else None) or row.dest_city
        state = (shipment.dest_state if shipment and shipment.dest_state else None) or row.dest_state
        formula["destination"] = {"source": "shipment" if shipment and shipment.dest_pincode else "invoice", "pincode": pincode, "city": city, "state": state}
    out.update({"dest_pincode": pincode, "dest_city": city, "dest_state": state})
    if shipment is None:
        flags.append("SHIPMENT_NOT_FOUND")
    else:
        for f in shipment.review_flags or []:
            if f not in flags:
                flags.append(f)  # e.g. MANUAL_REVIEW on an ambiguous booked weight
        if (shipment.source or "") == "synthetic":
            flags.append("SYNTHETIC_BOOKING")  # TEST DATA: booking was generated, not from ShipPanel

    # ---- billed slab
    billed_slab = round_up_to_slab(row.billed_weight) if row.billed_weight else None
    if billed_slab is None:
        flags.append("NO_BILLED_WEIGHT")
    out["billed_slab_kg"] = billed_slab

    # ---- booked / expected slab
    dead = None
    dims = None
    src = None
    # A booking with 0 kg (Ship Portal order with no line weights) has no usable weight: it must not become a weight dispute.
    if shipment is not None and shipment.booked_weight_kg is not None and float(shipment.booked_weight_kg) > 0:
        dead = float(shipment.booked_weight_kg)
        src = "shipment"
        if shipment.length_cm and shipment.width_cm and shipment.height_cm:
            dims = (float(shipment.length_cm), float(shipment.width_cm), float(shipment.height_cm))
    elif row.booked_weight is not None:
        dead = row.booked_weight
        src = "invoice_declared"
    if dims is None and row.dims_cm:
        dims = row.dims_cm
        src = (src or "") + "+invoice_dims"
    if dead is not None or dims is not None:
        wr = compute_weight(dead, *(dims or (None, None, None)))
        flags.extend(f for f in wr.flags if f not in flags)
        expected_slab = wr.slab_kg
        out.update({"booked_weight_kg": wr.dead_kg, "volumetric_kg": wr.volumetric_kg, "chargeable_kg": wr.chargeable_kg})
        formula["weight"] = {"source": src, **wr.steps}
    else:
        expected_slab = billed_slab
        flags.append("NO_BOOKED_WEIGHT")
        out.update({"booked_weight_kg": None, "volumetric_kg": None, "chargeable_kg": None})
        formula["weight"] = {"source": None, "note": "no booked weight: expected slab = billed slab, weight dispute not possible"}
    out["expected_slab_kg"] = expected_slab
    weight_over = round((billed_slab or 0) - (expected_slab or 0), 3) if billed_slab is not None and expected_slab is not None else 0.0
    out["weight_overbilled_kg"] = max(weight_over, 0.0)
    if weight_over < 0:
        flags.append("UNDERBILLED_WEIGHT")

    # ---- zone
    exp_zone, canon = expected_zone_label(pincode, city, state, cfg)
    out["expected_zone"] = exp_zone
    out["canonical_zone"] = canon
    if zone_override:
        zone_used, zone_src = zone_override.upper(), "override"
    elif exp_zone:
        zone_used, zone_src = exp_zone, "expected_from_destination"
    elif row.zone:
        zone_used, zone_src = row.zone, "billed_zone (destination unknown)"
        flags.append("ZONE_UNVERIFIED")
    else:
        zone_used, zone_src = None, "none"
        flags.append("NO_ZONE")
    if exp_zone and row.zone and exp_zone != row.zone and not zone_override:
        flags.append("ZONE_MISMATCH")
    formula["zone"] = {"billed": row.zone, "expected": exp_zone, "canonical": canon, "override": zone_override, "used": zone_used, "source": zone_src}

    # ---- credit lines: no pricing
    if row.is_credit:
        out.update(_no_dispute(row.billed_amount, "credit line"))
        out.update({"flags": flags, "formula": formula})
        return out

    # ---- rate card
    service_key = f"{row.service or ''} {row.leg}".strip()
    card = picker(courier, service_key) if courier else None
    out["rate_card_id"] = card.id if card else None
    if card is None:
        flags.append("NO_RATE_CARD")
        out.update(_no_dispute(row.billed_amount, "no rate card"))
        out.update({"flags": flags, "formula": formula})
        return out
    formula["rate_card"] = {"id": card.id, "name": card.name, "price_model": card.price_model, "service_pattern": card.service_pattern, "service_key": service_key,
                            "is_verified": bool(card.is_verified), "source_note": card.source_note}
    if not card.is_verified:
        flags.append("PROVISIONAL_RATE")  # expected amounts come from an unverified (invoice-inferred) rate card

    inp_kwargs = {"zone": zone_used, "is_cod": row.is_cod, "cod_amount": float(row.cod_collect or 0), "is_rto": row.is_rto}
    try:
        at_expected = compute_expected(card.price_model, card.config, card.extras, RateInput(weight_kg=expected_slab or 0, **inp_kwargs))
        at_billed = at_expected if billed_slab == expected_slab else compute_expected(card.price_model, card.config, card.extras, RateInput(weight_kg=billed_slab or expected_slab or 0, **inp_kwargs))
    except RateCardError as e:
        flags.append("RATE_ERROR")
        formula["rate_error"] = str(e)
        out.update(_no_dispute(row.billed_amount, f"rate error: {e}"))
        out.update({"flags": flags, "formula": formula})
        return out

    basis = cfg.compare_basis
    billed_cmp, billed_src = _billed_for_basis(row, basis)
    exp_cmp = _expected_for_basis(at_expected, basis)
    exp_at_billed_cmp = _expected_for_basis(at_billed, basis)

    # pass-through surcharges: billed amounts the card does not model (added to expected, GST'd like freight)
    passthrough = 0.0
    pt_detail: dict[str, float] = {}
    for fname in cfg.passthrough_fields:
        v = getattr(row, fname, None) if fname in NormalizedRow.__dataclass_fields__ else row.extra_amounts.get(fname)
        if isinstance(v, (int, float)) and v:
            pt_detail[fname] = float(v)
            passthrough += float(v)
    if passthrough:
        gst_pct = float((card.extras or {}).get("gst_pct", 18)) if basis == "total" else 0.0
        pt_with_gst = rupees(passthrough * (1 + gst_pct / 100))
        exp_cmp = rupees(exp_cmp + pt_with_gst)
        exp_at_billed_cmp = rupees(exp_at_billed_cmp + pt_with_gst)
        flags.append("PASSTHROUGH_SURCHARGE")
        formula["passthrough"] = {"fields": pt_detail, "sum": rupees(passthrough), "gst_pct": gst_pct, "added_to_expected": pt_with_gst}
    amount_over = rupees(billed_cmp - exp_cmp)
    weight_overcharge = rupees(exp_at_billed_cmp - exp_cmp)
    rate_overcharge = rupees(billed_cmp - exp_at_billed_cmp)
    pct = round(amount_over / exp_cmp * 100, 2) if exp_cmp else 0.0

    t = thresholds
    is_weight = out["weight_overbilled_kg"] > 0 and weight_overcharge >= t.min_dispute_amount
    is_rate = rate_overcharge >= t.min_dispute_amount
    dispute = "both" if is_weight and is_rate else "weight" if is_weight else "rate" if is_rate else "none"
    if dispute == "none" and amount_over >= t.min_dispute_amount:
        # neither part reaches the threshold alone but together they do: attribute to the larger part
        dispute = "weight" if (weight_overcharge >= rate_overcharge and out["weight_overbilled_kg"] > 0) else "rate"
    if amount_over < t.min_dispute_amount:
        dispute = "none"

    out.update(
        {
            "expected_freight": at_expected.freight,
            "expected_extras": at_expected.as_extras(),
            "expected_amount": rupees(at_expected.total + (formula.get("passthrough", {}).get("added_to_expected", 0.0) if basis == "total" else 0.0)),
            "amount_overbilled": max(amount_over, 0.0) if dispute != "none" else amount_over,
            "overcharge_pct": pct,
            "dispute_type": dispute,
            "severity": severity_for(pct, amount_over, t),
            "flags": flags,
        }
    )
    formula["compare"] = {
        "basis": basis,
        "billed_value": billed_cmp,
        "billed_source": billed_src,
        "expected_value": exp_cmp,
        "expected_at_billed_slab": exp_at_billed_cmp,
        "amount_overbilled": amount_over,
        "weight_overcharge": weight_overcharge,
        "rate_overcharge": rate_overcharge,
        "pct": pct,
        "min_dispute_amount": t.min_dispute_amount,
    }
    formula["expected"] = at_expected.steps
    if at_billed is not at_expected:
        formula["expected_at_billed_slab"] = at_billed.steps
    out["formula"] = formula
    return out


def _no_dispute(billed: float, reason: str) -> dict[str, Any]:
    return {
        "expected_freight": 0.0, "expected_extras": {}, "expected_amount": rupees(billed), "amount_overbilled": 0.0, "overcharge_pct": 0.0,
        "dispute_type": "none", "severity": "green", "rate_card_id": None, "notes": reason,
    }


def summarise(rows: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    """Totals + per-courier summary cards from reconciled row dicts (or ReconRow objects via attribute access)."""
    def g(r, k):
        return r[k] if isinstance(r, dict) else getattr(r, k)

    keys = ("rows", "billed", "expected", "overbilled", "weight_disputes", "rate_disputes", "disputed_rows", "credit_rows", "reverse_rows", "rto_rows",
            "unmatched_shipments", "provisional_rows", "duplicate_rows", "provisional_overbilled")
    total: dict[str, Any] = {k: 0 for k in keys}
    per: dict[str, dict[str, Any]] = {}
    for r in rows:
        c = per.setdefault(g(r, "courier_code"), {k: 0 for k in keys})
        for bucket in (total, c):
            bucket["rows"] += 1
            bucket["billed"] += float(g(r, "billed_amount") or 0)
            bucket["expected"] += float(g(r, "expected_amount") or 0)
            dt = g(r, "dispute_type")
            if {"DUPLICATE_AWB", "DUPLICATE_DISPUTE"} & set(g(r, "flags") or []):
                dt = "none"  # already counted on the first line / in an earlier run
            if dt != "none":
                bucket["overbilled"] += float(g(r, "amount_overbilled") or 0)
                bucket["disputed_rows"] += 1
            if dt in ("weight", "both"):
                bucket["weight_disputes"] += 1
            if dt in ("rate", "both"):
                bucket["rate_disputes"] += 1
            if g(r, "is_credit"):
                bucket["credit_rows"] += 1
            fl = g(r, "flags") or []
            if "SHIPMENT_NOT_FOUND" in fl:
                bucket["unmatched_shipments"] += 1
            if "PROVISIONAL_RATE" in fl:
                bucket["provisional_rows"] += 1
                if dt != "none":
                    bucket["provisional_overbilled"] += float(g(r, "amount_overbilled") or 0)
            if "DUPLICATE_AWB" in fl or "DUPLICATE_DISPUTE" in fl:
                bucket["duplicate_rows"] += 1
            if g(r, "leg") == "reverse":
                bucket["reverse_rows"] += 1
            if g(r, "leg") == "rto":
                bucket["rto_rows"] += 1
    for bucket in [total, *per.values()]:
        for k in ("billed", "expected", "overbilled", "provisional_overbilled"):
            bucket[k] = rupees(bucket[k])
        bucket["overcharge_pct"] = round(bucket["overbilled"] / bucket["expected"] * 100, 2) if bucket["expected"] else 0.0
    return total, dict(sorted(per.items(), key=lambda kv: -kv[1]["overbilled"]))
