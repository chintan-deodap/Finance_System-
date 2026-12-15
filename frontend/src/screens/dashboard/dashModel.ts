/**
 * Dashboard and Reports, ported from the prototype's vDash() and report(). Pure view functions;
 * scripts/check-screens.mjs compares them with the prototype.
 */
import { daysSince, fyOf, MS, TODAY } from '../../lib/calendar';
import type { Tone } from '../../lib/colors';
import { inr, sh } from '../../lib/money';
import { groups, reqOf, wdTone } from '../../store/selectors';
import type { AppData, Dispute } from '../../types';
import { VOL } from '../invoices/registerModel';

export interface DashFilter {
  m: string;
  cr: string;
  co: string;
  ist: string;
  dst: string;
  ino: string;
  cno: string;
}
export const newDashFilter = (m = 'Nov 2026'): DashFilter => ({ m, cr: '', co: '', ist: '', dst: '', ino: '', cno: '' });
export const DASH_MONTHS = ['Nov 2026', 'Oct 2026'];
/** Months the Dashboard offers: the demo's two, or every month that has a real invoice (newest first). */
export function dashMonths(d: AppData, current: string): string[] {
  if (d.demo) return DASH_MONTHS;
  const ms = MS.filter((m) => d.inv.some((i) => i.m === m)).reverse();
  return ms.length ? (ms.includes(current) ? ms : [current, ...ms]) : [current];
}

const sumBy = <T,>(a: T[], f: (x: T) => number) => a.reduce((t, x) => t + (f(x) || 0), 0);
const pc = (v: number, x: number) => (x ? Math.max(0, (v / x) * 100) : 0).toFixed(1) + '%';
const cnAmt = (w: Dispute) => (w.cn ? w.cn.amt : 0);
const pendOf = (w: Dispute) => (w.st === 'Dispute Raised' ? w.amt : w.st === 'Dispute Final' ? w.acc || 0 : 0);

export type AttnTarget = { kind: 'register' } | { kind: 'dispute'; id: string; mod: 'wd' | 'rf' } | { kind: 'payReq' } | { kind: 'payment'; id: string };
export interface Attn {
  tag: string;
  t: string;
  tone: Tone;
  to: AttnTarget;
}

export function dashView(d: AppData, f: DashFilter) {
  const C = d.couriers;
  const fm = (x: { cr: string; co: string }) => (!f.cr || x.cr === f.cr) && (!f.co || x.co === f.co);
  const invs = d.inv.filter(
    (i) =>
      i.m === f.m && fm(i) &&
      (!f.ist || (f.ist === 'Part paid' ? i.st === 'New' && i.paid > 0 : f.ist === 'Payment Requested' ? !!reqOf(d, i) : i.st === f.ist)) &&
      (!f.ino || i.id.toLowerCase().includes(f.ino.toLowerCase())),
  );
  const wds = d.wds.filter((w) => w.m === f.m && fm(w) && (!f.dst || w.st === f.dst) && (!f.cno || (w.cn && w.cn.no.toLowerCase().includes(f.cno.toLowerCase()))));
  const gs = groups(d, invs);
  const raised = wds.filter((w) => w.st === 'Dispute Raised');

  const tilesInv = ([
    ['Total invoices', invs.length],
    ['Total invoice amount', sh(sumBy(invs, (i) => i.amt))],
    ['Total paid', sh(sumBy(invs, (i) => i.paid))],
    ['Pending payment amount', sh(sumBy(gs, (g) => g.bal)), 1],
    ['Pending invoices', invs.filter((i) => i.st === 'New').length],
    ['Payment requested', invs.filter((i) => reqOf(d, i)).length],
    ['Part-paid invoices', invs.filter((i) => i.st === 'New' && i.paid > 0).length],
  ] as [string, string | number, number?][]).map(([l, v, a]) => ({ l, v, accent: !!a }));
  const tilesWd = ([
    ['Total disputes', wds.length, ''],
    ['Total dispute amount', sh(sumBy(wds, (w) => w.amt)), ''],
    ['Dispute Raised', raised.length, sh(sumBy(raised, (w) => w.amt))],
    ['Total final accepted', sh(sumBy(wds, (w) => w.acc || 0)), ''],
    ['CN received ₹', sh(sumBy(wds, cnAmt)), '', 1],
    ['Pending dispute ₹', sh(sumBy(wds, pendOf)), 'raised + final without CN', 1],
  ] as [string, string | number, string, number?][]).map(([l, v, sub, a]) => ({ l, v, sub, accent: !!a }));

  const keys = [...new Set(invs.map((i) => i.cr).concat(wds.map((w) => w.cr)))];
  const crRows = keys.map((k) => {
    const li = invs.filter((i) => i.cr === k);
    const lw = wds.filter((w) => w.cr === k);
    const amt = sumBy(li, (i) => i.amt);
    const dis = sumBy(lw, (w) => w.amt);
    const acc = sumBy(lw, (w) => w.acc || 0);
    const cn = sumBy(lw, cnAmt);
    const wp = sumBy(lw, pendOf);
    return {
      code: k, name: C[k].n, n: li.length, amt: inr(amt), paid: inr(sumBy(li, (i) => i.paid)), pend: inr(sumBy(gs.filter((g) => g.cr === k), (g) => g.bal)),
      wn: lw.length || '–', dis: dis ? inr(dis) : '–', acc: acc ? inr(acc) : '–', cn: cn ? inr(cn) : '–', wpend: wp ? inr(wp) : '–',
      pct: dis && amt ? ((dis / amt) * 100).toFixed(2) + '%' : '–',
    };
  });

  // Demo: Jan–Nov, Nov from the loaded rows and earlier months from the monthly sheet volumes.
  // Real data: the 12 months up to the selected month, all from the invoices.
  const at = MS.indexOf(f.m) >= 0 ? MS.indexOf(f.m) : MS.length - 1;
  const months = d.demo ? MS.slice(0, 11) : MS.slice(Math.max(0, at - 11), at + 1);
  const range = months.length ? months[0].slice(0, 3) + (months[0].slice(4) !== months[months.length - 1].slice(4) ? ' ' + months[0].slice(4) : '') + '–' + months[months.length - 1] : '';
  const mc = months.map((m) => {
    const li = d.inv.filter((i) => i.m === m);
    // Demo: months before November come from the prototype's monthly sheet volumes. Real data: every month from its invoices.
    let amt = d.demo ? VOL[m][1] : 0;
    let paid: number;
    let pen: number;
    if (m === 'Nov 2026' || !d.demo) {
      amt = sumBy(li, (i) => i.amt);
      paid = sumBy(li, (i) => i.paid);
      pen = sumBy(groups(d, li), (g) => g.bal);
    } else {
      pen = sumBy(li.filter((i) => i.st === 'New'), (i) => i.amt - i.paid);
      paid = amt - pen;
    }
    return { m: m.slice(0, 3), amt, paid, pen };
  });
  const mx = Math.max(...mc.map((m) => m.amt)) || 1;
  const mChart = mc.map((m) => ({
    m: m.m, v: sh(m.amt).replace('₹', ''), h1: pc(m.amt, mx), h2: pc(m.paid, mx), h3: pc(m.pen, mx),
    t1: 'Amount ' + sh(m.amt), t2: 'Paid ' + sh(m.paid), t3: 'Pending ' + sh(m.pen),
  }));
  const wc = months.map((m) => {
    const l = d.wds.filter((w) => w.m === m && fm(w));
    return { m: m.slice(0, 3), dis: sumBy(l, (w) => w.amt), cn: sumBy(l, cnAmt) };
  });
  const wx = Math.max(...wc.map((m) => m.dis)) || 1;
  const wChart = wc.map((m) => ({ m: m.m, v: m.dis ? sh(m.dis).replace('₹', '') : '–', h1: pc(m.dis, wx), t1: 'Disputed ' + inr(m.dis) + ' · CN ' + inr(m.cn), dis: m.dis, cn: m.cn }));
  const cnPoints = wc.map((m, i) => (((i + 0.5) / wc.length) * 100).toFixed(2) + ',' + (100 - (m.cn / wx) * 100).toFixed(2)).join(' ');

  const all = d.wds.filter(fm);
  const STS = ['New', 'Dispute Raised', 'Dispute Final', 'CN Received'];
  const fx = Math.max(...STS.map((t) => sumBy(all.filter((w) => w.st === t), (w) => w.amt))) || 1;
  const funnel = STS.map((t) => {
    const l = all.filter((w) => w.st === t);
    const a = sumBy(l, (w) => w.amt);
    return { t, tone: wdTone(t), n: l.length, amt: inr(a), w: pc(a, fx) };
  });

  const attn: Attn[] = [];
  const T = (tone: Tone, tag: string, t: string, to: AttnTarget) => attn.push({ tag, t, tone, to });
  groups(d, d.inv.filter((i) => i.st === 'New' && daysSince(i.d) >= 30)).forEach((g) =>
    T('blue', 'Unpaid 30+ days', g.rows.length + ' ' + C[g.cr].n + ' ' + g.co + (g.dn ? ' debit notes' : ' invoices') + ' · ' + inr(sumBy(g.rows, (i) => i.amt - i.paid)) + ' · oldest ' + g.rows[0].d, { kind: 'register' }),
  );
  d.wds.filter((w) => w.st === 'Dispute Raised' && daysSince(w.dates.Raised!) >= 7).forEach((w) =>
    T('amber', 'No courier reply', w.id + ' · ' + inr(w.amt) + ' · raised ' + daysSince(w.dates.Raised!) + ' days ago', { kind: 'dispute', id: w.id, mod: w.mod }),
  );
  d.wds.filter((w) => w.rem && w.st === 'Dispute Raised' && !w.rem.paused && (w.rem.failed || w.rem.next === TODAY)).forEach((w) =>
    T(w.rem!.failed ? 'red' : 'amber', w.rem!.failed ? 'Reminder failed' : 'Reminder due today',
      w.id + ' · ' + C[w.cr].n + (w.rem!.failed ? ' · last reminder bounced' : ' · reminder ' + (w.rem!.log.length + 1) + ' at ' + w.rem!.time), { kind: 'dispute', id: w.id, mod: w.mod }),
  );
  d.wds.filter((w) => w.st === 'Dispute Final' && daysSince(w.dates.Final!) >= 30).forEach((w) =>
    T('purple', 'Final, no CN', w.id + ' · CN expected ' + inr(w.acc ?? 0) + ' · final ' + daysSince(w.dates.Final!) + ' days ago', { kind: 'dispute', id: w.id, mod: w.mod }),
  );
  d.reqs.filter((r) => r.st === 'Pending').forEach((r) => T('purple', 'Payment pending', r.id + ' · ' + C[r.cr].n + ' ' + r.co + ' · requested by ' + r.by + ' on ' + r.d, { kind: 'payReq' }));
  d.pays.filter((p) => !p.mail).forEach((p) => T('grey', 'Mail not sent', p.id + ' · ' + inr(p.paid) + ' paid on ' + p.d, { kind: 'payment', id: p.id }));

  const chips: { t: string; k?: keyof DashFilter }[] = [{ t: fyOf(f.m) }, { t: 'Month: ' + f.m }];
  ([['cr', 'Courier', (v: string) => C[v].n], ['co', 'Company'], ['ist', 'Invoice status'], ['dst', 'Dispute status'], ['ino', 'Invoice no'], ['cno', 'CN no']] as [keyof DashFilter, string, ((v: string) => string)?][]).forEach(
    ([k, l, fmt]) => f[k] && chips.push({ t: l + ': ' + (fmt ? fmt(f[k]) : f[k]), k }),
  );

  return { tilesInv, tilesWd, crRows, mChart, wChart, cnPoints, funnel, attn, chips, range, fy: fyOf(f.m) };
}

/** Courier-wise summary export (prototype report() fallback). */
export function courierSummaryCsv(d: AppData, f: DashFilter) {
  const v = dashView(d, f);
  return {
    name: 'Courier-wise summary ' + f.m,
    heads: ['Courier', 'Invoices', 'Amount', 'Paid', 'Pending', 'Disputes', 'Disputed', 'Accepted', 'CN', 'Pending dispute', 'Dispute % of invoice'],
    rows: v.crRows.map((r) => [r.name, r.n, r.amt, r.paid, r.pend, r.wn, r.dis, r.acc, r.cn, r.wpend, r.pct]),
  };
}

export const REPORTS: [string, string][] = [
  ['Month register', "Same layout as today's monthly sheet, with courier and company subtotals"],
  ['Invoice register', 'Every invoice with status, deductions, paid and balance'],
  ['Payment register', 'Payments with invoices, deductions, UTR and mail status'],
  ['Dispute register', 'Weight disputes with accepted, rejected, CN and reminders'],
  ['CN register', 'Credit notes with dispute and invoice links'],
  ['Courier-wise summary', 'Invoices and disputes side by side per courier'],
  ['Refund register', 'Lost, damage and RTO shipping charge refund claims'],
  ['Payment requests', 'Requested payments, pending and paid'],
  ['Mail history', 'Every outgoing mail with delivery status'],
];
