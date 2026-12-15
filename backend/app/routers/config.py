"""Rate Cards (view/edit, PROVISIONAL vs VERIFIED) and Couriers (detection signature, column mapping, unit config)."""
from __future__ import annotations

import json
from datetime import date
from typing import Any

from fastapi import APIRouter, Form, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.core.normalize import CourierUnitConfig
from app.core.rate_engine import CONFIG_SCHEMAS, RateCardError, RateInput, compute_expected, validate_rate_card
from app.deps import DB, CurrentUser
from app.models import Courier, RateCard
from app.models.base import PriceModel
from app.services.audit import audit
from app.templating import templates

router = APIRouter(tags=["config"])
SAMPLE_WEIGHTS = (0.5, 1.0, 2.0, 5.0)
SAMPLE_ZONES = ("LOCAL", "REGIONAL", "METRO", "ROI", "SPECIAL")


def _json(text: str, what: str) -> dict[str, Any]:
    try:
        v = json.loads(text or "{}")
    except json.JSONDecodeError as e:
        raise ValueError(f"{what}: invalid JSON ({e.msg} at line {e.lineno})") from e
    if not isinstance(v, dict):
        raise ValueError(f"{what}: must be a JSON object")
    return v


def _sample_grid(card: RateCard) -> list[dict[str, Any]]:
    """Freight for a few weights/zones so the card can be eyeballed."""
    grid = []
    for w in SAMPLE_WEIGHTS:
        row = {"weight": w, "cells": []}
        for z in SAMPLE_ZONES:
            try:
                row["cells"].append(compute_expected(card.price_model, card.config, card.extras, RateInput(weight_kg=w, zone=z)).total)
            except RateCardError:
                row["cells"].append(None)
        grid.append(row)
    return grid


# ------------------------------------------------------------------ rate cards


@router.get("/ratecards", response_class=HTMLResponse)
def ratecards(request: Request, db: DB, user: CurrentUser):
    couriers = db.scalars(select(Courier).options(selectinload(Courier.rate_cards)).order_by(Courier.name)).all()
    n_prov = sum(1 for c in couriers for rc in c.rate_cards if rc.is_active and not rc.is_verified)
    return templates.TemplateResponse(request, "ratecards.html", {"user": user, "title": "Rate Cards", "active": "/ratecards", "couriers": couriers, "n_provisional": n_prov, "models": [m.value for m in PriceModel]})


@router.get("/ratecards/new", response_class=HTMLResponse)
def ratecard_new(request: Request, db: DB, user: CurrentUser, courier_id: int):
    courier = db.get(Courier, courier_id)
    if courier is None:
        return RedirectResponse("/ratecards?err=1&msg=Courier not found", status_code=303)
    card = RateCard(courier_id=courier.id, name="New card", price_model="base_add", config={"zones": {"DEFAULT": {"base_charge": 30, "base_weight_kg": 0.5, "additional_rate": 25, "step_kg": 0.5}}}, extras={"gst_pct": 18}, is_active=False)
    return templates.TemplateResponse(request, "ratecard_edit.html", {"user": user, "title": "New rate card", "active": "/ratecards", "card": card, "courier": courier, "models": [m.value for m in PriceModel], "grid": None, "schemas": _schema_hints()})


@router.get("/ratecards/{card_id}", response_class=HTMLResponse)
def ratecard_edit(request: Request, db: DB, user: CurrentUser, card_id: int):
    card = db.get(RateCard, card_id)
    if card is None:
        return RedirectResponse("/ratecards?err=1&msg=Rate card not found", status_code=303)
    try:
        grid = _sample_grid(card)
    except Exception:
        grid = None
    return templates.TemplateResponse(request, "ratecard_edit.html", {"user": user, "title": f"Rate card · {card.courier.name}", "active": "/ratecards", "card": card, "courier": card.courier, "models": [m.value for m in PriceModel], "grid": grid, "schemas": _schema_hints()})


@router.post("/ratecards/save")
def ratecard_save(request: Request, db: DB, user: CurrentUser, card_id: int = Form(0), courier_id: int = Form(...), name: str = Form(...), price_model: str = Form(...),
                  service_pattern: str = Form(""), config: str = Form(...), extras: str = Form("{}"), is_active: str = Form(""), effective_from: str = Form(""), effective_to: str = Form(""), source_note: str = Form("")):
    card = db.get(RateCard, card_id) if card_id else None
    try:
        cfg, ex = _json(config, "config"), _json(extras, "extras")
        validate_rate_card(price_model, cfg, ex)
        if service_pattern.strip():
            __import__("re").compile(service_pattern.strip())
    except (ValueError, RateCardError, __import__("re").error) as e:
        back = f"/ratecards/{card.id}" if card else f"/ratecards/new?courier_id={courier_id}"
        return RedirectResponse(f"{back}?err=1&msg={e}", status_code=303)
    before = {"config": card.config, "extras": card.extras, "price_model": card.price_model, "is_verified": card.is_verified} if card else None
    if card is None:
        card = RateCard(courier_id=courier_id)
        db.add(card)
    changed_pricing = before is not None and (before["config"] != cfg or before["extras"] != ex or before["price_model"] != price_model)
    card.name, card.price_model, card.service_pattern, card.config, card.extras = name.strip() or "Card", price_model, service_pattern.strip() or None, cfg, ex
    card.is_active = is_active == "on"
    try:
        card.effective_from = date.fromisoformat(effective_from) if effective_from else None
        card.effective_to = date.fromisoformat(effective_to) if effective_to else None
    except ValueError:
        db.rollback()
        return RedirectResponse("/ratecards?err=1&msg=Invalid effective date", status_code=303)
    card.source_note = source_note.strip() or card.source_note
    if changed_pricing and card.is_verified:
        # any pricing change invalidates a verification: the card becomes PROVISIONAL again
        card.is_verified, card.verified_by, card.verified_at = False, None, None
        card.source_note = f"{card.source_note or ''} | pricing edited on {date.today()}: re-verify".strip(" |")
    db.flush()
    audit(db, "edit_rate_card", user=user, entity_type="rate_card", entity_id=card.id, detail={"before": before, "after": {"config": cfg, "extras": ex, "price_model": price_model, "is_verified": card.is_verified}}, request=request)
    db.commit()
    return RedirectResponse(f"/ratecards/{card.id}?msg=Saved" + ("&err=0" if not changed_pricing else "&msg=Saved (pricing changed: card is PROVISIONAL until re-verified)"), status_code=303)


@router.post("/ratecards/{card_id}/verify")
def ratecard_verify(request: Request, db: DB, user: CurrentUser, card_id: int, action: str = Form(...), confirm: str = Form(""), note: str = Form("")):
    card = db.get(RateCard, card_id)
    if card is None:
        return RedirectResponse("/ratecards?err=1&msg=Rate card not found", status_code=303)
    if user.role != "admin":
        return RedirectResponse(f"/ratecards/{card.id}?err=1&msg=Only an admin can verify a rate card", status_code=303)
    if action == "verify":
        if confirm.strip() != "VERIFIED":
            return RedirectResponse(f"/ratecards/{card.id}?err=1&msg=Type VERIFIED to confirm this card matches the signed contract", status_code=303)
        card.is_verified, card.verified_by, card.verified_at = True, user.email, date.today()
        card.source_note = (note.strip() or "verified against contract") + f" | previously: {card.source_note or ''}"
    else:
        card.is_verified, card.verified_by, card.verified_at = False, None, None
        card.source_note = f"PROVISIONAL again ({note.strip() or 'unverified by ' + user.email}) | {card.source_note or ''}"
    audit(db, "verify_rate_card" if action == "verify" else "unverify_rate_card", user=user, entity_type="rate_card", entity_id=card.id, detail={"note": note}, request=request)
    db.commit()
    return RedirectResponse(f"/ratecards/{card.id}?msg=Rate card marked {'VERIFIED' if action == 'verify' else 'PROVISIONAL'}", status_code=303)


def _schema_hints() -> dict[str, str]:
    return {pm.value: json.dumps(CONFIG_SCHEMAS[pm].model_json_schema().get("$defs", {}), indent=1)[:1] and _example(pm.value) for pm in PriceModel}


def _example(pm: str) -> str:
    ex = {
        "base_add": {"zones": {"LOCAL": {"base_charge": 31, "base_weight_kg": 0.5, "additional_rate": 27, "step_kg": 0.5}, "DEFAULT": {"base_charge": 35, "base_weight_kg": 0.5, "additional_rate": 30}}},
        "weight_slabs": {"zones": {"DEFAULT": {"slabs": [{"up_to": 0.5, "charge": 25}, {"up_to": 1, "charge": 44}, {"up_to": 2, "charge": 56}], "per_kg_after": 20}}},
        "per_500g": {"zones": {"DEFAULT": {"rate_per_500g": 27, "first_500g_rate": 30}}},
        "surface_min3": {"zones": {"DEFAULT": {"min_charge": 46, "min_weight_kg": 3, "per_kg_after": 14, "first_slab_kg": 0.5, "first_slab_charge": 25}}},
        "per_kg_tiers": {"zones": {"DEFAULT": {"tiers": [{"up_to_kg": 5, "rate_per_kg": 24}, {"up_to_kg": 10, "rate_per_kg": 20}, {"up_to_kg": None, "rate_per_kg": 17}]}}},
    }
    return json.dumps(ex[pm], indent=1)


# ------------------------------------------------------------------ couriers


@router.get("/couriers", response_class=HTMLResponse)
def couriers(request: Request, db: DB, user: CurrentUser):
    cs = db.scalars(select(Courier).options(selectinload(Courier.rate_cards), selectinload(Courier.email_config)).order_by(Courier.name)).all()
    return templates.TemplateResponse(request, "couriers.html", {"user": user, "title": "Couriers", "active": "/couriers", "couriers": cs})


@router.get("/couriers/new", response_class=HTMLResponse)
def courier_new(request: Request, db: DB, user: CurrentUser):
    c = Courier(code="", name="", detection_signature={"required_headers": [], "any_headers": [], "filename_keywords": [], "text_keywords": [], "courier_column_values": []},
                column_mapping={"awb": [], "billed_weight": [], "zone_raw": [], "billed_amount": [], "pincode": []}, unit_config={"weight_unit": "auto", "compare_basis": "total", "zone_map": {}}, contacts={})
    return templates.TemplateResponse(request, "courier_edit.html", {"user": user, "title": "New courier", "active": "/couriers", "c": c})


@router.get("/couriers/{courier_id}", response_class=HTMLResponse)
def courier_edit(request: Request, db: DB, user: CurrentUser, courier_id: int):
    c = db.get(Courier, courier_id)
    if c is None:
        return RedirectResponse("/couriers?err=1&msg=Courier not found", status_code=303)
    return templates.TemplateResponse(request, "courier_edit.html", {"user": user, "title": f"Courier · {c.name}", "active": "/couriers", "c": c})


@router.post("/couriers/save")
def courier_save(request: Request, db: DB, user: CurrentUser, courier_id: int = Form(0), code: str = Form(...), name: str = Form(...), is_active: str = Form(""), notes: str = Form(""),
                 detection_signature: str = Form("{}"), column_mapping: str = Form("{}"), unit_config: str = Form("{}"), contacts: str = Form("{}")):
    c = db.get(Courier, courier_id) if courier_id else None
    try:
        sig, cmap, ucfg, cont = _json(detection_signature, "detection signature"), _json(column_mapping, "column mapping"), _json(unit_config, "unit config"), _json(contacts, "contacts")
        CourierUnitConfig.model_validate(ucfg)
        for k, v in cmap.items():
            if not isinstance(v, list) or not all(isinstance(x, str) for x in v):
                raise ValueError(f"column mapping: '{k}' must be a list of header synonyms")
        code_n = code.strip().upper().replace(" ", "_")
        if not code_n:
            raise ValueError("code is required")
    except Exception as e:
        back = f"/couriers/{c.id}" if c else "/couriers/new"
        return RedirectResponse(f"{back}?err=1&msg={e}", status_code=303)
    if c is None:
        if db.scalar(select(Courier).where(Courier.code == code_n)):
            return RedirectResponse(f"/couriers/new?err=1&msg=Code {code_n} already exists", status_code=303)
        c = Courier(code=code_n)
        db.add(c)
    before = {"signature": c.detection_signature, "mapping": c.column_mapping, "unit_config": c.unit_config}
    c.code, c.name, c.is_active, c.notes = code_n, name.strip() or code_n, is_active == "on", notes.strip() or None
    c.detection_signature, c.column_mapping, c.unit_config, c.contacts = sig, cmap, ucfg, cont
    db.flush()
    audit(db, "edit_courier", user=user, entity_type="courier", entity_id=c.id, detail={"before": before, "after": {"signature": sig, "mapping": cmap, "unit_config": ucfg}}, request=request)
    db.commit()
    return RedirectResponse(f"/couriers/{c.id}?msg=Saved", status_code=303)
