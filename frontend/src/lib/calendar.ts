/**
 * The app's clock. Real data (the normal app): today's date and time on this PC, refreshed every 30 seconds.
 * The demo seed of the automated checks (data/seed.ts) switches to the prototype's fixed "now", 10 Dec 2026,
 * 10:30 AM, so its screens can be compared with the prototype. These are live ES-module bindings: every
 * importer sees the current value.
 */
export const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const DEMO_NOW = new Date(2026, 11, 10, 10, 30);
/** The first billing month the app offers. */
const FIRST_MONTH = new Date(2026, 0, 1);

export let NOW = '';
export let TODAY = '';
/** Billing months offered in pickers, oldest first: Jan 2026 up to the current month (all of 2026 at least). */
export let MS: string[] = [];
/** The month the app opens on: last month (courier invoices bill the month before). */
export let DEFAULT_MONTH = '';
let demo = false;
let timer: ReturnType<typeof setInterval> | undefined;

const two = (n: number) => String(n).padStart(2, '0');
const timeText = (d: Date) => (d.getHours() % 12 || 12) + ':' + two(d.getMinutes()) + ' ' + (d.getHours() < 12 ? 'AM' : 'PM');

function apply(d: Date) {
  TODAY = fd(d);
  NOW = TODAY + ', ' + timeText(d);
  // Jan 2026 to the current month, and at least the whole of 2026 (the first year of data).
  const end = new Date(Math.max(d.getFullYear(), FIRST_MONTH.getFullYear()), d.getFullYear() > FIRST_MONTH.getFullYear() ? d.getMonth() : 11, 1);
  const months: string[] = [];
  for (let m = new Date(FIRST_MONTH); m <= end; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) months.push(MO[m.getMonth()] + ' ' + m.getFullYear());
  MS = months;
  const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  DEFAULT_MONTH = MO[prev.getMonth()] + ' ' + prev.getFullYear();
}

/** The real clock (the normal app). */
export function setRealClock() {
  demo = false;
  apply(new Date());
  if (!timer && typeof window !== 'undefined') timer = setInterval(() => !demo && apply(new Date()), 30000);
}

/** The prototype's fixed clock, for the demo seed of the automated checks only. */
export function setDemoClock() {
  demo = true;
  apply(DEMO_NOW);
}

export const isDemoClock = () => demo;

/** "2612" for Dec 2026: the month part of new payment and request ids. */
export function yymm(): string {
  const p = TODAY.split(' ');
  return p[2].slice(2) + two((MO as readonly string[]).indexOf(p[1]) + 1);
}

/** "26" for "Nov 2026": the year part of new dispute ids. */
export const yy = (m: string) => m.slice(-2);

/** The financial year (April–March) a billing month belongs to: "Nov 2026" → "FY 2026-27". */
export function fyOf(m: string): string {
  const p = m.split(' ');
  const y = +p[1];
  const start = (MO as readonly string[]).indexOf(p[0]) >= 3 ? y : y - 1;
  return 'FY ' + start + '-' + String(start + 1).slice(2);
}

/** Parse "10 Dec 2026" or "10 Dec 2026, 10:30 AM" (time ignored) into a local Date. */
export function pd(s: string): Date {
  const p = s.split(',')[0].split(' ');
  return new Date(+p[2], (MO as readonly string[]).indexOf(p[1]), +p[0]);
}

/** Format a Date as "10 Dec 2026". */
export function fd(d: Date): string {
  return String(d.getDate()).padStart(2, '0') + ' ' + MO[d.getMonth()] + ' ' + d.getFullYear();
}

/** Add days to "10 Dec 2026"; with skip, a Sunday moves to Monday. */
export function addDays(s: string, n: number, skip?: boolean): string {
  const d = pd(s);
  d.setDate(d.getDate() + n);
  if (skip && d.getDay() === 0) d.setDate(d.getDate() + 1);
  return fd(d);
}

/** Whole days from the date to today; negative for future dates. */
export function daysSince(s: string): number {
  return Math.round((pd(TODAY).getTime() - pd(s).getTime()) / 864e5);
}

setRealClock();
