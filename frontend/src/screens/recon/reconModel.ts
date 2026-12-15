/**
 * Courier invoice reconciliation, ported from the prototype's reconRows()/simRecon()/pushRecon()/vRecon().
 * The uploaded file is not parsed yet: each courier gets the prototype's 11 sample AWB rows, the same
 * every time, so the flow (flags, push to Weight Disputes, upload history) can be tried end to end.
 */
import { NOW } from '../../lib/calendar';
import type { Tone } from '../../lib/colors';
import { inr, r2 } from '../../lib/money';
import { log, note } from '../../store/audit';
import type { AppData, ReconRow } from '../../types';
import { createReconDispute, mkWdId } from '../disputes/disputeModel';

/** The 11 sample rows for a courier: panel (booked) vs courier (charged) weight and amount. */
export function reconRows(cr: string): ReconRow[] {
  const rows: ReconRow[] = [];
  const seed = (cr.charCodeAt(0) * 31 + (cr.charCodeAt(1) || 65)) % 97;
  for (let i = 0; i < 11; i++) {
    const h = (seed + i * 17) % 23;
    const pw = r2(0.5 + (h % 6) * 0.25);
    const extra = h % 4 === 0 ? 0.5 : h % 5 === 0 ? 0.75 : 0;
    const cw = r2(pw + extra);
    const rate = 30 + (h % 14);
    const exp = r2(Math.ceil(pw / 0.5) * rate);
    const sur = h % 7 === 0 ? 42 : 0;
    const chg = r2(Math.ceil(cw / 0.5) * rate + sur);
    rows.push({ awb: cr + 'Z' + (27000 + seed + i), pw, cw, dw: r2(cw - pw), exp, chg, dc: r2(chg - exp) });
  }
  return rows;
}

const isFlag = (x: ReconRow) => x.dw > 0.009 || x.dc > 0.009;

/** Reconcile an upload (recipe): stores the result, adds an Upload Log row, writes audit + alert. */
export function simRecon(d: AppData, me: string, cr: string) {
  const C = d.couriers;
  const prev = d.recon[cr];
  const n = ((prev && prev.n) || 0) + 1;
  const rows = reconRows(cr);
  const file = C[cr].n.replace(/ /g, '') + '_Nov2026' + (n > 1 ? '_v' + n : '') + '.xlsx';
  const flag = rows.filter(isFlag).length;
  d.recon[cr] = { n, rows, file, when: NOW };
  d.uploads.unshift({ d: NOW, cr, type: n > 1 ? 'Invoice recon (re-upload #' + n + ')' : 'Invoice recon', file, rows: rows.length, flag, by: me });
  log(d, me, 'Invoice reconciled', C[cr].n, rows.length + ' rows · ' + flag + ' flagged');
  note(d, 'Invoice reconciled · ' + C[cr].n + ' · ' + flag + ' flagged');
}
export const simReconToast = (d: AppData, cr: string) => d.couriers[cr].n + ' invoice reconciled · ' + reconRows(cr).filter(isFlag).length + ' rows flagged';

/** Re-upload: clear the result so a fresh file can be dropped (the upload count is kept in the log). */
export const clearRecon = (d: AppData, cr: string) => void (d.recon[cr] = null);

/** Rows with a weight excess, and the dispute amount (sum of their positive amount differences). */
export function pushPlan(d: AppData, cr: string) {
  const rec = d.recon[cr];
  const flagged = rec ? rec.rows.filter((r) => r.dw > 0.009) : [];
  return { flagged, amt: r2(flagged.reduce((a, r) => a + Math.max(0, r.dc), 0)), id: mkWdId(d, cr, 'DIPL', 'Nov 2026') };
}
/** Push flagged rows to Weight Disputes (recipe). */
export function pushRecon(d: AppData, me: string, cr: string) {
  const p = pushPlan(d, cr);
  if (!p.flagged.length) return;
  createReconDispute(d, me, cr, p.flagged.map((r) => r.awb), p.amt);
}

export function reconView(d: AppData, cr: string) {
  const C = d.couriers;
  const rec = d.recon[cr];
  const logs = d.uploads.filter((u) => u.cr === cr).map((u) => ({ d: u.d, type: u.type, file: u.file, rows: u.rows.toLocaleString('en-IN'), flag: u.flag, by: u.by }));
  if (!rec) return { name: C[cr].n, party: C[cr].p, rec: null, logs };
  const rows = rec.rows;
  const flagged = rows.filter(isFlag);
  const extra = r2(rows.reduce((t, x) => t + Math.max(0, x.dc), 0));
  const wd = r2(flagged.reduce((t, x) => t + Math.max(0, x.dc), 0));
  return {
    name: C[cr].n,
    party: C[cr].p,
    rec: {
      file: rec.file,
      when: rec.when,
      flagN: flagged.length,
      chips: ([['Rows', rows.length, 0], ['AWBs', rows.length, 0], ['Matched', rows.length - flagged.length, 0], ['Flagged', flagged.length, 1], ['Weight Δ ₹', inr(wd), 1], ['Extra charged ₹', inr(extra), 1]] as [string, string | number, number][]).map(([l, v, a]) => ({ l, v, accent: !!a })),
      rows: rows.map((x) => {
        const bad = isFlag(x);
        const tone: Tone = bad ? (x.dw > 0.009 ? 'amber' : 'red') : 'green';
        return {
          awb: x.awb, pw: x.pw.toFixed(2) + ' kg', cw: x.cw.toFixed(2) + ' kg', dw: (x.dw > 0.009 ? '+' + x.dw.toFixed(2) : '0.00') + ' kg',
          exp: inr(x.exp), chg: inr(x.chg), dc: x.dc > 0.009 ? '+ ' + inr(x.dc) : x.dc < -0.009 ? '− ' + inr(-x.dc) : '–',
          st: bad ? (x.dw > 0.009 ? 'Weight excess' : 'Overcharged') : 'Match', tone,
        };
      }),
    },
    logs,
  };
}

export const reconCsv = (d: AppData, cr: string) => ({
  name: d.couriers[cr].n + ' reconciliation',
  heads: ['AWB', 'Panel wt', 'Courier wt', 'Weight diff', 'Expected', 'Charged', 'Diff'],
  rows: (d.recon[cr]?.rows ?? []).map((x) => [x.awb, x.pw, x.cw, x.dw, x.exp.toFixed(2), x.chg.toFixed(2), x.dc.toFixed(2)] as (string | number)[]),
});
export const sampleTemplate = (d: AppData, cr: string) => ({ name: d.couriers[cr].n + '_sample_template', heads: ['AWB', 'Booked weight (kg)', 'Charged weight (kg)', 'Zone', 'Amount'], rows: [] as string[][] });
