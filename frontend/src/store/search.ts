import { useMemo } from 'react';
import { inr } from '../lib/money';
import { disputePath, invoicePath, paymentPath } from '../lib/paths';
import type { AppData } from '../types';
import { useData } from './data';

/** A global-search hit shown under the top-bar search box. */
export interface SearchHit {
  t: string;
  sub: string;
  to: string;
}

/** Invoices, disputes/refunds (id or AWB), credit notes and payments (id or UTR); max 8 hits. */
export function searchAll(d: AppData, rawQ: string): SearchHit[] {
  const q = rawQ.trim().toLowerCase();
  if (!q) return [];
  const C = d.couriers;
  const res: SearchHit[] = [];
  d.inv.forEach((i) => {
    if (i.id.toLowerCase().includes(q))
      res.push({ t: i.id, sub: 'Invoice · ' + C[i.cr].n + ' · ' + i.co + ' · ' + i.m, to: invoicePath(i.id) });
  });
  d.wds.concat(d.rfs).forEach((w) => {
    const awb = w.awbs.find((a) => a.includes(q));
    if (w.id.toLowerCase().includes(q) || awb)
      res.push({ t: awb || w.id, sub: (awb ? 'AWB in ' + w.file + ' · ' : 'Dispute · ') + w.id + ' · ' + w.st, to: disputePath(w) });
    if (w.cn && w.cn.no.toLowerCase().includes(q))
      res.push({ t: w.cn.no, sub: 'Credit note · ' + C[w.cr].n + ' · ' + inr(w.cn.amt), to: disputePath(w) });
  });
  d.pays.forEach((p) => {
    if (p.id.toLowerCase().includes(q) || p.utr.toLowerCase().includes(q))
      res.push({ t: p.id, sub: 'Payment · UTR ' + p.utr + ' · ' + inr(p.paid), to: paymentPath(p.id) });
  });
  return res.slice(0, 8);
}

export function useGlobalSearch(q: string): SearchHit[] {
  const { data } = useData();
  return useMemo(() => searchAll(data, q), [data, q]);
}
