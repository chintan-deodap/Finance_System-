import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local only: both servers listen on this PC (127.0.0.1), never on the network.
// /api is proxied to the FastAPI backend, so its HttpOnly session cookie stays same-origin.
// Ports differ from the original projects (5173 / 8000) so they can run side by side.
// Node global, declared here instead of adding @types/node for two lines.
declare const process: { env: Record<string, string | undefined> };
const backend = process.env.BACKEND_URL || 'http://127.0.0.1:8010';
const port = Number(process.env.FRONTEND_PORT || 5180);

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port, strictPort: true, proxy: { '/api': { target: backend, changeOrigin: false } } },
  preview: { host: '127.0.0.1', port: 4180, strictPort: true, proxy: { '/api': { target: backend, changeOrigin: false } } },
});
