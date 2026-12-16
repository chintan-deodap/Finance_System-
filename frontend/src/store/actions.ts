/**
 * Business actions as update recipes, ported from the prototype. Each one changes the draft
 * it is given and writes the Audit Log / notifications; none of them toasts or navigates.
 */
import { NOW, TODAY, yymm } from '../lib/calendar';
import { inr, r2 } from '../lib/money';
import type { AppData, Invoice, InvoiceFiles } from '../types';
import { log, note } from './audit';
import { reqOf } from './selectors';

/** Invoices that can get a payment request: New, not requested yet, and with a company (the request is per company). */
export const requestable = (d: AppData, ids: string[]) =>
  ids.map((k) => d.inv.find((i) => i.id === k)).filter((i): i is Invoice => !!i && i.st === 'New' && !reqOf(d, i) && !!i.co);

/** Selected New invoices that cannot be requested because their company is not set yet. */
export const missingCompany = (d: AppData, ids: string[]) =>
  ids.map((k) => d.inv.find((i) => i.id === k)).filter((i): i is Invoice => !!i && i.st === 'New' && !reqOf(d, i) && !i.co);

/** How many payment requests requestPay would create (one per courier + company). */
export const requestCount = (d: AppData, ids: string[]) => new Set(requestable(d, ids).map((i) => i.cr + '|' + i.co)).size;

/** Payment request per courier + company: New → Payment Requested. Returns the number created. */
export function requestPay(d: AppData, me: string, ids: string[], noteText = ''): number {
  const li = requestable(d, ids);
  if (!li.length) return 0;
  const map = new Map<string, Invoice[]>();
  li.forEach((i) => {
    const k = i.cr + '|' + i.co;
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(i);
  });
  map.forEach((g) => {
    const pre = 'REQ-' + g[0].cr + '-' + g[0].co + '-' + yymm() + '-';
    const id = pre + String(d.reqs.filter((r) => r.id.indexOf(pre) === 0).length + 1).padStart(2, '0');
    d.reqs.unshift({ id, cr: g[0].cr, co: g[0].co, d: TODAY, by: me, inv: g.map((i) => i.id), note: noteText, st: 'Pending', pay: '' });
    g.forEach((i) => {
      i.req = id;
      i.act.push({ d: NOW, by: me, t: 'Status: New → Payment Requested · ' + id });
    });
    log(d, me, 'Payment requested', id, g.length + ' invoice' + (g.length > 1 ? 's' : '') + ' · ' + d.couriers[g[0].cr].n + ' · ' + g[0].co);
    note(d, 'Payment requested · ' + id);
  });
  return map.size;
}

/** Same remark on several invoices (Month Register "Bulk add remark"). */
export function addBulkRemark(d: AppData, me: string, ids: string[], t: string) {
  ids.forEach((k) => d.inv.find((i) => i.id === k)?.rem.unshift({ d: TODAY, by: me, t }));
  log(d, me, 'Remark added', ids.length + ' invoices', t);
}

/** Real data: the company and billing account of an invoice (the extraction does not know them). Needed before payment. */
export function setInvoiceCompany(d: AppData, me: string, id: string, acct: string, co: string) {
  const i = d.inv.find((x) => x.id === id);
  if (!i || (i.co === co && i.acct === acct)) return;
  i.act.push({ d: NOW, by: me, t: 'Company set: ' + (i.co || '–') + ' → ' + co + (acct ? ' · account ' + acct : '') });
  i.acct = acct;
  i.co = co;
  log(d, me, 'Invoice company set', i.id, co + (acct ? ' · ' + acct : ''));
}

/** One remark on the invoice page (no Audit Log entry in the prototype, only activity). */
export function addRemark(d: AppData, me: string, id: string, t: string) {
  const i = d.inv.find((x) => x.id === id);
  if (!i) return;
  i.rem.unshift({ d: TODAY, by: me, t });
  i.act.push({ d: NOW, by: me, t: 'Remark added' });
}

export type NewInvoice = Pick<Invoice, 'id' | 'cr' | 'acct' | 'co' | 'm' | 'd' | 'amt'> & Partial<Invoice>;

/** Add an invoice next to the others of the same courier, company and month. */
export function addInvoice(d: AppData, me: string, o: NewInvoice) {
  const i: Invoice = {
    type: 'Tax invoice', against: '', paid: 0, ded: 0, st: 'New', wdMail: '', payMail: '',
    f: { raw: 0, pdf: 1, ver: 0 }, rem: [], act: [{ d: NOW, by: me, t: 'Invoice uploaded' }], by: me,
    ...o,
  };
  const k = d.inv.map((x) => x.cr + x.co + x.m).lastIndexOf(i.cr + i.co + i.m);
  if (k >= 0) d.inv.splice(k + 1, 0, i);
  else d.inv.push(i);
  log(d, me, 'Invoice uploaded', i.id, inr(i.amt) + ' · ' + i.co + ' · ' + i.m);
  note(d, 'Invoice uploaded · ' + i.id);
}

/** Upload or re-upload one of the 3 invoice files; a re-upload keeps the old version. */
export function uploadInvoiceFile(d: AppData, me: string, id: string, k: keyof InvoiceFiles, label: string) {
  const i = d.inv.find((x) => x.id === id);
  if (!i) return;
  const n = i.f[k];
  i.f[k] = n + 1;
  if (k === 'ver') i.verBy = me + ' · ' + TODAY;
  i.act.push({ d: NOW, by: me, t: label + (n ? ': v' + n + ' → v' + (n + 1) + ' (old version kept)' : ' uploaded') });
  log(d, me, n ? 'File replaced' : 'File uploaded', i.id, label + ' v' + (n + 1));
}

export const logDownload = (d: AppData, me: string, id: string, label: string) => log(d, me, 'File downloaded', id, label);

/** Due on a part-paid invoice, as the prototype shows it: amount − deductions − paid. */
export const dueOf = (i: Invoice) => r2(i.amt - i.ded - i.paid);
