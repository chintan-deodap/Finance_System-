// npm run setup: backend Python environment + packages (exact versions), frontend packages,
// and backend/.env if missing (new random secret, email and scheduler OFF). Never overwrites .env.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BACKEND, exists, FRONTEND, PY, WIN } from './common.mjs';

const run = (cmd, args, cwd) => {
  console.log('> ' + [cmd, ...args].join(' '));
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: WIN && cmd === 'npm' });
  if (r.status !== 0) {
    console.error('Setup step failed: ' + cmd + ' ' + args.join(' '));
    process.exit(1);
  }
};

if (!exists(PY)) {
  const base = WIN ? ['py', ['-3.12', '-m', 'venv', '.venv']] : ['python3', ['-m', 'venv', '.venv']];
  const r = spawnSync(base[0], base[1], { cwd: BACKEND, stdio: 'inherit' });
  if (r.status !== 0) run(WIN ? 'python' : 'python3', ['-m', 'venv', '.venv'], BACKEND);
}
run(PY, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', 'requirements.lock.txt'], BACKEND);
run('npm', ['install', '--no-audit', '--no-fund'], FRONTEND);

const envPath = path.join(BACKEND, '.env');
if (!exists(envPath)) {
  const ex = fs.readFileSync(path.join(BACKEND, '.env.example'), 'utf8');
  const env = ex
    .replace(/^SESSION_SECRET=.*$/m, 'SESSION_SECRET=' + crypto.randomBytes(48).toString('base64url'))
    .replace(/^SESSION_COOKIE_NAME=.*$/m, 'SESSION_COOKIE_NAME=fs_session')
    .replace(/^DEBUG=.*$/m, 'DEBUG=true')
    .replace(/^EMAIL_SENDING_ENABLED=.*$/m, 'EMAIL_SENDING_ENABLED=false')
    .replace(/^SCHEDULER_ENABLED=.*$/m, 'SCHEDULER_ENABLED=false')
    .replace(/^SMTP_PASS=.*$/m, 'SMTP_PASS=')
    .replace(/^ADMIN_PASSWORD=.*$/m, '# ADMIN_PASSWORD=   (set your own before running the seed)');
  fs.writeFileSync(envPath, '# Created by npm run setup. Holds a secret: never commit or share it.\n' + env);
  console.log('Created backend/.env with a new random session secret (email and scheduler off).');
} else console.log('backend/.env already exists: left unchanged.');
console.log('\nSetup done. Start everything with:  npm run dev');
