import type { Dispute } from '../types';

/** Invoice numbers can contain "/" (GUJ/2627/D13943), so ids are always encoded. */
export const invoicePath = (id: string) => `/invoices/${encodeURIComponent(id)}`;
export const disputePath = (w: Pick<Dispute, 'id' | 'mod'>) =>
  `${w.mod === 'rf' ? '/refunds/' : '/disputes/'}${encodeURIComponent(w.id)}`;
export const paymentPath = (id: string) => `/payments?open=${encodeURIComponent(id)}`;

/** What the Make Payment screen opens with (prototype openPay(cr, co, sel, hint)). */
export interface PayIntent {
  cr?: string;
  co?: string;
  /** Invoice ids to pre-select. */
  sel?: string[];
  hint?: string;
}
