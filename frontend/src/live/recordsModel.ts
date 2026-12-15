/**
 * The app's own records, saved in the backend's database (backend/app/services/records.py):
 *   payment ← d.pays · payment_request ← d.reqs · weight_dispute ← d.wds · refund ← d.rfs
 *   invoice_state ← the payment side of each real invoice (paid, deductions, status, request, company, remarks, activity)
 *   setting ← couriers & accounts, companies, banks, TDS, reminder defaults, role permissions, courier mail IDs, mail templates
 * The CN register and the reminders are part of the dispute and refund records.
 *
 * Pure functions: toRecordMap (what the app holds now, as records), applyRecords (records into the app),
 * diffRecords (what to save). LiveRecords.tsx loads, saves and handles conflicts.
 */
import type { RecordChange, FinanceRecordRow, RecordKind } from '../api/client';
import type { AppData, Invoice } from '../types';

export type RecMap = Map<string, { kind: RecordKind; key: string; data: Record<string, unknown> }>;
export const recKey = (kind: string, key: string) => kind + '\u0000' + key;

/** The payment side of an invoice; the rest (amount, month, files…) comes from the backend extraction. */
export const INVOICE_STATE_FIELDS = ['paid', 'ded', 'st', 'req', 'rem', 'act', 'wdMail', 'payMail', 'verBy', 'extra', 'co', 'acct', 'notds'] as const;
type StateField = (typeof INVOICE_STATE_FIELDS)[number];

export const SETTING_KEYS = ['couriers', 'companies', 'banks', 'tds', 'remDef', 'perm', 'mailIds', 'mailOverrides', 'tpl', 'tplO'] as const;
type SettingKey = (typeof SETTING_KEYS)[number];

const clean = <T>(v: T): Record<string, unknown> => JSON.parse(JSON.stringify(v ?? null)) as Record<string, unknown>;

export function invoiceState(i: Invoice): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  INVOICE_STATE_FIELDS.forEach((k) => {
    if (i[k] !== undefined) o[k] = i[k];
  });
  return clean(o);
}

/**
 * Everything the app holds now, as records. pristine: the invoice state as the backend delivered it (before any
 * saved state was laid over it); an invoice whose state still equals it is not a record (nothing to save).
 */
export function toRecordMap(d: AppData, pristine: Map<string, string>, saved: RecMap): RecMap {
  const m: RecMap = new Map();
  const put = (kind: RecordKind, key: string, data: unknown) => m.set(recKey(kind, key), { kind, key, data: clean(data) });
  d.pays.forEach((p) => put('payment', p.id, p));
  d.reqs.forEach((r) => put('payment_request', r.id, r));
  d.wds.forEach((w) => put('weight_dispute', w.id, w));
  d.rfs.forEach((w) => put('refund', w.id, w));
  d.inv.forEach((i) => {
    const st = invoiceState(i);
    const s = JSON.stringify(st);
    if (saved.has(recKey('invoice_state', i.id)) || (pristine.has(i.id) && pristine.get(i.id) !== s)) put('invoice_state', i.id, st);
  });
  SETTING_KEYS.forEach((k) => put('setting', k, { value: d[k] }));
  return m;
}

/** Changes from `saved` (as last loaded or saved) to `now`. Invoice states and settings are never removed. */
export function diffRecords(saved: RecMap, versions: Map<string, number>, now: RecMap): RecordChange[] {
  const out: RecordChange[] = [];
  now.forEach((r, k) => {
    const old = saved.get(k);
    if (old && JSON.stringify(old.data) === JSON.stringify(r.data)) return;
    if (!old && r.kind === 'setting' && !versions.has(k) && settingIsDefault(r)) return;
    out.push({ kind: r.kind, key: r.key, base: versions.get(k) ?? 0, data: r.data });
  });
  saved.forEach((r, k) => {
    if (!now.has(k) && r.kind !== 'invoice_state' && r.kind !== 'setting') out.push({ kind: r.kind, key: r.key, base: versions.get(k) ?? 0, data: null });
  });
  return out;
}

/** Settings not saved yet are only sent once someone changes them (the built-in values are not records). */
let defaults: Map<string, string> = new Map();
export function rememberDefaultSettings(d: AppData) {
  defaults = new Map(SETTING_KEYS.map((k) => [recKey('setting', k), JSON.stringify(clean({ value: d[k] }))]));
}
const settingIsDefault = (r: { kind: string; key: string; data: unknown }) => defaults.get(recKey(r.kind, r.key)) === JSON.stringify(r.data);

/** Lay saved invoice states over the invoices just loaded from the backend (recipe helper). */
export function applyInvoiceStates(d: AppData, rows: Iterable<{ kind: string; key: string; data: Record<string, unknown> }>) {
  const byId = new Map<string, Record<string, unknown>>();
  for (const r of rows) if (r.kind === 'invoice_state') byId.set(r.key, r.data);
  d.inv.forEach((i) => {
    const s = byId.get(i.id);
    if (!s) return;
    INVOICE_STATE_FIELDS.forEach((k: StateField) => {
      if (k in s) (i as unknown as Record<string, unknown>)[k] = s[k];
    });
  });
}

/** Put loaded records into the app (recipe). Lists missing from the backend stay as they are only for settings. */
export function applyRecords(d: AppData, rows: FinanceRecordRow[]) {
  // The backend lists records oldest first; the app shows the newest first (it adds them with unshift).
  const of = (kind: RecordKind) => rows.filter((r) => r.kind === kind && !r.deleted).map((r) => r.data).reverse();
  d.pays = of('payment') as unknown as AppData['pays'];
  d.reqs = of('payment_request') as unknown as AppData['reqs'];
  d.wds = of('weight_dispute') as unknown as AppData['wds'];
  d.rfs = of('refund') as unknown as AppData['rfs'];
  rows.filter((r) => r.kind === 'setting' && !r.deleted).forEach((r) => {
    const k = r.key as SettingKey;
    if ((SETTING_KEYS as readonly string[]).includes(k) && r.data && 'value' in r.data) (d as unknown as Record<string, unknown>)[k] = r.data.value;
  });
  applyInvoiceStates(d, rows);
}

/** The saved map and versions after a load or a save. */
export function rememberSaved(rows: FinanceRecordRow[], saved: RecMap, versions: Map<string, number>, replace: boolean) {
  if (replace) {
    saved.clear();
    versions.clear();
  }
  rows.forEach((r) => {
    const k = recKey(r.kind, r.key);
    versions.set(k, r.version);
    if (r.deleted) saved.delete(k);
    else saved.set(k, { kind: r.kind, key: r.key, data: clean(r.data) });
  });
}
