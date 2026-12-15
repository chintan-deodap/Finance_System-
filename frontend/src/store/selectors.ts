/**
 * Read-only business rules over AppData, ported from the prototype.
 * Pure functions: no state, no side effects, safe to call while rendering.
 */
import { refundTemplate } from '../data/seed';
import type { Tone } from '../lib/colors';
import { r2, sum } from '../lib/money';
import type {
  AppData,
  CourierCode,
  Dispute,
  DisputeStatus,
  Invoice,
  InvoiceStatus,
  MailIdTab,
  MailOverride,
  MailStatus,
  PaymentRequest,
  Template,
  TemplateKind,
} from '../types';

/** Courier TDS %, default 2. */
export const rate = (d: AppData, cr: CourierCode) => (d.tds[cr] == null ? 2 : d.tds[cr]);

/** TDS on an invoice: amount ÷ 1.18 × TDS%. Debit notes have none. */
export const tdsOf = (d: AppData, i: Invoice) => (i.notds ? 0 : r2(((i.amt / 1.18) * rate(d, i.cr)) / 100));

/** The weight dispute whose first linked invoice is this one (used for held amounts). */
export const wdOf = (d: AppData, id: string) => d.wds.find((w) => w.inv[0] === id);
/** Any weight dispute that lists this invoice. */
export const wdAny = (d: AppData, id: string) => d.wds.find((w) => w.inv.includes(id));

/** Amount held back for a dispute: Raised → full amount, Final → accepted, CN → CN amount. */
export function held(w: Dispute): number {
  if (w.st === 'CN Received') return w.cn ? w.cn.amt : 0;
  if (w.st === 'Dispute Final') return w.acc || 0;
  return w.amt;
}

/** The pending payment request for an unpaid invoice, if any. */
export const reqOf = (d: AppData, i: Invoice): PaymentRequest | undefined =>
  i.req && i.st === 'New' ? d.reqs.find((r) => r.id === i.req && r.st === 'Pending') : undefined;

/** Status label used on registers and the invoice page ("Part paid" shows as an extra chip). */
export const stName = (d: AppData, i: Invoice): 'New' | 'Payment Requested' | 'Payment Done' =>
  reqOf(d, i) ? 'Payment Requested' : i.st;

/** The four-way status used by tabs and filters. */
export function invoiceStatus(d: AppData, i: Invoice): InvoiceStatus {
  if (i.st === 'Payment Done') return 'Payment Done';
  if (reqOf(d, i)) return 'Payment Requested';
  return i.paid > 0 ? 'Part paid' : 'New';
}

export const INVOICE_TONE: Record<InvoiceStatus, Tone> = {
  New: 'blue',
  'Payment Requested': 'purple',
  'Part paid': 'amber',
  'Payment Done': 'green',
};

export const findDispute = (d: AppData, id: string) => d.wds.find((x) => x.id === id) || d.rfs.find((x) => x.id === id);

/** Refund claims show "Refund …" where disputes show "Dispute …". */
export const stLab = (w: Dispute | undefined, st: string) => (w && w.mod === 'rf' ? st.replace('Dispute', 'Refund') : st);

export const wdTone = (st: DisputeStatus | string): Tone =>
  ({ New: 'grey', 'Dispute Raised': 'amber', 'Dispute Final': 'purple', 'CN Received': 'green' } as Record<string, Tone>)[st] || 'grey';

export const mailTone = (st: MailStatus | string): Tone =>
  ({ Saved: 'grey', Sent: 'blue', Delivered: 'green', Bounced: 'red', Failed: 'red' } as Record<string, Tone>)[st] || 'grey';

/** "Saved · 10 Dec" is grey, "Sent ✓ 10 Dec" is green, empty is muted. */
export function mailMark(v: string) {
  if (!v) return { bg: 'transparent', fg: 'var(--mut)' };
  const t: Tone = v.indexOf('Saved') === 0 ? 'grey' : 'green';
  return { bg: `var(--${t}-bg)`, fg: `var(--${t}-fg)` };
}

export const mIds = (d: AppData, cr: CourierCode, tab: MailIdTab) => d.mailIds[cr][tab];
export const ovs = (d: AppData, cr: CourierCode): MailOverride[] => d.mailOverrides[cr] ?? [];
export const tplFor = (d: AppData, kind: TemplateKind, cr: CourierCode): Template =>
  d.tplO[cr]?.[kind] ?? d.tpl[kind] ?? refundTemplate();

/** "04 Dec · Dispute raise" for the latest mail on a dispute. */
export function lastMail(d: AppData, w: Dispute): string {
  const m = d.mails.find((x) => x.wd === w.id);
  return m ? m.dt.slice(0, 6) + ' · ' + m.type : '–';
}

/** Fill "{field}" placeholders; unknown fields stay as written. */
export const fill = (t: string, ctx: Record<string, string | number>) =>
  t.replace(/\{(\w+)\}/g, (m, k: string) => (ctx[k] != null ? String(ctx[k]) : m));

export interface InvoiceGroup {
  key: string;
  cr: CourierCode;
  co: string;
  dn: boolean;
  rows: Invoice[];
  total: number;
  wd: number;
  extra: number;
  tds: number;
  net: number;
  paid: number;
  allDone: boolean;
  bal: number;
}

/** Group invoices by courier + company (+ debit notes apart), with subtotals. */
export function groups(d: AppData, list: Invoice[]): InvoiceGroup[] {
  const map = new Map<string, { key: string; cr: string; co: string; dn: boolean; rows: Invoice[] }>();
  list.forEach((i) => {
    const k = i.cr + '|' + i.co + '|' + (i.type === 'Debit note' ? 'DN' : 'TI');
    if (!map.has(k)) map.set(k, { key: k, cr: i.cr, co: i.co, dn: i.type === 'Debit note', rows: [] });
    map.get(k)!.rows.push(i);
  });
  return [...map.values()].map((g) => {
    const total = r2(sum(g.rows, (i) => i.amt));
    const wd = r2(sum(g.rows, (i) => {
      const w = wdOf(d, i.id);
      return w ? held(w) : 0;
    }));
    const extra = sum(g.rows, (i) => i.extra || 0);
    const tds = r2(((sum(g.rows.filter((i) => !i.notds), (i) => i.amt) / 1.18) * rate(d, g.cr)) / 100);
    const net = r2(total - wd - extra - tds);
    const paid = r2(sum(g.rows, (i) => i.paid));
    const allDone = g.rows.every((i) => i.st === 'Payment Done');
    return { ...g, total, wd, extra, tds, net, paid, allDone, bal: allDone ? 0 : Math.max(0, r2(net - paid)) };
  });
}

/** Sidebar badge: payment requests still pending. */
export const pendingRequestCount = (d: AppData) => d.reqs.filter((r) => r.st === 'Pending').length;

/** Sidebar badge: weight-dispute reminders due today or failed (prototype counts disputes only). */
export const remindersDueCount = (d: AppData, today = '10 Dec 2026') =>
  d.wds.filter((w) => w.rem && w.st === 'Dispute Raised' && !w.rem.paused && (w.rem.next === today || w.rem.failed)).length;
