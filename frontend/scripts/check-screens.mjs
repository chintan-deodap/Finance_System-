// Compares the built screens with the prototype itself: the same seed data goes through the
// prototype's own view functions (vReg, vInv, vUp, vGen) and actions, and through the port's
// view models and recipes; every text, number and status colour must match.
// Run: npm run check:screens
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'docs', 'DeoDap-Finance-UI-Preview.html'), 'utf8');
const src = html.match(/<script type="text\/x-dc" data-dc-script[^>]*>([\s\S]*?)<\/script>/)[1];

function DCLogic() {}
DCLogic.prototype.setState = function (p) {
  Object.assign(this.state, typeof p === 'function' ? p(this.state) : p);
};
// The stub keeps what the prototype builds (the dashboard draws its CN line with createElement).
const Component = new Function('DCLogic', 'React', src + '\n;return Component;')(DCLogic, { createElement: (t, props, ...ch) => ({ t, props, ch }) });
/** A fresh prototype with its seed data; toasts, scrolling and re-renders are no-ops. */
function mkProto(pdfRead = 'All high confidence') {
  const p = new Component();
  p.props = { role: 'Super Admin', theme: 'Light', mailMode: 'Save only', pdfRead };
  p.toast = () => {};
  p.bump = () => {};
  return p;
}
globalThis.window = { scrollTo() {} };

const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
const L = (p) => server.ssrLoadModule(p);
const { buildSeed } = await L('/src/data/seed.ts');
const reg = await L('/src/screens/invoices/registerModel.ts');
const im = await L('/src/screens/invoices/invoiceModel.ts');
const act = await L('/src/store/actions.ts');
const { allInvoiceRows } = await L('/src/screens/invoices/AllInvoices.tsx');
const { pill } = await L('/src/lib/colors.ts');
const cal = await L('/src/lib/calendar.ts');
const { MS } = cal;
const { inr } = await L('/src/lib/money.ts');
const pm = await L('/src/screens/payments/payModel.ts');
const plist = await L('/src/screens/payments/PaymentLists.tsx');
const lf = await L('/src/components/listFilter.ts');
const dm = await L('/src/screens/disputes/disputeModel.ts');
const mm = await L('/src/mail/mailModel.ts');
const sm = await L('/src/screens/settings/settingsModel.ts');
const permsMod = await L('/src/store/permissions.ts');
const dash = await L('/src/screens/dashboard/dashModel.ts');
const rep = await L('/src/screens/dashboard/reportsModel.ts');
const exp = await L('/src/lib/export.ts');
const { RATE_DATA } = await L('/src/data/rateData.ts');
const rates = await L('/src/lib/rates.ts');
const rm = await L('/src/screens/rates/ratesModel.ts');
const rec = await L('/src/screens/recon/reconModel.ts');
const navMod = await L('/src/layout/nav.ts');
const ME = 'Hardik Vora';

let checks = 0;
let failed = 0;
const J = (x) => JSON.parse(JSON.stringify(x));
function diff(a, b, p, out) {
  if (out.length > 5) return;
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) out.push(`${p}: prototype ${JSON.stringify(a)} ≠ port ${JSON.stringify(b)}`);
  else if (a && typeof a === 'object') for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], `${p}.${k}`, out);
  else if (a !== b) out.push(`${p}: prototype ${JSON.stringify(a)} ≠ port ${JSON.stringify(b)}`);
}
function same(label, a, b, quiet) {
  checks++;
  const out = [];
  diff(J(a), J(b), label, out);
  if (out.length) {
    failed++;
    console.log('FAIL', label);
    out.forEach((l) => console.log('     ', l));
  } else if (!quiet) console.log('ok  ', label);
  return !out.length;
}
const bg = (t) => pill(t).bg;

// ---------------- Month Register ----------------
console.log('— Month Register —');
const protoRow = (r) => ({
  no: r.no, acct: r.acct, date: r.date, amt: r.amt, co: r.co, isDN: r.isDN, hasWd: r.hasWd, wdT: r.wdT, wdBg: r.hasWd ? r.wdBg : '',
  wdMail: r.wdMail, payMail: r.payMail, tds: r.tds, net: r.net, st: r.st, stBg: r.stBg, part: r.part, partT: r.partT, rem: r.rem, remN: r.remN,
  files: [r.oRaw === 1, r.oPdf === 1, r.oVer === 1],
});
const portRow = (r) => ({
  no: r.no, acct: r.acct, date: r.date, amt: r.amt, co: r.co, isDN: r.isDN, hasWd: !!r.wdId, wdT: r.wdT, wdBg: r.wdId ? bg(r.wdTone) : '',
  wdMail: r.wdMail, payMail: r.payMail, tds: r.tds, net: r.net, st: r.st, stBg: bg(r.stTone), part: r.part, partT: r.partT, rem: r.rem, remN: r.remN,
  files: [r.files.raw, r.files.pdf, r.files.ver],
});
const protoGroup = (g) => ({ code: g.code, title: g.title, sub: g.sub, co: g.co, n: g.n, total: g.total, wd: g.wd, tds: g.tds, net: g.net, paidT: g.paidT, balT: g.balT, part: g.part, partT: g.partT, extraT: g.extraT, rows: g.rows.map(protoRow) });
const portGroup = (g) => ({ code: g.code, title: g.title, sub: g.sub, co: g.co, n: g.n, total: g.total, wd: g.wd, tds: g.tds, net: g.net, paidT: g.paidT, balT: g.balT, part: g.part, partT: g.partT, extraT: g.extraT, rows: g.rows.map(portRow) });
const protoReg = (r) => ({ stat: r.stat, note: r.note, empty: r.empty, emptyT: r.emptyT, has: r.has, noRows: r.noRows, tabs: r.tabs.map((t) => [t.t, t.n, t.dot]), groups: r.groups.map(protoGroup) });
const portReg = (v) => ({ stat: v.stat, note: v.note, empty: v.empty, emptyT: v.emptyT, has: v.has, noRows: v.noRows, tabs: v.tabs.map((t) => [t.label, t.n, `var(--${t.tone}-fg)`]), groups: v.groups.map(portGroup) });
{
  const P = mkProto();
  const D = buildSeed();
  let n = 0;
  let ok = 0;
  let rows = 0;
  for (const M of MS)
    for (const st of reg.REG_TABS) {
      P.state.month = M;
      P.state.regSt = st;
      const a = protoReg(P.vReg().reg);
      n++;
      if (same(`register ${M} · ${st || 'All'}`, a, portReg(reg.registerView(D, M, st)), true)) ok++;
      rows += a.groups.reduce((t, g) => t + g.rows.length, 0);
    }
  console.log(`${ok === n ? 'ok  ' : '    '} register: ${ok}/${n} month × status views identical (${rows} rows compared)`);

  let csv = null;
  P.csv = (name, heads, rows) => (csv = { name, heads, rows });
  for (const M of ['Oct 2026', 'Nov 2026', 'Dec 2026']) {
    P.state.month = M;
    P.state.regSt = 'New';
    P.regCsv();
    const t = reg.registerCsv(D, M);
    same(`register Excel ${M} (${t.rows.length} rows, all statuses)`, { name: csv.name, heads: csv.heads, rows: csv.rows }, { name: 'Month register ' + M, heads: t.heads, rows: t.rows });
  }
}

// ---------------- Invoice page ----------------
console.log('— Invoice page —');
{
  const P = mkProto();
  const D = buildSeed();
  let ok = 0;
  for (const i of D.inv) {
    P.state.invId = i.id;
    const per = {};
    const mine = {};
    for (const tab of ['files', 'payments', 'wd', 'mails', 'remarks', 'activity']) {
      P.state.invTab = tab;
      const iv = P.vInv().iv;
      if (tab === 'files') {
        Object.assign(per, {
          party: iv.party, tags: iv.tags, amt: iv.amt, st: iv.st, stBg: iv.stBg, part: iv.part, partT: iv.partT, reqInfo: iv.reqInfo, canReq: iv.canReq, canPay: iv.canPay,
          money: iv.money.map((m) => [m.l, m.v, m.fw === 600]), tabs: iv.tabs.map((t) => t.t),
          files: iv.files.map((f) => [f.label, f.ext, f.bg, f.name, f.meta, f.stamp, f.vers, f.upT]),
        });
      } else if (iv.isLines) per[tab] = [iv.lines.map((l) => [l.a, l.b, l.r ?? '', l.pill ?? '', l.pill ? l.bg : '']), iv.linesEmpty];
    }
    const h = im.invoiceHeader(D, i);
    const Ls = im.invoiceLines(D, i);
    const tabs = [['Files'], ['Payments', Ls.pays.length], ['Weight dispute', Ls.wd.length], ['Mails', Ls.mails.length], ['Remarks', i.rem.length], ['Activity']];
    Object.assign(mine, {
      party: h.party, tags: h.tags, amt: h.amt, st: h.st, stBg: bg(h.stTone), part: h.part, partT: h.partT, reqInfo: h.reqInfo,
      canReq: !h.done && !h.requested, canPay: !h.done,
      money: im.invoiceMoney(D, i).map((m) => [m.l, m.v, m.strong]), tabs: tabs.map(([t, n]) => t + (n ? ' (' + n + ')' : '')),
      files: im.invoiceSlots(i).map((s) => [s.label, s.ext, bg(s.tone), s.version ? s.name : 'Not uploaded yet', s.meta, s.stamp,
        s.version > 1 ? 'v' + s.version + ' current · ' + (s.version - 1) + ' older version' + (s.version > 2 ? 's' : '') + ' kept' : '', s.version ? 'Re-upload' : 'Upload']),
    });
    const ln = (arr, key) => [arr.map((l) => [l.a, l.b, l.r ?? '', l.pill ?? '', l.pill ? bg(l.tone) : '']), arr.length ? '' : im.LINE_EMPTY[key]];
    mine.payments = ln(Ls.pays, 'payments');
    mine.wd = ln(Ls.wd, 'wd');
    mine.mails = ln(Ls.mails, 'mails');
    mine.activity = ln(Ls.act, 'activity');
    if (same(`invoice ${i.id}`, per, mine, true)) ok++;
  }
  console.log(`${ok === D.inv.length ? 'ok  ' : '    '} invoice page: ${ok}/${D.inv.length} invoices identical (header, Money panel, tabs, files, payments, disputes, mails, activity)`);
}

// ---------------- Actions ----------------
console.log('— actions (prototype vs port, then the resulting data) —');
const stateOf = (s) => ({ inv: s.inv, reqs: s.reqs, audit: s.audit, notes: s.notes });
{
  // Request Payment over a mix: two couriers, one already requested, one paid.
  const P = mkProto();
  const D = buildSeed();
  const nov = D.inv.filter((i) => i.m === 'Nov 2026');
  const pick = [
    ...nov.filter((i) => i.st === 'New' && !i.req).slice(0, 3).map((i) => i.id),
    ...D.inv.filter((i) => i.req).slice(0, 1).map((i) => i.id),
    ...D.inv.filter((i) => i.st === 'Payment Done').slice(0, 1).map((i) => i.id),
  ];
  const nP = P.requestPay(pick);
  const nD = act.requestPay(D, ME, pick);
  same(`Request Payment on ${pick.length} invoices → ${nD} requests`, [nP, stateOf(P.state)], [nD, stateOf(D)]);
  same('Request Payment again on the same invoices creates none', P.requestPay(pick), act.requestPay(D, ME, pick));
  same('requestCount predicts the number created', act.requestCount(buildSeed(), pick), nP);
}
{
  const P = mkProto();
  const D = buildSeed();
  const ids = D.inv.filter((i) => i.m === 'Nov 2026').slice(0, 4).map((i) => i.id);
  P.state.sel = Object.fromEntries(ids.map((k) => [k, true]));
  P.state.month = 'Nov 2026';
  P.state.bulkRem = 'Checked with courier';
  P.vReg().reg.addBulk();
  act.addBulkRemark(D, ME, ids, 'Checked with courier');
  same('Bulk add remark on 4 invoices', stateOf(P.state), stateOf(D));
}
{
  const P = mkProto();
  const D = buildSeed();
  const id = D.inv.find((i) => i.f.ver === 0 && i.f.pdf === 1).id;
  P.state.invId = id;
  P.state.invTab = 'files';
  for (const k of [0, 1, 2, 2]) P.vInv().iv.files[k].up();
  for (const [k, label] of [['raw', 'Invoice raw Excel'], ['pdf', 'Invoice PDF copy'], ['ver', 'Verified invoice Excel'], ['ver', 'Verified invoice Excel']]) act.uploadInvoiceFile(D, ME, id, k, label);
  same(`File upload + re-upload on ${id} (versions, verified stamp, activity, audit)`, stateOf(P.state), stateOf(D));
  P.state.remText = 'Courier confirmed the rate';
  P.vInv().iv.addRem();
  act.addRemark(D, ME, id, 'Courier confirmed the rate');
  same('Invoice remark', stateOf(P.state), stateOf(D));
  P.vInv().iv.files[1].dl();
  act.logDownload(D, ME, id, 'Invoice PDF copy');
  same('File download is logged', stateOf(P.state), stateOf(D));
}

// ---------------- Upload Invoice ----------------
console.log('— Upload Invoice —');
{
  const P = mkProto();
  const D = buildSeed();
  P.openUpload();
  same('new upload form defaults', (({ cr, acct, co, type, against, m, mHint, no, date, amt, rem }) => ({ cr, acct, co, type, against, m, mHint, no, date, amt, rem }))(P.state.up),
    (({ cr, acct, co, type, against, m, mHint, no, date, amt, rem }) => ({ cr, acct, co, type, against, m, mHint, no, date, amt, rem }))(im.newUploadForm(D)));

  // Date rule for a range of typed dates.
  const dates = ['03 Dec 2026', '07 Mar 2026', '08 Dec 2026', '01 Jan 2026', '05 Dec 2025', '5 Nov 2026', '02-12-2026', ''];
  const a = dates.map((v) => {
    P.openUpload();
    P.vUp().uv.setDate({ target: { value: v } });
    const u = P.state.up;
    return [u.date, u.m, u.mHint];
  });
  const b = dates.map((v) => {
    const u = { ...im.newUploadForm(D), ...im.dateRule(v) };
    return [u.date, u.m, u.mHint];
  });
  same(`billing-month rule for ${dates.length} typed dates`, a, b);

  // Warnings, extracted fields, raw check and amount hint across many form states.
  const existing = D.inv[5];
  const cases = [];
  for (const pdf of ['', 'ok', 'warn', 'fail'])
    for (const no of ['', 'EXJ2629356', 'OTHER-1', existing.id.toLowerCase()])
      for (const amt of ['', '185826.40', '1,85,000', '0'])
        for (const cr of ['DL', 'BD']) cases.push({ pdf, no, amt, cr, auto: pdf === 'ok' ? 'Filled from the PDF: invoice number.' : '' });
  let ok = 0;
  for (const c of cases) {
    P.openUpload();
    Object.assign(P.state.up, c, { raw: 'ok' });
    const uv = P.vUp().uv;
    const pa = { warns: uv.warns.map((w) => [w.t, w.bg]), ext: uv.ext.map((x) => [x.l, x.v, x.snip, x.conf, x.bg]), xT: uv.xT, xBg: uv.xBg, amtInfo: uv.amtInfo, readT: uv.pdfRead ? uv.readT : '' };
    const u = { ...im.newUploadForm(D), ...c, raw: true };
    const w = im.uploadWarnings(D, u);
    const read = c.pdf === 'ok' || c.pdf === 'warn';
    const x = im.rawCheck(u);
    const pb = {
      warns: w.warns.map((z) => [z.t, bg(z.tone)]),
      ext: read ? im.extractedFields(u).map((z) => [z.l, z.v, z.snip, z.check ? '⚠ check' : '✓ high', bg(z.check ? 'amber' : 'green')]) : [],
      xT: x.t, xBg: x.tone === 'grey' ? 'var(--grey-bg)' : bg(x.tone), amtInfo: im.amountInfo(u), readT: read ? (c.pdf === 'warn' ? 'Read with 2 fields to check.' : 'Read with high confidence on every field.') : '',
    };
    if (same(`upload ${JSON.stringify(c)}`, pa, pb, true)) ok++;
  }
  console.log(`${ok === cases.length ? 'ok  ' : '    '} upload warnings, PDF fields, Excel total check: ${ok}/${cases.length} form states identical`);

  // Simulated PDF read, for each prototype setting and both empty and pre-filled forms.
  for (const setting of ['All high confidence', 'Fields to check', 'Could not read'])
    for (const pre of [{}, { cr: 'BD', acct: 'DIPL', co: 'DIPL', no: 'MY-1', amt: '100' }]) {
      const Q = mkProto(setting);
      Q.openUpload();
      Object.assign(Q.state.up, pre);
      Q.vUp().uv.dropPdf();
      await new Promise((r) => setTimeout(r, 1350));
      const res = { 'Fields to check': 'warn', 'Could not read': 'fail' }[setting] || 'ok';
      const u0 = { ...im.newUploadForm(D), ...pre, pdf: 'reading', auto: '' };
      const u1 = { ...u0, ...im.applyPdfRead(D, u0, res) };
      const pick = (u) => ({ pdf: u.pdf, cr: u.cr, acct: u.acct, co: u.co, no: u.no, date: u.date, m: u.m, mHint: u.mHint, amt: u.amt, auto: u.pdf === 'fail' ? '' : u.auto });
      same(`PDF read "${setting}"${pre.no ? ' on a pre-filled form' : ''}`, pick(Q.state.up), pick(u1));
    }

  // Save a single invoice and confirm the bulk upload.
  const P2 = mkProto();
  const D2 = buildSeed();
  P2.openUpload();
  Object.assign(P2.state.up, { cr: 'BD', acct: 'DIPL', co: 'DIPL', no: 'NEW-INV-1', date: '03 Dec 2026', m: 'Nov 2026', amt: '12,345.60', type: 'Tax invoice', rem: 'First upload', pdf: 'ok', raw: 'ok' });
  P2.vUp().uv.save();
  act.addInvoice(D2, ME, { id: 'NEW-INV-1', cr: 'BD', acct: 'DIPL', co: 'DIPL', m: 'Nov 2026', d: '03 Dec 2026', amt: 12345.6, type: 'Tax invoice', against: '', notds: false, f: { raw: 1, pdf: 1, ver: 0 }, rem: [{ d: '10 Dec 2026', by: ME, t: 'First upload' }] });
  same('Save invoice (position in the list, files, remark, audit, alert)', stateOf(P2.state), stateOf(D2));
  P2.openUpload();
  Object.assign(P2.state.up, { type: 'Debit note', no: 'DN-77', amt: '500', against: 'SRF1', cr: 'SR', acct: P2.CR().SR.accts[0][0], co: P2.CR().SR.accts[0][1] });
  P2.vUp().uv.save();
  const sr = D2.couriers.SR.accts[0];
  act.addInvoice(D2, ME, { id: 'DN-77', cr: 'SR', acct: sr[0], co: sr[1], m: 'Nov 2026', d: '10 Dec 2026', amt: 500, type: 'Debit note', against: 'SRF1', notds: true, f: { raw: 0, pdf: 0, ver: 0 }, rem: [] });
  same('Save debit note (no TDS, no files)', stateOf(P2.state), stateOf(D2));
  P2.openUpload();
  P2.vUp().uv.confirmBulk();
  im.BULK_SAMPLE.forEach(([id, co, amt]) => {
    if (!D2.inv.find((i) => i.id === id)) act.addInvoice(D2, ME, { id, cr: 'EK', acct: co, co, m: 'Nov 2026', d: '03 Dec 2026', amt });
  });
  same('Bulk upload: confirm all 3', stateOf(P2.state), stateOf(D2));
  same('Bulk review rows', P2.vUp().uv.bRows.map((r) => [r.file, r.no, r.co, r.d, r.amt, r.conf]), im.BULK_SAMPLE.map(([no, co, amt, c]) => ['Ekart_' + co + '_Nov26.pdf', no, co, '03 Dec 2026', inr(amt), c ? '⚠ check' : '✓ high']));
  same('Duplicate check is case-insensitive', !!im.uploadWarnings(D2, { ...im.newUploadForm(D2), no: 'new-inv-1' }).dup, true);
}

// ---------------- All Invoices ----------------
console.log('— All Invoices —');
{
  const P = mkProto();
  const D = buildSeed();
  P.state.scr = 'allInv';
  const g = P.vGen().gen;
  const port = allInvoiceRows(D).map((r) => [r.i.id, D.couriers[r.i.cr].n, r.i.co, r.i.m, r.i.d, inr(r.i.amt), r.st, r.bal, r.i.payMail || '–']);
  same(`All Invoices rows (${g.rows.length})`, g.rows.map((r) => r.cells.map((c) => c.t)), port);
  same('All Invoices status and balance colours', g.rows.map((r) => [r.cells[6].bg, r.cells[7].bg]), allInvoiceRows(D).map((r) => [bg(r.stTone), bg(r.balTone)]));
  const counts = ['New', 'Payment Requested', 'Part paid', 'Payment Done'].map((k) => allInvoiceRows(D).filter((r) => r.x === k).length);
  same('All Invoices tab counts', g.tabs.map((t) => t.n), [D.inv.length, ...counts]);
  same('All Invoices column widths', g.cols, 'minmax(170px,1.3fr) 200px 70px 84px 96px 122px 110px 190px 110px');
}

// ---------------- Make Payment ----------------
console.log('— Make Payment —');
const protoPay = (pv) => ({
  hint: pv.hint, none: pv.none, noneT: pv.none ? pv.noneT : '',
  months: pv.months.map((g) => [g.m, g.allT, g.rows.map((r) => [r.no, r.d, r.bal, r.chip, r.chkT])]),
  selT: pv.selT, gross: pv.gross, wd: pv.wd, wdHint: pv.wdHint, tds: pv.tds, tdsHint: pv.tdsHint, net: pv.net, credit: pv.credit,
  noAlloc: pv.noAlloc, alloc: pv.alloc.map((a) => [a.no, a.a, a.sub, a.res, a.bg]), amount: pv.amount, differs: pv.differs, diffT: pv.differs ? pv.diffT : '',
  submitT: pv.submitT, shotT: pv.shotT, advT: pv.advT,
});
const portPay = (D, p) => {
  const c = pm.payCalc(D, p);
  const t = pm.payTexts(D, p, c);
  return {
    hint: p.hint, none: !c.L.length, noneT: !c.L.length ? t.noneT : '',
    months: pm.payMonths(D, c).map((g) => [g.m, g.allT, g.rows.map((r) => [r.no, r.d, r.bal, r.chip, p.sel[r.id] ? '✓' : ''])]),
    selT: t.selT, gross: t.gross, wd: t.wd, wdHint: t.wdHint, tds: t.tds, tdsHint: t.tdsHint, net: t.net, credit: t.credit,
    noAlloc: !c.rows.length, alloc: t.alloc.map((a) => [a.no, a.a, a.sub, a.res, bg(a.done ? 'green' : 'amber')]), amount: t.amount, differs: c.differs, diffT: c.differs ? t.diffT : '',
    submitT: t.submitT, shotT: t.shotT, advT: t.advT,
  };
};
/** Form variations applied on top of "select every line". */
const VARIANTS = [
  ['nothing selected', (L) => ({ sel: {} })],
  ['first line only', (L) => ({ sel: L.length ? { [L[0].id]: true } : {} })],
  ['all lines', () => ({})],
  ['part payment of half', (L, c) => ({ amount: (c.payable / 2).toFixed(2), diff: 'part' })],
  ['adjustment of half', (L, c) => ({ amount: (c.payable / 2).toFixed(2), diff: 'adj' })],
  ['overpayment', (L, c) => ({ amount: (c.payable + 1000).toFixed(2), diff: 'part' })],
  ['typed deductions', () => ({ wd: '1,250.50', tdsO: '0', extra: '300', other: '45.25', otherWhy: 'Rounding' })],
  ['deductions above the total (credit)', (L, c) => ({ extra: String(c.gross + 500) })],
  ['screenshot and advice', () => ({ shot: true, adv: true })],
];
{
  const D = buildSeed();
  let n = 0;
  let ok = 0;
  const combos = [];
  Object.keys(D.couriers).forEach((cr) => [...new Set(D.couriers[cr].accts.map((a) => a[1]))].forEach((co) => combos.push([cr, co])));
  for (const [cr, co] of combos)
    for (const [name, fn] of VARIANTS) {
      const P = mkProto();
      P.openPay(cr, co, null, 'hint ' + cr);
      const L = pm.unpaid(D, cr, co);
      const all = Object.fromEntries(L.map((l) => [l.id, true]));
      const base = { ...pm.newPayForm(D, { cr, co, hint: 'hint ' + cr }), sel: all };
      const x = fn(L, pm.payCalc(D, base));
      const form = { ...base, ...x };
      Object.assign(P.state.pay, { sel: all }, x);
      n++;
      if (same(`pay ${cr} · ${co} · ${name}`, protoPay(P.vPay().pv), portPay(D, form), true)) ok++;
    }
  console.log(`${ok === n ? 'ok  ' : '    '} Make Payment: ${ok}/${n} screens identical (${combos.length} courier × company, ${VARIANTS.length} variations each)`);
  const withRej = combos.filter(([cr, co]) => pm.unpaid(D, cr, co).some((l) => l.rej));
  same('rejected dispute amounts appear as payable lines', withRej.length > 0, true);
}
{
  // Defaults from each entry point.
  const D = buildSeed();
  const P = mkProto();
  const keys = ['cr', 'co', 'sel', 'hint', 'wd', 'extra', 'tdsO', 'other', 'otherWhy', 'date', 'amount', 'diff', 'utr', 'bank', 'rem', 'shot', 'adv', 'advText', 'err'];
  const pickK = (o) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  P.openPay();
  same('Make Payment from the sidebar opens BlueDart · DIPL', pickK(P.state.pay), pickK(pm.newPayForm(D)));
  const i = D.inv.find((x) => x.st === 'New' && x.co === 'GPPL') || D.inv.find((x) => x.st === 'New');
  P.openPay(i.cr, i.co, { [i.id]: true }, 'h');
  same('Make Payment from an invoice pre-selects it and picks the company bank', pickK(P.state.pay), pickK(pm.newPayForm(D, { cr: i.cr, co: i.co, sel: [i.id], hint: 'h' })));
}
// The prototype's disputes carry an unused hist[] and no mod (the port says 'wd'), as in check-seed.
const normW = ({ hist, ...w }) => (void hist, { ...w, mod: w.mod || 'wd' });
const payState = (s) => ({ inv: s.inv, pays: s.pays, reqs: s.reqs, wds: s.wds.map((w) => (w.mod ? w : normW(w))), audit: s.audit, notes: s.notes });
{
  const D0 = buildSeed();
  const combos = [];
  Object.keys(D0.couriers).forEach((cr) => [...new Set(D0.couriers[cr].accts.map((a) => a[1]))].forEach((co) => pm.unpaid(D0, cr, co).length && combos.push([cr, co])));
  const SUBMITS = [
    ['full payment', () => ({})],
    ['part payment', (c) => ({ amount: (c.payable * 0.4).toFixed(2), diff: 'part' })],
    ['adjustment', (c) => ({ amount: (c.payable * 0.4).toFixed(2), diff: 'adj' })],
    ['typed deductions + files', () => ({ wd: '500', extra: '120', other: '10', shot: true, adv: true, rem: 'checked' })],
  ];
  let n = 0;
  let ok = 0;
  for (const [cr, co] of combos)
    for (const [name, fn] of SUBMITS) {
      const P = mkProto();
      const D = buildSeed();
      P.openPay(cr, co);
      const L = pm.unpaid(D, cr, co);
      const all = Object.fromEntries(L.map((l) => [l.id, true]));
      const base = { ...pm.newPayForm(D, { cr, co }), sel: all, utr: 'UTR' + cr + co };
      const x = fn(pm.payCalc(D, base));
      const form = { ...base, ...x };
      Object.assign(P.state.pay, { sel: all, utr: 'UTR' + cr + co }, x);
      P.submitPay();
      const c = pm.payCalc(D, form);
      const id = pm.nextPayId(D, form);
      const dn = pm.doneCount(c);
      pm.submitPay(D, ME, form);
      n++;
      const pv = P.vPay().pv;
      if (same(`submit ${cr} · ${co} · ${name}`, [P.state.pay.done, P.state.pay.doneN, pv.doneT, pv.mailState, payState(P.state)], [id, dn, pm.doneTexts(D, id, dn).doneT, pm.doneTexts(D, id, dn).mailState, payState(D)], true)) ok++;
    }
  console.log(`${ok === n ? 'ok  ' : '    '} submit payment: ${ok}/${n} identical (invoices, payments, requests, disputes, audit, alerts, "Payment recorded" text)`);

  // Validation.
  const P = mkProto();
  const D = buildSeed();
  P.openPay('BD', 'DIPL');
  P.submitPay();
  same('submit with nothing selected is refused', P.state.pay.err, pm.payError(pm.payCalc(D, pm.newPayForm(D)), pm.newPayForm(D)));
  const L = pm.unpaid(D, 'BD', 'DIPL');
  P.state.pay.sel = { [L[0].id]: true };
  P.submitPay();
  const f = { ...pm.newPayForm(D), sel: { [L[0].id]: true } };
  same('submit without a UTR is refused', P.state.pay.err, pm.payError(pm.payCalc(D, f), f));
  same('refused submits change nothing', payState(P.state), payState(D));
}

// ---------------- Payment Requests and Payments ----------------
console.log('— Payment Requests and Payments —');
{
  // Lists over the seed data, then after a request and a payment have been made.
  const P = mkProto();
  const D = buildSeed();
  const compare = (label) => {
    P.state.scr = 'payReq';
    let g = P.vGen().gen;
    const rr = plist.requestRows(D);
    same(`Payment Requests rows ${label} (${g.rows.length})`,
      g.rows.map((r) => [r.cells.map((c) => c.t), r.cells[9].bg, r.detail, r.meta.x]),
      rr.map((r) => [[r.r.id, D.couriers[r.r.cr].n, r.r.co, r.r.d, r.r.by, String(r.n), r.tot, r.net, r.pend, r.st, r.pending ? 'Make Payment' : r.r.pay || ''], bg(r.pending ? 'purple' : 'green'), r.detail, r.st]));
    P.state.scr = 'payments';
    g = P.vGen().gen;
    const pr = plist.paymentRows(D);
    same(`Payments rows ${label} (${g.rows.length})`,
      g.rows.map((r) => [r.cells.map((c) => c.t), r.cells[9].pill ? r.cells[9].bg : '', r.cells[10].bg, r.detail, r.meta.x, r.hasAct]),
      pr.map((r) => [[r.p.id, D.couriers[r.p.cr].n, r.p.co, r.p.d, String(r.p.inv.length), inr(r.p.gross), r.ded, inr(r.p.paid), r.p.utr, r.files, r.mail, r.p.by], r.filesTone ? bg(r.filesTone) : '', bg(r.mailTone), r.detail, r.x, !r.p.mail]));
  };
  compare('(seed)');
  const ids = D.inv.filter((i) => i.st === 'New' && !i.req).slice(0, 6).map((i) => i.id);
  P.requestPay(ids);
  act.requestPay(D, ME, ids);
  const rq = D.reqs[0];
  const intent = plist.requestRows(D)[0].intent;
  P.openPay(rq.cr, rq.co, Object.fromEntries(intent.sel.map((k) => [k, true])));
  P.state.pay.utr = 'UTRREQ1';
  P.submitPay();
  pm.submitPay(D, ME, { ...pm.newPayForm(D, intent), utr: 'UTRREQ1', hint: '' });
  compare('(after a request and its payment)');
  same('paying a request marks it Paid', D.reqs[0].st + ' · ' + D.reqs[0].pay, 'Paid · ' + D.pays[0].id);

  // Excel export from the screen holds the filtered rows (prototype genCsv on the same screen).
  let csv = null;
  P.csv = (name, heads, rows) => (csv = { name, heads, rows });
  for (const [label, gf, s] of [
    ['no filter', { q: '', a: '', b: '', c: '', d: '' }, { q: '', tab: '', f: {} }],
    ['courier BD', { q: '', a: 'BD', b: '', c: '', d: '' }, { q: '', tab: '', f: { cr: 'BD' } }],
    ['month Nov 2026 + search "hdfcn5202611130"', { q: 'hdfcn5202611130', a: '', b: '', c: 'Nov 2026', d: '' }, { q: 'hdfcn5202611130', tab: '', f: { m: 'Nov 2026' } }],
    ['month Dec 2026 (the new payment)', { q: '', a: '', b: '', c: 'Dec 2026', d: '' }, { q: '', tab: '', f: { m: 'Dec 2026' } }],
  ]) {
    P.state.scr = 'payments';
    P.state.gf = gf;
    P.genCsv('payments', 'Payment register');
    const rows = plist.paymentRows(D);
    const cols = [
      (r) => r.p.id, (r) => D.couriers[r.p.cr].n, (r) => r.p.co, (r) => r.p.d, (r) => r.p.inv.length, (r) => inr(r.p.gross), (r) => r.ded, (r) => inr(r.p.paid), (r) => r.p.utr, (r) => r.files, (r) => r.mail, (r) => r.p.by,
    ].map((text, k) => ({ key: 'c' + k, head: csv.heads[k], width: '1fr', text }));
    const filters = [
      { key: 'cr', allLabel: '', options: [], value: (r) => r.p.cr },
      { key: 'co', allLabel: '', options: [], value: (r) => r.p.co },
      { key: 'm', allLabel: '', options: [], value: (r) => r.x },
    ];
    const t = lf.exportTable(lf.filterRows(rows, cols, s, filters), cols);
    same(`Payments Excel export, ${label} (${csv.rows.length} rows)`, csv.rows, t.rows.map((r) => r.map(String)));
  }
}

// ---------------- Disputes and refund claims ----------------
console.log('— Disputes and refund claims —');
const bgOf = (t) => (t ? bg(t) : '');
const protoCard = (r) => [r.id, r.crn, r.co, r.m, r.invT, r.awb, r.amt, r.acc, r.cn, r.st, r.bg, r.days, r.remN, r.next, r.dot, r.last, r.sub];
const portCard = (r) => [r.id, r.crn, r.co, r.m, r.invT, r.awb, r.amt, r.acc, r.cn, r.st, bg(r.tone), r.days, r.remN, r.next, r.dot, r.last, r.sub];
/** Dispute-side state; the prototype fills rem.to lazily when a card is shown, so fill it on both sides. */
const wdState = (D, s) => {
  const fix = (list) =>
    list.map((w) => {
      const x = normW(w);
      if (x.rem && !x.rem.to) x.rem = { ...x.rem, to: dm.remTo(D, { ...x, rem: { ...x.rem, to: undefined } }) };
      return x;
    });
  return { wds: fix(s.wds), rfs: fix(s.rfs || []), mails: s.mails, audit: s.audit, notes: s.notes, inv: s.inv };
};
{
  const P = mkProto();
  const D = buildSeed();
  let n = 0;
  let ok = 0;
  for (const mod of ['wd', 'rf'])
    for (const tab of ['All', ...dm.STS])
      for (const rtype of mod === 'rf' ? ['', ...dm.REFUND_TYPES] : ['']) {
        Object.assign(P.state, { wdMod: mod, wdTabF: tab, rfType: rtype });
        const wl = P.vWd().wl;
        const v = dm.wdList(D, mod, tab, rtype);
        n++;
        if (
          same(`${mod} list ${tab} ${rtype}`,
            { title: wl.title, addT: wl.addT, h: [wl.hId, wl.hInv, wl.hAmt], tabs: wl.tabs.map((t) => t.t), rows: wl.rows.map(protoCard), empty: wl.empty ? wl.emptyT : '', cols: wl.cols.map((c) => [c.t, c.bg, c.n, c.sum, c.cards.map(protoCard), c.empty ? c.emptyT : '']) },
            { title: v.title, addT: v.addT, h: [v.hId, v.hInv, v.hAmt], tabs: v.tabs.map((t) => t.label), rows: v.rows.map(portCard), empty: v.rows.length ? '' : v.emptyT, cols: v.cols.map((c) => [c.label, bg(c.tone), c.n, c.sum, c.cards.map(portCard), c.cards.length ? '' : c.emptyT]) },
            true,
          )
        )
          ok++;
      }
  console.log(`${ok === n ? 'ok  ' : '    '} dispute and refund lists + kanban: ${ok}/${n} tab × type views identical`);
  let csv = null;
  P.csv = (name, heads, rows) => (csv = { name, heads, rows });
  for (const mod of ['wd', 'rf']) {
    Object.assign(P.state, { wdMod: mod, wdTabF: 'New', rfType: mod === 'rf' ? 'Lost' : '' });
    P.wdCsv(mod);
    const t = dm.wdCsv(D, mod);
    same(`${mod === 'rf' ? 'Refund' : 'Dispute'} register Excel (${t.rows.length} rows, all statuses)`, csv, { name: t.name, heads: t.heads, rows: t.rows });
  }
}
{
  // Every dispute and refund page, every tab, as each role.
  const ROLES = ['Super Admin', 'Finance Manager', 'Logistics Accounts Executive', 'Logistics Manager', 'Viewer / Management'];
  const perms = await L('/src/store/permissions.ts');
  const D = buildSeed();
  let n = 0;
  let ok = 0;
  for (const role of ROLES) {
    const P = mkProto();
    P.props.role = role;
    const can = (k) => perms.can(D.perm, role, k);
    for (const w of D.wds.concat(D.rfs)) {
      const per = {};
      const mine = {};
      for (const tab of ['thread', 'files', 'history']) {
        Object.assign(P.state, { wdId: w.id, wdTab: tab });
        const { dv, rc } = P.vWd();
        per[tab] = [dv.lines.map((l) => [l.a, l.b, l.c, l.pill || '', l.pill ? l.bg : '']), dv.linesEmpty];
        if (tab === 'thread')
          Object.assign(per, {
            backT: dv.backT, party: dv.party, tags: dv.tags, invs: dv.invs.map((i) => i.no), types: dv.types.map((t) => [t.t, t.bd === 'var(--acc)']),
            st: dv.st, stBg: dv.stBg, acts: dv.acts.map((a) => [a.t, a.bg === 'var(--acc)']), notes: dv.notes.map((x) => [x.t, x.bg]), remLine: dv.remLine,
            steps: dv.steps.map((x) => [x.n, x.t, x.d, x.bg, x.fg, x.bd, x.line, x.fw]), tabs: dv.tabs.map((t) => t.t), money: dv.money.map((m) => [m.l, m.v, m.fw === 600]),
            rc: [rc.bg, rc.stateT, rc.active, rc.msg, rc.log.map((l) => [l.n, l.d, l.to, l.st, l.bg]),
              rc.active ? [rc.freqs.map((f) => [f.t, f.bd === 'var(--acc)']), rc.custom, rc.start, rc.time, rc.skipT, rc.to.map((a) => a.t), rc.nextT, rc.nextSub, rc.pauseT] : null],
          });
      }
      const v = dm.disputeView(D, w);
      const rc = dm.reminderCard(D, w);
      for (const tab of ['thread', 'files', 'history']) mine[tab] = [v.lines[tab].map((l) => [l.a, l.b, l.c, l.pill || '', bgOf(l.tone)]), v.lines[tab].length ? '' : v.linesEmpty[tab]];
      Object.assign(mine, {
        backT: v.backT, party: v.party, tags: v.tags, invs: w.inv, types: w.mod === 'rf' ? dm.REFUND_TYPES.map((t) => [t, w.rtype === t]) : [],
        st: v.st, stBg: bg(v.tone), acts: dm.disputeActions(w, can).map((a) => [a.t, a.primary]), notes: v.notes.map((x) => [x.t, bg(x.tone)]), remLine: v.remLine,
        steps: v.steps.map((x) => [x.n, x.t, x.d, x.on ? x.color : 'transparent', x.on ? 'var(--sf)' : 'var(--mut)', x.on ? x.color : 'var(--bd)', x.n === 4 ? 'transparent' : x.done ? x.color : 'var(--bd)', x.cur ? 600 : 400]),
        tabs: v.tabs.map((t) => t[1]), money: v.money.map((m) => [m.l, m.v, m.strong]),
        rc: [bg(rc.tone), rc.stateT, rc.active, rc.msg, rc.log.map((l) => [l.n, l.d, l.to, l.st, bg(l.tone)]),
          rc.active ? [[3, 5, 7].map((f) => ['Every ' + f + ' days', rc.freq === f]), rc.custom, rc.start, rc.time, rc.skip ? '✓' : '', rc.to, rc.nextT, rc.nextSub, rc.pauseT] : null],
      });
      n++;
      if (same(`dispute page ${w.id} as ${role}`, per, mine, true)) ok++;
    }
  }
  console.log(`${ok === n ? 'ok  ' : '    '} dispute and refund pages: ${ok}/${n} identical (${D.wds.length + D.rfs.length} records × 5 roles; header, actions, stepper, notes, 3 tabs, Money, Reminders card)`);
}
{
  // Reminders card actions on every raised dispute, in each mail mode.
  const D0 = buildSeed();
  const raised = D0.wds.concat(D0.rfs).filter((w) => w.st === 'Dispute Raised' && w.rem && !w.rem.stopped);
  let n = 0;
  let ok = 0;
  for (const mode of ['Save only', 'Test', 'Live'])
    for (const w0 of raised) {
      const P = mkProto();
      const D = buildSeed();
      P.state.mailMode = mode;
      D.mailMode = mode;
      P.state.wdId = w0.id;
      P.state.wdTab = 'thread';
      const rc = () => P.vWd().rc;
      // Frequency that puts the next reminder on 09 Dec 2026, the day before "today".
      const lastD = w0.rem.log.length ? w0.rem.log[w0.rem.log.length - 1].d : w0.dates.Raised;
      const yday = Math.max(1, cal.daysSince(lastD) - 1);
      const steps = [
        ['every 5 days', () => rc().freqs[1].set(), (d) => dm.setFreq(d, ME, w0.id, 5)],
        ['custom 10 days', () => rc().setCustom({ target: { value: '10' } }), (d) => dm.setFreq(d, ME, w0.id, 10)],
        ['custom days landing yesterday (moved to today)', () => rc().setCustom({ target: { value: String(yday) } }), (d) => dm.setFreq(d, ME, w0.id, yday)],
        ['custom days landing tomorrow', () => rc().setCustom({ target: { value: String(yday + 2) } }), (d) => dm.setFreq(d, ME, w0.id, yday + 2)],
        ['skip Sundays', () => rc().toggleSkip(), (d) => dm.toggleSkip(d, ME, w0.id)],
        ['start date', () => rc().setStart({ target: { value: '05 Dec 2026' } }), (d) => dm.setStart(d, w0.id, '05 Dec 2026')],
        ['send time', () => rc().setTime({ target: { value: '11:00 AM' } }), (d) => dm.setTime(d, w0.id, '11:00 AM')],
        ['remove a recipient', () => rc().to[0].rm(), (d) => dm.setRecipients(d, w0.id, dm.remTo(d, dm.findW(d, w0.id)).slice(1))],
        ['add a recipient', () => { P.state.remAdd = 'ops@example.com'; rc().addKey({ key: 'Enter' }); }, (d) => dm.setRecipients(d, w0.id, dm.remTo(d, dm.findW(d, w0.id)).concat(['ops@example.com']))],
        ['pause', () => rc().pause(), (d) => dm.togglePause(d, ME, w0.id)],
        ['resume', () => rc().pause(), (d) => dm.togglePause(d, ME, w0.id)],
        ['send now', () => rc().sendNow(), (d) => dm.sendReminder(d, ME, w0.id)],
        ['send again', () => rc().sendNow(), (d) => dm.sendReminder(d, ME, w0.id)],
      ];
      let good = true;
      for (const [name, a, b] of steps) {
        a();
        b(D);
        n++;
        if (same(`reminder ${name} · ${w0.id} · ${mode}`, wdState(D, P.state), wdState(D, D), true)) ok++;
        else good = false;
        if (!good) break;
      }
    }
  console.log(`${ok === n ? 'ok  ' : '    '} Reminders card actions: ${ok}/${n} identical (${raised.length} raised records × 3 mail modes × 13 actions; schedule, recipients, Mail History, audit, alerts)`);
}
{
  // Dispute Final form on every raised record; CN Received form on every final one.
  const D0 = buildSeed();
  const FIN = [
    ['no amount', { acc: '' }],
    ['accepted part', { acc: '1000' }],
    ['accepted part, typed rejected + received', { acc: '1,200.50', rej: '50', recv: '1100', rem: 'Partly accepted', reply: true, date: '11 Dec 2026' }],
    ['accepted all', { acc: 'ALL' }],
  ];
  let n = 0;
  let ok = 0;
  for (const w0 of D0.wds.concat(D0.rfs).filter((w) => w.st === 'Dispute Raised'))
    for (const [name, x0] of FIN) {
      const P = mkProto();
      const D = buildSeed();
      const x = { ...x0, acc: x0.acc === 'ALL' ? String(w0.amt) : x0.acc };
      P.state.wdId = w0.id;
      P.state.fin = { acc: '', rej: null, recv: '', date: '10 Dec 2026', reply: false, rem: '', err: '', ...x };
      const f = { ...dm.newFinalForm(), ...x };
      const fn = P.vWd().fn;
      const v = dm.finalView(dm.findW(D, w0.id), f);
      const viewSame = same(`final form ${w0.id} · ${name}`, [fn.title, fn.saveT, fn.orig, fn.rej, fn.replyT, fn.notes.map((z) => [z.t, z.bg])], [v.title, v.saveT, v.orig, v.rej, v.replyT, v.notes.map((z) => [z.t, bg(z.tone)])], true);
      fn.save();
      if (v.err) {
        n++;
        if (viewSame && same(`final refused ${w0.id}`, [P.state.fin && P.state.fin.err, wdState(D, P.state)], [v.err, wdState(D, D)], true)) ok++;
        continue;
      }
      dm.saveFinal(D, ME, w0.id, f);
      n++;
      if (viewSame && same(`final saved ${w0.id} · ${name}`, [P.state.fin, wdState(D, P.state)], [null, wdState(D, D)], true)) ok++;
    }
  console.log(`${ok === n ? 'ok  ' : '    '} Dispute Final form: ${ok}/${n} identical (view, refusal, saved record, reminders stopped, audit, alert)`);

  const CN = [
    ['no number', { no: '' }],
    ['no PDF', { no: 'CN-1', pdf: false }],
    ['less than accepted', { no: 'CN-2', pdf: true, amt: '100' }],
    ['as accepted with Excel', { no: ' CN-3 ', pdf: true, xls: true, rem: 'Received by mail', date: '12 Dec 2026' }],
  ];
  n = 0;
  ok = 0;
  for (const w0 of D0.wds.concat(D0.rfs).filter((w) => w.st === 'Dispute Final'))
    for (const [name, x] of CN) {
      const P = mkProto();
      const D = buildSeed();
      const w = dm.findW(D, w0.id);
      const c = { ...dm.newCnForm(w), ...x };
      P.state.wdId = w0.id;
      P.state.cnf = { no: '', date: '10 Dec 2026', amt: w.acc != null ? w.acc.toFixed(2) : '', pdf: false, xls: false, rem: '', err: '', ...x };
      const cf = P.vWd().cf;
      const v = dm.cnView(w, c);
      const viewSame = same(`CN form ${w0.id} · ${name}`, [cf.accT, cf.amt, cf.pdfT, cf.xlsT, cf.diff], [v.accT, c.amt, v.pdfT, v.xlsT, v.diff], true);
      cf.save();
      n++;
      if (v.err) {
        if (viewSame && same(`CN refused ${w0.id}`, [P.state.cnf.err, wdState(D, P.state)], [v.err, wdState(D, D)], true)) ok++;
        continue;
      }
      dm.saveCn(D, ME, w0.id, c);
      if (viewSame && same(`CN saved ${w0.id} · ${name}`, [P.state.cnf, wdState(D, P.state)], [null, wdState(D, D)], true)) ok++;
    }
  console.log(`${ok === n ? 'ok  ' : '    '} CN Received form: ${ok}/${n} identical`);
  // Refund type change.
  const P = mkProto();
  const D = buildSeed();
  const rf = D.rfs[0];
  P.state.wdId = rf.id;
  P.vWd().dv.types.find((t) => t.t === 'Damage').set();
  dm.setRefundType(D, ME, rf.id, 'Damage');
  P.vWd().dv.types.find((t) => t.t === 'Damage').set();
  dm.setRefundType(D, ME, rf.id, 'Damage');
  same('refund type change (and no-op when unchanged)', wdState(D, P.state), wdState(D, D));
}
{
  // New Dispute / New Refund Claim views for every courier and type.
  const D = buildSeed();
  const crs = Object.keys(D.couriers).filter((k) => !D.couriers[k].v);
  let n = 0;
  let ok = 0;
  for (const mod of ['wd', 'rf'])
    for (const cr of crs)
      for (const rtype of mod === 'rf' ? dm.REFUND_TYPES : ['Lost'])
        for (const file of ['', 'ok']) {
          const P = mkProto();
          P.openNewWd(mod);
          const co = D.couriers[cr].accts[0][1];
          const x = { cr, co, rtype, file, m: 'Nov 2026', proofs: 2 };
          Object.assign(P.state.nw, x);
          const nf = { ...dm.newWdForm(mod), ...x };
          const nd = P.vWd().nd;
          const v = dm.newWdView(D, nf);
          n++;
          if (
            same(`new ${mod} ${cr} ${rtype} ${file}`,
              [nd.title, nd.fileT, nd.invs.map((i) => [i.t, i.bd === 'var(--acc)']), nd.noInv, nd.proofT, nd.fileName, nd.colNote, nd.sheets, nd.sumT, nd.canSplit, nd.canSplit ? nd.splitT : '', nd.createT, nd.idT],
              [v.title, v.fileT, v.invs.map((i) => [i.t, i.on]), !v.invs.length, v.proofT, v.fileName, v.colNote, v.sheets, v.sumT, v.canSplit, v.canSplit ? v.splitT : '', v.createT, v.idT], true)
          )
            ok++;
        }
  console.log(`${ok === n ? 'ok  ' : '    '} New Dispute / New Refund Claim: ${ok}/${n} form views identical`);
}
{
  // Simulated Excel read, then create (single, split, keep as one) and the refusals.
  const cases = [
    ['Shiprocket split into 2 disputes', 'wd', { cr: 'SR', co: 'DIPL' }, 'split'],
    ['Shiprocket kept as one', 'wd', { cr: 'SR', co: 'DIPL' }, 'keep'],
    ['BlueDart with typed amount + linked invoice', 'wd', { cr: 'BD', co: 'DIPL', amt: '8,420', ref: 'BD-REF-9' }, 'one'],
    ['refund Lost', 'rf', { cr: 'BD', co: 'DIPL', rtype: 'Lost' }, 'use'],
    ['refund RTO for DTDC', 'rf', { cr: 'DT', co: 'DEODAP', rtype: 'RTO Shipping Charge', amt: '6552' }, 'one'],
    ['no file', 'wd', { cr: 'BD', co: 'DIPL', amt: '10' }, 'nofile'],
    ['no amount', 'wd', { cr: 'BD', co: 'DIPL' }, 'noamt'],
  ];
  for (const [name, mod, x, how] of cases) {
    const P = mkProto();
    const D = buildSeed();
    P.openNewWd(mod);
    Object.assign(P.state.nw, x);
    let nf = { ...dm.newWdForm(mod), ...x };
    if (mod === 'wd' && x.cr === 'BD') {
      const li = dm.linkable(D, nf);
      if (li[0]) {
        P.state.nw.inv = { [li[0].id]: true };
        nf.inv = { [li[0].id]: true };
      }
    }
    if (how !== 'nofile') {
      P.vWd().nd.drop();
      await new Promise((r) => setTimeout(r, 1250));
      nf = { ...nf, ...dm.afterRead(D, nf) };
      same(`Excel read · ${name}`, P.state.nw.inv, nf.inv, true);
    }
    let pid;
    let pt = '';
    P.toast = (t) => (pt = t);
    if (how === 'split') {
      P.vWd().nd.createSplit();
      const plan = dm.splitPlan(D, nf);
      dm.createSplit(D, ME, nf);
      pid = plan.open;
      same(`New Dispute · ${name}`, [P.state.wdId, pt, wdState(D, P.state)], [pid, plan.n + ' disputes created', wdState(D, D)]);
      continue;
    }
    if (how === 'keep') {
      P.vWd().nd.keepOne();
      nf = { ...nf, noSplit: true, amt: dm.newWdView(D, nf).tot.toFixed(2) };
    }
    if (how === 'use') {
      P.vWd().nd.useTotal();
      nf = { ...nf, amt: dm.newWdView(D, nf).tot.toFixed(2) };
    }
    const before = P.state.wdId;
    P.vWd().nd.create();
    const err = dm.createError(nf);
    if (err) {
      same(`New Dispute refused · ${name}`, [P.state.nw.err, P.state.wdId === before, wdState(D, P.state)], [err, true, wdState(D, D)]);
      continue;
    }
    const id = dm.mkWdId(D, nf.cr, nf.co, nf.m, nf.mod);
    dm.createDispute(D, ME, nf);
    same(`New Dispute · ${name}`, [P.state.wdId, pt, wdState(D, P.state)], [id, (mod === 'rf' ? 'Refund claim ' : 'Dispute ') + id + ' created', wdState(D, D)]);
  }
}
{
  // Reminders list and CN Register, then the list buttons (Send now / Resume) on every row.
  const P = mkProto();
  const D = buildSeed();
  P.state.scr = 'reminders';
  let g = P.vGen().gen;
  const rr = dm.reminderRows(D);
  same(`Reminders list rows (${g.rows.length})`, g.rows.map((r) => [r.cells.map((c) => c.t), r.cells[7].bg, r.meta.x]), rr.map((r) => [[r.w.id, D.couriers[r.w.cr].n, r.w.co, r.reminder, r.due, r.days, r.ids, r.st, r.action], bg(dm.REM_TONE[r.st]), r.st]));
  for (const k of rr.keys()) {
    P.state.scr = 'reminders';
    g = P.vGen().gen;
    const r = dm.reminderRows(D)[k];
    const cell = g.rows.find((x) => x.cells[0].t === r.w.id).cells[8];
    if (!cell.btn) continue;
    cell.on({ stopPropagation() {} });
    if (r.action === 'Resume') dm.resumeFromList(D, ME, r.w.id);
    else dm.sendReminder(D, ME, r.w.id);
    same(`Reminders list · ${r.action} · ${r.w.id}`, wdState(D, P.state), wdState(D, D));
  }
  P.state.scr = 'cn';
  g = P.vGen().gen;
  same(`CN Register rows (${g.rows.length})`, g.rows.map((r) => [r.cells.map((c) => c.t), r.cells[7].bg]), dm.cnRows(D).map((r) => [[r.w.cn.no, r.w.cn.d, inr(r.w.cn.amt), D.couriers[r.w.cr].n, r.w.co, r.w.id, r.w.inv.join(', ') || '–', r.files], bg(r.filesTone)]));
}

// ---------------- Mail composer and viewer ----------------
console.log('— Mail composer and viewer —');
const KINDS = (D) => [
  ...D.pays.flatMap((p) => [['payc', p.id], ['payi', p.id]]),
  ...D.wds.concat(D.rfs).map((w) => [w.mod === 'rf' ? 'rfr' : 'wdr', w.id]),
  ...D.wds.concat(D.rfs).filter((w) => w.st === 'Dispute Final').map((w) => ['cnreq', w.id]),
];
const mailState = (D, s) => ({ ...wdState(D, s), pays: s.pays });
{
  const D = buildSeed();
  const P = mkProto();
  let n = 0;
  let ok = 0;
  for (const [kind, ref] of KINDS(D)) {
    P.openComp(kind, ref);
    const c = P.state.comp;
    const cm = P.vComp().cm;
    const dr = mm.openDraft(D, kind, ref);
    n++;
    if (same(`composer ${kind} ${ref}`, [c.to, c.cc, c.subj, c.body, c.att, cm.title, cm.sendT, cm.saveOnly], [dr.to, dr.cc, dr.subj, dr.body, dr.att, mm.KIND_TITLE[kind], mm.KIND_SEND[kind], D.mailMode === 'Save only'], true)) ok++;
  }
  console.log(`${ok === n ? 'ok  ' : '    '} composer pre-fill: ${ok}/${n} identical (To, CC incl. billing-account overrides, subject, body, attachments)`);
}
{
  const D0 = buildSeed();
  let n = 0;
  let ok = 0;
  for (const mode of ['Save only', 'Test', 'Live'])
    for (const draft of [false, true])
      for (const [kind, ref] of KINDS(D0)) {
        const P = mkProto();
        const D = buildSeed();
        P.state.mailMode = mode;
        D.mailMode = mode;
        // Exercise the reminder defaults a raise mail applies: courier override and "first reminder after".
        P.state.remDef = { ...P.state.remDef, over: { BD: 4 }, first: kind === 'rfr' ? '2' : '' };
        D.remDef = { ...D.remDef, over: { BD: 4 }, first: kind === 'rfr' ? '2' : '' };
        P.openComp(kind, ref);
        // Edit the draft the same way on both sides: drop an attachment, add an address, change the subject.
        const edit = (c) => ({ ...c, subj: c.subj + ' [edited]', to: c.to.concat(['extra@example.com']), att: c.att.map((a, k) => (k === 0 ? { ...a, on: false } : a)) });
        P.state.comp = edit(P.state.comp);
        const dr = edit(mm.openDraft(D, kind, ref));
        let pt = '';
        P.toast = (t) => (pt = t);
        P.finishSend(draft);
        const t = mm.sendToast(D, dr, draft);
        mm.finishSend(D, ME, dr, draft);
        n++;
        if (same(`send ${kind} ${ref} ${mode}${draft ? ' draft' : ''}`, [pt, P.state.comp, mailState(D, P.state)], [t, null, mailState(D, D)], true)) ok++;
      }
  console.log(`${ok === n ? 'ok  ' : '    '} send / save draft: ${ok}/${n} identical (${KINDS(D0).length} mails × 3 mail modes × send or draft; New → Dispute Raised, reminders started, mail marks, Mail History, audit)`);
  // Refusal without a To address, and the internal update from the courier payment composer.
  const P = mkProto();
  const D = buildSeed();
  P.openComp('payc', D.pays[0].id);
  P.state.comp.to = [];
  P.vComp().cm.send();
  same('send without a To address is refused', P.state.comp.err, 'Add at least one To address.');
  for (const mode of ['Save only', 'Live']) {
    P.state.mailMode = mode;
    D.mailMode = mode;
    P.openComp('payc', D.pays[1].id);
    let pt = '';
    P.toast = (t) => (pt = t);
    P.vComp().cm.sendInt();
    const t = mm.internalToast(D);
    mm.sendInternal(D, ME, D.pays[1].id);
    same(`internal payment update from the composer · ${mode}`, [pt, mailState(D, P.state)], [t, mailState(D, D)]);
  }
}
{
  const P = mkProto();
  const D = buildSeed();
  let ok = 0;
  for (const m of D.mails) {
    P.state.viewMail = m.id;
    const mv = P.vComp().mv;
    const v = mm.mailView(m);
    if (same(`viewer ${m.id}`, [mv.type, mv.st, mv.bg, mv.dt, mv.by, mv.subj, mv.to, mv.cc, mv.body, mv.att, mv.bounced, mv.reason], [v.type, v.st, bg(v.tone), v.dt, v.by, v.subj, v.to, v.cc, v.body, v.att, v.bounced, v.reason], true)) ok++;
  }
  console.log(`${ok === D.mails.length ? 'ok  ' : '    '} mail viewer: ${ok}/${D.mails.length} mails identical (incl. bounce banner)`);
}

// ---------------- Settings ----------------
console.log('— Settings —');
/** Settings state; the prototype makes refund contacts lazily, so fill them on both sides. */
const setState = (P, D, s) => {
  if (P) Object.keys(P.CR()).forEach((k) => P.mIds(k, 'rf'));
  const companies = (s.companies || []).map((c) => (Array.isArray(c) ? { code: c[0], name: c[1] } : c));
  const users = (s.users || []).map((u) => (Array.isArray(u) ? { name: u[0], role: u[1], scope: u[2], last: u[3], email: u[4] } : u));
  const { ovCr, ovDays, escAdd, stop, ...rem } = s.remDef || {};
  void ovCr, ovDays, escAdd, stop;
  return { couriers: J(s.couriers || P.CR()), mailIds: s.mailIds, ov: s.mailOverrides || s.ovs, tpl: s.tpl, tplO: s.tplO || {}, mailMode: s.mailMode, mailAcc: s.mailAcc, remDef: rem, companies, banks: s.banks, users, perm: s.perm, tds: s.tds, mails: s.mails, audit: s.audit, notes: s.notes };
};
const pS = (P) => {
  // Prototype keeps couriers in CR(), overrides in ovs(), users in users(), mode/perm lazily.
  const C = P.CR();
  const ov = {};
  Object.keys(C).forEach((k) => (ov[k] = P.ovs(k)));
  return setState(P, null, { ...P.state, couriers: C, mailOverrides: ov, users: P.users(), remDef: P.remD(), mailMode: P.mode(), perm: P.perm() });
};
const dS = (D) => setState(null, D, { ...D, mailOverrides: Object.fromEntries(Object.keys(D.couriers).map((k) => [k, D.mailOverrides[k] ?? []])) });
const fixP = (P) => Object.keys(P.CR()).forEach((k) => P.mIds(k, 'rf'));
{
  // Courier Mail IDs: every courier × tab view, then add / invalid / edit / remove / override / test mail.
  const P = mkProto();
  const D = buildSeed();
  P.state.scr = 'sMail';
  let n = 0;
  let ok = 0;
  const cardOf = (cr) => P.vSet().mi.cards.find((c) => c.code === cr);
  for (const cr of Object.keys(D.couriers))
    for (const [tab] of sm.MAIL_TABS) {
      P.state.miTab = { [cr]: tab };
      const c = cardOf(cr);
      const m = D.mailIds[cr][tab];
      n++;
      if (same(`mail IDs view ${cr} ${tab}`,
        [c.name, c.type, c.fields.map((f) => [f.l, f.chips.map((x) => x.t)]), c.edited, c.overs.map((o) => o.t), c.tabs.map((t) => [t.t, t.bg === 'var(--acc)'])],
        [D.couriers[cr].n, D.couriers[cr].v ? 'Vendor' : 'Courier', sm.mailFields(tab).map(([f, l]) => [l, m[f]]), D.mailIds[cr].edited, (D.mailOverrides[cr] ?? []).map((o) => o.acct + ' → ' + o.email), sm.MAIL_TABS.map(([k, t]) => [t, k === tab])], true)) ok++;
    }
  console.log(`${ok === n ? 'ok  ' : '    '} Courier Mail IDs: ${ok}/${n} courier × tab views identical`);
  const steps = [];
  for (const [cr, tab] of [['BD', 'pay'], ['DT', 'wd'], ['SR', 'rf'], ['EK', 'pay']])
    mm && steps.push(
      [`${cr} ${tab}: add primary`, () => { P.state.miTab = { [cr]: tab }; cardOf(cr).fields[0].start(); cardOf(cr).fields[0].setVal({ target: { value: ' ops.' + cr.toLowerCase() + '@courier.example ' } }); cardOf(cr).fields[0].commit(); }, (d) => sm.addMailId(d, ME, cr, tab, 'primary', ' ops.' + cr.toLowerCase() + '@courier.example ')],
      [`${cr} ${tab}: invalid address refused`, () => { cardOf(cr).fields[2].start(); cardOf(cr).fields[2].setVal({ target: { value: 'not-an-email' } }); cardOf(cr).fields[2].commit(); same(`${cr} invalid error`, cardOf(cr).fields[2].err, sm.mailIdError('not-an-email'), true); P.setState({ miAdd: null }); }, () => {}],
      [`${cr} ${tab}: edit the first CC address`, () => { const f = cardOf(cr).fields[2]; if (!f.chips.length) return; const v = f.chips[0].t; f.chips[0].edit(); cardOf(cr).fields[2].setVal({ target: { value: v.replace('@', '.new@') } }); cardOf(cr).fields[2].commit(); },
        (d) => { const v = d.mailIds[cr][tab].cc[0]; if (!v) return; sm.takeMailId(d, cr, tab, 'cc', 0); sm.addMailId(d, ME, cr, tab, 'cc', v.replace('@', '.new@')); }],
      [`${cr} ${tab}: remove the first internal address`, () => { const f = cardOf(cr).fields[3]; if (f.chips.length) f.chips[0].rm(); }, (d) => { if (d.mailIds[cr][tab].internal.length) sm.removeMailId(d, ME, cr, tab, 'internal', 0); }],
      [`${cr} ${tab}: add billing account override`, () => { cardOf(cr).addOver(); P.state.miOv.email = 'acct.' + cr.toLowerCase() + '@courier.example'; cardOf(cr).saveOv(); }, (d) => sm.addOverride(d, ME, cr, d.couriers[cr].accts[0][0], 'acct.' + cr.toLowerCase() + '@courier.example')],
      [`${cr} ${tab}: remove that override`, () => { const o = cardOf(cr).overs; o[o.length - 1].rm(); }, (d) => sm.removeOverride(d, ME, cr, (d.mailOverrides[cr] ?? []).length - 1)],
      [`${cr} ${tab}: send test mail`, () => cardOf(cr).test(), (d) => sm.sendTestMail(d, ME, cr, tab)],
    );
  for (const mode of ['Live']) {
    P.state.mailMode = mode;
    D.mailMode = mode;
  }
  let sOk = 0;
  for (const [name, a, b] of steps) {
    a();
    b(D);
    if (same(`mail IDs · ${name}`, pS(P), dS(D), true)) sOk++;
  }
  console.log(`${sOk === steps.length ? 'ok  ' : '    '} Courier Mail IDs actions: ${sOk}/${steps.length} identical (mail IDs, overrides, "Last edited", Mail History, audit)`);
}
{
  // Mail Templates: every kind × scope view, then edits, merge fields and reset.
  const P = mkProto();
  const D = buildSeed();
  P.state.scr = 'sTpl';
  let n = 0;
  let ok = 0;
  const kinds = Object.keys(D.tpl);
  for (const kind of kinds)
    for (const cr of ['', 'BD', 'DT', 'SR', 'EK']) {
      Object.assign(P.state, { tplSel: kind, tplCr: cr });
      const tp = P.vSet().tp;
      const v = sm.templateView(D, kind, cr);
      n++;
      if (same(`template ${kind} ${cr}`, [tp.kinds.map((k) => [k.t, k.bd === 'var(--acc)']), tp.scopeT, tp.over, tp.subj, tp.body, tp.fields.map((f) => f.t), tp.att, tp.sampleT, tp.pSubj, tp.pBody],
        [kinds.map((k) => [D.tpl[k].n, k === kind]), v.scopeT, v.over, v.t.subj, v.t.body, v.fields, v.t.att, v.sampleT, v.pSubj, v.pBody], true)) ok++;
    }
  console.log(`${ok === n ? 'ok  ' : '    '} Mail Templates: ${ok}/${n} kind × scope views identical (incl. live preview)`);
  const acts = [];
  for (const [kind, cr] of [['wdr', ''], ['payc', 'BD'], ['cnreq', 'DT']])
    acts.push(
      [`${kind} ${cr || 'global'}: subject`, () => { Object.assign(P.state, { tplSel: kind, tplCr: cr }); P.vSet().tp.setSubj({ target: { value: 'New subject {courier}' } }); }, (d) => sm.setTemplate(d, kind, cr, { subj: 'New subject {courier}' })],
      [`${kind} ${cr || 'global'}: body`, () => P.vSet().tp.setBody({ target: { value: 'Hello {company}' } }), (d) => sm.setTemplate(d, kind, cr, { body: 'Hello {company}' })],
      [`${kind} ${cr || 'global'}: insert merge field`, () => P.vSet().tp.fields[2].ins(), (d) => sm.setTemplate(d, kind, cr, { body: sm.templateView(d, kind, cr).t.body + ' ' + sm.templateView(d, kind, cr).fields[2] })],
      ...(cr ? [[`${kind} ${cr}: reset to global`, () => P.vSet().tp.reset(), (d) => sm.resetTemplate(d, kind, cr)]] : []),
    );
  let aOk = 0;
  for (const [name, a, b] of acts) {
    a();
    b(D);
    const v = sm.templateView(D, P.state.tplSel, P.state.tplCr);
    const tp = P.vSet().tp;
    if (same(`template · ${name}`, [P.state.tpl, P.state.tplO || {}, tp.pSubj, tp.pBody, tp.over], [D.tpl, D.tplO, v.pSubj, v.pBody, v.over], true)) aOk++;
  }
  console.log(`${aOk === acts.length ? 'ok  ' : '    '} Mail Templates edits: ${aOk}/${acts.length} identical`);
}
{
  // Mail Account and Reminder Defaults.
  const P = mkProto();
  const D = buildSeed();
  P.state.scr = 'sMailAcc';
  for (const m of ['Test', 'Live', 'Save only']) {
    P.vSet().ma.modes.find((x) => x.t === m).set();
    sm.setMailMode(D, ME, m);
  }
  P.vSet().ma.setHost({ target: { value: 'smtp.example.in' } });
  D.mailAcc.host = 'smtp.example.in';
  same('Mail Account: mode changes + SMTP host', pS(P), dS(D));
  same('Mail Account: mode cards', P.vSet().ma.modes.map((x) => [x.t, x.d, x.bd === 'var(--acc)']), sm.MAIL_MODES.map(([t, dd]) => [t, dd, D.mailMode === t]));

  P.state.scr = 'sRem';
  const rd = () => P.vSet().rd;
  const steps = [
    ['every 5 days', () => rd().freqs[1].set(), (d) => sm.setRemDef(d, { freq: 5 })],
    ['custom 10', () => rd().setCustom({ target: { value: '10' } }), (d) => sm.setRemDef(d, { freq: 10 })],
    ['custom not a number → 3', () => rd().setCustom({ target: { value: 'x' } }), (d) => sm.setRemDef(d, { freq: 3 })],
    ['first reminder after', () => rd().setFirst({ target: { value: '2' } }), (d) => sm.setRemDef(d, { first: '2' })],
    ['send time', () => rd().setTime({ target: { value: '09:30 AM' } }), (d) => sm.setRemDef(d, { time: '09:30 AM' })],
    ['stop after', () => rd().setMax({ target: { value: '6' } }), (d) => sm.setRemDef(d, { max: '6' })],
    ['skip Sundays', () => rd().toggleSkip(), (d) => sm.setRemDef(d, { skip: !d.remDef.skip })],
    ...sm.REM_SKIPS.map(([k, t], j) => [t, () => rd().skips[j].on(), (d) => sm.toggleRemDef(d, ME, k, t)]),
    ...sm.REM_OPTS.map(([k, t], j) => [t, () => rd().opts[j].on(), (d) => k !== 'stop' && sm.toggleRemDef(d, ME, k, t)]),
    ['escalate after', () => rd().setEscAfter({ target: { value: '4' } }), (d) => sm.setRemDef(d, { escAfter: '4' })],
    ['add escalation ID', () => { rd().setEscAdd({ target: { value: 'cfo@deodap.com' } }); rd().escKey({ key: 'Enter' }); }, (d) => sm.setRemDef(d, { escIds: d.remDef.escIds.concat(['cfo@deodap.com']) })],
    ['remove escalation ID', () => rd().escIds[0].rm(), (d) => sm.setRemDef(d, { escIds: d.remDef.escIds.slice(1) })],
    ['courier frequency DTDC 4', () => { P.state.remDef.ovDays = '4'; rd().addOv(); }, (d) => sm.addRemOverride(d, ME, 'DT', 4)],
    ['courier frequency BlueDart 6', () => { Object.assign(P.state.remDef, { ovCr: 'BD', ovDays: '6' }); rd().addOv(); }, (d) => sm.addRemOverride(d, ME, 'BD', 6)],
    ['courier frequency without days refused', () => { P.state.remDef.ovDays = ''; rd().addOv(); }, () => {}],
    ['remove DTDC frequency', () => rd().overs[0].rm(), (d) => sm.removeRemOverride(d, 'DT')],
  ];
  let ok = 0;
  for (const [name, a, b] of steps) {
    a();
    b(D);
    const r = rd();
    const view = [r.freqs.map((f) => f.bd === 'var(--acc)'), r.custom, r.firstPh, r.skipT, r.skips.map((x) => x.chk), r.opts.map((x) => [x.t, x.chk, x.op]), r.escIds.map((x) => x.t), r.overs.map((o) => [o.name, o.t])];
    const R = D.remDef;
    const mine = [[3, 5, 7].map((f) => R.freq === f), [3, 5, 7].includes(R.freq) ? '' : String(R.freq), 'Same as frequency (' + R.freq + ')', R.skip ? '✓' : '', sm.REM_SKIPS.map(([k]) => (R[k] ? '✓' : '')),
      sm.REM_OPTS.map(([k, t]) => [t, k === 'stop' || R[k] ? '✓' : '', k === 'stop' ? 0.6 : 1]), R.escIds, Object.keys(R.over).map((k) => [D.couriers[k].n, 'Every ' + R.over[k] + ' days'])];
    if (same(`reminder defaults · ${name}`, [pS(P), view], [dS(D), mine], true)) ok++;
  }
  console.log(`${ok === steps.length ? 'ok  ' : '    '} Reminder Defaults: ${ok}/${steps.length} actions identical (values, toggles, escalation, courier-wise frequency, audit)`);
}
{
  // Settings and admin lists: rows, forms, buttons.
  const P = mkProto();
  const D = buildSeed();
  const gen = (scr) => { if (P.state.scr !== scr) { P.state.scr = scr; P.state.gf = { q: '', a: '', b: '', c: '', d: '' }; P.state.gform = { a: '', b: '', c: '', err: '' }; } return P.vGen().gen; };
  const texts = (g) => g.rows.map((r) => r.cells.map((c) => c.t));
  const rowsOf = {
    sCouriers: (D) => Object.keys(D.couriers).map((k, j) => [D.couriers[k].n, D.couriers[k].p, sm.sampleGstin(D.couriers[k].sl, j), D.couriers[k].v ? 'Vendor' : 'Courier', D.couriers[k].accts.map((a) => (a[0] === a[1] ? a[0] : a[0] + ' → ' + a[1])).join(' · '), D.couriers[k].pat || '–', (D.tds[k] == null ? 2 : D.tds[k]) + '% · change']),
    sCompanies: (D) => D.companies.map((c) => [c.code, c.name, String(Object.keys(D.couriers).reduce((n, k) => n + D.couriers[k].accts.filter((a) => a[1] === c.code).length, 0)), String(D.inv.filter((i) => i.co === c.code).length), 'Remove']),
    sBanks: (D) => D.banks.map((b) => [b.n, b.b, b.co, 'Remove']),
    users: (D) => D.users.map((u) => [u.name, u.email, u.role, u.scope, u.last, 'Remove']),
    roles: (D) => permsMod.ROLES.flatMap((r) => permsMod.MODULES.map((m) => [r, m === 'Weight disputes' ? 'Weight disputes & refunds' : m, ...permsMod.PERMS.map((p) => (D.perm[r][m][p] ? '✓ Yes' : '– No'))])),
    audit: (D) => D.audit.map((a) => [a.d, a.by, a.act, a.rec, a.chg]),
    mails: (D) => D.mails.map((m) => [m.dt, m.mod, m.type, D.couriers[m.cr] ? D.couriers[m.cr].n : m.cr, m.co, m.ref, m.to.join(', '), m.subj, String(m.att.length), m.by, m.st]),
    uploadLog: (D) => D.uploads.map((u) => [u.d, D.couriers[u.cr].n, u.type, u.file, u.rows.toLocaleString('en-IN'), String(u.flag), u.by]),
  };
  for (const scr of Object.keys(rowsOf)) same(`${scr} rows`, texts(gen(scr)), rowsOf[scr](D));
  same('Roles tabs', gen('roles').tabs.map((t) => [t.t, t.n]), [['All', 15], ...permsMod.ROLES.map((r) => [r, 3])]);

  const form = (scr, g, kind) => { gen(scr); if (kind != null) P.state.gformKind = kind; P.state.gform = { a: '', b: '', c: '', d: '', err: '', ...g }; P.vGen().gen.formSave(); return P.state.gform.err || ''; };
  const button = (scr, row, col) => gen(scr).rows[row].cells[col].on({ stopPropagation() {} });
  const acts = [
    ['add courier', () => form('sCouriers', { a: 'XpressBees', b: 'Busybees Logistics Solutions Pvt Ltd' }, 'courier'), (d) => { const e = sm.courierError(d, 'XpressBees', 'Busybees Logistics Solutions Pvt Ltd'); if (!e) sm.addCourier(d, ME, { name: 'XpressBees', party: 'Busybees Logistics Solutions Pvt Ltd', type: 'Courier', co: '' }); return e; }],
    ['add vendor with a clashing code', () => form('sCouriers', { a: 'Bluebird Packaging', b: 'Bluebird Packaging LLP', c: 'Vendor', d: 'GPPL' }, 'courier'), (d) => { const e = sm.courierError(d, 'Bluebird Packaging', 'Bluebird Packaging LLP'); if (!e) sm.addCourier(d, ME, { name: 'Bluebird Packaging', party: 'Bluebird Packaging LLP', type: 'Vendor', co: 'GPPL' }); return e; }],
    ['add courier that exists', () => form('sCouriers', { a: 'bluedart', b: 'x' }, 'courier'), (d) => sm.courierError(d, 'bluedart', 'x')],
    ['add courier without party', () => form('sCouriers', { a: 'Q' }, 'courier'), (d) => sm.courierError(d, 'Q', '')],
    ['add billing account', () => form('sCouriers', { a: 'DT', b: 'gl20417', c: 'GPPL' }, ''), (d) => { const e = sm.accountError(d, 'DT', 'gl20417', 'GPPL'); if (!e) sm.addAccount(d, ME, 'DT', 'gl20417', 'GPPL'); return e; }],
    ['add billing account again', () => form('sCouriers', { a: 'DT', b: 'GL20417', c: 'GPPL' }, ''), (d) => sm.accountError(d, 'DT', 'GL20417', 'GPPL')],
    ['add billing account with no code (uses company)', () => form('sCouriers', { a: 'EK', b: '', c: 'GPPL' }, ''), (d) => { const e = sm.accountError(d, 'EK', '', 'GPPL'); if (!e) sm.addAccount(d, ME, 'EK', '', 'GPPL'); return e; }],
    ['TDS change BlueDart ×3', () => { [0, 1, 2].forEach(() => button('sCouriers', 0, 6)); }, (d) => { [0, 1, 2].forEach(() => sm.cycleTds(d, ME, 'BD')); return ''; }],
    ['add company', () => form('sCompanies', { a: 'drpl', b: 'Dabster Retail Pvt Ltd' }), (d) => { const e = sm.companyError(d, 'drpl', 'Dabster Retail Pvt Ltd'); if (!e) sm.addCompany(d, ME, 'drpl', 'Dabster Retail Pvt Ltd'); return e; }],
    ['add company twice', () => form('sCompanies', { a: 'DRPL', b: 'x' }), (d) => sm.companyError(d, 'DRPL', 'x')],
    ['remove a company in use refused', () => button('sCompanies', 0, 4), () => ''],
    ['remove the new company', () => button('sCompanies', D.companies.length - 1, 4), (d) => { sm.removeCompany(d, ME, 'DRPL'); return ''; }],
    ['add bank', () => form('sBanks', { a: 'Axis Bank ·· 7712', b: 'Axis Bank, Rajkot', c: 'GPPL' }), (d) => { const e = sm.bankError(d, 'Axis Bank ·· 7712', 'Axis Bank, Rajkot'); if (!e) sm.addBank(d, ME, 'Axis Bank ·· 7712', 'Axis Bank, Rajkot', 'GPPL'); return e; }],
    ['add bank twice', () => form('sBanks', { a: 'Axis Bank ·· 7712', b: 'x' }), (d) => sm.bankError(d, 'Axis Bank ·· 7712', 'x')],
    ['remove first bank', () => button('sBanks', 0, 3), (d) => { sm.removeBank(d, ME, 0); return ''; }],
    ['invite user', () => form('users', { a: 'Kiran Shah', b: 'kiran.shah@deodap.com', c: 'Logistics Manager', d: 'GPPL only' }), (d) => { const e = sm.inviteError(d, 'Kiran Shah', 'kiran.shah@deodap.com'); if (!e) sm.inviteUser(d, ME, 'Kiran Shah', 'kiran.shah@deodap.com', 'Logistics Manager', 'GPPL only'); return e; }],
    ['invite with bad email', () => form('users', { a: 'X', b: 'nope' }), (d) => sm.inviteError(d, 'X', 'nope')],
    ['invite existing email', () => form('users', { a: 'X', b: 'kiran.shah@deodap.com' }), (d) => sm.inviteError(d, 'X', 'kiran.shah@deodap.com')],
    ['remove yourself refused', () => button('users', 0, 5), () => ''],
    ['remove a user', () => button('users', 2, 5), (d) => { sm.removeUser(d, ME, 2); return ''; }],
    ['switch a permission off and on', () => { button('roles', 3, 2); button('roles', 3, 2); button('roles', 7, 5); }, (d) => { sm.togglePerm(d, ME, 'Finance Manager', 'Invoices', 'View'); sm.togglePerm(d, ME, 'Finance Manager', 'Invoices', 'View'); sm.togglePerm(d, ME, 'Logistics Accounts Executive', 'Payments', 'Make payment'); return ''; }],
    ['Super Admin permission refused', () => button('roles', 0, 2), () => ''],
  ];
  let ok = 0;
  for (const [name, a, b] of acts) {
    const pe = a() || '';
    const de = b(D) || '';
    fixP(P);
    if (same(`settings list · ${name}`, [pe, pS(P)], [de, dS(D)], true)) ok++;
  }
  console.log(`${ok === acts.length ? 'ok  ' : '    '} settings and admin lists: ${ok}/${acts.length} form / button actions identical (couriers, accounts, TDS, companies, banks, users, roles)`);
  for (const scr of Object.keys(rowsOf)) same(`${scr} rows after the changes`, texts(gen(scr)), rowsOf[scr](D), true) || console.log('     ', scr);
}

// ---------------- Dashboard and Reports ----------------
console.log('— Dashboard and Reports —');
const protoDash = (v) => ({
  tilesInv: v.tilesInv.map((t) => [t.l, t.v, t.fg, t.bg]), tilesWd: v.tilesWd.map((t) => [t.l, t.v, t.sub, t.fg, t.bg]),
  crRows: v.crRows.map((r) => [r.code, r.name, r.n, r.amt, r.paid, r.pend, r.wn, r.dis, r.acc, r.cn, r.wpend, r.pct]),
  mChart: v.mChart.map((m) => [m.m, m.v, m.h1, m.h2, m.h3, m.t1, m.t2, m.t3]), wChart: v.wChart.map((m) => [m.m, m.v, m.h1, m.t1]),
  cn: v.cnLine.ch[0].props.points, funnel: v.funnel.map((x) => [x.t, x.bg, x.n, x.amt, x.w]), attn: v.attn.map((a) => [a.tag, a.t, a.bg]), chips: v.dchips.map((c) => [c.t, !!c.rm]),
});
const portDash = (v) => ({
  tilesInv: v.tilesInv.map((t) => [t.l, t.v, t.accent ? 'var(--acc)' : 'var(--ink)', t.accent ? 'var(--accbg)' : 'var(--sf2)']),
  tilesWd: v.tilesWd.map((t) => [t.l, t.v, t.sub, t.accent ? 'var(--acc)' : 'var(--ink)', t.accent ? 'var(--accbg)' : 'var(--sf2)']),
  crRows: v.crRows.map((r) => [r.code, r.name, r.n, r.amt, r.paid, r.pend, r.wn, r.dis, r.acc, r.cn, r.wpend, r.pct]),
  mChart: v.mChart.map((m) => [m.m, m.v, m.h1, m.h2, m.h3, m.t1, m.t2, m.t3]), wChart: v.wChart.map((m) => [m.m, m.v, m.h1, m.t1]),
  cn: v.cnPoints, funnel: v.funnel.map((x) => [x.t, bg(x.tone), x.n, x.amt, x.w]), attn: v.attn.map((a) => [a.tag, a.t, bg(a.tone)]), chips: v.chips.map((c) => [c.t, !!c.k]),
});
const DASH_F = [];
for (const m of ['Nov 2026', 'Oct 2026'])
  for (const cr of ['', 'BD', 'DT', 'SR', 'EK'])
    for (const co of ['', 'DIPL', 'GPPL'])
      for (const ist of ['', 'New', 'Payment Requested', 'Part paid', 'Payment Done']) DASH_F.push({ m, cr, co, ist });
for (const dst of ['New', 'Dispute Raised', 'Dispute Final', 'CN Received']) DASH_F.push({ dst }, { dst, cr: 'BD' }, { dst, m: 'Oct 2026' });
DASH_F.push({ ino: 'gj' }, { ino: 'NOPE' }, { cno: 'cn' }, { cno: 'hdfc' }, { ino: '2026B', cr: 'BD', co: 'DIPL' });
{
  const P = mkProto();
  const D = buildSeed();
  let ok = 0;
  for (const x of DASH_F) {
    const f = { ...dash.newDashFilter(), ...x };
    P.state.df = { ...f };
    if (same(`dashboard ${JSON.stringify(x)}`, protoDash(P.vDash()), portDash(dash.dashView(D, f)), true)) ok++;
  }
  console.log(`${ok === DASH_F.length ? 'ok  ' : '    '} dashboard: ${ok}/${DASH_F.length} filter combinations identical (tiles, funnel, both charts incl. CN line, needs attention, courier-wise position, chips)`);
}
{
  // After work has been done: a request, a payment, a raised dispute, a final and a CN.
  const P = mkProto();
  const D = buildSeed();
  const ids = D.inv.filter((i) => i.st === 'New' && !i.req && i.m === 'Nov 2026').slice(0, 3).map((i) => i.id);
  P.requestPay(ids);
  act.requestPay(D, ME, ids);
  P.openPay('BD', 'DIPL');
  const L = pm.unpaid(D, 'BD', 'DIPL');
  P.state.pay.sel = Object.fromEntries(L.map((l) => [l.id, true]));
  P.state.pay.utr = 'UTRX';
  P.submitPay();
  pm.submitPay(D, ME, { ...pm.newPayForm(D, { cr: 'BD', co: 'DIPL' }), sel: Object.fromEntries(L.map((l) => [l.id, true])), utr: 'UTRX' });
  // Create a BlueDart dispute for Nov on both sides, then raise it.
  P.openNewWd('wd');
  Object.assign(P.state.nw, { cr: 'BD', co: 'DIPL', file: 'ok', amt: '8420' });
  P.vWd().nd.create();
  const nf = { ...dm.newWdForm('wd'), cr: 'BD', co: 'DIPL', file: 'ok', amt: '8420' };
  const nw = { id: dm.mkWdId(D, 'BD', 'DIPL', 'Nov 2026', 'wd') };
  dm.createDispute(D, ME, nf);
  P.openComp('wdr', nw.id);
  P.finishSend(false);
  mm.finishSend(D, ME, mm.openDraft(D, 'wdr', nw.id), false);
  let ok = 0;
  const fs = DASH_F.slice(0, 40);
  for (const x of fs) {
    const f = { ...dash.newDashFilter(), ...x };
    P.state.df = { ...f };
    if (same(`dashboard after work ${JSON.stringify(x)}`, protoDash(P.vDash()), portDash(dash.dashView(D, f)), true)) ok++;
  }
  console.log(`${ok === fs.length ? 'ok  ' : '    '} dashboard after a request, a payment and a raised dispute: ${ok}/${fs.length} identical`);

  // Boundary days for Needs attention: raised exactly 7 days ago, final exactly 30, invoice exactly 30 (and one day less).
  for (const [r7, f30, i30] of [['03 Dec 2026', '10 Nov 2026', '10 Nov 2026'], ['04 Dec 2026', '11 Nov 2026', '11 Nov 2026']]) {
    for (const S of [P.state, D]) {
      const wr = S.wds.find((w) => w.st === 'Dispute Raised');
      wr.dates.Raised = r7;
      const wf = S.wds.find((w) => w.st === 'Dispute Final');
      wf.dates.Final = f30;
      const iv = S.inv.find((i) => i.st === 'New' && i.m === 'Nov 2026' && i.cr === 'DT');
      iv.d = i30;
    }
    same(`Needs attention on boundary days (${r7} / ${f30})`, protoDash(P.vDash()).attn, portDash(dash.dashView(D, dash.newDashFilter())).attn);
  }

  // Reports: the list, then every export, with dashboard filters and another month selected.
  P.state.scr = 'reports';
  P.state.gf = { q: '', a: '', b: '', c: '', d: '' };
  same('Reports list', P.vGen().gen.rows.map((r) => r.cells.map((c) => c.t)), dash.REPORTS.map(([n, c]) => [n, c, 'Excel', 'PDF']));
  let csv = null;
  P.csv = (name, heads, rows) => (csv = { name, text: exp.csvText(heads, rows) });
  let rok = 0;
  let rn = 0;
  for (const [month, df] of [['Nov 2026', {}], ['Oct 2026', { cr: 'BD' }], ['Nov 2026', { co: 'GPPL', m: 'Oct 2026' }]])
    for (const [name] of dash.REPORTS) {
      P.state.month = month;
      P.state.scr = 'reports';
      const f = { ...dash.newDashFilter(), ...df };
      P.state.df = { ...f };
      P.report(name);
      const t = rep.reportCsv(D, name, month, f, true);
      rn++;
      if (same(`report ${name} · ${month} ${JSON.stringify(df)}`, csv, { name: t.name, text: exp.csvText(t.heads, t.rows) }, true)) rok++;
    }
  console.log(`${rok === rn ? 'ok  ' : '    '} report exports: ${rok}/${rn} CSV files byte-identical (9 reports × 3 month / filter settings)`);
}

// ---------------- Courier Rates ----------------
console.log('— Courier Rates —');
{
  const P = mkProto();
  same(`rate data (${RATE_DATA.couriers.length} services, updated ${RATE_DATA.lastUpdated}) is the prototype's rateData() unchanged`, P.rateData(), RATE_DATA);
  // The engine on every service (active or not), zone, weight and order value.
  const W = [0, 0.1, 0.2, 0.25, 0.3, 0.49, 0.5, 0.51, 0.75, 1, 1.01, 1.2, 1.5, 1.51, 2, 2.01, 2.5, 2.99, 3, 3.01, 3.5, 4, 5, 5.5, 7.25, 9.99, 10, 10.01, 12, 15, 20, 24.9, 25, 25.01, 30, 42.5, 43, 50, 64.3, 80, 99.5, 99.51, 100, 120, '2.5', 'abc'];
  const OV = [0, 1, 499, 1200, 2399.5, 5000, 25000, '1200'];
  let n = 0;
  let bad = [];
  for (const c of RATE_DATA.couriers)
    for (const z of rates.ZONES)
      for (const w of W) {
        n++;
        const a = P.courierFreight(c, z, w);
        const b = rates.courierFreight(c, z, w);
        if (a !== b) bad.push(`freight ${c.id} ${z} ${w}: ${a} ≠ ${b}`);
        for (const ov of OV)
          for (const cod of [false, true]) {
            n++;
            const x = JSON.stringify(P.courierTotal(c, z, w, ov, cod));
            const y = JSON.stringify(rates.courierTotal(c, z, w, ov, cod));
            if (x !== y) bad.push(`total ${c.id} ${z} ${w} ${ov} ${cod}: ${x} ≠ ${y}`);
          }
      }
  for (const c of RATE_DATA.couriers.concat([undefined])) for (const ov of OV) { n++; if (P.courierCOD(c, ov) !== rates.courierCOD(c, ov)) bad.push(`cod ${c && c.id} ${ov}`); }
  checks++;
  if (bad.length) { failed++; console.log('FAIL rate engine', bad.slice(0, 6)); } else console.log(`ok   rate engine: ${n.toLocaleString('en-IN')} courierFreight / courierTotal / courierCOD results identical (${RATE_DATA.couriers.length} services × 5 zones × ${W.length} weights × ${OV.length} order values × prepaid/COD)`);

  // The page for many calculator and compare inputs.
  const val = (el) => el && el.props && el.props.value;
  const protoRates = (ra) => ({
    tabs: ra.tabs.map((t) => [t.t, t.fg === 'var(--ink)']), pins: ra.pins.map((p) => p.t), zoneLabel: ra.zoneLabel, zoneHint: ra.zoneHint, override: val(ra.selOverride),
    zoneCards: ra.zoneCards.map((z) => [z.name, z.sub, z.desc, z.active, z.bg]), hasResult: ra.hasResult, noResult: ra.noResult, resZone: ra.resZone, resMeta: ra.resMeta,
    resRows: ra.resRows.map((r) => [r.name, r.model, r.badge, r.init, r.freight, r.fuel, r.cod, r.gst, r.total, r.delta, r.rowbg, r.bestBg]), extraChk: ra.extraChk,
    assump: ra.assump.map((x) => [x.n, x.t]), cRows: ra.cRows.map((r) => [r.name, r.model, r.badge, r.init, r.freight, r.fuel, r.cod, r.gst, r.total, r.delta, r.rowbg, r.bestBg]),
    cNone: ra.cNone, cCheapest: ra.cCheapest, cCheapestT: ra.cCheapestT, cZl: ra.cZl, cZone: val(ra.cSelZone), cMode: val(ra.cSelMode),
    codRows: ra.codRows.map((r) => [r.name, r.badge, r.init, r.cod, r.fuel, r.gst, r.rto]), cfgRows: ra.cfgRows.map((r) => [r.name, r.badge, r.init, r.model, r.gst, r.fuel, r.cod]),
    pinRules: ra.pinRules.map((z) => [z.name, z.sub, z.desc]), mapRows: ra.mapRows.map((m) => [m.zone, m.courier, m.total]),
  });
  const portRates = (rc) => {
    const v = rm.ratesView(rc);
    const row = (r) => [r.name, r.model, r.badge, r.init, r.freight, r.fuel, r.cod, r.gst, r.total, r.delta, r.best ? 'var(--green-bg)' : 'transparent', bg(r.best ? 'green' : 'grey')];
    return {
      tabs: rm.RATE_TABS.map((t) => [t, t === rc.tab]), pins: rm.PINS.map(([a, b]) => a + ' ' + b), zoneLabel: v.zoneLabel, zoneHint: v.zoneHint, override: v.overrideValue,
      zoneCards: rm.ZONE_CARDS.map(([a, b, c, z]) => [a, b, c, v.curZone === z ? '3px solid var(--acc)' : '3px solid transparent', v.curZone === z ? 'var(--accbg)' : 'var(--sf)']),
      hasResult: !!rc.result && v.resRows.length > 0, noResult: !rc.result, resZone: v.resZone, resMeta: v.resMeta, resRows: v.resRows.map(row), extraChk: rc.showExtra ? '☑' : '☐',
      assump: rm.ASSUMPTIONS.map((t, i) => [i + 1, t]), cRows: v.cRows.map(row), cNone: !v.cRows.length, cCheapest: v.cCheapest, cCheapestT: v.cCheapestT, cZl: v.cZl, cZone: rc.czone, cMode: rc.cmode,
      codRows: v.codRows.map((r) => [r.name, r.badge, r.init, r.cod, r.fuel, r.gst, r.rto]), cfgRows: v.cfgRows.map((r) => [r.name, r.badge, r.init, r.model, r.gst, r.fuel, r.cod]),
      pinRules: rm.ZONE_CARDS.map(([a, b, c]) => [a, b, c]), mapRows: v.mapRows.map((m) => [m.zone, m.courier, m.total]),
    };
  };
  const states = [];
  const dests = ['', '3600', '360003', '360001', '360007', '360008', '360020', '360026', '360027', '360311', '395007', '380001', '382010', '110001', '122001', '201301', '400001', '411001', '600001', '700001', '560001', '500001', '302001', '682001', '781001', '194101', '737101', '744101', '171001', '799001', '12345a', ' 380001 '];
  for (const dest of dests) states.push({ dest });
  for (const override of ['', 'METRO', 'SPECIAL']) states.push({ dest: '395007', override });
  for (const [zone, wt, cod] of [['INTRA_CITY', '0.5', '0'], ['METRO', '1', '0'], ['ROI', '2.5', '1500'], ['SPECIAL', '7', '0'], ['INTRA_REGION', '30', '25000'], ['METRO', '', '0'], ['ROI', 'x', '100']])
    for (const showExtra of [false, true]) states.push({ result: { zone, wt, cod }, showExtra });
  for (const czone of rates.ZONES)
    for (const cwt of ['0.25', '0.5', '1.5', '3', '10.5', '0', '60'])
      for (const cmode of ['Prepaid', 'COD']) states.push({ tab: 'Compare', czone, cwt, cmode, cov: cmode === 'COD' ? '2499' : '1200' });
  for (const tab of rm.RATE_TABS) states.push({ tab });
  let ok = 0;
  for (const x of states) {
    const rc = { ...rm.newRateCalc(), ...x };
    P.state.scr = 'rates';
    P.state.rateCalc = { ...rc };
    if (same(`rates ${JSON.stringify(x)}`, protoRates(P.vRates().ra), portRates(rc), true)) ok++;
  }
  console.log(`${ok === states.length ? 'ok  ' : '    '} Courier Rates page: ${ok}/${states.length} input states identical (zone mapping, override, calculator results, compare, COD & terms, rate config, PIN rules, cheapest map, 19 assumptions)`);
  let sok = 0;
  for (const x of [{ dest: '380001' }, { dest: '38000' }, { dest: '38000', override: 'ROI' }, { dest: '682001', wt: '', cod: '' }, { dest: '194101', wt: '4.2', cod: '900' }]) {
    const rc = { ...rm.newRateCalc(), ...x };
    P.state.rateCalc = { ...rc };
    let pt = '';
    P.toast = (t) => (pt = t);
    P.vRates().ra.submit();
    const z = rm.submitZone(rc);
    const want = z ? { result: { zone: z, wt: rc.wt || '1', cod: rc.cod || '0' }, t: 'Priced for ' + rm.ZL[z] + ' zone' } : { result: null, t: 'Enter a 6-digit destination pincode' };
    if (same(`rates submit ${JSON.stringify(x)}`, [P.state.rateCalc.result, pt], [want.result, want.t], true)) sok++;
  }
  console.log(`${sok === 5 ? 'ok  ' : '    '} calculator Submit: ${sok}/5 identical (result kept, refusal without a valid PIN)`);
}

// ---------------- Reconciliation ----------------
console.log('— Reconciliation —');
{
  let ok = 0;
  let n = 0;
  for (const [cr] of navMod.RECON_COURIERS) {
    const P = mkProto();
    const D = buildSeed();
    let csv = null;
    P.csv = (name, heads, rows) => (csv = { name, text: exp.csvText(heads, rows) });
    let pt = '';
    P.toast = (t) => (pt = t);
    const st = () => ({ recon: P.state.recon, uploads: P.state.uploads, audit: P.state.audit, notes: P.state.notes });
    const ds = () => ({ recon: D.recon, uploads: D.uploads, audit: D.audit, notes: D.notes });
    const view = () => { P.state.scr = 'recon'; P.state.reconCr = cr; return P.vRecon().ri; };
    const pv = (ri) => ({ name: ri.name, party: ri.party, empty: ri.empty, logs: ri.logs, file: ri.file || null, when: ri.when || null, flagN: ri.flagN ?? null,
      chips: ri.chips ? ri.chips.map((c) => [c.l, c.v, c.fg]) : null, rows: ri.rows ? ri.rows.map((r) => [r.awb, r.pw, r.cw, r.dw, r.exp, r.chg, r.dc, r.st, r.bg]) : null });
    const dv = () => {
      const v = rec.reconView(D, cr);
      return { name: v.name, party: v.party, empty: !v.rec, logs: v.logs, file: v.rec ? v.rec.file : null, when: v.rec ? v.rec.when : null, flagN: v.rec ? v.rec.flagN : null,
        chips: v.rec ? v.rec.chips.map((c) => [c.l, c.v, c.accent ? 'var(--acc)' : 'var(--ink)']) : null, rows: v.rec ? v.rec.rows.map((r) => [r.awb, r.pw, r.cw, r.dw, r.exp, r.chg, r.dc, r.st, bg(r.tone)]) : null };
    };
    const step = (name, a, b, extra) => {
      a();
      const t = b();
      n++;
      if (same(`recon ${cr} · ${name}`, [pv(view()), st(), extra ? extra.p() : null], [dv(), ds(), extra ? extra.d(t) : null], true)) ok++;
    };
    same(`recon ${cr} sample rows`, P.reconRows(cr), rec.reconRows(cr), true) ? ok++ : 0;
    n++;
    step('empty page', () => {}, () => {});
    step('sample template', () => view().sample(), () => rec.sampleTemplate(D, cr), { p: () => csv, d: (t) => ({ name: t.name, text: exp.csvText(t.heads, t.rows) }) });
    step('upload', () => view().drop(), () => { const t = rec.simReconToast(D, cr); rec.simRecon(D, ME, cr); return t; }, { p: () => pt, d: (t) => t });
    step('export', () => view().export(), () => rec.reconCsv(D, cr), { p: () => csv, d: (t) => ({ name: t.name, text: exp.csvText(t.heads, t.rows) }) });
    step('re-upload clears', () => view().reupload(), () => rec.clearRecon(D, cr));
    step('second upload (v2, re-upload #2)', () => view().drop(), () => rec.simRecon(D, ME, cr));
    step('push flagged to Weight Disputes', () => view().push(), () => { const p = rec.pushPlan(D, cr); rec.pushRecon(D, ME, cr); return p; },
      { p: () => [P.state.wdId, pt, wdState(D, P.state).wds[0]], d: (p) => [p.flagged.length ? p.id : undefined, p.flagged.length ? 'Weight dispute ' + p.id + ' created from ' + p.flagged.length + ' flagged AWBs' : 'No weight discrepancies to dispute', wdState(D, D).wds[0]] });
  }
  console.log(`${ok === n ? 'ok  ' : '    '} reconciliation: ${ok}/${n} identical (${navMod.RECON_COURIERS.length} couriers: sample rows, empty page, template, upload, export, re-upload, v2, push to Weight Disputes)`);
}

console.log(`\n${checks - failed}/${checks} screen checks passed`);
await server.close();
process.exit(failed ? 1 : 0);
