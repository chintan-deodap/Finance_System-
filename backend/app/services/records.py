"""Saving the React app's finance records (payments, payment requests, manual weight disputes, refund claims,
invoice payment state and the settings lists) in the finance_records table.

The app keeps its own calculations (Make Payment, dispute forms, settings pages); this module is the backend
side of every save:
  * who may save what: viewers nothing (app/main.py), finance and admin the business records, only admin the
    settings lists and the role permissions; recording a payment needs "Make payment" and finalising a dispute
    or recording its credit note needs "Change status" in the role permissions (Settings > Roles);
  * checks on each record: amounts are numbers and not negative, statuses are known and only move forward one
    step at a time, a payment with money needs a UTR, a credit note needs its PDF, a payment is never changed
    afterwards, files named in a record must have been uploaded;
  * versions: a save names the version it started from; if someone else saved in between, nothing is saved
    and the caller gets the current records back (HTTP 409);
  * nothing is ever deleted (removing sets `deleted`), every change goes to the audit log.
Nothing here sends email, approves, settles or claims anything by itself: every change is a person's save.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Attachment, FinanceRecord, User
from app.services.audit import audit
from app.services.users import app_role_of

# ---------- what may be saved ----------

BUSINESS = {"payment", "payment_request", "invoice_state", "weight_dispute", "refund"}
SETTINGS = {"couriers", "companies", "banks", "tds", "remDef", "perm", "mailIds", "mailOverrides", "tpl", "tplO"}
# Courier Mail IDs and Mail Templates: Admin or Finance (the pages are Super Admin + Finance Manager); the rest admin only.
MAIL_SETTINGS = {"mailIds", "mailOverrides", "tpl", "tplO"}
KINDS = BUSINESS | {"setting"}
MAX_CHANGES = 500
MAX_RECORD_BYTES = 2_000_000

DISPUTE_STATUSES = ["New", "Dispute Raised", "Dispute Final", "CN Received"]
REFUND_TYPES = {"Lost", "Damage", "RTO Shipping Charge"}
INVOICE_STATUSES = {"New", "Payment Done"}
REQUEST_STATUSES = {"Pending", "Paid"}
PAYMENT_MUTABLE = {"mail", "mailInt"}  # a recorded payment changes only by its mail state

# The role permission matrix, as frontend/src/store/permissions.ts defaultPermMatrix(); Settings > Roles saves
# its own copy as the setting "perm", which then wins.
PERMS = ["View", "Upload-Edit", "Change status", "Make payment", "Send mail", "Delete", "Export"]


def _row(on: list[str]) -> dict[str, bool]:
    return {p: p in on for p in PERMS}


DEFAULT_MATRIX: dict[str, dict[str, dict[str, bool]]] = {
    "Super Admin": {"Invoices": _row(PERMS), "Payments": _row(PERMS), "Weight disputes": _row(PERMS)},
    "Finance Manager": {"Invoices": _row(["View", "Upload-Edit", "Export"]), "Payments": _row(["View", "Make payment", "Send mail", "Export"]),
                        "Weight disputes": _row(["View", "Export"])},
    "Logistics Accounts Executive": {"Invoices": _row(["View", "Upload-Edit", "Export"]), "Payments": _row(["View"]),
                                     "Weight disputes": _row(["View", "Upload-Edit", "Change status", "Send mail", "Export"])},
    "Logistics Manager": {"Invoices": _row(["View"]), "Payments": _row(["View"]), "Weight disputes": _row(["View", "Change status", "Export"])},
    "Viewer / Management": {"Invoices": _row(["View", "Export"]), "Payments": _row(["View"]), "Weight disputes": _row(["View"])},
}


class RecordError(Exception):
    def __init__(self, message: str, status: int = 400, conflicts: list[dict[str, Any]] | None = None):
        super().__init__(message)
        self.status = status
        self.conflicts = conflicts or []


@dataclass
class Change:
    kind: str
    key: str
    base: int  # version the change started from; 0 = a new record
    data: dict[str, Any] | None  # None = remove
    sub: str = ""  # for kind "setting": which list (couriers, companies, ...)
    errors: list[str] = field(default_factory=list)


def record_row(r: FinanceRecord) -> dict[str, Any]:
    return {"kind": r.kind, "key": r.key, "version": r.version, "data": r.data, "deleted": r.deleted,
            "updated_by": r.updated_by, "updated_at": r.updated_at.isoformat() if r.updated_at else None}


def list_records(db: Session) -> list[dict[str, Any]]:
    return [record_row(r) for r in db.scalars(select(FinanceRecord).where(FinanceRecord.deleted.is_(False)).order_by(FinanceRecord.id))]


def matrix(db: Session) -> dict[str, Any]:
    r = db.scalar(select(FinanceRecord).where(FinanceRecord.kind == "setting", FinanceRecord.key == "perm", FinanceRecord.deleted.is_(False)))
    m = (r.data or {}).get("value") if r else None
    return m if isinstance(m, dict) and m else DEFAULT_MATRIX


def allowed(db: Session, user: User | None, module: str, perm: str) -> bool:
    """None = this PC without sign-in (only when LOCAL_NO_SIGNIN is on): treated as finance with the default matrix."""
    if user is not None and user.role == "admin":
        return True
    role = app_role_of(user) if user is not None else "Finance Manager"
    row = (matrix(db).get(role) or DEFAULT_MATRIX.get(role) or {}).get(module) or {}
    return bool(row.get(perm))


# ---------- field checks ----------

def _num(v: Any, name: str, errs: list[str], *, allow_none: bool = False) -> float:
    if v is None and allow_none:
        return 0.0
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        errs.append(f"{name} must be a number")
        return 0.0
    if v < 0:
        errs.append(f"{name} cannot be negative")
    return float(v)


def _text(v: Any, name: str, errs: list[str], *, required: bool = True, max_len: int = 200) -> str:
    if v is None or v == "":
        if required:
            errs.append(f"{name} is required")
        return ""
    if not isinstance(v, str):
        errs.append(f"{name} must be text")
        return ""
    if len(v) > max_len:
        errs.append(f"{name} is too long")
    return v


def _files(d: dict[str, Any]) -> list[str]:
    """Upload ids named in the record's `files` (single file refs or lists of them)."""
    out: list[str] = []
    for v in (d.get("files") or {}).values() if isinstance(d.get("files"), dict) else []:
        for ref in v if isinstance(v, list) else [v]:
            if isinstance(ref, dict) and isinstance(ref.get("uid"), str):
                out.append(ref["uid"])
    return out


def _check_dispute(c: Change, before: dict[str, Any] | None, db: Session, user: User | None, real_files: bool) -> None:
    d, e = c.data or {}, c.errors
    if d.get("id") != c.key:
        e.append("id does not match the record key")
    if d.get("mod") != ("rf" if c.kind == "refund" else "wd"):
        e.append("mod does not match the kind")
    if c.kind == "refund" and d.get("rtype") not in REFUND_TYPES:
        e.append("refund type must be Lost, Damage or RTO Shipping Charge")
    for k in ("cr", "co", "m"):
        _text(d.get(k), k, e, max_len=40)
    st = d.get("st")
    if st not in DISPUTE_STATUSES:
        e.append("status must be one of " + ", ".join(DISPUTE_STATUSES))
        return
    amt = _num(d.get("amt"), "amount", e)
    _num(d.get("awb"), "AWB count", e)
    acc = _num(d.get("acc"), "accepted amount", e, allow_none=True)
    rej = _num(d.get("rej"), "rejected amount", e, allow_none=True)
    if st in ("Dispute Final", "CN Received"):
        if d.get("acc") is None:
            e.append("the accepted amount is required once the courier has answered")
        if acc + rej > amt + 0.01:
            e.append("accepted + rejected cannot be more than the disputed amount")
    cn = d.get("cn")
    if st == "CN Received":
        if not isinstance(cn, dict) or not str(cn.get("no") or "").strip():
            e.append("the credit note number is required")
        else:
            if _num(cn.get("amt"), "credit note amount", e) <= 0:
                e.append("the credit note amount must be more than 0")
            if real_files and not (d.get("files") or {}).get("cnPdf"):
                e.append("the credit note PDF must be attached")
    old = (before or {}).get("st")
    if old in DISPUTE_STATUSES:
        i, j = DISPUTE_STATUSES.index(old), DISPUTE_STATUSES.index(st)
        if j < i:
            e.append(f"status cannot go back from {old} to {st}")
        elif j > i + 1:
            e.append(f"status must move one step at a time ({old} → {DISPUTE_STATUSES[i + 1]})")
        if j > i and st in ("Dispute Final", "CN Received") and not allowed(db, user, "Weight disputes", "Change status"):
            e.append("your role may not change the dispute status to " + st + " (Settings > Roles: Change status)")
    elif before is None:
        if st != "New":
            e.append("a new dispute starts as New")
        if not allowed(db, user, "Weight disputes", "Upload-Edit"):
            e.append("your role may not create disputes or refund claims (Settings > Roles: Upload-Edit)")
        if real_files and not (d.get("files") or {}).get("file"):
            e.append("the dispute Excel file must be attached")
        clash = _awbs_already_claimed(db, c.kind, c.key, d)
        if clash:
            other, awbs = clash
            what = "refund claim" if c.kind == "refund" else "weight dispute"
            e.append(f"{len(awbs)} AWB{'s are' if len(awbs) > 1 else ' is'} already in {what} {other} (for example {awbs[0]}): "
                     f"take {'them' if len(awbs) > 1 else 'it'} out of the file, or add to {other} instead")


def _norm_awbs(values: Any) -> set[str]:
    return {str(a).strip().upper() for a in (values or []) if str(a).strip()} if isinstance(values, list) else set()


def _awbs_already_claimed(db: Session, kind: str, key: str, d: dict[str, Any]) -> tuple[str, list[str]] | None:
    """A new dispute / refund claim may not repeat AWBs of another one of the same kind and courier (it would claim the
    same money twice). A weight dispute and a refund claim on one AWB are different claims and stay allowed."""
    awbs = _norm_awbs(d.get("awbs"))
    if not awbs:
        return None
    others = db.scalars(select(FinanceRecord).where(FinanceRecord.kind == kind, FinanceRecord.deleted.is_(False),
                                                    FinanceRecord.key != key, FinanceRecord.courier == d.get("cr")).order_by(FinanceRecord.id))
    for o in others:
        same = awbs & _norm_awbs((o.data or {}).get("awbs"))
        if same:
            return o.key, sorted(same)
    return None


def _check_payment(c: Change, before: dict[str, Any] | None, db: Session, user: User | None) -> None:
    d, e = c.data or {}, c.errors
    if before is not None:
        changed = {k for k in set(d) | set(before) if d.get(k) != before.get(k)}
        if changed - PAYMENT_MUTABLE:
            e.append("a recorded payment cannot be changed (" + ", ".join(sorted(changed - PAYMENT_MUTABLE)) + ")")
        return
    if d.get("id") != c.key:
        e.append("id does not match the record key")
    if not allowed(db, user, "Payments", "Make payment"):
        e.append("your role may not record payments (Settings > Roles: Make payment)")
    for k in ("cr", "co", "d"):
        _text(d.get(k), k, e, max_len=40)
    paid = _num(d.get("paid"), "paid amount", e)
    for k in ("gross", "wd", "extra", "tds", "other"):
        _num(d.get(k), k, e)
    if paid > 0 and str(d.get("utr") or "").strip() in ("", "–"):
        e.append("the UTR / reference number is required for a payment")
    if not isinstance(d.get("inv"), list) or not isinstance(d.get("alloc"), dict):
        e.append("the invoices and the amounts per invoice are required")
    elif not d["inv"] and not any(str(k).startswith("REJ:") for k in d["alloc"]):
        e.append("a payment needs at least one invoice")


def _check_invoice_state(c: Change) -> None:
    d, e = c.data or {}, c.errors
    for k in ("paid", "ded"):
        _num(d.get(k, 0), k, e)
    if d.get("st", "New") not in INVOICE_STATUSES:
        e.append("invoice status must be New or Payment Done")
    for k in ("rem", "act"):
        if not isinstance(d.get(k, []), list):
            e.append(f"{k} must be a list")


def _check_request(c: Change, before: dict[str, Any] | None = None) -> None:
    d, e = c.data or {}, c.errors
    if before is None and not str(d.get("co") or "").strip():
        e.append("set the invoice's company before requesting payment")  # new requests only: older ones can still be paid
    if d.get("id") != c.key:
        e.append("id does not match the record key")
    if d.get("st") not in REQUEST_STATUSES:
        e.append("request status must be Pending or Paid")
    if not isinstance(d.get("inv"), list) or not d.get("inv"):
        e.append("a payment request needs at least one invoice")


def _check_setting(c: Change, user: User | None) -> None:
    e = c.errors
    if c.key in MAIL_SETTINGS:
        if user is None or user.role not in ("admin", "finance"):
            e.append("only an Admin or Finance account can change mail settings")
    elif user is None or user.role != "admin":
        e.append("only an admin can change settings")
    if c.key not in SETTINGS:
        e.append("unknown setting " + c.key)
    v = (c.data or {}).get("value")
    if c.key in ("couriers", "tds", "remDef", "perm", "mailIds", "mailOverrides", "tpl", "tplO") and not isinstance(v, dict):
        e.append(f"{c.key} must be an object")
    if c.key in ("companies", "banks") and not isinstance(v, list):
        e.append(f"{c.key} must be a list")
    if c.key == "companies" and isinstance(v, list):
        codes = [str((x or {}).get("code") or "").strip() for x in v]
        if any(not x for x in codes) or len(set(codes)) != len(codes):
            e.append("every company needs a unique code")
    if c.key == "tds" and isinstance(v, dict):
        for k, x in v.items():
            if not isinstance(x, (int, float)) or isinstance(x, bool) or not 0 <= x <= 30:
                e.append(f"TDS for {k} must be between 0 and 30 %")
    if c.key in ("mailIds", "mailOverrides") and isinstance(v, dict):
        from app.services.email import is_placeholder_email, valid_emails

        found: list[str] = []
        for cr, x in v.items():
            if c.key == "mailIds":
                for tab in ("pay", "wd", "rf"):
                    for f in ("primary", "add", "cc", "internal"):
                        lst = ((x or {}).get(tab) or {}).get(f) or []
                        if not isinstance(lst, list):
                            e.append(f"{cr} {tab} {f} must be a list")
                        else:
                            found += [str(a) for a in lst]
            else:
                if not isinstance(x, list):
                    e.append(f"{cr} overrides must be a list")
                else:
                    found += [str((o or {}).get("email") or "") for o in x]
        bad = [a for a in found if a not in valid_emails([a])]
        fake = [a for a in found if a in valid_emails([a]) and is_placeholder_email(a)]
        if bad:
            e.append("not a valid email address: " + ", ".join(sorted(set(bad))[:5]))
        if fake:
            e.append("placeholder address not allowed (use the real address): " + ", ".join(sorted(set(fake))[:5]))
    if c.key in ("tpl", "tplO") and isinstance(v, dict):
        def tpl_ok(t: Any) -> bool:
            return isinstance(t, dict) and all(isinstance(t.get(k, ""), str) and len(t.get(k, "")) <= 20000 for k in ("subj", "body", "att", "n"))
        items = list(v.values()) if c.key == "tpl" else [t for x in v.values() if isinstance(x, dict) for t in x.values()]
        if not all(tpl_ok(t) for t in items) or (c.key == "tplO" and not all(isinstance(x, dict) for x in v.values())):
            e.append("a template needs a subject and a body (text)")
    if c.key == "perm" and isinstance(v, dict):
        sa = v.get("Super Admin") or {}
        if any(not all(bool(x) for x in (sa.get(m) or {}).values()) for m in ("Invoices", "Payments", "Weight disputes")):
            e.append("Super Admin always keeps every permission")


def _extract(kind: str, key: str, d: dict[str, Any]) -> dict[str, Any]:
    """The searchable columns copied out of a record."""
    if kind in ("weight_dispute", "refund"):
        return {"courier": d.get("cr"), "company": d.get("co"), "status": d.get("st"), "month": d.get("m"), "amount": d.get("amt")}
    if kind == "payment":
        return {"courier": d.get("cr"), "company": d.get("co"), "status": "Partly paid" if d.get("part") else "Paid", "month": None, "amount": d.get("paid")}
    if kind == "payment_request":
        return {"courier": d.get("cr"), "company": d.get("co"), "status": d.get("st"), "month": None, "amount": None}
    if kind == "invoice_state":
        return {"courier": None, "company": None, "status": d.get("st"), "month": None, "amount": d.get("paid")}
    return {"courier": None, "company": None, "status": None, "month": None, "amount": None}


def _summary(kind: str, before: dict[str, Any] | None, after: dict[str, Any] | None) -> dict[str, Any]:
    """What the audit log keeps about a change: the fields that changed and the key figures, never whole records."""
    b, a = before or {}, after or {}
    changed = sorted(k for k in set(a) | set(b) if a.get(k) != b.get(k))[:30]
    out: dict[str, Any] = {"changed": changed}
    for k in ("st", "amt", "acc", "rej", "paid", "utr", "cr", "co", "m"):
        if k in a or k in b:
            if b.get(k) != a.get(k) and before is not None:
                out[k] = {"from": b.get(k), "to": a.get(k)}
            elif k in a:
                out[k] = a.get(k)
    if kind == "invoice_state":
        out.pop("utr", None)
    return out


# ---------- saving ----------

def save_changes(db: Session, user: User | None, raw: list[dict[str, Any]], request=None, real_files: bool = True) -> list[dict[str, Any]]:
    """Check every change first; save all of them or none. Returns the saved records."""
    import json

    if not isinstance(raw, list) or not raw:
        raise RecordError("Nothing to save")
    if len(raw) > MAX_CHANGES:
        raise RecordError(f"At most {MAX_CHANGES} changes at a time")
    changes: list[Change] = []
    for x in raw:
        if not isinstance(x, dict):
            raise RecordError("Each change must be an object")
        kind, key = str(x.get("kind") or ""), str(x.get("key") or "").strip()
        if kind not in KINDS or not key or len(key) > 160:
            raise RecordError(f"Unknown record kind or key: {kind} {key[:40]}")
        data = x.get("data")
        if data is not None and not isinstance(data, dict):
            raise RecordError("data must be an object")
        if data is not None and len(json.dumps(data, default=str)) > MAX_RECORD_BYTES:
            raise RecordError(f"{kind} {key} is too large")
        base = x.get("base")
        if not isinstance(base, int) or base < 0:
            raise RecordError("base must be the version the change started from (0 for a new record)")
        changes.append(Change(kind, key, base, data))
    if len({(c.kind, c.key) for c in changes}) != len(changes):
        raise RecordError("The same record appears twice in one save")

    existing = {(r.kind, r.key): r for r in db.scalars(select(FinanceRecord).where(FinanceRecord.kind.in_({c.kind for c in changes}),
                                                                                    FinanceRecord.key.in_({c.key for c in changes})))}
    conflicts = []
    for c in changes:
        r = existing.get((c.kind, c.key))
        current = 0 if r is None or r.deleted else r.version
        if r is not None and r.deleted and c.base == 0:
            current = 0
        if c.base != current:
            conflicts.append({"kind": c.kind, "key": c.key, "version": current, "data": None if r is None or r.deleted else r.data})
    if conflicts:
        raise RecordError("Someone else saved these records in the meantime. The page has been reloaded with their changes; please check and try again.",
                          409, conflicts)

    uploads = {u.uid for u in db.scalars(select(Attachment).where(Attachment.uid.in_({uid for c in changes if c.data for uid in _files(c.data)})))}
    for c in changes:
        r = existing.get((c.kind, c.key))
        before = None if r is None or r.deleted else r.data
        if c.data is None:
            if before is None:
                c.errors.append("nothing to remove")
            elif c.kind == "payment" and (user is None or user.role != "admin"):
                c.errors.append("only an admin can remove a recorded payment")
            elif c.kind == "setting" and (user is None or user.role != "admin"):
                c.errors.append("only an admin can change settings")
            continue
        if c.kind in ("weight_dispute", "refund"):
            _check_dispute(c, before, db, user, real_files)
        elif c.kind == "payment":
            _check_payment(c, before, db, user)
        elif c.kind == "invoice_state":
            _check_invoice_state(c)
        elif c.kind == "payment_request":
            _check_request(c, before)
        elif c.kind == "setting":
            _check_setting(c, user)
        missing = [u for u in _files(c.data) if u not in uploads]
        if missing:
            c.errors.append("an attached file was not uploaded (" + ", ".join(missing[:3]) + ")")
    bad = [f"{c.kind} {c.key}: {'; '.join(c.errors)}" for c in changes if c.errors]
    if bad:
        raise RecordError("Not saved. " + " | ".join(bad[:5]), 422 if all("may not" not in b and "only an admin" not in b for b in bad) else 403)

    who = (user.email if user else "local user")
    saved: list[FinanceRecord] = []
    for c in changes:
        r = existing.get((c.kind, c.key))
        before = None if r is None or r.deleted else r.data
        if c.data is None:
            r.deleted, r.version, r.updated_by = True, r.version + 1, who
            action = "record_remove"
        else:
            cols = _extract(c.kind, c.key, c.data)
            if r is None:
                r = FinanceRecord(kind=c.kind, key=c.key, data=c.data, version=1, deleted=False, created_by=who, updated_by=who, **cols)
                db.add(r)
                action = "record_create"
            else:
                was_deleted = r.deleted
                r.data, r.deleted, r.updated_by = c.data, False, who
                r.version = 1 if was_deleted else r.version + 1
                for k, v in cols.items():
                    setattr(r, k, v)
                action = "record_create" if was_deleted else "record_update"
            for uid in _files(c.data):
                db.execute(Attachment.__table__.update().where(Attachment.uid == uid, Attachment.ref.is_(None)).values(ref=f"{c.kind}:{c.key}"))
        detail = _summary(c.kind, before, c.data)
        if user is None:
            detail["by"] = "local user"
        audit(db, action, user=user, entity_type=c.kind, entity_id=c.key, detail=detail, request=request)
        saved.append(r)
    db.flush()
    return [record_row(r) for r in saved]
