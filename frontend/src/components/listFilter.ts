/** Pure filtering for list screens (kept apart from React so it can be tested directly). */
import type { Tone } from '../lib/colors';
import type { AppData } from '../types';
import type { Column } from './DataTable';
import type { SelectOption } from './form';

/** A dropdown filter. Empty value = "all". */
export interface ListFilter<T> {
  key: string;
  allLabel: string;
  options: readonly SelectOption[];
  value: (r: T) => string;
}

/** Status tabs above the table, with counts. */
export interface ListTabs<T> {
  value: (r: T) => string;
  options: string[];
  tones?: Record<string, Tone>;
}

export interface FilterState {
  q: string;
  tab: string;
  f: Record<string, string>;
  /** The date filter (only on lists that pass a row date). */
  dr?: DateRange;
}

export const emptyFilters = (): FilterState => ({ q: '', tab: '', f: {} });

/** Rows matching the tab, every dropdown filter, the date filter and the search text (any column, case-insensitive). */
export function filterRows<T>(
  rows: T[],
  columns: Column<T>[],
  s: FilterState,
  filters: ListFilter<T>[] = [],
  tabs?: ListTabs<T>,
  date?: (r: T) => string | null | undefined,
  now?: Date,
): T[] {
  const q = s.q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!date || inDateRange(date(r), s.dr, now)) &&
      (!tabs || !s.tab || tabs.value(r) === s.tab) &&
      filters.every((f) => !s.f[f.key] || f.value(r) === s.f[f.key]) &&
      (!q || columns.some((c) => String(c.text(r)).toLowerCase().includes(q))),
  );
}

/** Tab counts over all rows (the prototype counts before other filters). */
export function tabCounts<T>(rows: T[], tabs: ListTabs<T>): Record<string, number> {
  const out: Record<string, number> = { '': rows.length };
  tabs.options.forEach((o) => (out[o] = rows.filter((r) => tabs.value(r) === o).length));
  return out;
}

/** Excel rows from the exportable columns. */
export function exportTable<T>(rows: T[], columns: Column<T>[]) {
  const cols = columns.filter((c) => !c.noExport);
  return { heads: cols.map((c) => c.head), rows: rows.map((r) => cols.map((c) => c.text(r))) };
}

/** Standard "All couriers" filter. */
export const courierFilter = <T,>(d: AppData, value: (r: T) => string): ListFilter<T> => ({
  key: 'cr',
  allLabel: 'All couriers',
  options: Object.keys(d.couriers).map((k) => [k, d.couriers[k].n] as const),
  value,
});

/** Standard "All companies" filter. */
export const companyFilter = <T,>(d: AppData, value: (r: T) => string): ListFilter<T> => ({
  key: 'co',
  allLabel: 'All companies',
  options: d.companies.map((c) => c.code),
  value,
});

// ---------- Date filter: Today, Yesterday, Last 7 / 15 / 30 days, Custom range ----------

/** 'month' = a whole billing month (from / to hold its first and last day); it is picked with the top bar's ◀ ▶. */
export type DatePreset = '' | 'today' | 'yesterday' | '7d' | '15d' | '30d' | 'custom' | 'month';

/** A date filter. from / to are "YYYY-MM-DD" and used only for Custom range. Empty preset = all dates. */
export interface DateRange {
  p: DatePreset;
  from: string;
  to: string;
}

export const allDates = (): DateRange => ({ p: '', from: '', to: '' });

export const DATE_PRESETS: readonly (readonly [DatePreset, string])[] = [
  ['', 'All dates'],
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['7d', 'Last 7 days'],
  ['15d', 'Last 15 days'],
  ['30d', 'Last 30 days'],
  ['custom', 'Custom range'],
];

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** A local Date as "YYYY-MM-DD". */
export const isoDay = (d: Date) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

/**
 * The day of a shown date as "YYYY-MM-DD", or '' when there is none.
 * Reads "10 Dec 2026", "10 Dec 2026, 10:30 AM" and "2026-12-10…" (the formats the pages show).
 */
export function dayOf(s: string | null | undefined): string {
  const t = (s ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})/.exec(t);
  if (m) {
    const mo = MON.indexOf(m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase());
    if (mo >= 0) return m[3] + '-' + pad(mo + 1) + '-' + pad(+m[1]);
  }
  return '';
}

/**
 * First and last day ("YYYY-MM-DD", both included) of the range; '' = open end. Last 7 days is today and the 6 days before it.
 * A custom range given backwards is read the right way round.
 */
export function rangeDays(r: DateRange, now: Date = new Date()): { from: string; to: string } {
  const back = (n: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() - n);
    return isoDay(d);
  };
  switch (r.p) {
    case 'today':
      return { from: back(0), to: back(0) };
    case 'yesterday':
      return { from: back(1), to: back(1) };
    case '7d':
      return { from: back(6), to: back(0) };
    case '15d':
      return { from: back(14), to: back(0) };
    case '30d':
      return { from: back(29), to: back(0) };
    case 'month':
      return { from: dayOf(r.from), to: dayOf(r.to) };
    case 'custom': {
      const a = dayOf(r.from), b = dayOf(r.to);
      return a && b && a > b ? { from: b, to: a } : { from: a, to: b };
    }
    default:
      return { from: '', to: '' };
  }
}

/** Is this shown date inside the range? With a range set, a row with no date is left out. */
export function inDateRange(s: string | null | undefined, r: DateRange | undefined, now?: Date): boolean {
  if (!r || !r.p) return true;
  const { from, to } = rangeDays(r, now);
  if (!from && !to) return true;
  const d = dayOf(s);
  return !!d && (!from || d >= from) && (!to || d <= to);
}

/** Short text for the chosen range, e.g. "Last 7 days (08 Dec – 14 Dec 2026)". */
export function rangeLabel(r: DateRange, now?: Date): string {
  const name = DATE_PRESETS.find((x) => x[0] === r.p)?.[1] ?? 'All dates';
  if (!r.p) return name;
  const { from, to } = rangeDays(r, now);
  if (r.p === 'month') return from ? MON[+from.slice(5, 7) - 1] + ' ' + from.slice(0, 4) : 'Month';
  const f = (iso: string, year: boolean) => {
    const [y, m, d] = iso.split('-');
    return d + ' ' + MON[+m - 1] + (year ? ' ' + y : '');
  };
  if (!from && !to) return name;
  if (from && to && from === to) return name + ' (' + f(from, true) + ')';
  const span = (from ? f(from, !to || from.slice(0, 4) !== to.slice(0, 4)) : '…') + ' – ' + (to ? f(to, true) : '…');
  return r.p === 'custom' ? span : name + ' (' + span + ')';
}

/** A whole billing month as a range: "Sep 2026" → 01 Sep – 30 Sep 2026. */
export function monthRange(month: string): DateRange {
  const [m, y] = month.split(' ');
  const mo = MON.indexOf(m);
  const last = new Date(+y, mo + 1, 0).getDate();
  return { p: 'month', from: y + '-' + pad(mo + 1) + '-01', to: y + '-' + pad(mo + 1) + '-' + pad(last) };
}

/** The billing month ("Dec 2026") a range ends in, or '' when it has no end (All dates, or a custom range with no to date). */
export function monthOfRange(r: DateRange, now?: Date): string {
  const { to, from } = rangeDays(r, now);
  const d = to || (r.p === 'custom' ? '' : from);
  return d ? MON[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4) : '';
}
