// Starts `npm run dev` exactly as a user would, checks both servers answer, then stops them.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { PORTS, portFree, ROOT, stop } from './common.mjs';

const p = spawn(process.execPath, [path.join(ROOT, 'scripts', 'dev.mjs')], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
p.stdout.on('data', (d) => (out += d));
p.stderr.on('data', (d) => (out += d));
const until = Date.now() + 90000;
while (!out.includes('Finance_System is running') && !out.includes('did not answer') && p.exitCode === null && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
const checks = [];
const get = async (u) => { try { const r = await fetch(u); return [r.status, await r.text()]; } catch (e) { return [0, String(e)]; } };
const [hs, hb] = await get(`http://127.0.0.1:${PORTS.backend}/api/health`);
checks.push(['backend /api/health', hs === 200 && hb.includes('"email_sending_enabled":false')]);
const [fs1, fb] = await get(`http://127.0.0.1:${PORTS.frontend}/`);
checks.push(['frontend page', fs1 === 200 && fb.includes('<div id="root">')]);
const [ps, pb] = await get(`http://127.0.0.1:${PORTS.frontend}/api/health`);
checks.push(['frontend → backend proxy', ps === 200 && pb.includes('"ok":true')]);
const [ms] = await get(`http://127.0.0.1:${PORTS.frontend}/api/auth/me`);
checks.push(['data needs sign-in (401)', ms === 401]);
stop(p);
await new Promise((r) => setTimeout(r, 1500));
checks.push(['both servers stopped', (await portFree(PORTS.backend)) && (await portFree(PORTS.frontend))]);
console.log(out.split(/\r?\n/).filter((l) => /running|App:|Backend API|Original backend|Ctrl\+C/.test(l)).join('\n'));
checks.forEach(([n, ok]) => console.log((ok ? 'ok   ' : 'FAIL ') + n));
process.exit(checks.every((c) => c[1]) ? 0 : 1);
