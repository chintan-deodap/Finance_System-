// Checks the step 3 shared components: CSV export, list filtering, and server rendering of
// every component and the /ui-kit gallery.   Run: npm run check:components
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const React = require('react');
const { renderToString } = require('react-dom/server');
const warn = console.error;
console.error = (m, ...a) => (String(m).includes('useLayoutEffect') ? undefined : warn(m, ...a));

const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
const load = (p) => server.ssrLoadModule(p);
const { MemoryRouter } = await load('react-router-dom');
const { UiProvider } = await load('/src/store/ui.tsx');
const { DataProvider } = await load('/src/store/data.tsx');
const { buildSeed } = await load('/src/data/seed.ts');
const ex = await load('/src/lib/export.ts');
const lf = await load('/src/components/listFilter.ts');
const ui = await load('/src/components/ui.tsx');
const form = await load('/src/components/form.tsx');
const tabs = await load('/src/components/tabs.tsx');
const files = await load('/src/components/files.tsx');
const { Modal } = await load('/src/components/Modal.tsx');
const { DataTable } = await load('/src/components/DataTable.tsx');
const { ListScreen } = await load('/src/components/ListScreen.tsx');
const App = (await load('/src/App.tsx')).default;
const liveHooks = (await load('/src/live/LiveProvider.tsx')).liveTestHooks;
liveHooks.initialStatus = 'local'; // pages render as signed in; the login gate is checked below
const h = React.createElement;

let n = 0;
let fail = 0;
const check = (name, ok, info = '') => {
  n++;
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', name, info && !ok ? '· ' + info : '');
};

// ---- Login gate: everyone signs in; nothing of the app shows before that ----
{
  const at = (status) => {
    liveHooks.initialStatus = status;
    return renderToString(h(MemoryRouter, { initialEntries: ['/invoices'] }, h(UiProvider, null, h(DataProvider, { initial: buildSeed() }, h(App))))).replace(/<!-- -->/g, '');
  };
  const out = at('signed-out');
  check('signed out: the login page, with email, password and Sign in', out.includes('class="login"') && out.includes('id="login-email"') && out.includes('type="password"') && out.includes('>Sign in</button>'));
  check('signed out: no sidebar, top bar or page content', !out.includes('Month Register') && !out.includes('All Invoices') && !out.includes('tb-avatar'));
  check('login page: 70% project, 30% sign-in', out.includes('login-hero') && out.includes('login-side') && out.includes('Every courier invoice, checked against every shipment.'));
  const off = at('offline');
  check('backend offline: login page says so and disables Sign in', off.includes('The backend is not running') && /<button[^>]*disabled=""[^>]*>Sign in<\/button>/.test(off));
  check('while checking: a splash, not the app', at('checking').includes('login-splash') && !at('checking').includes('Month Register'));
  check('signed in: the app', at('signed-in').includes('All Invoices'));
  liveHooks.initialStatus = 'local';
}
const wrap = (el, at = '/') => renderToString(h(MemoryRouter, { initialEntries: [at] }, h(UiProvider, null, h(DataProvider, { initial: buildSeed() }, el))));
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

// ---- CSV export (the prototype's genCsv / val) ----
const csv = ex.csvText(['Invoice', 'Amount', 'Note'], [['GUJ/1', '₹1,85,826.40', 'say "hi"'], ['X', '−₹500.00', null], ['Y', 42, '₹ text']]);
check('CSV starts with a UTF-8 BOM', csv.charCodeAt(0) === 0xfeff);
check('CSV rows joined with CRLF', csv.split('\r\n').length === 4);
check('CSV ₹ amount becomes a number', csv.includes('"185826.4"'), csv);
check('CSV −₹ amount becomes negative', csv.includes('"-500"'), csv);
check('CSV quotes are doubled', csv.includes('"say ""hi"""'), csv);
check('CSV empty cell and non-amount ₹ text kept', csv.includes('""') && csv.includes('"₹ text"'));
check('CSV file name', ex.csvFileName('Upload Log · Nov 2026') === 'Upload_Log_Nov_2026.csv', ex.csvFileName('Upload Log · Nov 2026'));

// ---- List filtering ----
const d = buildSeed();
const cols = [
  { key: 'file', head: 'File', width: '1fr', text: (r) => r.file },
  { key: 'cr', head: 'Courier', width: '1fr', text: (r) => d.couriers[r.cr].n },
  { key: 'rows', head: 'Rows', width: '1fr', text: (r) => r.rows },
  { key: 'x', head: 'Btn', width: '1fr', text: () => 'Open', noExport: true },
];
const rows = d.uploads;
const cf = lf.courierFilter(d, (r) => r.cr);
const tabDef = { value: (r) => r.type, options: [...new Set(rows.map((r) => r.type))] };
const F = (s) => lf.filterRows(rows, cols, { ...lf.emptyFilters(), ...s }, [cf], tabDef);
check('No filters keeps every row', F({}).length === rows.length);
check('Search is case-insensitive over any column', F({ q: 'bluedart' }).length === rows.filter((r) => /bluedart/i.test(r.file + d.couriers[r.cr].n)).length && F({ q: 'bluedart' }).length > 0);
check('Search matches a number column', F({ q: '2130' }).length === 1);
check('Courier filter', F({ f: { cr: 'DT' } }).every((r) => r.cr === 'DT') && F({ f: { cr: 'DT' } }).length === rows.filter((r) => r.cr === 'DT').length);
check('Filters combine (courier + search with no match)', F({ q: 'trackon', f: { cr: 'DT' } }).length === 0);
const counts = lf.tabCounts(rows, tabDef);
check('Tab counts add up to All', tabDef.options.reduce((a, o) => a + counts[o], 0) === counts[''] && counts[''] === rows.length, JSON.stringify(counts));
check('Tab filter', F({ tab: tabDef.options[0] }).length === counts[tabDef.options[0]]);
const t = lf.exportTable(rows, cols);
check('Export leaves out noExport columns', t.heads.join() === 'File,Courier,Rows' && t.rows.length === rows.length && t.rows[0].length === 3);
check('Courier filter lists every courier', cf.options.length === Object.keys(d.couriers).length && cf.allLabel === 'All couriers');
check('Company filter lists every company', lf.companyFilter(d, (r) => r.co).options.length === d.companies.length);

// ---- Date filter: Today, Yesterday, Last 7 / 15 / 30 days, Custom range ----
{
  const now = new Date(2026, 11, 14, 15, 0); // 14 Dec 2026, 3 PM
  const R = (p, from = '', to = '') => ({ p, from, to });
  const days = (p, from, to) => JSON.stringify(lf.rangeDays(R(p, from, to), now));
  check('Date presets: All, Today, Yesterday, Last 7 / 15 / 30 days, Custom range', lf.DATE_PRESETS.map((x) => x[1]).join() === 'All dates,Today,Yesterday,Last 7 days,Last 15 days,Last 30 days,Custom range');
  check('Today and Yesterday are single days', days('today') === '{"from":"2026-12-14","to":"2026-12-14"}' && days('yesterday') === '{"from":"2026-12-13","to":"2026-12-13"}');
  check('Last 7 / 15 / 30 days include today', days('7d') === '{"from":"2026-12-08","to":"2026-12-14"}' && days('15d') === '{"from":"2026-11-30","to":"2026-12-14"}' && days('30d') === '{"from":"2026-11-15","to":"2026-12-14"}');
  check('Custom range given backwards is turned round', days('custom', '2026-09-30', '2026-09-01') === '{"from":"2026-09-01","to":"2026-09-30"}');
  check('Dates read in every shown format', lf.dayOf('10 Dec 2026') === '2026-12-10' && lf.dayOf('9 Sep 2026, 10:30 AM') === '2026-09-09' && lf.dayOf('2026-09-15T18:30:00') === '2026-09-15' && lf.dayOf('–') === '' && lf.dayOf(null) === '');
  const inR = (s, p, from, to) => lf.inDateRange(s, R(p, from, to), now);
  check('In range: both ends count, times are ignored', inR('08 Dec 2026, 09:00 AM', '7d') && inR('14 Dec 2026, 11:59 PM', '7d') && !inR('07 Dec 2026', '7d') && !inR('15 Dec 2026', 'today'));
  check('No range keeps rows with no date; a range leaves them out', inR('', '') && inR('–', '') && !inR('', '30d') && !inR('–', 'custom', '2026-09-01', '2026-09-30'));
  check('Custom with one end open', inR('01 Jan 2027', 'custom', '2026-12-01', '') && !inR('30 Nov 2026', 'custom', '2026-12-01', '') && inR('01 Jan 2020', 'custom', '', '2026-12-01'));
  check('Range labels', lf.rangeLabel(R('today'), now) === 'Today (14 Dec 2026)' && lf.rangeLabel(R('7d'), now) === 'Last 7 days (08 Dec – 14 Dec 2026)' && lf.rangeLabel(R('custom', '2026-09-01', '2026-09-30'), now) === '01 Sep – 30 Sep 2026' && lf.rangeLabel(R(''), now) === 'All dates');
  const dated = [{ d: '13 Dec 2026' }, { d: '01 Dec 2026' }, { d: '' }];
  const dc = [{ key: 'd', head: 'D', width: '1fr', text: (r) => r.d }];
  const FD = (dr) => lf.filterRows(dated, dc, { ...lf.emptyFilters(), dr }, [], undefined, (r) => r.d, now).length;
  check('filterRows applies the date filter only on lists with a date', FD(undefined) === 3 && FD(R('yesterday')) === 1 && FD(R('15d')) === 2 && lf.filterRows(dated, dc, { ...lf.emptyFilters(), dr: R('today') }).length === 3);
  const out = wrap(h(ListScreen, { title: "T", columns: dc, rows: dated, rowKey: (r) => r.d, date: (r) => r.d, dateLabel: "Uploaded" })).replace(/<!-- -->/g, "");
  check('A dated list shows the date filter with every preset', ['All dates (uploaded)', 'Today', 'Yesterday', 'Last 7 days', 'Last 15 days', 'Last 30 days', 'Custom range'].every((t) => out.includes('>' + t + '</option>')) && out.includes('aria-label="Uploaded range"'));
  check("An undated list has no date filter", !wrap(h(ListScreen, { title: "T", columns: dc, rows: dated, rowKey: (r) => r.d })).includes("range\""));
  // The top bar's period: every dated list follows it
  check('Month as a range: Sep 2026 is 01–30 Sep', JSON.stringify(lf.monthRange('Sep 2026')) === '{"p":"month","from":"2026-09-01","to":"2026-09-30"}' && lf.rangeLabel(lf.monthRange('Feb 2026')) === 'Feb 2026' && lf.monthRange('Feb 2026').to === '2026-02-28');
  check('The month a period ends in', lf.monthOfRange(R('30d'), now) === 'Dec 2026' && lf.monthOfRange(R('custom', '2026-08-20', '2026-09-05'), now) === 'Sep 2026' && lf.monthOfRange(R(''), now) === '' && lf.monthOfRange(lf.monthRange('Aug 2026')) === 'Aug 2026');
  const under = (range, el) => renderToString(h(MemoryRouter, null, h(UiProvider, { start: { range } }, h(DataProvider, { initial: buildSeed() }, el)))).replace(/<!-- -->/g, '');
  const listIn = (range) => under(range, h(ListScreen, { title: 'T', columns: dc, rows: [{ d: lf.isoDay(new Date()) }, { d: '01 Jan 2026' }], rowKey: (r) => r.d, date: (r) => r.d }));
  check('A list follows the top-bar period (Today keeps only today)', listIn(R('today')).includes('<option value="today" selected') && !listIn(R('today')).includes('01 Jan 2026') && listIn(R('')).includes('01 Jan 2026'));
  check('A list under a month period shows that month in its date filter', ((o) => o.includes('<option value="month" selected') && o.includes('>Jan 2026</option>') && o.includes('01 Jan 2026'))(listIn(lf.monthRange('Jan 2026'))));
  const PP = (await load('/src/layout/PeriodPicker.tsx')).PeriodPicker;
  check('Top bar period shows the month with ◀ ▶ when no period is chosen', ((o) => o.includes('aria-label="Previous month"') && o.includes('aria-label="Next month"') && o.includes('Nov 2026') && o.includes('aria-label="Choose period"'))(under(R(''), h(PP))));
  check('Top bar period shows the chosen preset', under(R('7d'), h(PP)).includes('Last 7 days (') && under(R('custom', '2026-09-01', '2026-09-30'), h(PP)).includes('01 Sep – 30 Sep 2026'));
}

// ---- Components render ----
const R = (name, el, must) => {
  try {
    const html = wrap(el).replace(/<!-- -->/g, "");
    const miss = must.filter((m) => !html.includes(m));
    check('renders ' + name, !miss.length, 'missing ' + miss.join(' | '));
  } catch (e) {
    check('renders ' + name, false, e.message);
  }
};
R('Pill', h(ui.Pill, { tone: 'amber' }, 'Part paid'), ['var(--amber-bg)', 'var(--amber-fg)', 'Part paid']);
R('CourierChip known', h(ui.CourierChip, { cr: 'BD' }), ['BlueDart', 'cchip']);
R('CourierChip unknown code', h(ui.CourierChip, { cr: 'ZZ' }), ['ZZ']);
R('CourierLogo with label', h(ui.CourierLogo, { cr: 'BD', size: 26, label: 'CF' }), ['CF']);
R('Card + header', h(ui.Card, { pad: 18, radius: 20 }, h(ui.CardHeader, { title: 'Invoices', meta: 'Nov 2026' })), ['card', 'Invoices', 'Nov 2026']);
R('Button kinds', h('div', null, h(ui.Button, { kind: ui.kindForLabel('Export Excel') }, 'Export Excel'), h(ui.Button, { kind: ui.kindForLabel('Export PDF') }, 'Export PDF')), ['Export Excel', 'Export PDF']);
check('kindForLabel', ui.kindForLabel('Export Excel') === 'excel' && ui.kindForLabel('Download PDF') === 'pdf' && ui.kindForLabel('Save') === 'default');
R('Select', h(form.Select, { value: 'b', options: ['a', ['b', 'Bee']], onChange: () => {} }), ['<option value="b" selected="">Bee</option>']);
R('Check on', h(form.Check, { on: true, label: 'Pick' }), ['aria-checked="true"', '✓']);
R('EmailChips', h(form.EmailChips, { value: ['a@b.com'], onChange: () => {} }), ['a@b.com', 'Remove a@b.com']);
check('isEmail', form.isEmail('a@b.co') && !form.isEmail('a@b') && !form.isEmail('a b@c.com'));
R('SegTabs with counts', h(tabs.SegTabs, { value: 'x', onChange: () => {}, tabs: [{ value: '', label: 'All', count: 5 }, { value: 'x', label: 'New', count: 2, tone: 'blue' }] }), ['seg-tab on', 'seg-n">2', 'var(--blue-fg)']);
R('UnderlineTabs', h(tabs.UnderlineTabs, { value: 'f', onChange: () => {}, inCard: true, tabs: [{ value: 'f', label: 'Files' }] }), ['utabs in-card', 'utab on']);
R('Toggle', h(tabs.Toggle, { value: 'k', onChange: () => {}, options: [['l', 'List'], ['k', 'Kanban']] }), ['aria-pressed="true"']);
R('FileSlot empty', h(files.FileSlot, { label: 'Verified Excel', ext: 'VER', tone: 'purple', version: 0, name: '', onUpload: () => {} }), ['Not uploaded yet', 'Upload']);
R('FileSlot versions', h(files.FileSlot, { label: 'PDF', ext: 'PDF', tone: 'red', version: 3, name: 'a.pdf', onUpload: () => {} }), ['v3 current', '2 older version', 'Re-upload']);
R('DropZone', h(files.DropZone, { onFiles: () => {}, multiple: true }, 'Drop here'), ['type="file"', 'multiple', 'Drop here']);
R('Modal with banner + footer', h(Modal, { title: 'Compose', onClose: () => {}, banner: { tone: 'amber', content: 'Save only' }, footer: 'Foot' }, 'Body'), ['role="dialog"', 'Compose', 'Save only', 'modal-foot', 'Body']);

const tcols = [
  { key: 'a', head: 'Amount', width: '120px', align: 'right', text: (r) => r.a, bold: true },
  { key: 'b', head: 'Name', width: '1fr', text: (r) => r.b, mono: true },
];
R('DataTable rows + sticky head', h(DataTable, { columns: tcols, rows: [{ a: 1, b: 'x' }, { a: 2, b: 'y' }], rowKey: (r) => r.b }), ['dt-head', 'grid-template-columns:120px 1fr', 'min-width:256px', 'dt-cell right b', 'dt-cell mono']);
R('DataTable empty', h(DataTable, { columns: tcols, rows: [], rowKey: (r) => r.b, empty: 'No rows' }), ['dt-empty', 'No rows']);
R('DataTable expanded row', h(DataTable, { columns: tcols, rows: [{ a: 1, b: 'x' }], rowKey: (r) => r.b, expanded: () => 'Detail!' }), ['dt-detail', 'Detail!']);

// ListScreen: initial filters, tab counts, empty texts, export buttons, inline form.
const LS = (props) => text(wrap(h(ListScreen, { title: 'Upload Log', columns: cols, rows, rowKey: (r) => r.d + r.file, ...props })));
let s = LS({ exportName: 'Upload Log', tabs: tabDef, filters: [cf] });
check('ListScreen shows every row, export buttons, tab counts', rows.every((r) => s.includes(r.file)) && s.includes('Export Excel') && s.includes('Export PDF') && s.includes(`All ${rows.length}`), s.slice(0, 300));
s = LS({ filters: [cf], initial: { f: { cr: 'DT' } } });
check('ListScreen applies an initial courier filter', s.includes('DTDC_Nov2026_invoice.xlsx') && !s.includes('BlueDart_Nov2026.xlsx'));
s = LS({ initial: { q: 'no-such-file' } });
check('ListScreen says nothing matches when filters hide every row', s.includes('Nothing matches these filters'));
s = LS({ rows: [], emptyText: 'No uploads yet' });
check('ListScreen empty text when there is no data', s.includes('No uploads yet') && !s.includes('Nothing matches'));
s = LS({ form: { title: 'Add a company', submitLabel: 'Add', fields: [{ key: 'c', label: 'Code', flex: '1' }, { key: 't', label: 'Type', options: ['One', 'Two'], flex: '1' }], onSubmit: () => {} } });
check('ListScreen inline form', s.includes('Add a company') && s.includes('Code') && s.includes('Type'));

// ---- /ui-kit gallery inside the full app ----
const kit = wrap(h(App), '/ui-kit');
check('/ui-kit renders inside the shell', kit.includes('Logistics Finance') && kit.includes('UI kit') && kit.includes('BlueDart') && kit.includes('Not uploaded yet'));

// ---- Role-based buttons on the step 4 screens ----
const asRole = (role, at) =>
  text(renderToString(h(MemoryRouter, { initialEntries: [at] }, h(UiProvider, { start: { role } }, h(DataProvider, { initial: buildSeed() }, h(App))))).replace(/<!-- -->/g, ''));
const mainOf = (s) => s.slice(s.indexOf('Month Register ·') >= 0 ? s.indexOf('Month Register ·') : 0);
const EXPECT = {
  'Super Admin': { upload: true, pay: true },
  'Finance Manager': { upload: true, pay: true },
  'Logistics Accounts Executive': { upload: true, pay: false },
  'Logistics Manager': { upload: false, pay: false },
  'Viewer / Management': { upload: false, pay: false },
};
const newInv = d.inv.find((i) => i.st === 'New' && !i.req && i.m === 'Nov 2026');
for (const [role, e] of Object.entries(EXPECT)) {
  const r = mainOf(asRole(role, '/register'));
  const got = { upload: r.includes('Upload Invoice Request Payment'), pay: r.includes('Make Payment') };
  check(`Month Register buttons for ${role}: upload/request ${e.upload ? 'shown' : 'hidden'}, Make Payment ${e.pay ? 'shown' : 'hidden'}`, got.upload === e.upload && got.pay === e.pay, JSON.stringify(got));
  const iv = asRole(role, '/invoices/' + encodeURIComponent(newInv.id));
  const body = iv.slice(iv.indexOf('◀ Month Register'));
  const gi = { req: body.includes('Request Payment'), pay: body.includes('Mark Payment Done'), up: body.includes('Re-upload') };
  check(`Invoice page buttons for ${role}`, gi.req === e.upload && gi.pay === e.pay && gi.up === e.upload, JSON.stringify(gi));
}
const up = asRole('Super Admin', '/upload');
check('Upload Invoice renders the form and the 3 file cards', ['Billing account', 'Save invoice', 'Invoice PDF copy', 'Invoice raw Excel', 'Verified invoice Excel'].every((t) => up.includes(t)));
const regNov = asRole('Super Admin', '/register');
check('Month Register Nov 2026 shows carried forward + subtotals', regNov.includes('Carried forward') && regNov.includes('Subtotal ·') && regNov.includes('Month Register · Nov 2026'));

// ---- Step 5 screens ----
const at = (role, entry) =>
  text(renderToString(h(MemoryRouter, { initialEntries: [entry] }, h(UiProvider, { start: { role } }, h(DataProvider, { initial: buildSeed() }, h(App))))).replace(/<!-- -->/g, ''));
for (const [role, e] of Object.entries(EXPECT)) {
  const pay = at(role, '/pay');
  check(`Make Payment ${e.pay ? 'opens' : 'is refused'} for ${role}`, e.pay ? pay.includes('1 · Pick invoices') : pay.includes('role cannot open this page') && !pay.includes('Pick invoices'));
  const reqs = at(role, '/payment-requests');
  const body = reqs.slice(reqs.indexOf('Payment is requested but still pending'));
  check(`Payment Requests row button for ${role}: ${e.pay ? 'shown' : 'hidden'}`, body.includes('Make Payment') === e.pay);
  const pays = at(role, '/payments');
  const pb = pays.slice(pays.indexOf('One row per payment'));
  check(`Payments header button for ${role}: ${e.pay ? 'shown' : 'hidden'}`, pb.includes('Make Payment') === e.pay && pb.includes('Export Excel'));
}
const pre = d.inv.find((i) => i.st === 'New' && i.cr === 'DT');
const payPre = renderToString(h(MemoryRouter, { initialEntries: [{ pathname: '/pay', state: { cr: pre.cr, co: pre.co, sel: [pre.id], hint: 'Pre-selected ' + pre.id } }] }, h(UiProvider, null, h(DataProvider, { initial: buildSeed() }, h(App)))));
check('Make Payment opened from an invoice shows the hint and the invoice ticked', payPre.includes('Pre-selected ' + pre.id) && payPre.includes('1 selected · total') && /aria-checked="true"/.test(payPre));
const opened = at('Super Admin', '/payments?open=PAY-BD-DIPL-2611-01');
check('Payments link with ?open= opens that row', opened.includes('Deductions: weight dispute held') && opened.includes('Paid from'));

// ---- Step 6 screens ----
const kan = at('Super Admin', '/disputes?view=kanban');
const kanHtml = renderToString(h(MemoryRouter, { initialEntries: ['/disputes?view=kanban'] }, h(UiProvider, null, h(DataProvider, { initial: buildSeed() }, h(App)))));
check('Disputes kanban renders 4 columns of cards', (kanHtml.match(/class="kan-col"/g) || []).length === 4 && (kanHtml.match(/class="kan-card"/g) || []).length === d.wds.length);
const rfList = at('Super Admin', '/refunds?type=Lost');
check('Refund list filtered to Lost shows only Lost claims', d.rfs.filter((w) => w.rtype === 'Lost').every((w) => rfList.includes(w.id)) && d.rfs.filter((w) => w.rtype !== 'Lost').every((w) => !rfList.includes(w.id)));
for (const [role, e] of Object.entries({ 'Super Admin': true, 'Finance Manager': false, 'Logistics Accounts Executive': true, 'Logistics Manager': false, 'Viewer / Management': false })) {
  const l = at(role, '/disputes');
  const body = l.slice(l.indexOf('Weight Disputes'));
  check(`New Dispute button for ${role}: ${e ? 'shown' : 'hidden'}`, body.includes('Export Excel') && body.includes('New Dispute') === e);
}
const raised = d.wds.find((w) => w.st === 'Dispute Raised' && w.rem && !w.rem.stopped);
const pg = at('Super Admin', '/disputes/' + encodeURIComponent(raised.id));
check('Dispute page: stepper, Money, active Reminders card', ['Dispute Raised', 'Mark Dispute Final', 'Money', 'Pending', 'Frequency', 'Skip Sundays', 'Send now', 'Past reminders'].every((t) => pg.includes(t)));
const nw = at('Super Admin', '/disputes/new');
check('New Dispute form', ['Linked invoice number(s)', 'Final weight dispute Excel file', 'Create dispute', 'WD-SR-DIPL-NOV26-'].every((t) => nw.includes(t)));
const nr = at('Super Admin', '/refunds/new');
check('New Refund Claim form', ['Refund type', 'RTO Shipping Charge', 'Create refund claim', 'RF-BD-DIPL-NOV26-'].every((t) => nr.includes(t)) && !nr.includes('Linked invoice number(s)'));
const rem = at('Super Admin', '/reminders');
check('Reminders list with Send now / Resume', rem.includes('Send now') && rem.includes('Resume') && rem.includes('All states'));
const cn = at('Super Admin', '/cn');
check('CN Register with export', cn.includes('Export Excel') && d.wds.concat(d.rfs).filter((w) => w.cn).every((w) => cn.includes(w.cn.no)));

// ---- Step 7 screens ----
const page = (at_) => at('Super Admin', at_);
check('Mail History lists every mail with its filters', ((p) => d.mails.slice(0, 10).every((m) => p.includes(m.subj)) && ['All modules', 'All delivery statuses', 'Export Excel'].every((t) => p.includes(t)))(page('/mails')));
check('Courier Mail IDs shows a card per courier with 3 tabs', ((p) => Object.values(d.couriers).every((c) => p.includes(c.n)) && p.includes('Weight Dispute') && p.includes('Refund') && p.includes('Send test mail') && p.includes('+ Add override'))(page('/settings/mail-ids')));
check('Mail Templates shows the editor and the live preview', ((p) => ['Subject pattern', 'Merge fields', 'Live preview', '{invoice_table}'].every((t) => p.includes(t)))(page('/settings/templates')));
check('Mail Account shows the 3 modes and the Save only notice', ((p) => ['Save only', 'Test', 'Live', 'SMTP host', 'Save only mode: nothing is sent'].every((t) => p.includes(t)))(page('/settings/mail-account')));
check('Reminder Defaults shows every section', ((p) => ['Custom frequency (days)', 'Skip Saturdays', 'Escalation', 'Courier-wise frequency', 'Add courier frequency'].every((t) => p.includes(t)))(page('/settings/reminders')));
check('Couriers & Accounts: billing-account form and TDS buttons', ((p) => p.includes('Add billing account') && p.includes('Add courier or vendor') && p.includes('% · change'))(page('/settings/couriers')));
check('Companies and Bank Accounts have their add forms', page('/settings/companies').includes('Add company') && page('/settings/banks').includes('Add bank account'));
check('Users is live: loads real accounts from the backend and shows no demo users', ((p) => p.includes('Users') && p.includes('Loading from the backend') && !p.includes('Invite user') && d.users.every((u) => !p.includes(u.email)))(page('/admin/users')));
check('Roles shows 15 role × module rows with Yes/No buttons', ((h_) => (h_.match(/✓ Yes|– No/g) || []).length === 15 * 7)(renderToString(h(MemoryRouter, { initialEntries: ['/admin/roles'] }, h(UiProvider, null, h(DataProvider, { initial: buildSeed() }, h(App)))))));
const priya = page('/admin/audit?q=' + encodeURIComponent('Priya Nair'));
check('Audit Log link from Users is pre-searched', d.audit.filter((a) => a.by === 'Priya Nair').every((a) => priya.includes(a.act)) && d.audit.filter((a) => !Object.values(a).join(' ').includes('Priya Nair')).every((a) => !priya.includes(a.rec)));
check('Upload Log lists every upload', ((p) => d.uploads.every((u) => p.includes(u.file)))(page('/upload-log')));
for (const role of ['Super Admin', 'Finance Manager', 'Logistics Accounts Executive'])
  check(`Users page opens for ${role} (the backend admin role decides, not the demo role)`, at(role, '/admin/users').includes('Loading from the backend'));
for (const [role, ok] of Object.entries({ 'Super Admin': true, 'Finance Manager': true, 'Logistics Accounts Executive': false }))
  check(`Courier Mail IDs ${ok ? 'opens' : 'is refused'} for ${role}`, at(role, '/settings/mail-ids').includes('Send test mail') === ok);

// ---- Step 8 screens ----
const dashHtml = renderToString(h(MemoryRouter, { initialEntries: ['/'] }, h(UiProvider, null, h(DataProvider, { initial: buildSeed() }, h(App))))).replace(/<!-- -->/g, '');
check('Dashboard: both tile cards, funnel, both charts, needs attention, courier table', ['Invoices', 'Weight disputes', 'Dispute funnel', 'Invoice amount, paid and pending', 'Disputed ₹ and CN received ₹', 'Needs attention', 'Courier-wise position'].every((t) => dashHtml.includes(t)));
check('Dashboard: the hero card uses the hero tokens', /data-hero="1"/.test(dashHtml));
check('Dashboard: 11 months × 3 bars and 11 dispute bars', (dashHtml.match(/class="bar"/g) || []).length === 11 * 3 + 11);
check('Dashboard: CN line drawn as one SVG polyline', (dashHtml.match(/<polyline/g) || []).length === 1);
check('Dashboard: a screen-reader table for each chart', (dashHtml.match(/<table class="sr-only"/g) || []).length === 2);
check('Dashboard: filter chips for FY and month', dashHtml.includes('FY 2026-27') && dashHtml.includes('Month: Nov 2026'));
const dashBD = renderToString(h(MemoryRouter, { initialEntries: ['/'] }, h(UiProvider, { start: { dash: { m: 'Nov 2026', cr: 'BD', co: '', ist: '', dst: '', ino: '', cno: '' } } }, h(DataProvider, { initial: buildSeed() }, h(App))))).replace(/<!-- -->/g, '');
check('Dashboard with a courier filter shows its removable chip and only that courier', dashBD.includes('Courier: BlueDart') && dashBD.includes('aria-label="Clear Courier: BlueDart"') && !/class="crpos" role="row"><div[^>]*><span class="cchip"[^>]*><span class="cchip-dot"[^>]*>DT/.test(dashBD));
for (const role of ['Super Admin', 'Viewer / Management']) {
  const r = at(role, '/reports');
  check(`Reports for ${role}: 9 exports with Excel and PDF`, ['Month register', 'Invoice register', 'Payment register', 'Dispute register', 'CN register', 'Courier-wise summary', 'Refund register', 'Payment requests', 'Mail history'].every((t) => r.includes(t)) && (r.match(/Excel/g) || []).length >= 9);
}

// ---- Step 9 screens ----
const navM = await load('/src/layout/nav.ts');
for (const [code, name] of navM.RECON_COURIERS) {
  const r = at('Super Admin', '/recon/' + code);
  check(`Recon ${name}: drop zone, sample template${d.uploads.some((u) => u.cr === code) ? ', upload history' : ''}`, r.includes('Drop ' + d.couriers[code].n + ' invoice Excel here') && r.includes('Download sample template') && (!d.uploads.some((u) => u.cr === code) || r.includes('upload history')));
}
check('Recon page for a role that cannot upload says so instead of a drop zone', ((r) => r.includes('Your role cannot upload one') && !r.includes('invoice Excel here'))(at('Logistics Manager', '/recon/DT')));
const rates_ = at('Super Admin', '/rates');
check('Courier Rates: dark header, 6 tabs, calculator, 5 zone cards, 19 assumptions', ['DABSTER / DEODAP · CONTRACTED RATES', 'Rate config', 'PIN lists', 'Compare', 'Cheapest map', 'COD & terms', 'Shipment calculator', 'Rest of Gujarat', 'NE / hills / islands', 'Assumptions on the original cards'].every((t) => rates_.includes(t)) && (renderToString(h(MemoryRouter, { initialEntries: ['/rates'] }, h(UiProvider, null, h(DataProvider, { initial: buildSeed() }, h(App))))).match(/class="assump-n"/g) || []).length === 19);
check('Courier Rates says the rates are provisional', rates_.includes('provisional'));
const placeholders = navM.NAV_ITEMS.filter((i) => at('Super Admin', i.to).includes('Built in step'));
check('No sidebar page still shows a placeholder', placeholders.length === 0, placeholders.map((i) => i.label).join(', '));

console.log(`\n${n - fail}/${n} component checks passed`);
await server.close();
process.exit(fail ? 1 : 0);
