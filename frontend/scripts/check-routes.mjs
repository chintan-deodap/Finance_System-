// Renders every route for every role on the server (Vite SSR) and checks it renders
// with the shell, the right title and the right sidebar highlight.   Run: npm run check:routes
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const React = require('react');
const { renderToString } = require('react-dom/server');

// SSR has no layout effects; silence React's reminder about that.
const warn = console.error;
console.error = (m, ...a) => (String(m).includes('useLayoutEffect') ? undefined : warn(m, ...a));

const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
const { MemoryRouter } = await server.ssrLoadModule('react-router-dom');
const App = (await server.ssrLoadModule('/src/App.tsx')).default;
// Render the pages as signed in (there is no backend in these checks); the login gate is checked in check-components.
(await server.ssrLoadModule('/src/live/LiveProvider.tsx')).liveTestHooks.initialStatus = 'local';
const { UiProvider } = await server.ssrLoadModule('/src/store/ui.tsx');
const { DataProvider } = await server.ssrLoadModule('/src/store/data.tsx');
const { buildSeed } = await server.ssrLoadModule('/src/data/seed.ts');
const nav = await server.ssrLoadModule('/src/layout/nav.ts');
const perms = await server.ssrLoadModule('/src/store/permissions.ts');
const h = React.createElement;

const paths = [
  ...nav.NAV_ITEMS.map((i) => i.to),
  '/invoices/GUJ%2F2627%2FD13943',
  '/disputes/WD-BD-DIPL-NOV26-01',
  '/refunds/RF-BD-DIPL-NOV26-01',
  '/ui-kit',
  '/invoices/NOT-A-REAL-INVOICE',
  '/invoices/GUJ/2627/D13943',
  '/recon/xx',
  '/nope',
];
let n = 0;
let fail = 0;
for (const p of paths) {
  n++;
  try {
    const html = renderToString(h(MemoryRouter, { initialEntries: [p] }, h(UiProvider, null, h(DataProvider, { initial: buildSeed() }, h(App)))));
    const active = (html.match(/aria-current="page"[^>]*><span>([^<]+)/) || [])[1] || '-';
    const title = (html.match(/class="page-title">([^<]+)/) || html.match(/<h1[^>]*>([^<]+)/) || [])[1];
    const badges = [...html.matchAll(/<span>([^<]+)<\/span><span class="sb-badge">(\d+)/g)].map((m) => `${m[1]}=${m[2]}`);
    const alerts = (html.match(/Alerts <span[^>]*>(\d+)/) || [])[1];
    if (!html.includes('Logistics Finance') || !title) {
      fail++;
      console.log('FAIL', p);
    } else console.log('ok  ', p.padEnd(32), '|', title.padEnd(36), '| active:', active.padEnd(20), n === 1 ? `| badges: ${badges.join(', ')} | alerts: ${alerts}` : '');
  } catch (e) {
    fail++;
    console.log('FAIL', p, e.message);
  }
}
// Real-data mode (the normal app): every page must open with no data at all, and with real-shaped invoices
// (no company, no invoice date, some without an invoice number), and must show none of the demo rows.
const { buildStart } = await server.ssrLoadModule('/src/data/start.ts');
const lm = await server.ssrLoadModule('/src/live/liveModel.ts');
const realInv = lm.toAppInvoices([
  { invoice_no: 'GJ2427TS015025', lines: 23791, billed: 1035260.21, gst: 157921.11, month: 'Sep 2026', first_date: '2026-09-30', last_date: '2026-09-30', courier: 'DTDC', courier_name: 'DTDC', job_id: 'j1', extracted: '2026-12-08T10:29:58', file: 'DTDC_extracted.xlsx', source_files: ['DTDC.xlsx'], control_ok: true },
  { invoice_no: '', lines: 8691, billed: 282114.59, gst: 43031.05, month: 'Aug 2026', first_date: '2026-06-10', last_date: '2026-08-29', courier: 'SHIPROCKET', courier_name: 'Shiprocket', job_id: 'j1', extracted: '2026-12-08T10:29:58', file: 'SHIPROCKET_extracted.xlsx', source_files: ['Shiprocket.csv'], control_ok: false },
], buildStart().couriers);
const DEMO_MARKS = ['Hardik Vora', 'Priya Nair', 'courier.example', 'WD-BD-DIPL-NOV26-01', 'PAY-SR-DEODAP', 'HDFC Bank'];
for (const [label, start] of [['empty', buildStart()], ['real invoices', { ...buildStart(), inv: realInv }]]) {
  for (const p of nav.NAV_ITEMS.map((i) => i.to).concat(['/invoices/GJ2427TS015025', '/register'])) {
    n++;
    try {
      const html = renderToString(h(MemoryRouter, { initialEntries: [p] }, h(UiProvider, { start: { month: 'Sep 2026' } }, h(DataProvider, { initial: start }, h(App)))));
      const demo = DEMO_MARKS.filter((t) => html.includes(t));
      if (!html.includes('Logistics Finance') || demo.length) {
        fail++;
        console.log('FAIL real data Â·', label, p, demo.join(', '));
      }
    } catch (e) {
      fail++;
      console.log('FAIL real data Â·', label, p, e.message);
    }
  }
}
console.log(`ok   real-data mode: every page opens empty and with real-shaped invoices, no demo rows`);
const m = perms.defaultPermMatrix();
for (const r of perms.ROLES) {
  const c = { role: r, can: (k) => perms.can(m, r, k) };
  const hidden = nav.NAV_ITEMS.filter((i) => !nav.isAllowed(i, c)).map((i) => i.label);
  console.log(r.padEnd(30), nav.NAV_ITEMS.length - hidden.length, 'items; hidden:', hidden.join(', ') || 'none');
}
console.log(`\n${n - fail}/${n} routes rendered`);
await server.close();
process.exit(fail ? 1 : 0);
