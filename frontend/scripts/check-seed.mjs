// Compares src/data/seed.ts and src/store/selectors.ts with the prototype itself.
// It runs the prototype's own seed() from docs/DeoDap-Finance-UI-Preview.html and
// checks every record, field and derived number.   Run: npm run check:seed
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'docs', 'DeoDap-Finance-UI-Preview.html'), 'utf8');
const src = html.match(/<script type="text\/x-dc" data-dc-script[^>]*>([\s\S]*?)<\/script>/)[1];

// --- the prototype, run headless ---
function DCLogic() {}
DCLogic.prototype.setState = function (p) {
  Object.assign(this.state, typeof p === 'function' ? p(this.state) : p);
};
const ReactStub = { createElement: () => null };
const Component = new Function('DCLogic', 'React', src + '\n;return Component;')(DCLogic, ReactStub);
const proto = new Component();
proto.props = { role: 'Super Admin', theme: 'Light', mailMode: 'Save only', pdfRead: 'All high confidence' };
const P = proto.state;

// --- the port, loaded through Vite so TypeScript works ---
const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
const { buildSeed } = await server.ssrLoadModule('/src/data/seed.ts');
const sel = await server.ssrLoadModule('/src/store/selectors.ts');
const money = await server.ssrLoadModule('/src/lib/money.ts');
const cal = await server.ssrLoadModule('/src/lib/calendar.ts');
const { searchAll } = await server.ssrLoadModule('/src/store/search.ts');
const { dataReducer } = await server.ssrLoadModule('/src/store/data.tsx');
const audit = await server.ssrLoadModule('/src/store/audit.ts');
const D = buildSeed();

let checks = 0;
let failed = 0;
const J = (x) => JSON.parse(JSON.stringify(x));
function diff(a, b, p, out) {
  if (out.length > 5) return;
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) {
    out.push(`${p}: prototype ${JSON.stringify(a)} ≠ port ${JSON.stringify(b)}`);
  } else if (a && typeof a === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) diff(a[k], b[k], `${p}.${k}`, out);
  } else if (a !== b) out.push(`${p}: prototype ${JSON.stringify(a)} ≠ port ${JSON.stringify(b)}`);
}
function same(label, a, b) {
  checks++;
  const out = [];
  diff(J(a), J(b), label, out);
  if (out.length) {
    failed++;
    console.log('FAIL', label);
    out.forEach((l) => console.log('     ', l));
  } else console.log('ok  ', label);
}

// Prototype-only shapes, normalised to the port's: disputes carry an unused hist[], and
// weight disputes have no mod (the port says 'wd'); users/rf mail IDs/override lists are
// created lazily in the prototype, so materialise them the same way.
const normW = (w) => {
  const { hist, ...r } = w;
  void hist;
  return { mod: 'wd', ...r };
};
const protoUsers = proto.users().map(([name, role, scope, last, email]) => ({ name, role, scope, last, email }));
Object.keys(proto.CR()).forEach((k) => proto.mIds(k, 'rf'));
proto.ovs('DT');
const { ovCr, ovDays, escAdd, ...protoRemDef } = proto.remD();
void ovCr, ovDays, escAdd;
const protoCouriers = J(proto.CR());

console.log('— seed records —');
same('couriers', protoCouriers, D.couriers);
same(`invoices (${P.inv.length})`, P.inv, D.inv);
same(`weight disputes (${P.wds.length})`, P.wds.map(normW), D.wds);
same(`refund claims (${P.rfs.length})`, P.rfs.map(normW), D.rfs);
same(`payments (${P.pays.length})`, P.pays, D.pays);
same(`payment requests (${P.reqs.length})`, P.reqs, D.reqs);
same(`mails (${P.mails.length})`, P.mails, D.mails);
same('courier mail IDs', P.mailIds, D.mailIds);
same('mail ID overrides', P.miOver, D.mailOverrides);
same('mail templates', P.tpl, D.tpl);
same(`upload log (${P.uploads.length})`, P.uploads, D.uploads);
same(`audit log (${P.audit.length})`, P.audit, D.audit);
same(`notifications (${P.notes.length})`, P.notes, D.notes);
same(`users (${protoUsers.length})`, protoUsers, D.users);
same('companies', P.companies.map(([code, name]) => ({ code, name })), D.companies);
same('banks', P.banks, D.banks);
same('reminder defaults', protoRemDef, D.remDef);
same('mail account', P.mailAcc, D.mailAcc);
same('permission matrix', proto.perm(), D.perm);

console.log('— business rules —');
same('invoice status label (stName), every invoice', P.inv.map((i) => proto.stName(i)), D.inv.map((i) => sel.stName(D, i)));
same(
  'invoice TDS, every invoice',
  P.inv.map((i) => (i.notds ? 0 : proto.r2((i.amt / 1.18) * proto.rate(i.cr) / 100))),
  D.inv.map((i) => sel.tdsOf(D, i)),
);
same('held amount, every dispute and refund', P.wds.concat(P.rfs).map((w) => proto.held(w)), D.wds.concat(D.rfs).map(sel.held));
for (const m of ['Nov 2026', 'Oct 2026']) {
  same(`register groups + subtotals, ${m}`, proto.groups(P.inv.filter((i) => i.m === m)), sel.groups(D, D.inv.filter((i) => i.m === m)));
}
same('groups over all invoices', proto.groups(P.inv), sel.groups(D, D.inv));
same('last mail per dispute', P.wds.map((w) => proto.lastMail(w)), D.wds.map((w) => sel.lastMail(D, w)));
same(
  'template fill',
  proto.fill(P.tpl.wdr.subj, proto.wdCtx(P.wds[0])),
  sel.fill(D.tpl.wdr.subj, proto.wdCtx(P.wds[0])),
);

console.log('— money and dates —');
const nums = [0, 0.004, 0.005, 13.1, 29.5, 1234.5, 99999.99, 100000, 185826.4, 1240000, 9999999, 12400000, -45251.68, -0.01];
same('inr()', nums.map((n) => proto.inr(n)), nums.map(money.inr));
same('sh()', nums.map((n) => proto.sh(n)), nums.map(money.sh));
const strs = ['₹1,85,826.40', '1,000', ' 12.5 ', '', 'abc', null, '−5'];
same('num()', strs.map((s) => proto.num(s)), strs.map(money.num));
const dates = ['01 Dec 2026', '05 Dec 2026', '12 Dec 2026', '28 Feb 2026', '31 Dec 2026', '06 Dec 2026, 10:12 AM'];
same('addDays()', dates.flatMap((d) => [3, 5, 7, 30].map((n) => proto.addDays(d, n, true))), dates.flatMap((d) => [3, 5, 7, 30].map((n) => cal.addDays(d, n, true))));
same('daysSince()', dates.map((d) => proto.daysSince(d)), dates.map(cal.daysSince));

console.log('— global search —');
for (const q of ['gj24', 'WD-BD', '7741209', 'cn2026', 'hdfcn5202611', 'pay-sr', 'zzz']) {
  proto.state.q = q;
  const hits = proto.vCore().results.map((r) => ({ t: r.t, sub: r.sub }));
  same(`search "${q}" (${hits.length} hits)`, hits, searchAll(D, q).map((r) => ({ t: r.t, sub: r.sub })));
}

console.log('— store —');
{
  checks++;
  const before = J(D);
  const next = dataReducer(D, {
    type: 'apply',
    recipe: (d) => {
      d.inv[0].rem.unshift({ d: '10 Dec 2026', by: 'Hardik Vora', t: 'test' });
      audit.log(d, 'Hardik Vora', 'Remark added', d.inv[0].id, 'test');
      audit.note(d, 'test note');
    },
  });
  const ok =
    JSON.stringify(J(D)) === JSON.stringify(before) &&
    next.inv[0].rem[0].t === 'test' &&
    next.audit[0].act === 'Remark added' &&
    next.audit[0].d === '10 Dec 2026, 10:30 AM' &&
    next.notes[0].t === 'test note' &&
    next.inv[1] !== D.inv[1];
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', 'update(recipe) changes a copy, leaves the old state untouched, writes audit + notification');
}

console.log(`\n${checks - failed}/${checks} checks passed`);
await server.close();
process.exit(failed ? 1 : 0);
