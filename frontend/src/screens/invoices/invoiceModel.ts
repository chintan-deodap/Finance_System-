/** Invoice page and Upload Invoice view models, ported from the prototype's vInv()/vUp(). */
import { addDays, MO, MS } from '../../lib/calendar';
import type { Tone } from '../../lib/colors';
import { inr, num, r2 } from '../../lib/money';
import { dueOf } from '../../store/actions';
import { held, mailTone, rate, reqOf, stName, wdOf, wdTone } from '../../store/selectors';
import type { AppData, Invoice, InvoiceFiles, InvoiceType } from '../../types';

// ---------- invoice page ----------

export interface MoneyRow {
  l: string;
  v: string;
  strong: boolean;
}

export function invoiceMoney(d: AppData, i: Invoice): MoneyRow[] {
  const w0 = wdOf(d, i.id);
  const h = w0 ? held(w0) : 0;
  const t = i.notds ? 0 : r2(((i.amt / 1.18) * rate(d, i.cr)) / 100);
  const done = i.st === 'Payment Done';
  const net = r2(i.amt - h - t - (i.extra || 0));
  const bal = done ? 0 : Math.max(0, r2(net - i.paid));
  const rows: [string, string, boolean?][] = [
    ['Amount', inr(i.amt)],
    ['Weight dispute held back', h ? '− ' + inr(h) : '–'],
    ['TDS', t ? '− ' + inr(t) : '–'],
    ...(i.extra ? [['Extra charges disputed', '− ' + inr(i.extra)] as [string, string]] : []),
    ['Net payable', inr(net), true],
    ['Paid', inr(i.paid)],
    ['Balance', inr(bal), true],
  ];
  return rows.map(([l, v, s]) => ({ l, v, strong: !!s }));
}

export interface InvoiceHeader {
  party: string;
  tags: string[];
  amt: string;
  st: string;
  stTone: Tone;
  part: boolean;
  partT: string;
  reqInfo: string;
  done: boolean;
  requested: boolean;
}

export function invoiceHeader(d: AppData, i: Invoice): InvoiceHeader {
  const done = i.st === 'Payment Done';
  const rq = reqOf(d, i);
  return {
    party: d.couriers[i.cr].p,
    tags: [i.type, i.co, 'Account ' + i.acct, i.m, i.d],
    amt: inr(i.amt),
    st: stName(d, i),
    stTone: done ? 'green' : rq ? 'purple' : 'blue',
    part: !done && i.paid > 0,
    partT: 'Part paid · ' + inr(dueOf(i)) + ' due',
    reqInfo: rq ? 'Payment requested by ' + rq.by + ' on ' + rq.d + ' · ' + rq.id + ' · payment pending' : '',
    done,
    requested: !!rq,
  };
}

/** One clickable line in the Payments / Weight dispute / Mails / Activity tabs. */
export interface Line {
  key: string;
  a: string;
  b: string;
  r?: string;
  pill?: string;
  tone?: Tone;
  to?: { kind: 'payment' | 'dispute' | 'cn' | 'mail'; id: string; mod?: 'wd' | 'rf' };
}

export function invoiceLines(d: AppData, i: Invoice) {
  const pays: Line[] = d.pays
    .filter((p) => p.alloc[i.id] != null)
    .map((p) => ({ key: p.id, a: p.id, b: p.d + ' · UTR ' + p.utr + ' · ' + p.bank, r: 'Allocated ' + inr(p.alloc[i.id]), to: { kind: 'payment', id: p.id } }));
  const wd: Line[] = [];
  d.wds
    .filter((w) => w.inv.includes(i.id))
    .forEach((w) => {
      wd.push({
        key: w.id, a: w.id,
        b: inr(w.amt) + ' disputed' + (w.acc != null ? ' · accepted ' + inr(w.acc) + ' · rejected ' + inr(w.rej || 0) : ''),
        pill: w.st, tone: wdTone(w.st), to: { kind: 'dispute', id: w.id, mod: w.mod },
      });
      if (w.cn) wd.push({ key: 'cn-' + w.id, a: 'Credit note ' + w.cn.no, b: 'Dated ' + w.cn.d + ' · against ' + w.id, r: inr(w.cn.amt), to: { kind: 'cn', id: w.cn.no } });
    });
  const mails: Line[] = d.mails
    .filter((m) => m.inv.includes(i.id))
    .map((m) => ({ key: m.id, a: m.subj, b: m.dt + ' · ' + m.type + ' · ' + m.by, pill: m.st, tone: mailTone(m.st), to: { kind: 'mail', id: m.id } }));
  const act: Line[] = i.act.slice().reverse().map((a, k) => ({ key: 'a' + k, a: a.t, b: a.d + ' · ' + a.by }));
  return { pays, wd, mails, act };
}

export const LINE_EMPTY = {
  payments: 'This invoice is not part of any payment yet.',
  wd: 'No weight dispute is linked to this invoice.',
  mails: 'No mail mentions this invoice yet.',
  activity: '',
};

export interface Slot {
  k: keyof InvoiceFiles;
  label: string;
  ext: string;
  tone: Tone;
  version: number;
  name: string;
  meta: string;
  stamp: string;
}

/** The 3 file slots: raw Excel, PDF copy, verified Excel. */
export function invoiceSlots(i: Invoice): Slot[] {
  const fn = i.id.replace(/\//g, '-');
  const slot = (k: keyof InvoiceFiles, label: string, ext: string, name: string, tone: Tone): Slot => {
    const n = i.f[k];
    return {
      k, label, ext, tone, version: n, name,
      meta: n ? (k === 'pdf' ? '412 KB' : '186 KB') + ' · ' + i.by + ' · ' + i.d + ', 11:20 AM' : '',
      stamp: k === 'ver' && n ? 'Verified by ' + (i.verBy || 'Meera Joshi · ' + addDays(i.d, 2)) : '',
    };
  };
  return [
    slot('raw', 'Invoice raw Excel', 'XLS', fn + '_raw.xlsx', 'green'),
    slot('pdf', 'Invoice PDF copy', 'PDF', fn + '.pdf', 'red'),
    slot('ver', 'Verified invoice Excel', 'VER', fn + '_verified.xlsx', 'green'),
  ];
}

// ---------- Upload Invoice ----------

/** What the simulated PDF read finds (the prototype's sample Delhivery invoice). */
export const PDF_SAMPLE = { no: 'EXJ2629356', date: '02 Dec 2026', taxable: 157480, gst: 28346.4, total: 185826.4, party: 'Delhivery Limited', gstin: '06AAACD0000A1Z0' };
/** Amount column sum of the sample raw Excel. */
export const RAW_SAMPLE_TOTAL = 185826.4;
/** The 3 sample PDFs of the bulk upload: [invoice no, company, amount, needs a check]. */
export const BULK_SAMPLE: [string, string, number, boolean][] = [
  ['IKFGJI27F0003406', 'DIPL', 912480.66, false],
  ['IKFGJI27F0003411', 'DEODAP', 184220.1, false],
  ['IKFGJI27F0003415', 'GPPL', 12640.75, true],
];

export type PdfRead = 'All high confidence' | 'Fields to check' | 'Could not read';
export type PdfState = '' | 'reading' | 'ok' | 'warn' | 'fail';

export interface UploadForm {
  cr: string;
  acct: string;
  co: string;
  type: InvoiceType;
  against: string;
  m: string;
  mHint: string;
  no: string;
  date: string;
  amt: string;
  rem: string;
  pdf: PdfState;
  raw: boolean;
  auto: string;
  err: string;
}

export const newUploadForm = (d: AppData): UploadForm => ({
  cr: 'DL', acct: d.couriers.DL.accts[0][0], co: d.couriers.DL.accts[0][1], type: 'Tax invoice', against: '',
  m: 'Nov 2026', mHint: '', no: '', date: '', amt: '', rem: '', pdf: '', raw: false, auto: '', err: '',
});

export const DEFAULT_MONTH_HINT = 'The billing month, not the invoice date.';

/** Typing "03 Dec 2026": dated 1st–7th, so the billing month defaults to the month before. */
export function dateRule(v: string): Partial<UploadForm> {
  const p: Partial<UploadForm> = { date: v, err: '' };
  const m = v.trim().match(/^(\d{1,2}) (\w{3}) (\d{4})$/);
  if (m) {
    const k = (MO as readonly string[]).indexOf(m[2]);
    if (k > 0 && +m[1] <= 7 && m[3] === '2026') {
      p.m = MS[k - 1];
      p.mHint = 'Dated 1st–7th, so the billing month defaults to ' + p.m + '.';
    }
  }
  return p;
}

export interface Warn {
  t: string;
  tone: Tone;
}

export function uploadWarnings(d: AppData, u: UploadForm): { warns: Warn[]; dup: Invoice | undefined } {
  const C = d.couriers;
  const X = PDF_SAMPLE;
  const read = u.pdf === 'ok' || u.pdf === 'warn';
  const warns: Warn[] = [];
  const no = u.no.trim();
  const dup = no ? d.inv.find((i) => i.id.toLowerCase() === no.toLowerCase()) : undefined;
  if (read && u.auto) warns.push({ t: u.auto, tone: 'blue' });
  if (dup)
    warns.push({
      t: 'Invoice ' + dup.id + ' already exists (' + C[dup.cr].n + ' · ' + dup.acct + ' · ' + dup.m + ' · uploaded by ' + dup.by.split(' ')[0] + ' on ' + parseInt(dup.d, 10) + ' ' + dup.d.slice(3, 6) + ')',
      tone: 'red',
    });
  if (read && u.amt && Math.abs(num(u.amt) - X.total) > 0.005) warns.push({ t: 'PDF total ' + inr(X.total) + ' ≠ typed ' + inr(num(u.amt)), tone: 'amber' });
  if (read && no && no !== X.no && !dup) warns.push({ t: 'PDF invoice no ' + X.no + ' ≠ typed ' + no, tone: 'amber' });
  if (read && C[u.cr].p !== X.party) warns.push({ t: 'Party name in the PDF is "' + X.party + '", but the selected courier is ' + C[u.cr].p + '.', tone: 'amber' });
  return { warns, dup };
}

/** The fields read from the PDF, with the text they came from and a confidence mark. */
export function extractedFields(u: UploadForm) {
  const X = PDF_SAMPLE;
  const wn = u.pdf === 'warn';
  const rows: [string, string, string, boolean][] = [
    ['Invoice no', X.no, 'Invoice No. : EXJ2629356', false],
    ['Invoice date', X.date, wn ? 'Dt. 02/12/26' : 'Invoice Date : 02-Dec-2026', wn],
    ['Taxable value', inr(X.taxable), 'Taxable Value    1,57,480.00', false],
    ['GST', inr(X.gst), wn ? 'IGST @18%    28,346.4_' : 'IGST @18%    28,346.40', wn],
    ['Total amount', inr(X.total), 'Grand Total (INR)    1,85,826.40', false],
    ['Party name', X.party, 'For Delhivery Limited', false],
    ['GSTIN', X.gstin, 'GSTIN : ' + X.gstin, false],
  ];
  return rows.map(([l, v, snip, check]) => ({ l, v, snip, check }));
}

/** What the finished PDF read fills in: only fields still empty, as the prototype does. */
export function applyPdfRead(d: AppData, c: UploadForm, res: 'ok' | 'warn' | 'fail'): Partial<UploadForm> {
  const C = d.couriers;
  const X = PDF_SAMPLE;
  const p: Partial<UploadForm> = { pdf: res };
  if (res === 'fail') return p;
  const k = Object.keys(C).find((x) => C[x].p === X.party);
  const got: string[] = [];
  if (k) {
    if (c.cr !== k) Object.assign(p, { cr: k, acct: C[k].accts[0][0], co: C[k].accts[0][1] });
    got.push('courier (' + C[k].n + ')');
  }
  if (!c.no.trim()) {
    p.no = X.no;
    got.push('invoice number');
  }
  if (!c.date.trim()) {
    p.date = X.date;
    p.m = 'Nov 2026';
    p.mHint = 'Dated 1st–7th, so the billing month defaults to Nov 2026.';
    got.push('invoice date', 'invoice month');
  }
  if (!c.amt.trim()) {
    p.amt = X.total.toFixed(2);
    got.push('invoice amount');
  }
  p.auto = 'Filled from the PDF: ' + got.join(', ') + '.' + (res === 'warn' ? ' Check the fields marked ⚠ on the right.' : '');
  return p;
}

/** Raw Excel total check against the PDF total (or the typed amount when no PDF was read). */
export function rawCheck(u: UploadForm): { t: string; tone: Tone } {
  const read = u.pdf === 'ok' || u.pdf === 'warn';
  const cmp = read ? PDF_SAMPLE.total : num(u.amt);
  const xd = Math.abs(RAW_SAMPLE_TOTAL - cmp);
  if (!cmp) return { t: 'Enter the amount or drop the PDF to check the total', tone: 'grey' };
  if (xd < 0.005) return { t: 'Excel total matches ' + (read ? 'PDF' : 'typed amount') + ' ✓', tone: 'green' };
  return { t: 'Excel total differs by ' + inr(xd), tone: 'amber' };
}

export function amountInfo(u: UploadForm): string {
  const read = u.pdf === 'ok' || u.pdf === 'warn';
  if (read) return 'Taxable ' + inr(PDF_SAMPLE.taxable) + ' + GST ' + inr(PDF_SAMPLE.gst);
  return u.amt ? 'Taxable value (÷ 1.18) ≈ ' + inr(num(u.amt) / 1.18) : '';
}
