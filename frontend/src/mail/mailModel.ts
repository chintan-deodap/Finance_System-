/**
 * Mail composer and mail viewer, ported from the prototype's openComp()/finishSend()/vComp()/payCtx().
 * Nothing leaves the browser: "sending" writes the mail to Mail History with the status the mail mode
 * gives (Save only → Saved, Test → Sent, Live → Delivered).
 */
import { addDays, NOW, TODAY } from '../lib/calendar';
import { inr } from '../lib/money';
import { log } from '../store/audit';
import { fill, mailTone, mIds, ovs, tplFor } from '../store/selectors';
import type { AppData, Dispute, Mail, MailStatus, Payment } from '../types';
import { findW, mailRecDispute, modeStatus, wdCtx } from '../screens/disputes/disputeModel';

export type MailKind = 'payc' | 'payi' | 'wdr' | 'rfr' | 'cnreq';

export const KIND_TYPE: Record<MailKind, string> = {
  payc: 'Payment confirmation', payi: 'Internal update', wdr: 'Dispute raise', rfr: 'Refund raise', cnreq: 'CN request',
};
export const KIND_TITLE: Record<MailKind, string> = {
  payc: 'Payment mail to courier', payi: 'Payment update to internal finance team', wdr: 'Raise dispute mail', rfr: 'Raise refund claim mail', cnreq: 'Credit note request',
};
export const KIND_SEND: Record<MailKind, string> = {
  payc: 'Send payment confirmation to courier', payi: 'Send payment update to internal finance team', wdr: 'Send dispute mail to courier',
  rfr: 'Send refund claim mail to courier', cnreq: 'Send CN request',
};

const isPayKind = (k: MailKind) => k === 'payc' || k === 'payi';

/** Template fields for payment mails (prototype payCtx). */
export function payCtx(d: AppData, p: Payment): Record<string, string | number> {
  const C = d.couriers;
  const li = p.inv.map((k) => d.inv.find((i) => i.id === k)).filter((i): i is NonNullable<typeof i> => !!i && p.alloc[i.id] != null);
  return {
    courier: C[p.cr].n, party_name: C[p.cr].p, company: p.co, month: [...new Set(li.map((i) => i.m))].join(', '), utr: p.utr,
    payment_amount: inr(p.paid), payment_date: p.d, tds: inr(p.tds), wd_held: inr(p.wd),
    invoice_table: ['Invoice no | Date | Amount | Deductions | Paid']
      .concat(li.map((i) => i.id + ' | ' + i.d + ' | ' + inr(i.amt) + ' | ' + inr(p.dedBy ? p.dedBy[i.id] : p.part ? 0 : i.amt - p.alloc[i.id]) + ' | ' + inr(p.alloc[i.id])))
      .join('\n'),
  };
}

export interface Draft {
  kind: MailKind;
  ref: string;
  to: string[];
  cc: string[];
  subj: string;
  body: string;
  att: { n: string; on: boolean }[];
  err: string;
  sending: boolean;
  preview: boolean;
}

const target = (d: AppData, kind: MailKind, ref: string): Payment | Dispute | undefined =>
  isPayKind(kind) ? d.pays.find((p) => p.id === ref) : findW(d, ref);

/** The composer pre-filled from the courier's mail IDs and the template (prototype openComp). */
export function openDraft(d: AppData, kind: MailKind, ref: string): Draft | null {
  const o = target(d, kind, ref);
  if (!o) return null;
  const isPay = isPayKind(kind);
  const m = mIds(d, o.cr, isPay ? 'pay' : (o as Dispute).mod === 'rf' ? 'rf' : 'wd');
  const t = tplFor(d, kind, o.cr);
  const ctx = isPay ? payCtx(d, o as Payment) : wdCtx(d, o as Dispute);
  const extra =
    kind === 'payc'
      ? ovs(d, o.cr).filter((v) => o.inv.some((k) => { const i = d.inv.find((x) => x.id === k); return !!i && i.acct === v.acct; })).map((v) => v.email)
      : [];
  return {
    kind, ref,
    to: kind === 'payi' ? m.internal.slice() : m.primary.concat(m.add, extra),
    cc: kind === 'payi' ? [] : m.cc.concat(m.internal),
    subj: fill(t.subj, ctx), body: fill(t.body, ctx),
    att: isPay ? [{ n: ref + '_advice.pdf', on: true }, { n: ref + '_screenshot.png', on: true }] : kind === 'wdr' || kind === 'rfr' ? [{ n: (o as Dispute).file, on: true }] : [{ n: 'Courier_final_reply.eml', on: true }],
    err: '', sending: false, preview: false,
  };
}

function mailRecPay(d: AppData, me: string, kind: 'payc' | 'payi', p: Payment, x: Partial<Mail> & Pick<Mail, 'to' | 'cc' | 'subj' | 'body' | 'att' | 'st'>) {
  d.mails.unshift({ id: 'M' + (d.mails.length + 1), dt: NOW, mod: 'Invoice', type: KIND_TYPE[kind], cr: p.cr, co: p.co, ref: p.id, inv: p.inv.slice(), pay: p.id, wd: null, by: me, reason: '', ...x });
}

export const sendStatus = (d: AppData, draft: boolean): MailStatus => (draft ? 'Saved' : modeStatus(d));

/**
 * Send (or save as draft) the composed mail (recipe). Sending a dispute or refund raise mail is what
 * moves it New → Dispute Raised and starts its reminders.
 */
export function finishSend(d: AppData, me: string, c: Draft, draft: boolean) {
  const o = target(d, c.kind, c.ref);
  if (!o) return;
  const st = sendStatus(d, draft);
  const mark = st === 'Saved' ? 'Saved · 10 Dec' : 'Sent ✓ 10 Dec';
  const x = { type: KIND_TYPE[c.kind] + (draft ? ' (draft)' : ''), to: c.to, cc: c.cc, subj: c.subj, body: c.body, att: c.att.filter((a) => a.on).map((a) => a.n), st };
  if (isPayKind(c.kind)) mailRecPay(d, me, c.kind as 'payc' | 'payi', o as Payment, x);
  else mailRecDispute(d, me, c.kind as 'wdr' | 'rfr' | 'cnreq', o as Dispute, x);
  if (draft) return;
  if (c.kind === 'payc') {
    const p = o as Payment;
    p.mail = mark;
    p.inv.forEach((k) => {
      const i = d.inv.find((y) => y.id === k);
      if (i && p.alloc[k] != null) i.payMail = mark;
    });
  }
  if (c.kind === 'payi') (o as Payment).mailInt = mark;
  if (c.kind === 'wdr' || c.kind === 'rfr') {
    const w = o as Dispute;
    const D = d.remDef;
    w.st = 'Dispute Raised';
    w.dates.Raised = TODAY;
    w.subj = c.subj;
    w.inv.forEach((k) => {
      const i = d.inv.find((y) => y.id === k);
      if (i) i.wdMail = mark;
    });
    const fq = D.over[w.cr] || D.freq;
    const first = parseInt(D.first, 10);
    w.rem = { freq: fq, time: D.time, skip: D.skip, paused: false, log: [], next: addDays(TODAY, first > 0 ? first : fq, D.skip), to: c.to.concat(c.cc) };
    log(d, me, 'Status changed', w.id, 'New → Dispute Raised');
  }
  log(d, me, st === 'Saved' ? 'Mail saved' : 'Mail sent', o.id, KIND_TYPE[c.kind]);
}

export function sendToast(d: AppData, c: Draft, draft: boolean) {
  if (draft) return 'Draft saved to Mail History';
  if (sendStatus(d, false) === 'Saved') return 'Save only mode: mail saved, not sent';
  const o = target(d, c.kind, c.ref);
  return KIND_TYPE[c.kind] + ' sent to ' + (c.kind === 'payi' ? 'the internal finance team' : o ? d.couriers[o.cr].n : '');
}

/** "Send payment update to internal finance team" from the courier payment composer (recipe). */
export function sendInternal(d: AppData, me: string, payId: string) {
  const p = d.pays.find((x) => x.id === payId);
  if (!p) return;
  const ctx = payCtx(d, p);
  const t = d.tpl.payi;
  const st = modeStatus(d);
  mailRecPay(d, me, 'payi', p, { to: d.mailIds[p.cr].pay.internal.slice(), cc: [], subj: fill(t.subj, ctx), body: fill(t.body, ctx), att: [p.id + '_advice.pdf'], st });
  p.mailInt = st === 'Saved' ? 'Saved · 10 Dec' : 'Sent ✓ 10 Dec';
}
export const internalToast = (d: AppData) =>
  modeStatus(d) === 'Saved' ? 'Save only mode: internal update saved, not sent' : 'Payment update sent to the internal finance team';

/** The mail as sent (viewer). */
export function mailView(m: Mail) {
  return {
    type: m.mod + ' · ' + m.type, st: m.st, tone: mailTone(m.st), dt: m.dt, by: m.by, subj: m.subj,
    to: m.to.join(', '), cc: m.cc.join(', ') || '–', body: m.body, att: m.att.join(', ') || 'None',
    bounced: m.st === 'Bounced' || m.st === 'Failed', reason: m.reason,
  };
}
