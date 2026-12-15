/**
 * All demo data, ported as-is from the prototype's CR() and seed().
 * The builders below run the same steps the prototype ran (payments allocate onto
 * invoices, mails are generated from disputes …) so the derived numbers match exactly.
 * scripts/check-seed.mjs compares this output with the prototype's own seed().
 */
import { defaultPermMatrix } from '../store/permissions';
import { pd, setDemoClock } from '../lib/calendar';
import { inr as I, r2 } from '../lib/money';
import type {
  AppData,
  Courier,
  CourierMailIds,
  Dispute,
  DisputeStatus,
  Invoice,
  Mail,
  MailModule,
  MailStatus,
  Payment,
  PaymentRequest,
  RefundType,
  ReminderLog,
  ReminderSchedule,
  Template,
  TemplateKind,
  UploadLogEntry,
  User,
} from '../types';

export function buildCouriers(): Record<string, Courier> {
  const a3 = (): [string, string][] => [['DIPL', 'DIPL'], ['DEODAP', 'DEODAP'], ['GPPL', 'GPPL']];
  const d = (): [string, string][] => [['DIPL', 'DIPL']];
  return {
    BD: { n: 'BlueDart', p: 'Blue Dart Express Limited', h: 255, c: '#1f5bc4', sl: 'bd', accts: a3(), pat: '2026B24R00002627' },
    DT: {
      n: 'DTDC', p: 'DTDC Express Limited', h: 35, c: '#c0352b', sl: 'dtdc',
      accts: [['GL5570', 'DIPL'], ['GL5574', 'DIPL'], ['GL5577', 'DIPL'], ['GL13259', 'DEODAP'], ['GL11336', 'DEODAP'], ['GL13242', 'GPPL']],
      pat: 'GJ2427TS020864',
    },
    AM: { n: 'Amazon Shipping', p: 'Amazon Seller Services Pvt Ltd', h: 75, c: '#b35c00', sl: 'amzship', accts: d(), pat: '279451024667' },
    EK: { n: 'Ekart', p: 'Instakart Services Private Limited', h: 225, c: '#0b7d6e', sl: 'ekart', accts: a3(), pat: 'IKFGJI27F0002857' },
    SR: { n: 'Shiprocket', p: 'Shiprocket Limited', h: 300, c: '#7a3cc2', sl: 'shiprocket', accts: [['DIPL', 'DIPL'], ['DEODAP', 'DEODAP']], pat: 'SRF27HR000688979' },
    DL: { n: 'Delhivery', p: 'Delhivery Limited', h: 15, c: '#c22a6a', sl: 'delhivery', accts: d(), pat: 'EXJ2629356' },
    TR: { n: 'Trackon', p: 'Trackon Couriers Pvt. Ltd.', h: 150, c: '#2f7d32', sl: 'trackon', accts: d(), pat: 'GUJ/2627/D13943' },
    SM: { n: 'Shree Maruti', p: 'Shree Maruti Integrated Logistics Ltd', h: 110, c: '#8a5a1c', sl: 'maruti', accts: d(), pat: '2627/242967/0032' },
    SA: { n: 'Shree Anjani', p: 'Shree Anjani Courier Services Pvt. Ltd.', h: 190, c: '#0a7ea8', sl: 'anjani', accts: d(), pat: '' },
    MX: { n: 'Shree Mahavir Express', p: 'Shree Mahavir Express Services Pvt. Ltd.', h: 340, c: '#6f7417', sl: 'mahavir', accts: d(), pat: '140950005192' },
    FW: { n: 'Futwork', p: 'Futwork', v: 1, c: '#55657a', sl: 'futwork', accts: d(), pat: '' },
    WY: { n: 'Wynaut', p: 'Wynaut', v: 1, c: '#6a5a80', sl: 'wynaut', accts: d(), pat: '' },
    GN: { n: 'Growupnext', p: 'Growupnext', v: 1, c: '#4f6f62', sl: 'growupnext', accts: d(), pat: '' },
  };
}

/** Refund-raise template (prototype rfTpl()). */
export const refundTemplate = (): Template => ({
  n: 'Refund raise',
  subj: 'Refund claim · {refund_type} · {courier} · {company} · {month} · {awb_count} AWBs · {dispute_amount}',
  body: 'Dear Team,\n\nPlease find attached our {refund_type} refund claim for {company}, {month}.\n\nAWBs claimed: {awb_count}\nClaim amount: {dispute_amount}\nClaim ID: {dispute_id}\n\nRequest you to review the attached file and confirm the refund / credit note.\n\nRegards,\nLogistics Accounts, DeoDap',
  att: 'Refund claim Excel, proofs',
});

export function buildTemplates(): Record<TemplateKind, Template> {
  return {
    payc: {
      n: 'Payment confirmation (to courier)',
      subj: 'Payment released · {courier} · {company} · {month} · UTR {utr} · {payment_amount}',
      body: 'Dear Team,\n\nWe have released payment to {party_name} for {company}, billing month {month}.\n\n{invoice_table}\n\nWeight dispute held back: {wd_held}\nTDS deducted: {tds}\nPayment amount: {payment_amount}\nPayment date: {payment_date}\nUTR: {utr}\n\nPayment advice and screenshot are attached.\n\nRegards,\nLogistics Accounts, DeoDap',
      att: 'Payment advice, payment screenshot',
    },
    payi: {
      n: 'Payment update (internal)',
      subj: 'Payment recorded · {courier} · {company} · {month} · {payment_amount}',
      body: 'Team,\n\nPayment of {payment_amount} to {party_name} ({company}, {month}) was released on {payment_date}. UTR {utr}.\n\n{invoice_table}\n\nWeight dispute held back: {wd_held}\nTDS: {tds}\n\nLogistics Accounts',
      att: 'Payment advice',
    },
    wdr: {
      n: 'Dispute raise',
      subj: 'Weight dispute · {courier} · {company} · {month} · Invoice {invoice_no} · {awb_count} AWBs · {dispute_amount}',
      body: 'Dear Team,\n\nPlease find attached our weight dispute for {company}, {month}, against invoice {invoice_no}.\n\nAWBs disputed: {awb_count}\nDispute amount: {dispute_amount}\nDispute ID: {dispute_id}\n\nRequest you to review the attached file and confirm the credit note.\n\nRegards,\nLogistics Accounts, DeoDap',
      att: 'Final weight dispute Excel',
    },
    wdrem: {
      n: 'Dispute reminder',
      subj: 'Re: Weight dispute · {courier} · {company} · {month} · Invoice {invoice_no} · {awb_count} AWBs · {dispute_amount}',
      body: 'Dear Team,\n\nReminder {n} · dispute open {days_open} days.\n\nDispute {dispute_id} for {dispute_amount} is still awaiting your final answer.\n\nRegards,\nLogistics Accounts, DeoDap',
      att: 'None (same thread)',
    },
    rfr: refundTemplate(),
    cnreq: {
      n: 'CN request',
      subj: 'Credit note request · {courier} · {company} · {dispute_id} · {accepted_amount}',
      body: 'Dear Team,\n\nThank you for the final answer on dispute {dispute_id}. Please issue the credit note for the accepted amount of {accepted_amount} against invoice {invoice_no}.\n\nRegards,\nLogistics Accounts, DeoDap',
      att: 'Courier final reply',
    },
  };
}

export function buildSeed(): AppData {
  setDemoClock(); // the demo seed runs on the prototype's fixed date (10 Dec 2026)
  const N = 'Nov 2026';
  const O = 'Oct 2026';
  const P = 'Priya Nair';
  const RS = 'Rakesh Solanki';
  const C = buildCouriers();

  // ---------- invoices ----------
  const inv: Invoice[] = [];
  const A = (id: string, cr: string, acct: string, co: string, m: string, d: string, amt: number, x?: Partial<Invoice> | null) =>
    inv.push({
      id, cr, acct, co, m, d, amt,
      type: 'Tax invoice', against: '', paid: 0, ded: 0, st: 'New', wdMail: '', payMail: '',
      f: { raw: 1, pdf: 1, ver: 1 }, rem: [], act: [{ d: d + ', 11:20 AM', by: P, t: 'Invoice uploaded' }], by: P,
      ...(x || {}),
    });
  const nv = (): Partial<Invoice> => ({ f: { raw: 1, pdf: 1, ver: 0 } });
  const D1 = '01 Dec 2026';
  const D2 = '02 Dec 2026';
  A('279451024667', 'AM', 'DIPL', 'DIPL', N, D1, 252887.32, nv());
  A('2026B24R00002628', 'BD', 'DEODAP', 'DEODAP', N, D1, 116884.48, { wdMail: 'Sent ✓ 04 Dec' });
  A('2026B24R00002629', 'BD', 'DEODAP', 'DEODAP', N, D1, 10426.73);
  A('2026B24R00002626', 'BD', 'DIPL', 'DIPL', N, D1, 25589.84);
  A('2026B24R00002627', 'BD', 'DIPL', 'DIPL', N, D1, 2410278.92, {
    wdMail: 'Sent ✓ 04 Dec',
    rem: [
      { d: '04 Dec 2026', by: P, t: 'Weight dispute of ₹45,251.68 raised with BlueDart. Hold this amount from the payment.' },
      { d: '02 Dec 2026', by: P, t: 'Raw Excel and PDF received from BlueDart billing.' },
    ],
  });
  A('2026B24R00002194', 'BD', 'GPPL', 'GPPL', N, D1, 418.88);
  (
    [
      ['GJ2427TS020864', 1363227.7], ['WB1927TS047525', 27465.68], ['UP0927TS061664', 13998.34],
      ['KA2927TS047510', 12976.7], ['TS3627TS033130', 372.88], ['GJ2427TS021343', 29.5],
    ] as [string, number][]
  ).forEach((x, k) => A(x[0], 'DT', 'GL5574', 'DIPL', N, D2, x[1], k > 3 ? nv() : null));
  A('GJ2427TS020865', 'DT', 'GL5577', 'DIPL', N, D2, 31718.06);
  A('GJ2427TS020863', 'DT', 'GL5570', 'DIPL', N, D2, 13.1, nv());
  A('KA2927TS047501', 'DT', 'GL13259', 'DEODAP', N, D2, 42.48);
  A('GJ2427TS020839', 'DT', 'GL13259', 'DEODAP', N, D2, 61349.14);
  A('GJ2427TS020838', 'DT', 'GL13242', 'GPPL', N, D2, 7259.24);
  A('KA2927TS047500', 'DT', 'GL13242', 'GPPL', N, D2, 59.0);
  A('GUJ/2627/D13943', 'TR', 'DIPL', 'DIPL', N, D1, 606940.0, nv());
  A('SRF27HR000688979', 'SR', 'DIPL', 'DIPL', N, D1, 108946.69);
  A('SRF27HR000688962', 'SR', 'DEODAP', 'DEODAP', N, D1, 71374.65);
  (
    [
      ['DNSRF27HR0000070', '22 May 2026', 183697.32, 'SRF26HR001043510'],
      ['DNSRF27HR0000212', '18 Jun 2026', 41250.6, 'SRF27HR000118204'],
      ['DNSRF27HR0000418', '14 Jul 2026', 32118.45, 'SRF27HR000204551'],
      ['DNSRF27HR0000533', '09 Aug 2026', 28764.1, 'SRF27HR000297480'],
      ['DNSRF27HR0000671', '11 Sep 2026', 22540.75, 'SRF27HR000391126'],
      ['DNSRF27HR0000804', '06 Oct 2026', 18312.2, 'SRF27HR000478933'],
      ['DNSRF27HR0000936', '27 Oct 2026', 14236.9, 'SRF27HR000541207'],
      ['DNSRF27HR0001047', '12 Nov 2026', 9480.35, 'SRF27HR000575618'],
      ['DNSRF27HR0001162', '24 Nov 2026', 5201.5, 'SRF27HR000593340'],
      ['DNSRF27HR0001255', '05 Dec 2026', 23673.38, 'SRF27HR000606166'],
    ] as [string, string, number, string][]
  ).forEach((x) =>
    A(x[0], 'SR', 'DEODAP', 'DEODAP', N, x[1], x[2], { type: 'Debit note', against: x[3], notds: true, f: { raw: 0, pdf: 1, ver: 0 } }),
  );
  const dn = (k: string) => inv.find((i) => i.id === k)!;
  const PN = {
    d: '08 Dec 2026',
    by: RS,
    t: 'Part payment of ₹2,40,000.00 released on 08 Dec against the ten debit notes. Balance after Shiprocket confirms the note-wise breakup.',
  };
  Object.assign(dn('DNSRF27HR0000070'), { paid: 183697.32, st: 'Payment Done', rem: [PN] });
  Object.assign(dn('DNSRF27HR0000212'), { paid: 41250.6, st: 'Payment Done' });
  Object.assign(dn('DNSRF27HR0000418'), { paid: 15052.08 });
  (
    [
      ['SRV27HR000195253', 'Jul 2026', '03 Jul 2026', 15.89],
      ['SRV27HR000239023', 'Aug 2026', '03 Aug 2026', 285.79],
      ['SRV27HR000297015', 'Sep 2026', '03 Sep 2026', 577.0],
      ['SRV27HR000421625', O, '03 Oct 2026', 459.09],
    ] as [string, string, string, number][]
  ).forEach((x) =>
    A(x[0], 'SR', 'DEODAP', 'DEODAP', x[1], x[2], x[3], {
      rem: [{ d: '12 Nov 2026', by: P, t: 'Small value invoice. To be cleared with the next Shiprocket DEODAP payment.' }],
    }),
  );
  const D3 = '03 Nov 2026';
  A('IKFGJI27F0002857', 'EK', 'DIPL', 'DIPL', O, D3, 934189.27);
  A('IKFGJI27F0002781', 'EK', 'DIPL', 'DIPL', O, D3, 898645.74);
  A('2026B24R00002391', 'BD', 'DIPL', 'DIPL', O, '01 Nov 2026', 2186420.16);
  A('GJ2427TS018902', 'DT', 'GL5570', 'DIPL', O, '02 Nov 2026', 1294560.38);
  A('GUJ/2627/D12811', 'TR', 'DIPL', 'DIPL', O, '01 Nov 2026', 584310.0);
  A('2627/242967/0032', 'SM', 'DIPL', 'DIPL', O, '04 Nov 2026', 412850.4, {
    extra: 27279.57,
    rem: [{ d: '12 Nov 2026', by: RS, t: 'Extra charges of ₹27,279.57 disputed and held from the payment.' }],
  });

  // ---------- weight disputes ----------
  const wds: Dispute[] = [];
  const RL = (ds: string[], last?: MailStatus): ReminderLog[] =>
    ds.map((d, i) => ({ n: i + 1, d: d + ', 10:30 AM', st: last && i === ds.length - 1 ? last : 'Delivered' }));
  const W = (id: string, cr: string, co: string, m: string, ids: string[], awb: number, amt: number, st: DisputeStatus, x?: Partial<Dispute>) =>
    wds.push({
      id, mod: 'wd', cr, co, m, inv: ids, awb, amt, st,
      acc: null, rej: null, recv: null, cn: null, held: false, rejPaid: false, dates: {}, rem: null,
      file: C[cr].n.replace(/ /g, '') + '_' + co + '_Weight_Dispute_' + m.slice(0, 3) + '.xlsx', ref: '', awbs: [],
      ...(x || {}),
    });
  const rem = (freq: number, log: ReminderLog[], next: string, x?: Partial<ReminderSchedule>): ReminderSchedule => ({
    freq, time: '10:30', skip: true, paused: false, log, next, ...(x || {}),
  });
  W('WD-BD-DIPL-NOV26-01', 'BD', 'DIPL', N, ['2026B24R00002627'], 412, 45251.68, 'Dispute Raised', {
    dates: { New: '03 Dec 2026', Raised: '04 Dec 2026' }, awbs: ['77412098563', '77412098571'], rem: rem(3, RL(['07 Dec 2026']), '10 Dec 2026'),
  });
  W('WD-BD-DEODAP-NOV26-01', 'BD', 'DEODAP', N, ['2026B24R00002628'], 38, 3460.75, 'Dispute Raised', {
    dates: { New: '03 Dec 2026', Raised: '04 Dec 2026' }, rem: rem(3, RL(['07 Dec 2026']), '10 Dec 2026'),
  });
  W('WD-DT-DIPL-OCT26-01', 'DT', 'DIPL', O, ['GJ2427TS018902'], 1204, 138721.0, 'Dispute Raised', {
    held: true, dates: { New: '05 Nov 2026', Raised: '06 Nov 2026' },
    rem: rem(5, RL(['11 Nov 2026', '16 Nov 2026', '21 Nov 2026', '26 Nov 2026', '01 Dec 2026', '07 Dec 2026']), '12 Dec 2026'),
  });
  W('WD-EK-DIPL-OCT26-01', 'EK', 'DIPL', O, ['IKFGJI27F0002857'], 640, 73894.57, 'Dispute Final', {
    acc: 61480.0, rej: 12414.57, recv: 61480.0, dates: { New: '04 Nov 2026', Raised: '05 Nov 2026', Final: '02 Dec 2026' },
    rem: rem(5, RL(['10 Nov 2026', '16 Nov 2026', '21 Nov 2026', '26 Nov 2026']), '', { stopped: 'Reminders stopped: dispute finalised on 02 Dec' }),
  });
  W('WD-SM-DIPL-OCT26-01', 'SM', 'DIPL', O, ['2627/242967/0032'], 318, 46615.0, 'Dispute Raised', {
    held: true, dates: { New: '07 Nov 2026', Raised: '08 Nov 2026' },
    rem: rem(7, RL(['16 Nov 2026', '23 Nov 2026', '30 Nov 2026', '07 Dec 2026'], 'Bounced'), '14 Dec 2026', { failed: true }),
  });
  W('WD-TR-DIPL-OCT26-01', 'TR', 'DIPL', O, ['GUJ/2627/D12811'], 286, 44514.0, 'Dispute Final', {
    held: true, acc: 39870.0, rej: 4644.0, recv: 39870.0, dates: { New: '04 Nov 2026', Raised: '05 Nov 2026', Final: '28 Nov 2026' },
    rem: rem(5, RL(['10 Nov 2026', '16 Nov 2026', '21 Nov 2026']), '', { stopped: 'Reminders stopped: dispute finalised on 28 Nov' }),
  });
  W('WD-BD-DIPL-OCT26-01', 'BD', 'DIPL', O, ['2026B24R00002391'], 205, 23229.44, 'CN Received', {
    held: true, acc: 23229.44, rej: 0, recv: 23229.44, cn: { no: 'CN2026B24R0000418', d: '03 Dec 2026', amt: 23229.44, xls: 0 },
    dates: { New: '03 Nov 2026', Raised: '04 Nov 2026', Final: '24 Nov 2026', CN: '03 Dec 2026' },
    rem: rem(5, RL(['09 Nov 2026', '14 Nov 2026', '19 Nov 2026']), '', { stopped: 'Reminders stopped: dispute finalised on 24 Nov' }),
  });
  W('WD-SR-DIPL-JAN26-01', 'SR', 'DIPL', 'Jan 2026', [], 21, 1549, 'Dispute Final', {
    held: true, acc: 1549, rej: 0, recv: 1549, dates: { New: '05 Feb 2026', Raised: '06 Feb 2026', Final: '27 Feb 2026' },
    rem: rem(7, RL(['13 Feb 2026', '20 Feb 2026']), '', { stopped: 'Reminders stopped: dispute finalised on 27 Feb' }),
  });
  W('WD-SR-DIPL-FEB26-01', 'SR', 'DIPL', 'Feb 2026', [], 27, 2070, 'Dispute Final', {
    held: true, acc: 2070, rej: 0, recv: 2070, dates: { New: '05 Mar 2026', Raised: '06 Mar 2026', Final: '30 Mar 2026' },
    rem: rem(7, RL(['13 Mar 2026', '20 Mar 2026']), '', { stopped: 'Reminders stopped: dispute finalised on 30 Mar' }),
  });
  W('WD-SR-DIPL-MAR26-01', 'SR', 'DIPL', 'Mar 2026', [], 18, 1377, 'Dispute Raised', {
    held: true, dates: { New: '07 Apr 2026', Raised: '08 Apr 2026' },
    rem: rem(7, RL(['15 Apr 2026', '22 Apr 2026', '29 Apr 2026', '06 May 2026']), '', { paused: true }),
  });

  // ---------- refund claims (same shape, mod 'rf') ----------
  const rfs: Dispute[] = [];
  const RF = (id: string, cr: string, co: string, m: string, rtype: RefundType, awb: number, amt: number, st: DisputeStatus, x: Partial<Dispute>) => {
    W(id, cr, co, m, [], awb, amt, st, {
      mod: 'rf', rtype, file: C[cr].n.replace(/ /g, '') + '_' + rtype.split(' ')[0] + '_Refund_' + m.slice(0, 3) + '.xlsx', ...x,
    });
    rfs.push(wds.pop()!);
  };
  RF('RF-BD-DIPL-NOV26-01', 'BD', 'DIPL', N, 'Lost', 14, 18460.0, 'Dispute Raised', {
    dates: { New: '04 Dec 2026', Raised: '05 Dec 2026' }, rem: rem(3, RL(['08 Dec 2026']), '11 Dec 2026'),
  });
  RF('RF-DT-DIPL-NOV26-01', 'DT', 'DIPL', N, 'Damage', 9, 7935.0, 'New', { dates: { New: '09 Dec 2026' } });
  RF('RF-SR-DEODAP-OCT26-01', 'SR', 'DEODAP', O, 'RTO Shipping Charge', 126, 9828.0, 'Dispute Final', {
    acc: 8112.0, rej: 1716.0, recv: 8112.0, dates: { New: '06 Nov 2026', Raised: '07 Nov 2026', Final: '01 Dec 2026' },
    rem: rem(5, RL(['12 Nov 2026', '17 Nov 2026', '23 Nov 2026']), '', { stopped: 'Reminders stopped: refund finalised on 01 Dec' }),
  });
  RF('RF-EK-DIPL-OCT26-01', 'EK', 'DIPL', O, 'Lost', 6, 11250.0, 'CN Received', {
    acc: 11250.0, rej: 0, recv: 11250.0, cn: { no: 'CNIKFGJI27F0000312', d: '04 Dec 2026', amt: 11250.0, xls: 0 },
    dates: { New: '05 Nov 2026', Raised: '06 Nov 2026', Final: '26 Nov 2026', CN: '04 Dec 2026' },
    rem: rem(5, RL(['11 Nov 2026', '16 Nov 2026']), '', { stopped: 'Reminders stopped: refund finalised on 26 Nov' }),
  });

  // ---------- payments: allocate onto invoices exactly like the prototype ----------
  const pays: Payment[] = [];
  const PY = (id: string, cr: string, co: string, d: string, ids: string[], wd: number, extra: number, utr: string) => {
    const rows = ids.map((k) => inv.find((i) => i.id === k)!);
    const gross = r2(rows.reduce((a, i) => a + i.amt, 0));
    const tds = r2((gross / 1.18) * 0.02);
    const paid = r2(gross - wd - extra - tds);
    const alloc: Record<string, number> = {};
    const mail = 'Sent ✓ ' + d.slice(0, 6);
    let left = paid;
    rows.forEach((i, n) => {
      const a = n === rows.length - 1 ? r2(left) : r2(i.amt - (i.amt / 1.18) * 0.02 - (n === 0 ? wd + extra : 0));
      left -= a;
      alloc[i.id] = a;
      Object.assign(i, { paid: a, ded: r2(i.amt - a), st: 'Payment Done', payMail: mail });
      if (wd && n === 0) i.wdMail = 'Sent ✓ 06 Nov';
      i.act.push({ d: d + ', 3:40 PM', by: RS, t: 'Status: New → Payment Done · ' + id });
    });
    pays.push({ id, cr, co, d, inv: ids, gross, wd, extra, tds, other: 0, paid, utr, bank: 'HDFC Bank ·· 4471', shot: 1, adv: 1, mail, mailInt: mail, by: RS, alloc });
  };
  PY('PAY-EK-DIPL-2611-01', 'EK', 'DIPL', '12 Nov 2026', ['IKFGJI27F0002857', 'IKFGJI27F0002781'], 0, 0, 'HDFCN52026111200318');
  PY('PAY-BD-DIPL-2611-01', 'BD', 'DIPL', '12 Nov 2026', ['2026B24R00002391'], 23229.44, 0, 'HDFCN52026111200322');
  PY('PAY-DT-DIPL-2611-01', 'DT', 'DIPL', '13 Nov 2026', ['GJ2427TS018902'], 138721.0, 0, 'HDFCN52026111300104');
  PY('PAY-TR-DIPL-2611-01', 'TR', 'DIPL', '13 Nov 2026', ['GUJ/2627/D12811'], 44514.0, 0, 'HDFCN52026111300109');
  PY('PAY-SM-DIPL-2611-01', 'SM', 'DIPL', '14 Nov 2026', ['2627/242967/0032'], 46615.0, 27279.57, 'HDFCN52026111400087');
  pays.unshift({
    id: 'PAY-SR-DEODAP-2612-01', cr: 'SR', co: 'DEODAP', d: '08 Dec 2026',
    inv: inv.filter((i) => i.type === 'Debit note').map((i) => i.id),
    gross: 379275.55, wd: 0, extra: 0, tds: 0, other: 0, paid: 240000, utr: 'HDFCN52026120800417', bank: 'HDFC Bank ·· 9020',
    shot: 1, adv: 1, mail: '', mailInt: '', by: RS, part: true,
    alloc: { DNSRF27HR0000070: 183697.32, DNSRF27HR0000212: 41250.6, DNSRF27HR0000418: 15052.08 },
  });

  // ---------- payment requests ----------
  const reqs: PaymentRequest[] = [];
  const RQ = (id: string, cr: string, co: string, d: string, ids: string[]) => {
    reqs.push({ id, cr, co, d, by: P, inv: ids, note: '', st: 'Pending', pay: '' });
    ids.forEach((k) => {
      const i = inv.find((x) => x.id === k)!;
      i.req = id;
      i.act.push({ d: d + ', 5:10 PM', by: P, t: 'Status: New → Payment Requested · ' + id });
    });
  };
  RQ('REQ-TR-DIPL-2612-01', 'TR', 'DIPL', '09 Dec 2026', ['GUJ/2627/D13943']);
  RQ('REQ-AM-DIPL-2612-01', 'AM', 'DIPL', '08 Dec 2026', ['279451024667']);

  // ---------- courier mail IDs ----------
  const mailIds: Record<string, CourierMailIds> = {};
  Object.keys(C).forEach((k) => {
    const s = C[k].sl;
    mailIds[k] = {
      pay: {
        primary: [s + '.billing@courier.example'], add: [s + '.accounts@courier.example'], cc: [s + '.kam@courier.example'],
        internal: ['finance.team@deodap.com', 'accounts.payable@deodap.com'],
      },
      wd: {
        primary: [s + '.wd.desk@courier.example'], add: [s + '.claims@courier.example'], cc: [s + '.kam@courier.example'],
        internal: ['logistics.wd@deodap.com'],
      },
      // The prototype creates this set on first use (mIds); creating it up front gives the same values.
      rf: {
        primary: [s + '.refunds@courier.example'], add: [s + '.claims@courier.example'], cc: [s + '.kam@courier.example'],
        internal: ['logistics.refunds@deodap.com'],
      },
      edited: 'Last edited by ' + RS + ' · 28 Nov 2026, 4:12 PM',
    };
  });

  // ---------- mail history, generated from payments and disputes ----------
  const mails: Mail[] = [];
  let mid = 0;
  const ML = (dt: string, mod: MailModule, type: string, cr: string, co: string, ref: string, x: Partial<Mail>) =>
    mails.push({
      id: 'M' + ++mid, dt, mod, type, cr, co, ref, inv: [], to: [], cc: [], subj: '', body: '', att: [], by: P, st: 'Delivered', reason: '',
      ...x,
    });
  pays
    .filter((p) => p.mail)
    .forEach((p) =>
      ML(p.d + ', 4:05 PM', 'Invoice', 'Payment confirmation', p.cr, p.co, p.id, {
        inv: p.inv,
        pay: p.id,
        to: mailIds[p.cr].pay.primary.concat(mailIds[p.cr].pay.add),
        cc: mailIds[p.cr].pay.cc.concat(mailIds[p.cr].pay.internal),
        subj: 'Payment released · ' + C[p.cr].n + ' · ' + p.co + ' · Oct 2026 · UTR ' + p.utr + ' · ' + I(p.paid),
        body:
          'Dear Team,\n\nWe have released payment to ' + C[p.cr].p + ' for ' + p.co + ', billing month Oct 2026.\n\nPayment amount: ' + I(p.paid) +
          '\nPayment date: ' + p.d + '\nUTR: ' + p.utr + '\nTDS deducted: ' + I(p.tds) + '\nWeight dispute held back: ' + I(p.wd) +
          '\n\nPayment advice and screenshot are attached.\n\nRegards,\nLogistics Accounts, DeoDap',
        att: [p.id + '_advice.pdf', p.id + '_screenshot.png'],
        by: RS,
      }),
    );
  wds.concat(rfs).forEach((w) => {
    if (!w.dates.Raised) return;
    const isRf = w.mod === 'rf';
    const MD: MailModule = isRf ? 'Refund' : 'Weight Dispute';
    const m = mailIds[w.cr].wd;
    const to = m.primary.concat(m.add);
    const cc = m.cc.concat(m.internal);
    const subj =
      (isRf ? 'Refund claim · ' + w.rtype : 'Weight dispute') + ' · ' + C[w.cr].n + ' · ' + w.co + ' · ' + w.m +
      (w.inv.length ? ' · Invoice ' + w.inv.join(', ') : '') + ' · ' + w.awb + ' AWBs · ' + I(w.amt);
    w.subj = subj;
    ML(w.dates.Raised + ', 12:05 PM', MD, isRf ? 'Refund raise' : 'Dispute raise', w.cr, w.co, w.id, {
      inv: w.inv,
      wd: w.id,
      to,
      cc,
      subj,
      body:
        'Dear Team,\n\nPlease find attached our ' + (isRf ? w.rtype + ' refund claim' : 'weight dispute') + ' for ' + w.co + ', ' + w.m + '. ' +
        w.awb + ' AWBs are disputed for a total of ' + I(w.amt) + '.\n\nRequest you to review and confirm the credit note.\n\nRegards,\nLogistics Accounts, DeoDap',
      att: [w.file],
    });
    (w.rem ? w.rem.log : []).forEach((l) =>
      ML(l.d, MD, 'Reminder ' + l.n, w.cr, w.co, w.id, {
        inv: w.inv,
        wd: w.id,
        to,
        cc,
        subj: 'Re: ' + subj,
        body: 'Dear Team,\n\nReminder ' + l.n + '. This dispute is still open. Please share your final answer.\n\nRegards,\nLogistics Accounts, DeoDap',
        att: [],
        by: 'Auto reminder',
        st: l.st,
        reason: l.st === 'Bounced' ? '550 5.1.1 mailbox not found: ' + to[0] : '',
      }),
    );
  });
  mails.sort((a, b) => pd(b.dt).getTime() - pd(a.dt).getTime());

  // ---------- reconciliation upload log ----------
  const uploads: UploadLogEntry[] = [
    { d: '09 Dec 2026, 11:20 AM', cr: 'DT', type: 'Invoice recon', file: 'DTDC_Nov2026_invoice.xlsx', rows: 1842, flag: 46, by: P },
    { d: '08 Dec 2026, 4:05 PM', cr: 'BD', type: 'Invoice recon', file: 'BlueDart_Nov2026.xlsx', rows: 2130, flag: 38, by: P },
    { d: '07 Dec 2026, 3:40 PM', cr: 'TR', type: 'Invoice recon', file: 'Trackon_Nov2026.xlsx', rows: 1265, flag: 29, by: P },
    { d: '07 Dec 2026, 12:18 PM', cr: 'SM', type: 'Invoice recon', file: 'Maruti_Nov2026.xlsx', rows: 980, flag: 17, by: RS },
    { d: '06 Dec 2026, 10:12 AM', cr: 'DL', type: 'Invoice recon', file: 'Delhivery_Nov2026.xlsx', rows: 1540, flag: 22, by: RS },
    { d: '05 Dec 2026, 5:02 PM', cr: 'EK', type: 'Invoice recon', file: 'Instakart_Nov2026.xlsx', rows: 1720, flag: 33, by: P },
    { d: '05 Dec 2026, 11:46 AM', cr: 'SR', type: 'Invoice recon', file: 'Shiprocket_Nov2026.xlsx', rows: 2415, flag: 51, by: P },
    { d: '04 Dec 2026, 2:30 PM', cr: 'AM', type: 'Invoice recon', file: 'Amazon_Nov2026.xlsx', rows: 3060, flag: 64, by: RS },
  ];

  // ---------- users (prototype users()) ----------
  const users: User[] = (
    [
      ['Hardik Vora', 'Super Admin', 'All companies', '10 Dec 2026, 09:10 AM'],
      ['Rakesh Solanki', 'Finance Manager', 'All companies', '08 Dec 2026, 4:20 PM'],
      ['Priya Nair', 'Logistics Accounts Executive', 'All companies', '10 Dec 2026, 09:42 AM'],
      ['Kavita Rao', 'Logistics Accounts Executive', 'GPPL only', '09 Dec 2026, 2:15 PM'],
      ['Meera Joshi', 'Logistics Manager', 'All companies', '03 Dec 2026, 5:31 PM'],
      ['Anil Mehta', 'Viewer / Management', 'All companies', '07 Dec 2026, 11:00 AM'],
    ] as [string, string, string, string][]
  ).map(([name, role, scope, last]) => ({ name, role, scope, last, email: name.toLowerCase().replace(' ', '.') + '@deodap.com' }));

  return {
    demo: true,
    couriers: C,
    inv,
    wds,
    rfs,
    reqs,
    pays,
    mails,
    mailIds,
    mailOverrides: { DT: [{ acct: 'GL13259', email: 'dtdc.gl13259@courier.example' }] },
    tpl: buildTemplates(),
    tplO: {},
    uploads,
    recon: {},
    audit: [
      { d: '10 Dec 2026, 09:42 AM', by: P, act: 'File uploaded', rec: 'DNSRF27HR0001255', chg: 'Invoice PDF copy v1' },
      { d: '08 Dec 2026, 4:18 PM', by: RS, act: 'Payment recorded', rec: 'PAY-SR-DEODAP-2612-01', chg: 'Paid ₹2,40,000.00 · part payment' },
      { d: '08 Dec 2026, 4:18 PM', by: RS, act: 'Status changed', rec: 'DNSRF27HR0000070', chg: 'New → Payment Done' },
      { d: '04 Dec 2026, 12:05 PM', by: P, act: 'Mail sent', rec: 'WD-BD-DIPL-NOV26-01', chg: 'Dispute raise · New → Dispute Raised' },
      { d: '03 Dec 2026, 5:31 PM', by: 'Meera Joshi', act: 'CN recorded', rec: 'WD-BD-DIPL-OCT26-01', chg: 'Dispute Final → CN Received · ₹23,229.44' },
      { d: '02 Dec 2026, 11:02 AM', by: 'Meera Joshi', act: 'Dispute finalised', rec: 'WD-EK-DIPL-OCT26-01', chg: 'Accepted – → ₹61,480.00 · rejected ₹12,414.57' },
      { d: '28 Nov 2026, 4:12 PM', by: RS, act: 'Settings changed', rec: 'Courier Mail IDs · BlueDart', chg: 'Payment CC: + bd.kam@courier.example' },
    ],
    notes: [
      { t: 'Reminder 1 sent · WD-BD-DIPL-NOV26-01', d: '07 Dec 2026, 10:30 AM' },
      { t: 'Mail bounced · Shree Maruti reminder 4', d: '07 Dec 2026, 10:31 AM' },
      { t: 'Payment recorded · PAY-SR-DEODAP-2612-01', d: '08 Dec 2026, 4:18 PM' },
      { t: 'Invoice uploaded · DNSRF27HR0001255', d: '10 Dec 2026, 09:42 AM' },
    ],
    users,
    companies: [
      { code: 'DIPL', name: 'Dabster International Pvt Ltd' },
      { code: 'DEODAP', name: 'DeoDap' },
      { code: 'GPPL', name: 'Gambit Products Pvt Ltd' },
    ],
    banks: [
      { n: 'HDFC Bank ·· 4471', co: 'DIPL', b: 'HDFC Bank, Rajkot' },
      { n: 'HDFC Bank ·· 9020', co: 'DEODAP', b: 'HDFC Bank, Rajkot' },
      { n: 'ICICI Bank ·· 3316', co: 'GPPL', b: 'ICICI Bank, Rajkot' },
    ],
    tds: {},
    // Prototype remDef {freq,time,skip} merged with the defaults its remD() adds.
    remDef: {
      freq: 3, time: '10:30', skip: true,
      skipSat: false, skipHol: true, first: '', max: '', escAfter: '3', escIds: ['logistics.head@deodap.com'],
      sameTo: true, incInt: true, thread: true, alertFail: true, over: {},
    },
    mailAcc: { host: 'smtp.mail.example', port: '587', from: 'logistics.accounts@deodap.com', sig: 'Logistics Accounts\nDeoDap' },
    mailMode: 'Save only',
    perm: defaultPermMatrix(),
  };
}
