import { num } from './money';

/**
 * Excel export = CSV with a UTF-8 BOM (opens in Excel), as in the prototype.
 * Amounts formatted as "₹1,85,826.40" or "−₹500.00" become plain numbers so Excel can sum them.
 */
export type CsvCell = string | number | null | undefined;

const val = (v: CsvCell) => {
  const s = String(v == null ? '' : v);
  return /^−?₹[\d,.]+$/.test(s) ? String((s[0] === '−' ? -1 : 1) * num(s.replace('−', ''))) : s;
};
const esc = (v: CsvCell) => '"' + val(v).replace(/"/g, '""') + '"';

export function csvText(heads: string[], rows: CsvCell[][]): string {
  return '﻿' + [heads as CsvCell[]].concat(rows).map((r) => r.map(esc).join(',')).join('\r\n');
}

export const csvFileName = (name: string) => name.replace(/[^A-Za-z0-9]+/g, '_') + '.csv';

/** Browser download of the CSV. */
export function downloadCsv(name: string, heads: string[], rows: CsvCell[][]) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csvText(heads, rows)], { type: 'text/csv;charset=utf-8' }));
  a.download = csvFileName(name);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
