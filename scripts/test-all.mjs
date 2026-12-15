// npm test: every test of both halves, then the end-to-end integration test. Prints one summary table.
//   npm test               backend + frontend + integration
//   npm run test:backend   backend pytest only
//   npm run test:frontend  frontend checks only
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { BACKEND, FRONTEND, PY, ROOT, WIN } from './common.mjs';

const only = process.argv[2];
const suites = [
  ['backend', 'Backend (pytest: original 185 + API tests)', PY, ['-m', 'pytest', '-q', '-p', 'no:cacheprovider'], BACKEND],
  ['frontend', 'Frontend (build, seed, routes, components, screens vs prototype, live)', 'npm', ['run', 'check'], FRONTEND],
  ['integration', 'End-to-end (real servers, throwaway data)', process.execPath, [path.join(ROOT, 'scripts', 'integration.mjs')], ROOT],
].filter(([k]) => !only || k === only);

const results = [];
for (const [, label, cmd, args, cwd] of suites) {
  console.log(`\n=== ${label} ===`);
  const t = Date.now();
  const r = spawnSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', shell: WIN && cmd === 'npm', maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || '');
  const lines = out.split(/\r?\n/);
  lines.filter((l) => /^FAIL|[1-9]\d* failed|^E\s|^Error/.test(l)).slice(0, 40).forEach((l) => console.log(l));
  const summary = lines.filter((l) => /passed|rendered|built in/.test(l)).map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').trim());
  summary.forEach((l) => console.log('  ' + l));
  results.push([label, r.status === 0 ? 'PASS' : 'FAIL', ((Date.now() - t) / 1000).toFixed(0) + ' s']);
}
console.log('\nSummary');
results.forEach(([l, s, t]) => console.log(`  ${s}  ${l}  (${t})`));
process.exit(results.every((r) => r[1] === 'PASS') ? 0 : 1);
