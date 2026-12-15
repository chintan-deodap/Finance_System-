import { NOW } from '../lib/calendar';
import type { AppData } from '../types';

/** Append an Audit Log entry (newest first). Call inside an update recipe. */
export function log(d: AppData, by: string, act: string, rec: string, chg = '') {
  d.audit.unshift({ d: NOW, by, act, rec, chg });
}

/** Add a notification to the top-bar Alerts menu. Call inside an update recipe. */
export function note(d: AppData, t: string) {
  d.notes.unshift({ t, d: NOW });
}
