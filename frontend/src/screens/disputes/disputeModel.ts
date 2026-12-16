/**
 * Weight disputes and refund claims, ported from the prototype's vWd() and its helpers
 * (wdSheets, mkWdId, addWd, remTo, sendReminder, the Final and CN forms, the Reminders and CN lists).
 * Pure view functions plus update recipes; scripts/check-screens.mjs compares them with the prototype.
 */
import { fileUrl, type DisputeSheet } from '../../api/client';
import { addDays, daysSince, DEFAULT_MONTH, MS, NOW, TODAY, yy } from '../../lib/calendar';
import type { Tone } from '../../lib/colors';
import { inr, num, r2 } from '../../lib/money';
import { log, note } from '../../store/audit';
import { fill, lastMail, mailTone, mIds, stLab, wdTone } from '../../store/selectors';
import type { AppData, Dispute, DisputeModule, DisputeStatus, FileRef, Mail, MailStatus, RefundType } from '../../types';

export const STS: DisputeStatus[] = ['New', 'Dispute Raised', 'Dispute Final', 'CN Received'];
export const REFUND_TYPES: RefundType[] = ['Lost', 'Damage', 'RTO Shipping Charge'];
export type WdTab = 'All' | DisputeStatus;

const src = (d: AppData, mod: DisputeModule) => (mod === 'rf' ? d.rfs : d.wds);
export const findW = (d: AppData, id: string) => d.wds.find((x) => x.id === id) || d.rfs.find((x) => x.id === id);

/** Reminder recipients: the schedule's own list, else the courier's dispute (or refund) mail IDs. */
export function remTo(d: AppData, w: Dispute): string[] {
  if (w.rem?.to) return w.rem.to;
  const m = mIds(d, w.cr, w.mod === 'rf' ? 'rf' : 'wd');
  return m.primary.concat(m.add, m.cc, m.internal);
}

// ---------- list and kanban ----------

export interface WdCard {
  id: string;
  mod: DisputeModule;
  cr: string;
  crn: string;
  co: string;
  m: string;
  invT: string;
  awb: string;
  amt: string;
  acc: string;
  cn: string;
  st: string;
  tone: Tone;
  days: string;
  remN: string | number;
  next: string;
  dot: boolean;
  last: string;
  sub: string;
}

export function wdCard(d: AppData, w: Dispute): WdCard {
  const r = w.rem;
  const op = w.st === 'Dispute Raised';
  return {
    id: w.id, mod: w.mod, cr: w.cr, crn: d.couriers[w.cr].n, co: w.co, m: w.m,
    invT: w.mod === 'rf' ? w.rtype ?? '' : w.inv.join(', ') || '–',
    awb: w.awb.toLocaleString('en-IN'), amt: inr(w.amt), acc: w.acc != null ? inr(w.acc) : '–', cn: w.cn ? inr(w.cn.amt) : '–',
    st: stLab(w, w.st), tone: wdTone(w.st),
    days: op ? daysSince(w.dates.Raised!) + ' d' : '–',
    remN: r ? r.log.length : '–',
    next: op && r ? (r.paused ? 'Paused' : r.next.slice(0, 6)) : '–',
    dot: !!(op && r && r.failed),
    last: lastMail(d, w),
    sub:
      w.st === 'New'
        ? 'File uploaded ' + w.dates.New!.slice(0, 6) + ' · mail not sent'
        : op
          ? (r!.paused ? 'Reminders paused' : 'Reminder ' + r!.log.length + ' sent · next ' + r!.next.slice(0, 6)) + ' · open ' + daysSince(w.dates.Raised!) + ' d'
          : w.st === 'Dispute Final'
            ? 'CN expected ' + inr(w.acc ?? 0) + (w.rej ? ' · rejected ' + inr(w.rej) : '')
            : 'CN ' + w.cn!.no,
  };
}

export function wdList(d: AppData, mod: DisputeModule, tab: WdTab, rtype: '' | RefundType) {
  const rf = mod === 'rf';
  const SRC = src(d, mod);
  const tyF = rf ? rtype : '';
  const list = SRC.filter((w) => (tab === 'All' || w.st === tab) && (!tyF || w.rtype === tyF));
  return {
    title: rf ? 'Refund Claims' : 'Weight Disputes',
    addT: rf ? 'New Refund Claim' : 'New Dispute',
    hId: rf ? 'Refund ID' : 'Dispute ID',
    hInv: rf ? 'Refund type' : 'Linked invoices',
    hAmt: rf ? 'Claim ₹' : 'Dispute ₹',
    tabs: (['All', ...STS] as WdTab[]).map((t) => ({
      key: t,
      label: (rf ? t.replace('Dispute', 'Refund') : t) + ' (' + (t === 'All' ? SRC.length : SRC.filter((w) => w.st === t).length) + ')',
    })),
    rows: list.map((w) => wdCard(d, w)),
    emptyT: rf ? 'No refund claims in this view' : tab === 'New' ? 'No new disputes. Upload a final weight dispute file to start one.' : 'No open disputes. All settled',
    cols: STS.map((t) => {
      const l = SRC.filter((w) => w.st === t && (!tyF || w.rtype === tyF));
      return {
        st: t, label: rf ? t.replace('Dispute', 'Refund') : t, tone: wdTone(t), n: l.length,
        sum: inr(l.reduce((a, w) => a + (w.amt || 0), 0)), cards: l.map((w) => wdCard(d, w)),
        emptyT: t === 'New' ? 'No new disputes' : 'Nothing here',
      };
    }),
  };
}

/** Excel rows: every status and refund type, as the prototype's wdCsv(). */
export function wdCsv(d: AppData, mod: DisputeModule) {
  const v = wdList(d, mod, 'All', '');
  return {
    name: mod === 'rf' ? 'Refund register' : 'Dispute register',
    heads: ['ID', 'Courier', 'Company', 'Month', v.hInv, 'AWBs', 'Amount', 'Accepted', 'CN', 'Status', 'Days open', 'Reminders', 'Next reminder', 'Last mail'],
    rows: v.rows.map((r) => [r.id, r.crn, r.co, r.m, r.invT, r.awb, r.amt, r.acc, r.cn, r.st, r.days, r.remN, r.next, r.last]),
  };
}

// ---------- New Dispute / New Refund Claim ----------

export interface NewWdForm {
  mod: DisputeModule;
  rtype: RefundType;
  cr: string;
  co: string;
  m: string;
  inv: Record<string, boolean>;
  ref: string;
  amt: string;
  file: '' | 'reading' | 'ok';
  proofs: number;
  rem: string;
  err: string;
  noSplit?: boolean;
  /** Real data: the uploaded Excel, what the backend read in it, and the chosen amount column. */
  real?: { file: FileRef; sheets: DisputeSheet[]; col: string };
  /** Real data: uploaded proofs (proofs = their number). */
  proofFiles?: FileRef[];
}

export const newWdForm = (mod: DisputeModule): NewWdForm => ({
  mod, rtype: 'Lost', cr: mod === 'rf' ? 'BD' : 'SR', co: 'DIPL', m: DEFAULT_MONTH, inv: {}, ref: '', amt: '', file: '', proofs: 0, rem: '', err: '',
});

export interface Sheet {
  name: string;
  awb: number;
  total: number;
  co: string;
}

/** Amount columns offered for the real file: every numeric column found in a sheet with AWBs. */
export const realColumns = (n: Pick<NewWdForm, 'real'>) => [...new Set((n.real?.sheets ?? []).filter((x) => x.awb > 0).flatMap((x) => x.columns.map((c) => c.name)))];

/** The sheets of the file: on real data what the backend read (sheets with AWBs, totalled on the chosen column, company
 *  from the invoice the sheet is named after); on the demo seed the simulated read of the prototype's sample sheets. */
export function wdSheets(n: Pick<NewWdForm, 'mod' | 'rtype' | 'cr' | 'co' | 'real'>, d?: AppData): Sheet[] {
  if (n.real)
    return n.real.sheets
      .filter((x) => x.awb > 0)
      .map((x) => ({ name: x.name, awb: x.awb, total: r2(x.columns.find((c) => c.name === n.real!.col)?.total ?? 0), co: d?.inv.find((i) => i.id === x.name && i.co)?.co || n.co }));
  if (n.mod === 'rf')
    return [{ name: n.rtype + ' claims', awb: ({ Lost: 12, Damage: 7 } as Record<string, number>)[n.rtype] || 84, total: ({ Lost: 15840, Damage: 6215 } as Record<string, number>)[n.rtype] || 6552, co: n.co }];
  return n.cr === 'SR'
    ? [{ name: 'SRF27HR000688962', awb: 62, total: 4186.4, co: 'DEODAP' }, { name: 'SRF27HR000688979', awb: 149, total: 9872.15, co: 'DIPL' }]
    : [{ name: 'Final dispute', awb: 96, total: 8420.0, co: n.co }];
}

export function mkWdId(d: AppData, cr: string, co: string, m: string, mod?: DisputeModule) {
  const rf = mod === 'rf';
  const pre = (rf ? 'RF-' : 'WD-') + cr + '-' + co + '-' + m.slice(0, 3).toUpperCase() + yy(m) + '-';
  return pre + String(src(d, rf ? 'rf' : 'wd').filter((w) => w.id.indexOf(pre) === 0).length + 1).padStart(2, '0');
}

/** Invoices the dispute can link to: tax invoices of the courier in the month. */
export const linkable = (d: AppData, n: NewWdForm) => d.inv.filter((i) => i.cr === n.cr && i.m === n.m && i.type === 'Tax invoice');

export function newWdView(d: AppData, n: NewWdForm) {
  const C = d.couriers;
  const sh = wdSheets(n, d);
  const tot = r2(sh.reduce((a, x) => a + x.total, 0));
  const cos = [...new Set(sh.map((x) => x.co))];
  const ok = n.file === 'ok';
  const rf = n.mod === 'rf';
  return {
    title: rf ? 'New Refund Claim' : 'New Dispute',
    fileT: rf ? 'Refund claim Excel file (AWB list)' : 'Final weight dispute Excel file',
    invs: linkable(d, n).map((i) => ({ id: i.id, t: i.id + ' · ' + i.co, on: !!n.inv[i.id] })),
    proofT: n.proofs ? n.proofs + ' proof file' + (n.proofs > 1 ? 's' : '') + ' added · click to add another' : 'Click to add PDFs, photos or scale images',
    fileName: n.real ? n.real.file.name : rf ? n.rtype.split(' ')[0] + '_refund_claims.xlsx' : n.cr === 'SR' ? 'Shiprocket_Weight_Dispute_November.xlsx' : 'Final_weight_dispute.xlsx',
    colOptions: n.real ? realColumns(n) : rf ? ['Claim amount', 'Declared value', 'Forward + RTO freight'] : ['Weight difference charge', 'Charged amount', 'Excess weight amount'],
    skipped: n.real ? n.real.sheets.filter((x) => x.awb === 0).map((x) => x.name + (x.note ? ' (' + x.note + ')' : '')) : [],
    colNote: 'Remembered for ' + C[n.cr].n,
    sheets: sh.map((x) => {
      const i = d.inv.find((y) => y.id === x.name);
      return { name: x.name, awb: x.awb, total: inr(x.total), match: rf ? 'No invoice needed' : i ? 'Invoice of ' + i.co : 'No invoice match' };
    }),
    tot,
    sumT: sh.length + ' sheet' + (sh.length > 1 ? 's' : '') + ' · ' + sh.reduce((a, x) => a + x.awb, 0) + ' AWBs · ' + inr(tot),
    canSplit: ok && cos.length > 1 && !n.noSplit,
    splitT: sh.map((x) => x.name + ' is ' + x.co).join(', ') + ' → create ' + sh.length + ' disputes?',
    createT: rf ? 'Create refund claim' : 'Create dispute',
    idT: mkWdId(d, n.cr, n.co, n.m, n.mod),
  };
}

/** After the simulated read: tick the linked invoices whose number matches a sheet name. */
export function afterRead(d: AppData, n: NewWdForm): Partial<NewWdForm> {
  const li = linkable(d, n);
  const inv = { ...n.inv };
  wdSheets(n, d).forEach((x) => {
    if (li.find((i) => i.id === x.name)) inv[x.name] = true;
  });
  return { file: 'ok', inv };
}

const fileNameFor = (d: AppData, n: NewWdForm) =>
  n.real
    ? n.real.file.name
    : n.mod === 'rf'
    ? d.couriers[n.cr].n.replace(/ /g, '') + '_' + n.rtype.split(' ')[0] + '_Refund_' + n.m.slice(0, 3) + '.xlsx'
    : n.cr === 'SR'
      ? 'Shiprocket_Weight_Dispute_November.xlsx'
      : d.couriers[n.cr].n.replace(/ /g, '') + '_' + n.co + '_Weight_Dispute_' + n.m.slice(0, 3) + '.xlsx';

/** Add a dispute or refund claim (prototype addWd). */
function addWd(d: AppData, me: string, o: Partial<Dispute> & Pick<Dispute, 'id' | 'cr' | 'co' | 'm' | 'inv' | 'awb' | 'amt' | 'file'>): Dispute {
  const w: Dispute = {
    mod: 'wd', st: 'New', acc: null, rej: null, recv: null, cn: null, held: false, rejPaid: false, dates: { New: TODAY }, rem: null, ref: '', awbs: [], by: me,
    ...o,
  };
  src(d, w.mod).unshift(w);
  log(d, me, w.mod === 'rf' ? 'Refund claim created' : 'Dispute created', w.id, inr(w.amt) + ' · ' + w.awb + ' AWBs');
  return w;
}

/** A weight dispute made from flagged reconciliation rows (prototype pushRecon). Returns its id. */
export function createReconDispute(d: AppData, me: string, cr: string, awbs: string[], amt: number) {
  const m = DEFAULT_MONTH;
  const id = mkWdId(d, cr, 'DIPL', m);
  addWd(d, me, { id, cr, co: 'DIPL', m, inv: [], awb: awbs.length, amt, file: d.couriers[cr].n.replace(/ /g, '') + '_recon_dispute_' + m.slice(0, 3) + '.xlsx', awbs });
  return id;
}

/** Why "Create" is refused, or ''. */
export function createError(n: NewWdForm) {
  if (n.file !== 'ok') return 'Add the final weight dispute Excel file.';
  if (n.real && !wdSheets(n).length) return 'No AWBs were found in this file. Check that it has an AWB column.';
  if (!num(n.amt)) return 'Enter the total dispute amount.';
  return '';
}

/**
 * Real data: AWBs of the chosen file already in another dispute (or, for a refund, another refund claim) of the same
 * courier. The backend refuses those too: the same money would be claimed twice.
 */
export function duplicateAwbError(d: AppData, n: NewWdForm): string {
  if (!n.real) return '';
  const mine = new Set(n.real.sheets.flatMap((x) => x.awbs).map((a) => String(a).trim().toUpperCase()).filter(Boolean));
  if (!mine.size) return '';
  const list = (n.mod === 'rf' ? d.rfs : d.wds) as Dispute[];
  for (const w of list) {
    if (w.cr !== n.cr) continue;
    const same = (w.awbs ?? []).map((a) => String(a).trim().toUpperCase()).filter((a) => mine.has(a));
    if (same.length) {
      return same.length + (same.length > 1 ? ' AWBs are' : ' AWB is') + ' already in ' + (n.mod === 'rf' ? 'refund claim ' : 'dispute ') + w.id +
        ' (for example ' + same[0] + '). Take ' + (same.length > 1 ? 'them' : 'it') + ' out of the file, or add to ' + w.id + ' instead.';
    }
  }
  return '';
}

/** Create one dispute / refund claim (recipe). Returns nothing; the id is newWdView().idT. */
export function createDispute(d: AppData, me: string, n: NewWdForm) {
  const isR = n.mod === 'rf';
  const sh = wdSheets(n, d);
  addWd(d, me, {
    id: mkWdId(d, n.cr, n.co, n.m, n.mod), cr: n.cr, co: n.co, m: n.m,
    inv: isR ? [] : Object.keys(n.inv).filter((k) => n.inv[k]),
    awb: sh.reduce((a, x) => a + x.awb, 0), amt: num(n.amt), file: fileNameFor(d, n), ref: n.ref, proofs: n.proofs,
    ...(isR ? { mod: 'rf' as const, rtype: n.rtype } : {}),
    ...realExtras(n, n.real?.sheets.filter((x) => x.awb > 0) ?? []),
  });
}

/** Real data: the AWB list, files and remarks a new dispute keeps. */
function realExtras(n: NewWdForm, sheets: DisputeSheet[]): Partial<Dispute> {
  if (!n.real) return {};
  return {
    awbs: sheets.flatMap((x) => x.awbs).slice(0, 20000),
    files: { file: n.real.file, ...(n.proofFiles?.length ? { proofs: n.proofFiles } : {}) },
    ...(n.rem.trim() ? { note: n.rem.trim() } : {}),
  };
}

/** The ids createSplit will make, and the one to open (the DIPL one, else the first). */
export function splitPlan(d: AppData, n: NewWdForm) {
  const sh = wdSheets(n, d);
  const ids: string[] = [];
  const counts: Record<string, number> = {};
  sh.forEach((x) => {
    const pre = 'WD-' + n.cr + '-' + x.co + '-' + n.m.slice(0, 3).toUpperCase() + yy(n.m) + '-';
    counts[pre] = (counts[pre] ?? d.wds.filter((w) => w.id.indexOf(pre) === 0).length) + 1;
    ids.push(pre + String(counts[pre]).padStart(2, '0'));
  });
  const k = sh.findIndex((x) => x.co === 'DIPL');
  return { ids, open: ids[k >= 0 ? k : 0], n: sh.length };
}

/** One dispute per company sheet (recipe). */
export function createSplit(d: AppData, me: string, n: NewWdForm) {
  const fname = fileNameFor(d, n);
  wdSheets(n, d).forEach((x) =>
    addWd(d, me, {
      id: mkWdId(d, n.cr, x.co, n.m), cr: n.cr, co: x.co, m: n.m, inv: [x.name], awb: x.awb, amt: x.total, file: fname, ref: n.ref, proofs: n.proofs,
      ...realExtras(n, n.real?.sheets.filter((s) => s.name === x.name) ?? []),
    }),
  );
}

// ---------- dispute page ----------

export type ActKey = 'mail' | 'final' | 'cnreq' | 'cn';

export function disputeActions(w: Dispute, can: (k: 'wd' | 'wdFinal') => boolean) {
  const isR = w.mod === 'rf';
  const acts: { key: ActKey; t: string; primary: boolean }[] = [];
  if (w.st === 'New' && can('wd')) acts.push({ key: 'mail', t: isR ? 'Send refund claim mail' : 'Send dispute mail', primary: true });
  if (w.st === 'Dispute Raised' && can('wdFinal')) acts.push({ key: 'final', t: isR ? 'Mark Refund Final' : 'Mark Dispute Final', primary: true });
  if (w.st === 'Dispute Final' && can('wd')) acts.push({ key: 'cnreq', t: 'Send CN request', primary: false });
  if (w.st === 'Dispute Final' && can('wdFinal')) acts.push({ key: 'cn', t: 'Record CN Received', primary: true });
  return acts;
}

export interface Line {
  key: string;
  a: string;
  b: string;
  c: string;
  pill?: string;
  tone?: Tone;
  mailId?: string;
  download?: string;
  /** Real data: a link to the uploaded file. */
  href?: string;
}

export function disputeView(d: AppData, w: Dispute) {
  const C = d.couriers;
  const isR = w.mod === 'rf';
  const r = w.rem;
  const k = STS.indexOf(w.st);
  const tones: Tone[] = ['grey', 'amber', 'purple', 'green'];
  const DK = ['New', 'Raised', 'Final', 'CN'] as const;

  const notes: { t: string; tone: Tone }[] = [];
  if ((w.rej ?? 0) > 0)
    notes.push({
      t: w.held
        ? inr(w.rej!) + ' rejected · now payable to courier' + (w.rejPaid ? ' · paid' : '. It is on ' + C[w.cr].n + "'s unpaid list in Make Payment.")
        : inr(w.rej!) + (isR ? ' rejected by the courier.' : ' rejected · it was not held back from any payment, so nothing is payable.'),
      tone: 'amber',
    });
  if (w.st === 'Dispute Final') notes.push({ t: 'CN expected · ' + inr(w.acc ?? 0), tone: 'purple' });
  if (w.cn && Math.abs(w.cn.amt - (w.acc ?? 0)) > 0.005)
    notes.push({ t: 'CN amount ' + inr(w.cn.amt) + ' differs from the accepted amount ' + inr(w.acc ?? 0) + ' by ' + inr(Math.abs(w.cn.amt - (w.acc ?? 0))), tone: 'amber' });

  const mails: Line[] = d.mails
    .filter((m) => m.wd === w.id)
    .map((m) => ({ key: m.id, a: m.type + ' · ' + m.subj, b: m.dt + ' · ' + m.by + ' · to ' + m.to.join(', '), c: '', pill: m.st, tone: mailTone(m.st), mailId: m.id }));
  if (w.dates.Final)
    mails.unshift({
      key: 'reply', a: 'Courier reply · Re: ' + (w.subj || w.id), b: w.dates.Final + ' · from ' + d.mailIds[w.cr].wd.primary[0],
      c: 'Final answer: accepted ' + inr(w.acc ?? 0) + ', rejected ' + inr(w.rej || 0) + '.', pill: 'Received', tone: 'grey',
    });
  const F = w.files;
  const url = fileUrl;
  const files: Line[] = F?.file
    ? [{ key: 'f', a: isR ? 'Refund claim Excel' : 'Final weight dispute Excel', b: F.file.name + ' · ' + w.awb + ' AWBs · uploaded ' + w.dates.New, c: '', href: url(F.file.uid) }]
    : [{ key: 'f', a: isR ? 'Refund claim Excel' : 'Final weight dispute Excel', b: w.file + ' · ' + w.awb + ' AWBs · uploaded ' + w.dates.New, c: '', download: w.file }];
  if (F?.proofs?.length) F.proofs.forEach((p, k) => files.push({ key: 'p' + k, a: 'Supporting proof', b: p.name, c: '', href: url(p.uid) }));
  else if (w.proofs) files.push({ key: 'p', a: 'Supporting proofs', b: w.proofs + ' file' + (w.proofs > 1 ? 's' : ''), c: '' });
  if (F?.reply) files.push({ key: 'r', a: "Courier's final reply", b: F.reply.name + ' · ' + (w.dates.Final ?? ''), c: '', href: url(F.reply.uid) });
  else if (w.dates.Final && !F) files.push({ key: 'r', a: "Courier's final reply", b: 'Courier_final_reply.eml · ' + w.dates.Final, c: '' });
  if (w.cn) {
    if (F?.cnPdf) files.push({ key: 'cp', a: 'CN PDF copy', b: F.cnPdf.name + ' · ' + w.cn.d, c: '', href: url(F.cnPdf.uid) });
    else files.push({ key: 'cp', a: 'CN PDF copy', b: w.cn.no + '.pdf · ' + w.cn.d, c: '' });
    if (F?.cnXls) files.push({ key: 'cx', a: 'CN Excel file', b: F.cnXls.name, c: '', href: url(F.cnXls.uid) });
    else if (w.cn.xls) files.push({ key: 'cx', a: 'CN Excel file', b: w.cn.no + '.xlsx', c: '' });
  }
  const hist: Line[] = [];
  if (w.dates.CN) hist.push({ key: 'h4', a: 'CN Received', b: w.dates.CN, c: 'Credit note ' + w.cn!.no + ' for ' + inr(w.cn!.amt) + (w.cn!.rem ? ' · ' + w.cn!.rem : '') });
  if (w.dates.Final) hist.push({ key: 'h3', a: 'Dispute Final', b: w.dates.Final, c: 'Accepted ' + inr(w.acc ?? 0) + ' · rejected ' + inr(w.rej || 0) + (w.finRem ? ' · ' + w.finRem : '') });
  if (w.dates.Raised) hist.push({ key: 'h2', a: 'Dispute Raised', b: w.dates.Raised, c: w.raisedBy ? 'Dispute mail sent to the courier outside the app · recorded by ' + w.raisedBy : 'Dispute mail sent to the courier' });
  hist.push({ key: 'h1', a: 'New', b: w.dates.New ?? '', c: 'Final weight dispute file uploaded' + (w.ref ? ' · ref ' + w.ref : '') + (w.note ? ' · ' + w.note : '') });
  if (isR)
    hist.forEach((h) => {
      h.a = h.a.replace('Dispute', 'Refund');
      h.c = h.c.replace('Dispute mail', 'Refund claim mail').replace('Final weight dispute file', 'Refund claim file');
    });

  const cnA = w.cn ? w.cn.amt : 0;
  const pend = w.st === 'CN Received' ? Math.max(0, r2((w.acc ?? 0) - cnA)) : w.st === 'Dispute Final' ? w.acc ?? 0 : w.amt;
  return {
    backT: isR ? '◀ Refund Claims' : '◀ All Disputes',
    // Real data: hand-entered disputes are the second tab of Weight Disputes (the first is the reconciliation register).
    backTo: isR ? '/refunds' : d.demo ? '/disputes' : '/disputes?tab=manual',
    party: C[w.cr].p,
    tags: [w.co, w.m, w.awb.toLocaleString('en-IN') + ' AWBs'].concat(w.ref ? ['Ref ' + w.ref] : []),
    st: stLab(w, w.st),
    tone: wdTone(w.st),
    notes,
    remLine:
      w.st === 'Dispute Raised' && r
        ? r.paused ? 'Reminders paused' : r.failed ? 'Last reminder bounced · next on ' + r.next.slice(0, 6) : (r.log.length ? 'Reminder ' + r.log.length + ' sent · ' : '') + 'next on ' + r.next.slice(0, 6)
        : '',
    steps: STS.map((t, j) => ({ n: j + 1, t: stLab(w, t), d: w.dates[DK[j]] || '', on: j <= k, cur: j === k, done: j < k, color: `var(--${tones[j]}-fg)` })),
    tabs: [
      ['thread', 'Mail thread (' + mails.length + ')'],
      ['files', 'Files (' + files.length + ')'],
      ['history', 'Status history'],
    ] as [string, string][],
    lines: { thread: mails, files, history: hist } as Record<string, Line[]>,
    linesEmpty: { thread: 'No mail yet. Send the dispute mail to raise it with the courier.', files: '', history: '' } as Record<string, string>,
    money: [
      [isR ? 'Claimed' : 'Disputed', inr(w.amt)],
      ['Accepted', w.acc != null ? inr(w.acc) : '–'],
      ['Rejected', w.rej != null ? inr(w.rej) : '–'],
      ['CN received', w.cn ? inr(w.cn.amt) : '–'],
      ['Pending', inr(pend), true],
    ].map(([l, v, s]) => ({ l: l as string, v: v as string, strong: !!s })),
  };
}

/** Refund type change on the dispute page (recipe). */
export function setRefundType(d: AppData, me: string, id: string, t: RefundType) {
  const w = findW(d, id);
  if (!w || w.rtype === t) return;
  log(d, me, 'Refund type changed', w.id, w.rtype + ' → ' + t);
  w.rtype = t;
}

// ---------- Reminders card ----------

export function reminderCard(d: AppData, w: Dispute) {
  const r = w.rem;
  const stopped = !!r?.stopped;
  const active = !!r && !stopped && w.st === 'Dispute Raised';
  const tone: Tone = !r ? 'grey' : stopped ? 'green' : r.paused ? 'amber' : r.failed ? 'red' : 'blue';
  const D = d.remDef;
  const base = {
    tone,
    stateT: !r ? 'Not set' : stopped ? 'Stopped' : r.paused ? 'Paused' : r.failed ? 'Failed' : 'Scheduled',
    active,
    msg: !r
      ? 'Reminders start when the dispute mail is sent. Default: every ' + D.freq + ' days at ' + D.time + ' IST' + (D.skip ? ', skipping Sundays.' : '.')
      : stopped ? r.stopped! : r.failed ? 'The last reminder bounced. Fix the address in Courier Mail IDs, then use Send now.' : '',
    log: r ? r.log.slice().reverse().map((l) => ({ n: l.n, d: l.d, to: remTo(d, w).length + ' recipients', st: l.st, tone: mailTone(l.st) })) : [],
  };
  if (!active || !r) return { ...base, freq: 0, custom: '', start: '', time: '', skip: false, to: [] as string[], nextT: '', nextSub: '', pauseT: '' };
  return {
    ...base,
    freq: r.freq,
    custom: [3, 5, 7].includes(r.freq) ? '' : String(r.freq),
    start: r.start || (r.log.length ? r.log[0].d.split(',')[0] : r.next),
    time: r.time,
    skip: r.skip,
    to: remTo(d, w),
    nextT: r.paused ? 'Paused' : r.next + ', ' + r.time + ' IST',
    nextSub: 'Reminder ' + (r.log.length + 1) + ' · dispute open ' + daysSince(w.dates.Raised!) + ' days',
    pauseT: r.paused ? 'Resume' : 'Pause',
  };
}

/** Recompute the next reminder after a schedule change and log it (prototype upd()). */
function reschedule(d: AppData, me: string, w: Dispute) {
  const r = w.rem!;
  if (!r.paused) {
    const last = r.log.length ? r.log[r.log.length - 1].d : w.dates.Raised!;
    let nx = addDays(last, r.freq, r.skip);
    if (daysSince(nx) > 0) nx = TODAY;
    r.next = nx;
  }
  log(d, me, 'Reminder settings changed', w.id, 'Every ' + r.freq + ' days · ' + r.time);
}

const withRem = (d: AppData, id: string, fn: (w: Dispute) => void) => {
  const w = findW(d, id);
  if (w?.rem) fn(w);
};

export const setFreq = (d: AppData, me: string, id: string, f: number) => withRem(d, id, (w) => ((w.rem!.freq = f), reschedule(d, me, w)));
export const toggleSkip = (d: AppData, me: string, id: string) => withRem(d, id, (w) => ((w.rem!.skip = !w.rem!.skip), reschedule(d, me, w)));
export const setStart = (d: AppData, id: string, v: string) => withRem(d, id, (w) => (w.rem!.start = v));
export const setTime = (d: AppData, id: string, v: string) => withRem(d, id, (w) => (w.rem!.time = v));
export const setRecipients = (d: AppData, id: string, to: string[]) => withRem(d, id, (w) => (w.rem!.to = to));
/** Pause or resume from the card: resuming reschedules (and logs); pausing does not log. */
export const togglePause = (d: AppData, me: string, id: string) =>
  withRem(d, id, (w) => {
    w.rem!.paused = !w.rem!.paused;
    if (!w.rem!.paused) reschedule(d, me, w);
  });
/** Resume from the Reminders list. */
export const resumeFromList = (d: AppData, me: string, id: string) =>
  withRem(d, id, (w) => {
    w.rem!.paused = false;
    w.rem!.next = addDays(TODAY, w.rem!.freq, w.rem!.skip);
    log(d, me, 'Reminders resumed', w.id, '');
  });

/** Mail status for the current mail mode: saved, sent (test) or delivered (live). */
export const modeStatus = (d: AppData): MailStatus => (d.mailMode === 'Save only' ? 'Saved' : d.mailMode === 'Test' ? 'Sent' : 'Delivered');

/** Template fields for dispute mails (prototype wdCtx). */
export function wdCtx(d: AppData, w: Dispute): Record<string, string | number> {
  return {
    courier: d.couriers[w.cr].n, party_name: d.couriers[w.cr].p, company: w.co, month: w.m, invoice_no: w.inv.join(', ') || '–',
    awb_count: w.awb, dispute_amount: inr(w.amt), dispute_id: w.id, refund_type: w.rtype || '', accepted_amount: inr(w.acc || 0),
    n: (w.rem ? w.rem.log.length : 0) + 1, days_open: w.dates.Raised ? daysSince(w.dates.Raised) : 0,
  };
}

/** Write a dispute-side mail to Mail History (prototype mailRec for wdr/rfr/cnreq). */
export function mailRecDispute(d: AppData, me: string, kind: 'wdr' | 'rfr' | 'cnreq', w: Dispute, x: Partial<Mail> & Pick<Mail, 'to' | 'cc' | 'subj' | 'body' | 'att' | 'st'>) {
  const T = { wdr: 'Dispute raise', rfr: 'Refund raise', cnreq: 'CN request' };
  d.mails.unshift({
    id: 'M' + (d.mails.length + 1), dt: NOW, mod: w.mod === 'rf' ? 'Refund' : 'Weight Dispute', type: T[kind], cr: w.cr, co: w.co, ref: w.id,
    inv: w.inv.slice(), pay: null, wd: w.id, by: me, reason: '', ...x,
  });
}

/** "Send now": the next reminder, in the same thread, saved or sent by the mail mode (recipe). */
export function sendReminder(d: AppData, me: string, id: string) {
  const w = findW(d, id);
  if (!w?.rem) return;
  const r = w.rem;
  const n = r.log.length + 1;
  const st = modeStatus(d);
  const ctx = wdCtx(d, w);
  const ids = mIds(d, w.cr, w.mod === 'rf' ? 'rf' : 'wd');
  r.log.push({ n, d: NOW, st });
  r.failed = false;
  r.next = addDays(TODAY, r.freq, r.skip);
  mailRecDispute(d, me, 'wdr', w, {
    type: 'Reminder ' + n, to: ids.primary.concat(ids.add), cc: ids.cc.concat(ids.internal),
    subj: 'Re: ' + (w.subj || fill(d.tpl.wdr.subj, ctx)), body: fill(d.tpl.wdrem.body, ctx), att: [], st,
  });
  log(d, me, 'Reminder sent', w.id, 'Reminder ' + n);
  note(d, 'Reminder ' + n + ' sent · ' + w.id);
}

/**
 * Real data, email sending off: record that the dispute (or refund claim) was sent to the courier from your own
 * mailbox. New → Dispute Raised, reminders scheduled by the reminder defaults (they are tracked, not sent).
 */
export function markRaised(d: AppData, me: string, id: string, date: string, subj: string) {
  const w = findW(d, id);
  if (!w || w.st !== 'New') return;
  const D = d.remDef;
  w.st = 'Dispute Raised';
  w.dates.Raised = date || TODAY;
  w.raisedBy = me;
  if (subj.trim()) w.subj = subj.trim();
  const fq = D.over[w.cr] || D.freq;
  const first = parseInt(D.first, 10);
  w.rem = { freq: fq, time: D.time, skip: D.skip, paused: false, log: [], next: addDays(w.dates.Raised, first > 0 ? first : fq, D.skip), to: remTo(d, w) };
  log(d, me, 'Status changed', w.id, 'New → ' + (w.mod === 'rf' ? 'Refund Raised' : 'Dispute Raised') + ' · sent outside the app');
}

/** Real data, email sending off: record a reminder you sent yourself; the next one moves on by the frequency. */
export function logReminderSent(d: AppData, me: string, id: string) {
  const w = findW(d, id);
  if (!w?.rem) return;
  const r = w.rem;
  const n = r.log.length + 1;
  r.log.push({ n, d: NOW, st: 'Sent' });
  r.failed = false;
  r.next = addDays(TODAY, r.freq, r.skip);
  log(d, me, 'Reminder recorded', w.id, 'Reminder ' + n + ' sent outside the app');
}

export const reminderToast = (d: AppData, w: Dispute) => {
  const st = modeStatus(d);
  const n = (w.rem?.log.length ?? 0) + 1;
  return st === 'Saved' ? 'Save only mode: reminder ' + n + ' saved, not sent' : 'Reminder ' + n + ' sent to ' + d.couriers[w.cr].n;
};

// ---------- Dispute Final and CN Received forms ----------

export interface FinalForm {
  acc: string;
  rej: string | null;
  recv: string;
  date: string;
  reply: boolean;
  rem: string;
  err: string;
  /** Real data: the uploaded reply. */
  replyFile?: FileRef;
}
export const newFinalForm = (): FinalForm => ({ acc: '', rej: null, recv: '', date: TODAY, reply: false, rem: '', err: '' });

export function finalView(w: Dispute, f: FinalForm) {
  const isR = w.mod === 'rf';
  const acc = num(f.acc);
  const rej = f.rej == null ? Math.max(0, r2(w.amt - acc)) : num(f.rej);
  const notes: { t: string; tone: Tone }[] = [];
  if (f.acc.trim()) {
    notes.push({ t: 'CN expected · ' + inr(acc), tone: 'purple' });
    if (rej > 0) notes.push({ t: w.held ? inr(rej) + ' rejected · now payable to courier' : inr(rej) + (isR ? ' rejected by the courier' : ' rejected · not held back from any payment yet'), tone: 'amber' });
  }
  return {
    acc, rejN: rej,
    title: (isR ? 'Refund Final · ' : 'Dispute Final · ') + w.id,
    saveT: isR ? 'Save as Refund Final' : 'Save as Dispute Final',
    orig: inr(w.amt),
    rej: f.rej == null ? rej.toFixed(2) : f.rej,
    replyT: f.reply ? 'Courier_final_reply.eml · attached' : 'Click to attach mail / file',
    notes,
    err: f.acc.trim() ? '' : 'Enter the amount accepted by the courier.',
  };
}

/** Save as Dispute Final (recipe): accepted / rejected, reminders stop. */
export function saveFinal(d: AppData, me: string, id: string, f: FinalForm) {
  const w = findW(d, id);
  if (!w) return;
  const v = finalView(w, f);
  Object.assign(w, { acc: v.acc, rej: v.rejN, recv: f.recv.trim() ? num(f.recv) : v.acc, st: 'Dispute Final', finRem: f.rem.trim() });
  w.dates.Final = f.date;
  if (f.replyFile) w.files = { ...w.files, reply: f.replyFile };
  if (w.rem) {
    w.rem.stopped = 'Reminders stopped: dispute finalised on ' + f.date.slice(0, 6);
    w.rem.next = '';
  }
  log(d, me, 'Dispute finalised', w.id, 'Dispute Raised → Dispute Final · accepted ' + inr(v.acc) + ' · rejected ' + inr(v.rejN));
  note(d, 'Dispute finalised · ' + w.id);
}

export interface CnForm {
  no: string;
  date: string;
  amt: string;
  pdf: boolean;
  xls: boolean;
  rem: string;
  err: string;
  /** Real data: the uploaded credit note PDF and Excel. */
  pdfFile?: FileRef;
  xlsFile?: FileRef;
}
export const newCnForm = (w: Dispute): CnForm => ({ no: '', date: TODAY, amt: w.acc != null ? w.acc.toFixed(2) : '', pdf: false, xls: false, rem: '', err: '' });

export function cnView(w: Dispute, c: CnForm) {
  const amt = num(c.amt);
  const df = r2(amt - (w.acc || 0));
  return {
    amt,
    accT: inr(w.acc || 0),
    pdfT: c.pdf ? 'credit_note.pdf · attached' : 'Click to attach the CN PDF',
    xlsT: c.xls ? 'credit_note.xlsx · attached' : 'Click to attach an Excel',
    diff: c.amt.trim() && Math.abs(df) > 0.005 ? 'CN amount ' + inr(amt) + ' is ' + inr(Math.abs(df)) + (df < 0 ? ' less' : ' more') + ' than the accepted amount ' + inr(w.acc || 0) : '',
    err: !c.no.trim() || !amt ? 'Enter the CN number and amount.' : !c.pdf ? 'The CN PDF copy is required.' : '',
  };
}

/** Save as CN Received (recipe). */
export function saveCn(d: AppData, me: string, id: string, c: CnForm) {
  const w = findW(d, id);
  if (!w) return;
  const amt = num(c.amt);
  w.cn = { no: c.no.trim(), d: c.date, amt, xls: c.xls ? 1 : 0, rem: c.rem.trim() };
  if (c.pdfFile || c.xlsFile) w.files = { ...w.files, ...(c.pdfFile ? { cnPdf: c.pdfFile } : {}), ...(c.xlsFile ? { cnXls: c.xlsFile } : {}) };
  w.st = 'CN Received';
  w.dates.CN = c.date;
  log(d, me, 'CN recorded', w.id, 'Dispute Final → CN Received · ' + w.cn.no + ' · ' + inr(amt));
  note(d, 'CN received · ' + w.cn.no);
}

// ---------- Reminders and CN Register lists ----------

export const REM_ORDER = ['Failed', 'Due today', 'Due this week', 'Scheduled', 'Paused', 'Stopped'] as const;
export type RemState = (typeof REM_ORDER)[number];
export const REM_TONE: Record<RemState, Tone> = { Failed: 'red', 'Due today': 'amber', 'Due this week': 'blue', Scheduled: 'blue', Paused: 'grey', Stopped: 'green' };

export function reminderRows(d: AppData) {
  return d.wds
    .concat(d.rfs)
    .filter((w) => w.rem)
    .map((w) => {
      const r = w.rem!;
      const dn = r.next ? -daysSince(r.next) : 99;
      const st: RemState = r.stopped ? 'Stopped' : r.paused ? 'Paused' : r.failed ? 'Failed' : dn <= 0 ? 'Due today' : dn <= 7 ? 'Due this week' : 'Scheduled';
      return { w, r, st };
    })
    .sort((a, b) => REM_ORDER.indexOf(a.st) - REM_ORDER.indexOf(b.st))
    .map(({ w, r, st }) => ({
      w, st,
      reminder: st === 'Stopped' ? r.log.length + ' sent' : 'Reminder ' + (r.log.length + 1),
      due: st === 'Stopped' || st === 'Paused' ? '–' : r.next + ', ' + r.time,
      days: w.st === 'Dispute Raised' ? String(daysSince(w.dates.Raised!)) : '–',
      ids: remTo(d, w).length + ' IDs',
      action: st === 'Stopped' ? '' : st === 'Paused' ? 'Resume' : 'Send now',
    }));
}

export function cnRows(d: AppData) {
  return d.wds
    .concat(d.rfs)
    .filter((w) => w.cn)
    .map((w) => ({ w, files: w.cn!.xls ? 'PDF · XLS' : 'PDF', filesTone: (w.cn!.xls ? 'green' : 'red') as Tone }));
}

export const monthIndex = (m: string) => MS.indexOf(m);
