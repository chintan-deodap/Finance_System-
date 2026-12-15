/**
 * Month Register view model, ported from the prototype's vReg()/rv(). Pure: the same text and
 * numbers the prototype shows, so scripts/check-screens.mjs can compare the two directly.
 */
import { fyOf, MONTH_NAMES, MS } from '../../lib/calendar';
import type { Tone } from '../../lib/colors';
import { inr, r2, sh, sum } from '../../lib/money';
import { dueOf } from '../../store/actions';
import { groups, held, invoiceStatus, mailMark, rate, reqOf, stName, wdAny, wdOf, wdTone } from '../../store/selectors';
import type { AppData, Invoice, InvoiceStatus } from '../../types';

export const REG_TABS: ('' | InvoiceStatus)[] = ['', 'New', 'Payment Requested', 'Part paid', 'Payment Done'];
export const STATUS_TONE: Record<string, Tone> = { New: 'blue', 'Payment Requested': 'purple', 'Part paid': 'amber', 'Payment Done': 'green' };

/** Invoice counts and amounts per month for months whose detail rows the prototype does not load. */
export const VOL: Record<string, [number, number]> = {
  'Jan 2026': [60, 1.24e7], 'Feb 2026': [50, 99.1e5], 'Mar 2026': [64, 95.3e5], 'Apr 2026': [63, 1.01e7],
  'May 2026': [58, 99.7e5], 'Jun 2026': [34, 1.01e7], 'Jul 2026': [38, 94.7e5], 'Aug 2026': [39, 1.36e7],
  'Sep 2026': [27, 78.9e5], 'Oct 2026': [32, 78.9e5], 'Nov 2026': [31, 55.0e5],
};

export interface RegRow {
  id: string;
  cr: string;
  no: string;
  acct: string;
  date: string;
  amt: string;
  co: string;
  isDN: boolean;
  wdId: string;
  wdMod: 'wd' | 'rf' | '';
  wdT: string;
  wdTone: Tone;
  wdMail: string;
  payMail: string;
  tds: string;
  net: string;
  st: string;
  stTone: Tone;
  done: boolean;
  part: boolean;
  partT: string;
  rem: string;
  remN: string;
  files: { raw: boolean; pdf: boolean; ver: boolean };
}

export interface RegGroup {
  key: string;
  code: string;
  carried: boolean;
  title: string;
  sub: string;
  co: string;
  rows: RegRow[];
  n: string;
  total: string;
  wd: string;
  tds: string;
  net: string;
  paidT: string;
  balT: string;
  part: boolean;
  partT: string;
  extraT: string;
}

export function regRow(d: AppData, i: Invoice, carried = false): RegRow {
  const C = d.couriers;
  const w = wdAny(d, i.id);
  const w0 = wdOf(d, i.id);
  const t = i.notds ? 0 : r2(((i.amt / 1.18) * rate(d, i.cr)) / 100);
  const h = w0 ? held(w0) : 0;
  const done = i.st === 'Payment Done';
  return {
    id: i.id,
    cr: i.cr,
    no: i.id,
    acct: carried ? C[i.cr].n + ' · ' + i.m.slice(0, 3) : i.acct,
    date: i.d,
    amt: inr(i.amt),
    co: i.co,
    isDN: i.type === 'Debit note',
    wdId: w ? w.id : '',
    wdMod: w ? w.mod : '',
    wdT: w ? inr(w.amt) + ' · ' + w.st : '',
    wdTone: w ? wdTone(w.st) : 'grey',
    wdMail: i.wdMail || '–',
    payMail: i.payMail || '–',
    tds: t ? inr(t) : '–',
    net: inr(i.amt - t - h - (i.extra || 0)),
    st: stName(d, i),
    stTone: done ? 'green' : reqOf(d, i) ? 'purple' : 'blue',
    done,
    part: !done && i.paid > 0,
    partT: 'Part paid · ' + inr(dueOf(i)) + ' due',
    rem: i.rem.length ? i.rem[0].t : '',
    remN: i.rem.length ? '(' + i.rem.length + ')' : '',
    files: { raw: !!i.f.raw, pdf: !!i.f.pdf, ver: !!i.f.ver },
  };
}

export { mailMark };

export interface RegisterView {
  tabs: { key: '' | InvoiceStatus; label: string; n: number; tone: Tone }[];
  groups: RegGroup[];
  has: boolean;
  noRows: boolean;
  empty: boolean;
  emptyT: string;
  note: string;
  stat: string;
}

export function registerView(d: AppData, M: string, rs: '' | InvoiceStatus): RegisterView {
  const C = d.couriers;
  const mi = MS.indexOf(M);
  const cur = d.inv.filter((i) => i.m === M);
  const carAll = d.inv.filter((i) => i.st === 'New' && MS.indexOf(i.m) < mi);
  const sk = (i: Invoice) => invoiceStatus(d, i);
  const curF = rs ? cur.filter((i) => sk(i) === rs) : cur;
  const carried = rs ? carAll.filter((i) => sk(i) === rs) : carAll;
  const pool = cur.concat(carAll);

  const gs: RegGroup[] = groups(d, curF).map((g) => ({
    key: g.key,
    code: g.cr,
    carried: false,
    title: C[g.cr].n + (g.dn ? ' · Debit notes' : ''),
    sub: C[g.cr].p,
    co: g.co,
    rows: g.rows.map((i) => regRow(d, i)),
    n: g.rows.length + (g.rows.length === 1 ? ' invoice' : ' invoices'),
    total: inr(g.total),
    wd: g.wd ? 'WD ' + inr(g.wd) : '–',
    tds: g.tds ? inr(g.tds) : '–',
    net: inr(g.net),
    paidT: 'Paid ' + inr(g.paid),
    balT: 'Balance ' + inr(g.bal),
    part: g.paid > 0 && g.bal > 0,
    partT: 'Part paid · ' + inr(g.bal) + ' due',
    extraT: g.extra ? 'Extra charges disputed ' + inr(g.extra) : '',
  }));
  if (carried.length && cur.length) {
    const tot = sum(carried, (i) => i.amt);
    const tds = sum(carried, (i) => (i.notds ? 0 : r2(((i.amt / 1.18) * rate(d, i.cr)) / 100)));
    const pdd = sum(carried, (i) => i.paid);
    gs.unshift({
      key: 'CF',
      code: 'CF',
      carried: true,
      title: 'Carried forward',
      sub: 'Invoices from earlier months that are still New or part-paid',
      co: '',
      rows: carried.map((i) => regRow(d, i, true)),
      n: carried.length + ' invoices',
      total: inr(tot),
      wd: '–',
      tds: inr(tds),
      net: inr(tot - tds),
      paidT: 'Paid ' + inr(pdd),
      balT: 'Balance ' + inr(tot - tds - pdd),
      part: false,
      partT: '',
      extraT: '',
    });
  }
  // The prototype's monthly volumes and partly-loaded months exist only in the demo seed.
  const V = d.demo ? VOL[M] : undefined;
  const loaded = !d.demo || M === 'Nov 2026' || M === 'Oct 2026';
  return {
    tabs: REG_TABS.map((k) => ({ key: k, label: k || 'All', n: k ? pool.filter((i) => sk(i) === k).length : pool.length, tone: STATUS_TONE[k] || 'grey' })),
    groups: gs,
    has: cur.length > 0,
    noRows: cur.length > 0 && !gs.length,
    empty: !cur.length && !V,
    emptyT: 'No invoices uploaded for ' + MONTH_NAMES[mi] + ' ' + M.split(' ')[1] + ' yet',
    note:
      !cur.length && V
        ? V[0] + ' invoices · ' + sh(V[1]) + ' in the ' + M + ' sheet, all Payment Done. Detail rows for this month are not loaded in the prototype.'
        : d.demo && M === 'Oct 2026'
          ? 'Showing ' + cur.length + ' of 32 October invoices. The remaining rows are not loaded in the prototype.'
          : '',
    stat: cur.length
      ? cur.length + ' invoices · ' + sh(sum(cur, (i) => i.amt)) + ' · ' +
        cur.filter((i) => i.st === 'New' && !reqOf(d, i)).length + ' New · ' +
        cur.filter((i) => reqOf(d, i)).length + ' Payment Requested · ' +
        cur.filter((i) => i.st === 'Payment Done').length + ' Payment Done' +
        (carried.length && loaded ? ' · ' + carried.length + ' carried forward' : '')
      : d.demo ? 'FY 2026-27' : fyOf(M),
  };
}

/** Excel rows for the register: every status, as the prototype's regCsv(). */
export function registerCsv(d: AppData, M: string) {
  const heads = ['Party name', 'Invoice no', 'Date', 'Invoice amount', 'Company', 'Weight dispute', 'WD mail', 'Payment mail', 'TDS', 'Total amount', 'Status', 'Remark'];
  const rows: string[][] = [];
  registerView(d, M, '').groups.forEach((g) => {
    g.rows.forEach((r) => rows.push([g.title, r.no, r.date, r.amt, r.co, r.wdId ? r.wdT : '', r.wdMail, r.payMail, r.tds, r.net, r.st + (r.part ? ' · ' + r.partT : ''), r.rem]));
    rows.push(['Subtotal · ' + g.title + (g.co ? ' · ' + g.co : ''), '', '', g.total, '', g.wd, '', '', g.tds, g.net, g.balT, '']);
  });
  return { heads, rows };
}
