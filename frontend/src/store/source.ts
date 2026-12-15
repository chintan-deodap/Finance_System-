import { buildStart } from '../data/start';
import type { AppData } from '../types';

/**
 * Where the app's data comes from: real data. It starts with settings only (data/start.ts); live/LiveData.tsx
 * then fills in the real invoices, upload log and audit log from the backend. The demo seed (data/seed.ts)
 * is used only by the automated checks, which pass it to <DataProvider initial={buildSeed()}>.
 */
export function loadInitialData(): AppData {
  return buildStart();
}
