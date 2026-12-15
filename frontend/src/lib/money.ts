/** Round to paise. */
export const r2 = (n: number) => Math.round(n * 100) / 100;

/** Parse "₹1,85,826.40", "1,000" or "12.5" into a number; anything else is 0. */
export function num(s: unknown): number {
  const n = parseFloat(String(s == null ? '' : s).replace(/[₹,\s]/g, ''));
  return isNaN(n) ? 0 : n;
}

/** ₹1,85,826.40 — en-IN grouping, 2 decimals, negatives with "−". */
export function inr(n: number): string {
  n = r2(n);
  return (
    (n < 0 ? '−' : '') +
    '₹' +
    Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

/** Short form: ₹1.24 Cr, ₹1.9 L, ₹45,252. */
export function sh(n: number): string {
  const a = Math.abs(n);
  return (
    (n < 0 ? '−' : '') +
    (a >= 1e7
      ? '₹' + (a / 1e7).toFixed(2) + ' Cr'
      : a >= 1e5
        ? '₹' + (a / 1e5).toFixed(1) + ' L'
        : '₹' + Math.round(a).toLocaleString('en-IN'))
  );
}

export const sum = <T,>(list: readonly T[], f: (x: T) => number) => list.reduce((t, x) => t + f(x), 0);
