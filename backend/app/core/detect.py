"""Courier detection for a sheet of invoice rows.

Signals, strongest first:
  1. Header signature: ALL `required_headers` present (tolerant match) -> strong match; `any_headers` add confidence.
  2. Preamble / sheet text keywords (`text_keywords`, e.g. "shree maruti", "invoice annexure").
  3. File name keywords.
  4. An explicit courier column whose values match `courier_column_values` (row-level; used for mixed sheets).

Profiles are plain dataclasses built from `Courier` rows so this module has no DB dependency and is unit-testable.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Iterable

import pandas as pd

from app.services.excel import normalise_header

STRONG = 10.0  # score when all required headers are present
ACCEPT_WEAK = 4.0  # minimum score to accept a courier without a full required-header match


@dataclass
class CourierProfile:
    code: str
    name: str
    signature: dict[str, Any] = field(default_factory=dict)
    column_mapping: dict[str, list[str]] = field(default_factory=dict)
    unit_config: dict[str, Any] = field(default_factory=dict)

    @classmethod
    def from_model(cls, courier: Any) -> "CourierProfile":
        return cls(code=courier.code, name=courier.name, signature=dict(courier.detection_signature or {}), column_mapping={k: list(v) for k, v in (courier.column_mapping or {}).items()}, unit_config=dict(courier.unit_config or {}))

    def header_vocabulary(self) -> set[str]:
        vocab = set()
        for syns in self.column_mapping.values():
            vocab.update(normalise_header(s) for s in syns)
        vocab.update(normalise_header(s) for s in self.signature.get("required_headers", []))
        vocab.update(normalise_header(s) for s in self.signature.get("any_headers", []))
        return {v for v in vocab if v}


@dataclass
class DetectResult:
    code: str
    score: float
    reasons: list[str] = field(default_factory=list)
    strong: bool = False


def header_present(headers: Iterable[str], synonym: str) -> str | None:
    """Return the matching normalised header for a synonym, exact first then tolerant."""
    syn = normalise_header(synonym)
    hs = list(headers)
    if syn in hs:
        return syn
    for h in hs:
        if _tolerant(h, syn):
            return h
    return None


def _tolerant(header: str, synonym: str) -> bool:
    if header == synonym:
        return True
    if len(synonym) >= 4 and (f" {synonym} " in f" {header} "):
        return True
    return len(synonym) >= 6 and synonym in header


def score_profile(profile: CourierProfile, headers: list[str], file_name: str = "", preamble_text: str = "") -> DetectResult:
    sig = profile.signature or {}
    reasons: list[str] = []
    score = 0.0
    required = sig.get("required_headers", [])
    hits = [h for h in required if header_present(headers, h)]
    strong = bool(required) and len(hits) == len(required)
    if strong:
        score += STRONG
        reasons.append(f"all required headers present: {required}")
    elif hits:
        score += 1.5 * len(hits)
        reasons.append(f"partial required headers: {hits}")
    any_hits = [h for h in sig.get("any_headers", []) if header_present(headers, h)]
    if any_hits:
        score += 1.0 * len(any_hits)
        reasons.append(f"optional headers: {any_hits}")
    fname = file_name.lower()
    fk = [k for k in sig.get("filename_keywords", []) if k.lower() in fname]
    if fk:
        score += 2.0
        reasons.append(f"file name mentions {fk}")
    tk = [k for k in sig.get("text_keywords", []) if k.lower() in preamble_text.lower()]
    if tk:
        score += 3.0
        reasons.append(f"sheet text mentions {tk}")
    return DetectResult(code=profile.code, score=score, reasons=reasons, strong=strong)


def detect_sheet_courier(profiles: list[CourierProfile], headers: list[str], file_name: str = "", preamble_text: str = "") -> DetectResult | None:
    """Best profile for a whole sheet, or None if nothing is convincing."""
    results = sorted((score_profile(p, headers, file_name, preamble_text) for p in profiles), key=lambda r: (r.strong, r.score), reverse=True)
    if not results:
        return None
    best = results[0]
    if best.strong:
        # If two profiles are both strong, prefer the one with more evidence; flag ties in reasons.
        if len(results) > 1 and results[1].strong and results[1].score == best.score:
            best.reasons.append(f"tie with {results[1].code}; chose {best.code}")
        return best
    if best.score >= ACCEPT_WEAK:
        best.reasons.append("accepted on weak evidence (no full header signature)")
        return best
    return None


def find_courier_column(headers: list[str], profiles: list[CourierProfile]) -> str | None:
    """Header that holds an explicit courier name, if any ('courier', 'carrier', 'partner')."""
    synonyms: set[str] = set()
    for p in profiles:
        synonyms.update(normalise_header(s) for s in p.column_mapping.get("courier", []))
    synonyms.update({"courier", "courier name", "carrier", "partner", "lsp", "courier partner", "shipping partner"})
    for h in headers:
        if h in synonyms:
            return h
    return None


def detect_row_courier(value: Any, profiles: list[CourierProfile]) -> str | None:
    """Match a cell from an explicit courier column to a profile via `courier_column_values` (or code/name)."""
    if value is None:
        return None
    v = str(value).strip().lower()
    if not v or v == "nan":
        return None
    for p in profiles:
        candidates = [p.code.lower(), p.name.lower(), *[c.lower() for c in p.signature.get("courier_column_values", [])]]
        for c in candidates:
            if c and (v == c or v.startswith(c + " ") or c in v.split()):
                return p.code
    return None


def with_generic_fallback(profile: CourierProfile, generic: dict[str, list[str]]) -> CourierProfile:
    """Copy of the profile whose column mapping also accepts generic header names (courier's own synonyms first).
    Used for rows split out of a mixed sheet, whose headers are generic rather than the courier's own invoice format."""
    mapping = {k: list(v) for k, v in profile.column_mapping.items()}
    for fld, syns in generic.items():
        mapping[fld] = list(dict.fromkeys([*mapping.get(fld, []), *syns]))
    return CourierProfile(code=profile.code, name=profile.name, signature=profile.signature, column_mapping=mapping, unit_config=profile.unit_config)


def summarise_detection(codes: Iterable[str | None]) -> dict[str, int]:
    """{'DELHIVERY': 120, 'UNKNOWN': 3} for the upload log."""
    c = Counter((code or "UNKNOWN") for code in codes)
    return dict(sorted(c.items(), key=lambda kv: -kv[1]))
