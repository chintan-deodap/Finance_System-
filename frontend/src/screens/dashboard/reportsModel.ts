/** Report exports (prototype report()/genCsv over every row): one CSV per report. */
import { inr } from '../../lib/money';
import type { AppData } from '../../types';
import { cnRows, wdCsv } from '../disputes/disputeModel';
import { allInvoiceRows } from '../invoices/AllInvoices';
import { registerCsv } from '../invoices/registerModel';
import { paymentRows, requestRows } from '../payments/PaymentLists';
import { courierSummaryCsv, type DashFilter } from './dashModel';

export interface Csv {
  name: string;
  heads: string[];
  rows: (string | number)[][];
}

/** The export for one report row; Month register uses the selected month, the summary uses the dashboard filters. */
export function reportCsv(d: AppData, name: string, month: string, dash: DashFilter, canPay: boolean): Csv {
  const C = d.couriers;
  const cn = (k: string) => (C[k] ? C[k].n : k);
  switch (name) {
    case 'Month register': {
      const t = registerCsv(d, month);
      return { name: 'Month register ' + month, ...t };
    }
    case 'Dispute register':
      return wdCsv(d, 'wd');
    case 'Refund register':
      return wdCsv(d, 'rf');
    case 'Invoice register':
      return {
        name, heads: ['Invoice no', 'Courier', 'Company', 'Month', 'Date', 'Amount', 'Status', 'Balance', 'Payment mail'],
        rows: allInvoiceRows(d).map((r) => [r.i.id, cn(r.i.cr), r.i.co, r.i.m, r.i.d, inr(r.i.amt), r.st, r.bal, r.i.payMail || '–']),
      };
    case 'Payment register':
      return {
        name, heads: ['Payment ID', 'Courier', 'Company', 'Date', 'Invoices', 'Gross', 'Deductions', 'Paid', 'UTR', 'Files', 'Mail', 'Created by'],
        rows: paymentRows(d).map((r) => [r.p.id, cn(r.p.cr), r.p.co, r.p.d, String(r.p.inv.length), inr(r.p.gross), r.ded, inr(r.p.paid), r.p.utr, r.files, r.mail, r.p.by]),
      };
    case 'CN register':
      return {
        name, heads: ['CN no', 'CN date', 'CN amount', 'Courier', 'Company', 'Dispute', 'Invoices', 'Files'],
        rows: cnRows(d).map((r) => [r.w.cn!.no, r.w.cn!.d, inr(r.w.cn!.amt), cn(r.w.cr), r.w.co, r.w.id, r.w.inv.join(', ') || '–', r.files]),
      };
    case 'Payment requests':
      return {
        name, heads: ['Request ID', 'Courier', 'Company', 'Requested on', 'Requested by', 'Invoices', 'Invoice total', 'Net payable', 'Pending', 'Status', ''],
        // The last column is a "Make Payment" button on screen; it exports empty, as in the prototype.
        rows: requestRows(d).map((r) => [r.r.id, cn(r.r.cr), r.r.co, r.r.d, r.r.by, String(r.n), r.tot, r.net, r.pend, r.st, r.pending && canPay ? '' : r.r.pay || '']),
      };
    case 'Mail history':
      return {
        name, heads: ['Date-time', 'Module', 'Type', 'Courier', 'Company', 'Linked', 'To', 'Subject', 'Att.', 'Sent by', 'Delivery'],
        rows: d.mails.map((m) => [m.dt, m.mod, m.type, cn(m.cr), m.co, m.ref, m.to.join(', '), m.subj, String(m.att.length), m.by, m.st]),
      };
    default:
      return courierSummaryCsv(d, dash);
  }
}
