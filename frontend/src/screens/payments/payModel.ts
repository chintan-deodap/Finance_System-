/**
 * Make Payment, ported from the prototype's openPay()/unpaid()/payCalc()/vPay()/submitPay().
 * Pure functions plus one update recipe; scripts/check-screens.mjs compares them with the prototype.
 */
import { MONTH_NAMES, MS, NOW, TODAY, yymm } from '../../lib/calendar';
import { inr, num, r2 } from '../../lib/money';
import type { PayIntent } from '../../lib/paths';
import { log, note } from '../../store/audit';
import { held, rate, reqOf, wdOf } from '../../store/selectors';
import type { AppData, Dispute, FileRef, Invoice } from '../../types';

export interface PayForm {
  cr: string;
  co: string;
  sel: Record<string, boolean>;
  hint: string;
  /** Typed override of the weight-dispute deduction; null = pre-filled. */
  wd: string | null;
  extra: string;
  /** Typed override of TDS; null = pre-filled. */
  tdsO: string | null;
  other: string;
  otherWhy: string;
  date: string;
  /** Typed payment amount; null = net payable. */
  amount: string | null;
  diff: 'part' | 'adj';
  utr: string;
  bank: string;
  rem: string;
  shot: boolean;
  adv: boolean;
  advText: string;
  err: string;
  /** Real data: the uploaded screenshot and advice. */
  shotFile?: FileRef;
  advFile?: FileRef;
}

export function newPayForm(d: AppData, x: PayIntent = {}): PayForm {
  const c = x.co || 'DIPL';
  return {
    cr: x.cr || 'BD', co: c, sel: Object.fromEntries((x.sel ?? []).map((k) => [k, true])), hint: x.hint || '',
    wd: null, extra: '', tdsO: null, other: '', otherWhy: '', date: TODAY, amount: null, diff: 'part', utr: '',
    bank: (d.banks.find((b) => b.co === c) || d.banks[0])?.n ?? '', rem: '', shot: false, adv: false, advText: '', err: '',
  };
}

/** Changing the courier or company clears the selection and the typed figures. */
export const PAY_RESET: Partial<PayForm> = { sel: {}, wd: null, tdsO: null, amount: null, hint: '', err: '' };

/** One pickable line: an unpaid invoice, or the rejected part of a held dispute (now payable). */
export interface Unpaid {
  id: string;
  m: string;
  d: string;
  amt: number;
  bal: number;
  part?: boolean;
  i?: Invoice;
  rej?: Dispute;
}

/** Unpaid invoices (New or part-paid) of every month, plus rejected dispute amounts now payable. */
export function unpaid(d: AppData, cr: string, co: string): Unpaid[] {
  const L: Unpaid[] = d.inv
    .filter((i) => i.cr === cr && i.co === co && i.st === 'New')
    .map((i) => ({ id: i.id, m: i.m, d: i.d, amt: i.amt, bal: r2(i.amt - i.ded - i.paid), part: i.paid > 0, i }));
  d.wds
    .filter((w) => w.cr === cr && w.co === co && (w.st === 'Dispute Final' || w.st === 'CN Received') && w.held && (w.rej ?? 0) > 0 && !w.rejPaid)
    .forEach((w) => L.push({ id: 'REJ:' + w.id, m: w.m, d: w.dates.Final ?? '', amt: w.rej!, bal: w.rej!, rej: w }));
  // Stable sort by month, as Array.prototype.sort is in the prototype.
  return L.sort((a, b) => MS.indexOf(a.m) - MS.indexOf(b.m));
}

export interface AllocRow {
  l: Unpaid;
  /** Deductions allocated to this line. */
  d: number;
  need: number;
  /** Amount paid to this line. */
  a: number;
  done: boolean;
  due: number;
}

export interface PayCalc {
  L: Unpaid[];
  sel: Unpaid[];
  lw: Dispute[];
  gross: number;
  base: number;
  wdA: number;
  tdsA: number;
  wd: number;
  tds: number;
  extra: number;
  other: number;
  ded: number;
  net: number;
  payable: number;
  amt: number;
  differs: boolean;
  rows: AllocRow[];
}

/**
 * Deductions are spread over the selected lines in proportion to their balance (the last line takes
 * the rounding rest). A part payment fills lines in order until the amount runs out.
 */
export function payCalc(d: AppData, p: PayForm): PayCalc {
  const L = unpaid(d, p.cr, p.co);
  const sel = L.filter((l) => p.sel[l.id]);
  const gross = r2(sel.reduce((a, l) => a + l.bal, 0));
  const lw = sel.map((l) => (l.i && !l.part ? wdOf(d, l.id) : undefined)).filter((w): w is Dispute => !!w);
  const wdA = r2(lw.reduce((a, w) => a + held(w), 0));
  const base = sel.filter((l) => l.i && !l.i.notds && !l.part).reduce((a, l) => a + l.amt, 0);
  const tdsA = r2(((base / 1.18) * rate(d, p.cr)) / 100);
  const wd = p.wd == null ? wdA : num(p.wd);
  const tds = p.tdsO == null ? tdsA : num(p.tdsO);
  const extra = num(p.extra);
  const other = num(p.other);
  const ded = r2(wd + tds + extra + other);
  const net = r2(gross - ded);
  const payable = Math.max(0, net);
  const amt = p.amount == null ? payable : num(p.amount);
  const differs = sel.length > 0 && Math.abs(amt - payable) > 0.005;
  const full = !differs || p.diff === 'adj';
  let left = amt;
  let dl = ded;
  const rows = sel.map((l, n) => {
    const dd = n === sel.length - 1 ? r2(dl) : r2(gross ? (ded * l.bal) / gross : 0);
    dl = r2(dl - dd);
    const need = r2(l.bal - dd);
    const a = full ? Math.max(0, need) : Math.max(0, Math.min(need, r2(left)));
    left = r2(left - a);
    const done = full || a >= need - 0.005;
    return { l, d: dd, need, a, done, due: r2(need - a) };
  });
  return { L, sel, lw, gross, base, wdA, tdsA, wd, tds, extra, other, ded, net, payable, amt, differs, rows };
}

/** Why the payment cannot be submitted, or '' when it can. */
export function payError(c: PayCalc, p: PayForm): string {
  if (!c.sel.length) return 'Select at least one invoice.';
  if (c.amt > 0 && !p.utr.trim()) return 'Enter the UTR / reference no. An invoice cannot be marked Payment Done without payment details.';
  return '';
}

export function nextPayId(d: AppData, p: Pick<PayForm, 'cr' | 'co'>) {
  const pre = 'PAY-' + p.cr + '-' + p.co + '-' + yymm() + '-';
  return pre + String(d.pays.filter((x) => x.id.indexOf(pre) === 0).length + 1).padStart(2, '0');
}

/** Invoices that will move to Payment Done. */
export const doneCount = (c: PayCalc) => c.rows.filter((r) => !r.l.rej && r.done).length;

/**
 * Record the payment (update recipe). Invoices fully covered move New → Payment Done; the rest get
 * a part payment. Pending requests whose invoices are all paid become Paid.
 */
export function submitPay(d: AppData, me: string, p: PayForm) {
  const c = payCalc(d, p);
  const id = nextPayId(d, p);
  const alloc: Record<string, number> = {};
  const dedBy: Record<string, number> = {};
  c.rows.forEach((r) => {
    alloc[r.l.id] = r.a;
    dedBy[r.l.id] = r.d;
    if (r.l.rej) {
      const w = d.wds.find((x) => x.id === r.l.rej!.id);
      if (w) w.rejPaid = true;
      return;
    }
    const i = d.inv.find((x) => x.id === r.l.id)!;
    const w = wdOf(d, i.id);
    i.ded = r2(i.ded + r.d);
    i.paid = r2(i.paid + r.a);
    if (w && c.wd > 0) w.held = true;
    if (r.done) {
      i.st = 'Payment Done';
      i.act.push({ d: NOW, by: me, t: 'Status: New → Payment Done · ' + id });
      log(d, me, 'Status changed', i.id, 'New → Payment Done');
    } else i.act.push({ d: NOW, by: me, t: 'Part payment ' + inr(r.a) + ' recorded · ' + id + ' · ' + inr(r.due) + ' due' });
  });
  d.reqs
    .filter((r) => r.st === 'Pending')
    .forEach((r) => {
      if (r.inv.every((k) => {
        const i = d.inv.find((x) => x.id === k);
        return !i || i.st === 'Payment Done';
      })) {
        r.st = 'Paid';
        r.pay = id;
      }
    });
  d.pays.unshift({
    id, cr: p.cr, co: p.co, d: p.date, inv: c.sel.filter((l) => l.i).map((l) => l.id),
    gross: c.gross, wd: c.wd, extra: c.extra, tds: c.tds, other: c.other, paid: c.amt,
    utr: p.utr.trim() || '–', bank: p.bank, shot: p.shot ? 1 : 0, adv: p.adv ? 1 : 0, mail: '', mailInt: '', by: me,
    part: c.differs && p.diff === 'part', alloc, dedBy, credit: c.net < 0 ? -c.net : 0,
    ...(p.shotFile || p.advFile ? { files: { ...(p.shotFile ? { shot: p.shotFile } : {}), ...(p.advFile ? { adv: p.advFile } : {}) } } : {}),
  });
  log(d, me, 'Payment recorded', id, 'Paid ' + inr(c.amt) + ' · UTR ' + (p.utr.trim() || '–'));
  note(d, 'Payment recorded · ' + id);
}

// ---------- texts shown on the screen ----------

export interface PayMonth {
  m: string;
  allT: string;
  ids: string[];
  rows: { id: string; no: string; d: string; bal: string; chip: string }[];
}

export function payMonths(d: AppData, c: PayCalc): PayMonth[] {
  const byM: { m: string; rows: Unpaid[] }[] = [];
  c.L.forEach((l) => {
    let g = byM.find((x) => x.m === l.m);
    if (!g) byM.push((g = { m: l.m, rows: [] }));
    g.rows.push(l);
  });
  return byM.map((g) => ({
    m: g.m,
    allT: 'Select all ' + MONTH_NAMES[MS.indexOf(g.m)],
    ids: g.rows.map((l) => l.id),
    rows: g.rows.map((l) => ({
      id: l.id,
      no: l.rej ? 'Rejected dispute · ' + l.rej.id : l.id,
      d: l.d,
      bal: inr(l.bal),
      chip: l.rej ? 'Now payable to courier' : l.part ? 'Part paid' : l.i && reqOf(d, l.i) ? 'Payment requested' : '',
    })),
  }));
}

export function payTexts(d: AppData, p: PayForm, c: PayCalc) {
  return {
    noneT: 'No unpaid invoices for ' + d.couriers[p.cr].n + ' · ' + p.co + '.',
    selT: c.sel.length + ' selected · total',
    gross: inr(c.gross),
    wd: p.wd == null ? c.wdA.toFixed(2) : p.wd,
    wdHint: c.lw.length ? 'Pre-filled from ' + c.lw.map((w) => w.id + ' (' + w.st + ')').join(', ') : 'No open dispute linked to the selection',
    tds: p.tdsO == null ? c.tdsA.toFixed(2) : p.tdsO,
    tdsHint: rate(d, p.cr) + '% of the value before GST (' + inr(c.base) + ' ÷ 1.18)',
    net: inr(c.net),
    credit: c.net < 0 ? inr(-c.net) + ' credit carried forward to the next payment' : '',
    alloc: c.rows.map((r) => ({
      id: r.l.id,
      no: r.l.rej ? 'Rejected · ' + r.l.rej.id : r.l.id,
      a: inr(r.a),
      sub: 'Balance ' + inr(r.l.bal) + ' · deductions ' + inr(r.d),
      res: r.done ? (r.l.rej ? 'Settled' : 'Payment Done') : 'Part paid · ' + inr(r.due) + ' due',
      done: r.done,
    })),
    amount: p.amount == null ? c.payable.toFixed(2) : p.amount,
    diffT: 'Payment amount ' + inr(c.amt) + ' differs from net payable ' + inr(c.payable) + ' by ' + inr(Math.abs(c.amt - c.payable)) + '. Is this a part payment or an adjustment?',
    submitT: c.sel.length ? 'Submit payment · ' + inr(c.amt) : 'Submit payment',
    shotT: p.shot ? 'payment_screenshot.png · 248 KB · click to remove' : 'Click to add an image',
    advT: p.adv ? 'payment_advice.pdf · 96 KB · click to remove' : 'Click to add a PDF or Excel',
  };
}

/** "Payment recorded" panel texts. */
export function doneTexts(d: AppData, id: string, n: number) {
  const dp = d.pays.find((x) => x.id === id);
  if (!dp) return { doneT: '', mailState: '' };
  return {
    doneT: inr(dp.paid) + ' paid to ' + d.couriers[dp.cr].p + ' · UTR ' + dp.utr + ' · ' + n + ' invoice' + (n === 1 ? '' : 's') + ' moved to Payment Done' + (dp.credit ? ' · ' + inr(dp.credit) + ' credit carried forward' : ''),
    mailState: (dp.mail ? 'Courier mail: ' + dp.mail : 'Courier mail not sent yet') + ' · ' + (dp.mailInt ? 'Internal mail: ' + dp.mailInt : 'Internal mail not sent yet'),
  };
}
