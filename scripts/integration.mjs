// End-to-end test of the merged system: starts the real FastAPI backend and the real Vite frontend on spare
// ports, with a THROWAWAY database and data folder, and drives the frontend's own API client through the
// frontend proxy: sign-in, upload and extract two real sample invoices, poll the run, download the files,
// duplicate protection, history, courier invoices, sign-out. It also proves the original projects, and this
// project's own database and extraction history, are not changed. No email is sent (kill-switch off).
// Run: npm run test:integration
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BACKEND, FRONTEND, portFree, PY, start, stop, VITE, waitFor } from './common.mjs';

const BP = 8765;
const FP = 5199;
let n = 0;
let fail = 0;
const check = (name, ok, info = '') => {
  n++;
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', name, !ok && info ? '· ' + info : '');
};
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
/** Checksums of every file under a folder (to prove nothing changed). */
function treeSha(dir) {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = sha(p);
    }
  };
  walk(dir);
  return out;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

for (const p of [BP, FP]) if (!(await portFree(p))) (console.error(`Port ${p} is busy; free it and run again.`), process.exit(1));

// ---- what must not change ----
const ORIGINAL = 'C:\\Finance\\Finance_Panel';
const watched = {
  'original Finance_Panel database': path.join(ORIGINAL, 'courier_recon.db'),
  'this project\'s backend database': path.join(BACKEND, 'courier_recon.db'),
};
const before = Object.fromEntries(Object.entries(watched).filter(([, p]) => fs.existsSync(p)).map(([k, p]) => [k, sha(p)]));
const treesBefore = {
  'original Finance_Panel extraction history': treeSha(path.join(ORIGINAL, 'data', 'exports', 'extractions')),
  'this project\'s extraction history': treeSha(path.join(BACKEND, 'data', 'exports', 'extractions')),
};

// ---- throwaway backend: fresh SQLite schema + seeded couriers and a one-off admin ----
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-system-it-'));
const adminPw = crypto.randomBytes(12).toString('base64url');
const env = {
  ...process.env,
  DATABASE_URL: 'sqlite:///' + path.join(sandbox, 'it.db').replace(/\\/g, '/'),
  UPLOAD_DIR: path.join(sandbox, 'uploads'),
  EXPORT_DIR: path.join(sandbox, 'exports'),
  SESSION_SECRET: crypto.randomBytes(40).toString('base64url'),
  SESSION_COOKIE_NAME: 'it_session',
  DEBUG: 'true',
  EMAIL_SENDING_ENABLED: 'false',
  SCHEDULER_ENABLED: 'false',
  ADMIN_EMAIL: 'it-admin@example.com',
  ADMIN_PASSWORD: adminPw,
};
const init = spawnSync(PY, ['-c', 'from app.db import engine, SessionLocal; from app.models import Base; from app.services.seed import seed; Base.metadata.create_all(engine); s = SessionLocal(); seed(s); s.commit(); print("seeded")'], { cwd: BACKEND, env, encoding: 'utf8' });
check('throwaway database created and seeded', init.status === 0 && init.stdout.includes('seeded'), init.stderr);

const backend = start('backend', PY, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(BP)], { cwd: BACKEND, env, quiet: true });
const frontend = start('frontend', process.execPath, [VITE, '--host', '127.0.0.1', '--port', String(FP), '--strictPort'], {
  cwd: FRONTEND, env: { ...process.env, BACKEND_URL: `http://127.0.0.1:${BP}` }, quiet: true,
});
const cleanup = () => {
  stop(frontend);
  stop(backend);
};
process.on('exit', cleanup);

try {
  check('backend starts', await waitFor(`http://127.0.0.1:${BP}/api/health`));
  check('frontend starts', await waitFor(`http://127.0.0.1:${FP}/`));

  // The frontend's real API client, pointed at the frontend server (so every call goes through the proxy).
  const { createServer } = await import(pathToFileURL(path.join(FRONTEND, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
  const vs = await createServer({ root: FRONTEND, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
  const c = await vs.ssrLoadModule('/src/api/client.ts');
  c.setApiBase(`http://127.0.0.1:${FP}/api`);
  let cookie = '';
  c.setCookieJar({
    header: () => (cookie ? { Cookie: cookie } : {}),
    store: (r) => {
      for (const sc of r.headers.getSetCookie?.() ?? []) {
        const [kv] = sc.split(';');
        cookie = /=$|=""$/.test(kv) || /max-age=0|expires=thu, 01 jan 1970/i.test(sc) ? '' : kv;
      }
    },
  });
  const err = async (p) => p.then(() => null, (e) => e);

  const h = await c.api.health();
  check('health through the frontend proxy (email sending OFF)', h.ok && h.email_sending_enabled === false);
  check('signed out: /api/auth/me answers 401', (await err(c.api.me()))?.status === 401);
  check('wrong password refused', (await err(c.api.login('it-admin@example.com', 'wrong')))?.status === 401);
  const li = await c.api.login('it-admin@example.com', adminPw);
  check('sign-in sets the session cookie through the proxy', li.user.role === 'admin' && cookie.startsWith('it_session='));
  check('signed in: /api/auth/me', (await c.api.me()).user.email === 'it-admin@example.com');

  // Real sample invoices from backend/sample_data: Delhivery (csv) and Shree Maruti (xlsx).
  const files = ['delhivery.csv', 'Maruti.xlsx'].map((f) => path.join(BACKEND, 'sample_data', f));
  const blobs = files.map((f) => new Blob([fs.readFileSync(f)]));
  const up = await c.api.extract(blobs, files.map((f) => path.basename(f)), false);
  check('upload accepted, run created', !!up.job_id && up.notes.length === 0, JSON.stringify(up));
  let job;
  for (let i = 0; i < 240; i++) {
    job = (await c.api.job(up.job_id)).job;
    if (job.status === 'done' || job.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const by = Object.fromEntries((job.couriers ?? []).map((k) => [k.code, k]));
  check(`run finished (${job.status})`, job.status === 'done', job.error);
  check(`Delhivery: ${by.DELHIVERY?.records} rows, matches its invoice total`, by.DELHIVERY?.records === 578 && by.DELHIVERY?.failed === 0 && by.DELHIVERY?.control_ok);
  check(`Shree Maruti: ${by.SHREE_MARUTI?.records} rows, ${by.SHREE_MARUTI?.ignored} ignored (footer), matches its invoice total`, by.SHREE_MARUTI?.records === 9186 && by.SHREE_MARUTI?.ignored === 8 && by.SHREE_MARUTI?.control_ok);
  check('originals re-checked unchanged by the backend', job.inputs_unchanged === true);

  // Downloads through the proxy, byte-identical to what the backend wrote.
  const outDir = path.join(env.EXPORT_DIR, 'extractions', up.job_id, 'out');
  for (const f of [by.DELHIVERY.file, by.SHREE_MARUTI.file, job.combined_file, job.zip_file]) {
    const r = await fetch(c.downloadUrl(up.job_id, f), { headers: { Cookie: cookie } });
    const buf = Buffer.from(await r.arrayBuffer());
    check(`download ${f}`, r.status === 200 && buf.subarray(0, 2).toString() === 'PK' && buf.equals(fs.readFileSync(path.join(outDir, f))));
  }
  const bad = await fetch(`http://127.0.0.1:${FP}/api/extract/jobs/${up.job_id}/download/summary.json`, { headers: { Cookie: cookie } });
  check('files outside the run are refused', bad.status === 404);

  const dup = await c.api.extract(blobs, files.map((f) => path.basename(f)), false);
  check('same files again: refused as already extracted', dup.job_id === null && dup.already_extracted.length === 2);
  const hist = (await c.api.history()).rows;
  check('Extraction History lists both files', ['delhivery.csv', 'Maruti.xlsx'].every((f) => hist.some((r) => r.file === f && r.status === 'ok')));
  const inv = (await c.api.courierInvoices()).rows;
  check('Courier Invoices: Delhivery and Shree Maruti, totals match the run', inv.length === 2 && inv.every((r) => r.control_ok && Math.abs(r.billed_total - by[r.courier].billed_total) < 0.005));

  // The React app itself is served (SPA routes fall back to index.html).
  for (const p of ['/', '/upload', '/recon/DT']) {
    const r = await fetch(`http://127.0.0.1:${FP}${p}`);
    check(`frontend serves ${p}`, r.status === 200 && (await r.text()).includes('<div id="root">'));
  }
  // The original server-rendered pages still work on the same backend.
  const page = await fetch(`http://127.0.0.1:${BP}/extract/history`, { headers: { Cookie: cookie } });
  check('original backend page /extract/history still works', page.status === 200 && (await page.text()).includes('Upload History'));

  await c.api.logout();
  check('sign-out: /api/auth/me answers 401 again', (await err(c.api.me()))?.status === 401);
  await vs.close();

  // No email, reconciliation or dispute was created in the throwaway database.
  const q = spawnSync(PY, ['-c', 'from sqlalchemy import select, func; from app.db import SessionLocal; from app.models import EmailLog, ReconRun, Dispute; s = SessionLocal(); print(*[s.scalar(select(func.count()).select_from(m)) for m in (EmailLog, ReconRun, Dispute)])'], { cwd: BACKEND, env, encoding: 'utf8' });
  check('no emails, reconciliation runs or disputes were created', q.stdout.trim() === '0 0 0', q.stdout + q.stderr);
} finally {
  cleanup();
}

// ---- nothing outside the sandbox changed ----
for (const [k, p] of Object.entries(watched)) if (before[k]) check(`${k} unchanged`, sha(p) === before[k]);
check('original Finance_Panel extraction history unchanged', same(treeSha(path.join(ORIGINAL, 'data', 'exports', 'extractions')), treesBefore['original Finance_Panel extraction history']));
check('this project\'s extraction history unchanged', same(treeSha(path.join(BACKEND, 'data', 'exports', 'extractions')), treesBefore['this project\'s extraction history']));
fs.rmSync(sandbox, { recursive: true, force: true });

console.log(`\n${n - fail}/${n} integration checks passed`);
process.exit(fail ? 1 : 0);
