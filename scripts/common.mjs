// Shared helpers for the root scripts (setup, dev, tests).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BACKEND = path.join(ROOT, 'backend');
export const FRONTEND = path.join(ROOT, 'frontend');
export const WIN = process.platform === 'win32';
export const PY = path.join(BACKEND, '.venv', WIN ? 'Scripts' : 'bin', WIN ? 'python.exe' : 'python');
export const VITE = path.join(FRONTEND, 'node_modules', 'vite', 'bin', 'vite.js');
export const PORTS = { backend: 8010, frontend: 5180 };

export function portFree(port, host = '127.0.0.1') {
  return new Promise((res) => {
    const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true))).listen(port, host);
  });
}

export async function waitFor(url, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Start a long-running process with prefixed output. */
export function start(name, cmd, args, opts) {
  const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
  const pre = (chunk) =>
    String(chunk)
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .forEach((l) => console.log(`[${name}] ${l}`));
  if (!opts?.quiet) {
    p.stdout.on('data', pre);
    p.stderr.on('data', pre);
  }
  return p;
}

/** Stop a process and its children (uvicorn --reload starts a worker process). */
export function stop(p) {
  if (!p || p.exitCode !== null) return;
  if (WIN) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else p.kill('SIGTERM');
}

export const exists = (p) => fs.existsSync(p);
