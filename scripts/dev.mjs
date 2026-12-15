// npm run dev: starts the FastAPI backend (http://127.0.0.1:8010) and the React frontend
// (http://127.0.0.1:5180, which proxies /api to the backend). Ctrl+C stops both. Local only.
import { BACKEND, exists, FRONTEND, PORTS, portFree, PY, start, stop, VITE, waitFor } from './common.mjs';
import path from 'node:path';

const missing = [];
if (!exists(PY)) missing.push('the backend Python environment (backend/.venv)');
if (!exists(VITE)) missing.push('the frontend packages (frontend/node_modules)');
if (!exists(path.join(BACKEND, '.env'))) missing.push('backend/.env');
if (missing.length) {
  console.error('Not set up yet: ' + missing.join(', ') + '.\nRun:  npm run setup');
  process.exit(1);
}
for (const [name, port] of Object.entries(PORTS))
  if (!(await portFree(port))) {
    console.error(`Port ${port} (${name}) is already in use. Is Finance_System already running? Stop it first.`);
    process.exit(1);
  }

console.log('Starting Finance_System (local only)…');
const backend = start('backend', PY, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(PORTS.backend), '--reload'], { cwd: BACKEND });
const frontend = start('frontend', process.execPath, [VITE, '--host', '127.0.0.1', '--port', String(PORTS.frontend), '--strictPort'], {
  cwd: FRONTEND,
  env: { ...process.env, BACKEND_URL: `http://127.0.0.1:${PORTS.backend}` },
});
const shutdown = () => {
  stop(frontend);
  stop(backend);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
backend.on('exit', (c) => c && (console.error('[backend] stopped (exit ' + c + ')'), shutdown()));
frontend.on('exit', (c) => c && (console.error('[frontend] stopped (exit ' + c + ')'), shutdown()));

const ok = (await waitFor(`http://127.0.0.1:${PORTS.backend}/api/health`)) && (await waitFor(`http://127.0.0.1:${PORTS.frontend}/`));
console.log(
  ok
    ? `\n  Finance_System is running:\n    App:          http://127.0.0.1:${PORTS.frontend}\n    Backend API:  http://127.0.0.1:${PORTS.backend}/api/health\n    Original backend pages (login, extract…): http://127.0.0.1:${PORTS.backend}/\n  Press Ctrl+C to stop both.\n`
    : '\n  One of the servers did not answer within a minute; see the messages above.\n',
);
