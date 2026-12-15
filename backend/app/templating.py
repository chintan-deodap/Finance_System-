from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path
from typing import Any

from fastapi.templating import Jinja2Templates
from markupsafe import Markup, escape

from app.config import get_settings

TEMPLATES_DIR = Path(__file__).parent / "templates"
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))
_settings = get_settings()
templates.env.globals["app_name"] = _settings.app_name
templates.env.globals["email_sending_enabled"] = _settings.email_sending_enabled


def inr(value: Any, decimals: int = 2) -> str:
    """Indian grouping: ₹12,34,567.89"""
    try:
        v = float(value or 0)
    except (TypeError, ValueError):
        return str(value)
    neg = v < 0
    v = abs(v)
    s = f"{v:,.{decimals}f}"
    whole, _, frac = s.partition(".")
    digits = whole.replace(",", "")
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        whole = ",".join(parts + [tail])
    out = f"₹{whole}" + (f".{frac}" if decimals else "")
    return f"-{out}" if neg else out


def num(value: Any, decimals: int = 3) -> str:
    if value is None or value == "":
        return "–"
    try:
        v = float(value)
    except (TypeError, ValueError):
        return str(value)
    s = f"{v:.{decimals}f}".rstrip("0").rstrip(".") if decimals else f"{v:,.0f}"
    return s or "0"


def pct(value: Any) -> str:
    try:
        return f"{float(value or 0):.2f}%"
    except (TypeError, ValueError):
        return str(value)


def dt(value: Any, fmt: str = "%d %b %Y %H:%M") -> str:
    if not value:
        return "–"
    if isinstance(value, (datetime, date)):
        return value.strftime(fmt if isinstance(value, datetime) else "%d %b %Y")
    return str(value)


def pretty_json(value: Any) -> str:
    try:
        return json.dumps(value, indent=2, ensure_ascii=False, default=str)
    except Exception:
        return str(value)


SEVERITY_CLASS = {"red": "bg-red-100 text-red-800", "orange": "bg-orange-100 text-orange-800", "green": "bg-green-100 text-green-800"}
STATUS_CLASS = {
    "raised": "bg-amber-100 text-amber-800", "accepted": "bg-blue-100 text-blue-800", "rejected": "bg-slate-200 text-slate-700", "credited": "bg-green-100 text-green-800",
    "draft": "bg-slate-200 text-slate-700", "ready_to_dispute": "bg-blue-100 text-blue-800", "disputed": "bg-indigo-100 text-indigo-800", "closed": "bg-green-100 text-green-800",
    "pending": "bg-slate-200 text-slate-700", "parsing": "bg-amber-100 text-amber-800", "reconciling": "bg-amber-100 text-amber-800", "done": "bg-green-100 text-green-800", "failed": "bg-red-100 text-red-800",
    "sent": "bg-green-100 text-green-800", "dry_run": "bg-slate-200 text-slate-700", "skipped": "bg-amber-100 text-amber-800", "partial": "bg-amber-100 text-amber-800", "paid": "bg-green-100 text-green-800",
}
FLAG_CLASS = {
    "PROVISIONAL_RATE": "bg-orange-100 text-orange-900 border border-orange-300", "SYNTHETIC_BOOKING": "bg-fuchsia-100 text-fuchsia-900 border border-fuchsia-300",
    "MANUAL_REVIEW": "bg-yellow-100 text-yellow-900 border border-yellow-400", "SHIPMENT_NOT_FOUND": "bg-slate-200 text-slate-800", "DUPLICATE_AWB": "bg-red-100 text-red-800",
    "DUPLICATE_DISPUTE": "bg-red-100 text-red-800", "REDISPUTE": "bg-blue-100 text-blue-800", "CREDIT_LINE": "bg-slate-200 text-slate-800", "ZONE_MISMATCH": "bg-amber-100 text-amber-900",
}


def badge(text: Any, kind: str = "") -> Markup:
    key = str(text)
    cls = SEVERITY_CLASS.get(key) or STATUS_CLASS.get(key) or FLAG_CLASS.get(key) or kind or "bg-slate-100 text-slate-700"
    label = escape(key.replace("_", " "))
    return Markup(f'<span class="inline-block px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap {cls}">{label}</span>')


def flags_html(flags: list[str] | None) -> Markup:
    return Markup(" ".join(str(badge(f)) for f in (flags or [])))


templates.env.filters.update({"inr": inr, "num": num, "pct": pct, "dt": dt, "json": pretty_json, "badge": badge, "flags": flags_html})


def when(value: Any) -> str:
    """ISO timestamp string (as stored in extraction summaries) -> '08 Dec 2026, 10:29'."""
    if not value:
        return "–"
    try:
        return datetime.fromisoformat(str(value)).strftime("%d %b %Y, %H:%M")
    except ValueError:
        return str(value)


def qs(params: dict[str, Any], **overrides: Any) -> str:
    """Query string from the current table state, with overrides; empty values dropped."""
    from urllib.parse import urlencode

    merged = {**params, **overrides}
    return urlencode({k: v for k, v in merged.items() if v not in (None, "")})


templates.env.filters["when"] = when
templates.env.globals["qs"] = qs
