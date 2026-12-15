/** Pure helpers for the live (backend) pages: code mapping, dates and the figures shown on screen. */
import type { AuditRow, CourierInvoiceRow, HistoryRow, InvoiceRow, Job } from '../api/client';
import type { AuditEntry, Courier, Invoice, UploadLogEntry } from '../types';
import type { Tone } from '../lib/colors';
import { MO, MS } from '../lib/calendar';

/** Backend courier codes (extraction profiles) → the frontend's courier codes. BlueDart has no extractor yet. */
export const BACKEND_TO_FRONT: Record<string, string> = {
  AMAZON_ATS: 'AM', DELHIVERY: 'DL', DTDC: 'DT', EKART: 'EK', SHIPROCKET: 'SR', SHREE_MARUTI: 'SM', TRACKON: 'TR',
};
export const FRONT_TO_BACKEND: Record<string, string> = Object.fromEntries(Object.entries(BACKEND_TO_FRONT).map(([b, f]) => [f, b]));

/** "2026-12-08T10:29:58" → "08 Dec 2026, 10:29 AM" (the app's date style). */
export function fmtIso(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(iso || '');
  if (!m) return iso || '–';
  const date = m[3] + ' ' + MO[+m[2] - 1] + ' ' + m[1];
  if (m[4] == null) return date;
  const h = +m[4];
  return date + ', ' + ((h % 12) || 12) + ':' + m[5] + ' ' + (h < 12 ? 'AM' : 'PM');
}

/** A UTC time from the backend database ("2026-12-14T09:21:29.8", no zone = UTC) → this PC's local time, app style. */
export function fmtUtc(iso: string | null): string {
  if (!iso) return '–';
  const t = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso.replace(' ', 'T') + 'Z');
  if (isNaN(t.getTime())) return fmtIso(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return fmtIso(t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate()) + 'T' + p(t.getHours()) + ':' + p(t.getMinutes()));
}

/** The four headline figures for one run. */
export function jobCards(j: Job) {
  const couriers = j.couriers ?? [];
  const files = j.files ?? [];
  return {
    uploaded: j.inputs?.length ?? 0,
    couriers: couriers.length,
    rows: couriers.reduce((a, c) => a + (c.records || 0), 0),
    failed: couriers.reduce((a, c) => a + (c.failed || 0), 0),
    /** Uploaded sheets the backend could not match to a courier. */
    unmatchedFiles: files.filter((f) => f.status === 'not recognised' || f.status === 'failed').length,
    billed: couriers.reduce((a, c) => a + (c.billed_total || 0), 0),
    unrecognised: (j.unrecognised ?? []).length,
  };
}

export const isRunning = (j: Job) => j.status !== 'done' && j.status !== 'failed';

export const JOB_TONE: Record<string, Tone> = { done: 'green', failed: 'red', queued: 'grey', running: 'blue' };
export const HISTORY_TONE: Record<string, Tone> = { ok: 'green', 'failed rows': 'amber', unrecognised: 'red', skipped: 'grey', processing: 'blue', failed: 'red' };
export const HISTORY_STATUSES = ['ok', 'failed rows', 'unrecognised', 'skipped', 'processing', 'failed'];

/** Couriers present in the rows, for the filter dropdown: [code, name] sorted by name. */
export const courierOptions = (rows: (HistoryRow | CourierInvoiceRow)[]) =>
  [...new Map(rows.filter((r) => r.courier).map((r) => [r.courier, r.courier_name] as const)).entries()].sort((a, b) => a[1].localeCompare(b[1]));

/** The newest (not superseded) extracted invoice of a frontend courier code, or undefined. */
export function latestFor(rows: CourierInvoiceRow[], frontCode: string): CourierInvoiceRow | undefined {
  const b = FRONT_TO_BACKEND[frontCode];
  return b ? rows.filter((r) => r.courier === b && !r.superseded).sort((x, y) => y.created_ts - x.created_ts)[0] : undefined;
}

// ---------- Real rows for the app's own pages (live/LiveData.tsx) ----------

const MONTH_FMT = (iso: string | null) => (iso ? fmtIso(iso) : '');

/** Extracted courier invoices → the app's invoices. Nothing is made up: no company, due date or payment. */
export function toAppInvoices(rows: InvoiceRow[], couriers: Record<string, Courier>): Invoice[] {
  return rows
    .filter((r) => BACKEND_TO_FRONT[r.courier] && couriers[BACKEND_TO_FRONT[r.courier]])
    .map((r) => {
      const cr = BACKEND_TO_FRONT[r.courier];
      const id = r.invoice_no || couriers[cr].n + ' · ' + (r.month || 'no date') + ' (no invoice no in the file)';
      const oneDay = r.first_date && r.first_date === r.last_date;
      const range = r.first_date ? (oneDay ? MONTH_FMT(r.first_date) : MONTH_FMT(r.first_date) + ' – ' + MONTH_FMT(r.last_date)) : 'no dates';
      return {
        id, cr, acct: '', co: '', m: r.month, d: oneDay ? MONTH_FMT(r.first_date) : '', amt: Math.round(r.billed * 100) / 100,
        type: 'Tax invoice', against: '', paid: 0, ded: 0, st: 'New', wdMail: '', payMail: '', f: { raw: 1, pdf: 0, ver: 0 },
        rem: [{ d: fmtIso(r.extracted), by: 'Extraction', t: r.lines.toLocaleString('en-IN') + ' lines from ' + r.source_files.join(', ') + ' · GST ' + r.gst.toFixed(2) + ' · shipments ' + range + (r.control_ok ? '' : ' · total does not match the file, check it') }],
        act: [{ d: fmtIso(r.extracted), by: 'Extraction', t: 'Read from ' + r.source_files.join(', ') + ' (run ' + r.job_id + ')' }],
        by: 'Extraction',
      } satisfies Invoice;
    });
}

/** Extraction history → Upload Log rows (newest first). */
export function toAppUploads(rows: HistoryRow[]): UploadLogEntry[] {
  return rows
    .filter((r) => r.status !== 'skipped')
    .map((r) => ({ d: fmtIso(r.created), cr: BACKEND_TO_FRONT[r.courier] ?? r.courier_name ?? '', type: 'Invoice extraction', file: r.file + (r.sheet && r.sheet !== 'csv' ? ' · ' + r.sheet : ''), rows: r.successful, flag: r.failed, by: '' }));
}

const ACTION_TEXT: Record<string, string> = {
  login: 'Signed in', login_failed: 'Sign-in failed', edit_user: 'User changed', export: 'File downloaded', upload: 'File uploaded', extract: 'Invoices extracted',
  reconcile: 'Reconciliation run', edit_dispute: 'Dispute changed', email_sent: 'Mail sent', edit_ratecard: 'Rate card changed', edit_courier: 'Courier changed',
  login_locked: 'Account locked (wrong passwords)', login_blocked: 'Sign-in refused (locked or too many tries)',
  record_create: 'Record added', record_update: 'Record changed', record_remove: 'Record removed', file_upload: 'File attached',
  backup: 'Database backup made', backup_restore_test: 'Backup restore tested', run_status: 'Run approval changed',
  verify_rate_card: 'Rate card verified', unverify_rate_card: 'Rate card set back to provisional', edit_rate_card: 'Rate card changed',
  sync_start: 'Ship Portal sync started', sync_finish: 'Ship Portal sync finished', import_shipments: 'Bookings imported',
  extract_upload: 'Invoices extracted', recon_upload: 'Invoice files uploaded', dispute_bulk_status: 'Disputes changed (bulk)',
  zone_override: 'Zone corrected', edit_email_config: 'Courier email settings changed', edit_schedule: 'Schedule changed',
  schedule_run_now: 'Scheduled job run', smtp_test: 'Mail account tested', edit_vendor_payment: 'Vendor payment changed',
  email_retry: 'Mail retried', email_failed: 'Mail failed', email_skipped: 'Mail not sent', email_dry_run: 'Mail dry run',
};

/** Backend audit log → Audit Log rows. Passwords are never in it (the backend removes them too). */
export function toAppAudit(rows: AuditRow[]): AuditEntry[] {
  return rows.map((a) => {
    const det = Object.entries(a.detail || {})
      .filter(([k]) => !k.toLowerCase().includes('password'))
      .map(([k, v]) => k + ': ' + (Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)))
      .join(' · ');
    return { id: a.id, d: fmtUtc(a.at), by: a.by || 'this PC', act: ACTION_TEXT[a.action] ?? a.action, rec: [a.entity_type, a.entity_id].filter(Boolean).join(' #'), chg: det };
  });
}

/** The newest month that has invoices, to open Month Register and the Dashboard on. */
export function latestMonth(inv: Invoice[]): string | undefined {
  return MS.filter((m) => inv.some((i) => i.m === m)).pop();
}
