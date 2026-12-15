/** Payment Requests and Payments, on the shared ListScreen (prototype vGen 'payReq' / 'payments'). */
import { useMemo, useState } from 'react';
import { useMail } from '../../mail/MailProvider';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { Column } from '../../components/DataTable';
import { ListScreen } from '../../components/ListScreen';
import { companyFilter, courierFilter, type ListFilter } from '../../components/listFilter';
import { Button, CourierChip, Pill } from '../../components/ui';
import { daysSince, pd } from '../../lib/calendar';
import type { Tone } from '../../lib/colors';
import { inr, r2 } from '../../lib/money';
import type { PayIntent } from '../../lib/paths';
import { groups, stName } from '../../store/selectors';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import type { AppData, FileRef, Payment, PaymentRequest } from '../../types';
import { FileLink } from '../../components/attach';

// ---------- rows (pure, compared with the prototype in check-screens) ----------

export interface ReqRow {
  r: PaymentRequest;
  n: number;
  tot: string;
  net: string;
  pend: string;
  pending: boolean;
  st: 'Payment Pending' | 'Paid';
  detail: string[];
  intent: PayIntent;
}

export function requestRows(d: AppData): ReqRow[] {
  return d.reqs.map((r) => {
    const li = r.inv.map((k) => d.inv.find((i) => i.id === k)).filter((i): i is NonNullable<typeof i> => !!i);
    const pending = r.st === 'Pending';
    const tot = li.reduce((a, i) => a + i.amt, 0);
    const net = groups(d, li).reduce((a, g) => a + g.bal, 0);
    return {
      r, n: li.length, tot: inr(tot), net: pending ? inr(net) : '–', pend: pending ? daysSince(r.d) + ' d' : '–', pending,
      st: pending ? 'Payment Pending' : 'Paid',
      detail: li.map((i) => i.id + ' · ' + i.d + ' · ' + inr(i.amt) + ' · ' + stName(d, i)).concat(r.note ? ['Note: ' + r.note] : [], r.pay ? ['Paid through ' + r.pay] : []),
      intent: {
        cr: r.cr, co: r.co, sel: li.filter((i) => i.st === 'New').map((i) => i.id),
        hint: 'Payment request ' + r.id + ' by ' + r.by + ' on ' + r.d + '. Its invoices are pre-selected.',
      },
    };
  });
}

export interface PayRow {
  p: Payment;
  ded: string;
  files: string;
  filesTone: Tone | '';
  mail: string;
  mailTone: Tone;
  x: string;
  detail: string[];
  /** Real data: the uploaded screenshot and advice. */
  att: FileRef[];
}

export function paymentRows(d: AppData): PayRow[] {
  return d.pays.map((p) => ({
    p,
    ded: inr(r2(p.wd + p.extra + p.tds + p.other)),
    files: p.adv ? 'PDF' : p.shot ? 'IMG' : '–',
    filesTone: p.adv ? 'red' : '',
    mail: p.mail || 'Not sent',
    mailTone: p.mail ? (p.mail.indexOf('Saved') === 0 ? 'grey' : 'green') : 'amber',
    x: p.d.slice(3),
    att: [p.files?.shot, p.files?.adv].filter((f): f is FileRef => !!f),
    detail: Object.keys(p.alloc)
      .map((k) => k.replace('REJ:', 'Rejected dispute ') + ' · allocated ' + inr(p.alloc[k]))
      .concat([
        'Deductions: weight dispute held ' + inr(p.wd) + ' · TDS ' + inr(p.tds) + ' · extra charges disputed ' + inr(p.extra) + ' · other ' + inr(p.other),
        'Paid from ' + p.bank + (p.part ? ' · part payment' : '') + (p.credit ? ' · ' + inr(p.credit) + ' credit carried forward' : '') + ' · internal mail: ' + (p.mailInt || 'not sent'),
      ]),
  }));
}

/** The row opened from a link (?open=ID); clicking a row opens or closes it. */
function useOpenRow() {
  const [params] = useSearchParams();
  const [open, setOpen] = useState<string | null>(params.get('open'));
  return [open, (id: string) => setOpen((o) => (o === id ? null : id))] as const;
}

const Detail = ({ lines, action, files = [] }: { lines: string[]; action?: { label: string; on: () => void }; files?: FileRef[] }) => (
  <>
    {lines.map((l, k) => (
      <div key={k}>{l}</div>
    ))}
    {files.length > 0 && (
      <div>Files: {files.map((f, k) => <span key={f.uid}>{k ? ' · ' : ''}<FileLink f={f} /></span>)}</div>
    )}
    {action && (
      <Button kind="primary" style={{ marginTop: 8 }} onClick={action.on}>
        {action.label}
      </Button>
    )}
  </>
);

// ---------- screens ----------

export function PaymentRequests() {
  const { data } = useData();
  const { can } = useSession();
  const nav = useNavigate();
  const [open, toggle] = useOpenRow();
  const canPay = can('pay');
  const rows = useMemo(() => requestRows(data), [data]);
  const columns = useMemo<Column<ReqRow>[]>(
    () => [
      { key: 'id', head: 'Request ID', width: '196px', text: (r) => r.r.id, mono: true },
      { key: 'cr', head: 'Courier', width: '200px', text: (r) => data.couriers[r.r.cr]?.n ?? r.r.cr, render: (r) => <CourierChip cr={r.r.cr} /> },
      { key: 'co', head: 'Company', width: '70px', text: (r) => r.r.co },
      { key: 'd', head: 'Requested on', width: '110px', text: (r) => r.r.d },
      { key: 'by', head: 'Requested by', width: '140px', text: (r) => r.r.by },
      { key: 'n', head: 'Invoices', width: '64px', align: 'right', text: (r) => r.n },
      { key: 'tot', head: 'Invoice total', width: '122px', align: 'right', text: (r) => r.tot },
      { key: 'net', head: 'Net payable', width: '122px', align: 'right', bold: true, text: (r) => r.net },
      { key: 'pend', head: 'Pending', width: '80px', align: 'right', text: (r) => r.pend },
      { key: 'st', head: 'Status', width: '140px', text: (r) => r.st, render: (r) => <Pill tone={r.pending ? 'purple' : 'green'}>{r.st}</Pill> },
      {
        key: 'act', head: '', width: '150px', interactive: true, noExport: true,
        text: (r) => (r.pending && canPay ? 'Make Payment' : r.r.pay || ''),
        render: (r) =>
          r.pending && canPay ? (
            <Button size="sm" onClick={() => nav('/pay', { state: r.intent })}>Make Payment</Button>
          ) : (
            <span className="mono">{r.r.pay || ''}</span>
          ),
      },
    ],
    [data.couriers, canPay, nav],
  );
  const filters = useMemo<ListFilter<ReqRow>[]>(
    () => [
      courierFilter(data, (r: ReqRow) => r.r.cr),
      companyFilter(data, (r: ReqRow) => r.r.co),
      { key: 'st', allLabel: 'All requests', options: ['Payment Pending', 'Paid'], value: (r) => r.st },
    ],
    [data],
  );
  return (
    <ListScreen
      title="Payment Requests"
      sub="Payment is requested but still pending. Finance records the payment from here, and the invoices then move to Payment Done."
      columns={columns}
      rows={rows}
      rowKey={(r) => r.r.id}
      onRowClick={(r) => toggle(r.r.id)}
      expanded={(r) => (open === r.r.id ? <Detail lines={r.detail} /> : null)}
      filters={filters}
      date={(r) => r.r.d}
      dateLabel="Requested on"
      emptyText="No payment requests yet. Select invoices in the Month Register and use Request Payment."
    />
  );
}

/** "Dec 2026"-style months, newest first, without repeats. */
const payMonthsOf = (ms: string[]) => [...new Set(ms.filter(Boolean))].sort((a, b) => pd('01 ' + b).getTime() - pd('01 ' + a).getTime());

export function Payments() {
  const { data } = useData();
  const { can } = useSession();
  const mail = useMail();
  const nav = useNavigate();
  const [open, toggle] = useOpenRow();
  const canPay = can('pay');
  const rows = useMemo(() => paymentRows(data), [data]);
  const columns = useMemo<Column<PayRow>[]>(
    () => [
      { key: 'id', head: 'Payment ID', width: '190px', text: (r) => r.p.id, mono: true },
      { key: 'cr', head: 'Courier', width: '200px', text: (r) => data.couriers[r.p.cr]?.n ?? r.p.cr, render: (r) => <CourierChip cr={r.p.cr} /> },
      { key: 'co', head: 'Company', width: '70px', text: (r) => r.p.co },
      { key: 'd', head: 'Date', width: '96px', text: (r) => r.p.d },
      { key: 'n', head: 'Invoices', width: '64px', align: 'right', text: (r) => r.p.inv.length },
      { key: 'gross', head: 'Gross', width: '122px', align: 'right', text: (r) => inr(r.p.gross) },
      { key: 'ded', head: 'Deductions', width: '110px', align: 'right', text: (r) => r.ded },
      { key: 'paid', head: 'Paid', width: '122px', align: 'right', bold: true, text: (r) => inr(r.p.paid) },
      { key: 'utr', head: 'UTR', width: '180px', mono: true, text: (r) => r.p.utr },
      { key: 'files', head: 'Files', width: '70px', text: (r) => r.files, render: (r) => (r.filesTone ? <Pill tone={r.filesTone}>{r.files}</Pill> : r.files) },
      { key: 'mail', head: 'Mail', width: '120px', text: (r) => r.mail, render: (r) => <Pill tone={r.mailTone}>{r.mail}</Pill> },
      { key: 'by', head: 'Created by', width: '120px', text: (r) => r.p.by },
    ],
    [data.couriers],
  );
  const filters = useMemo<ListFilter<PayRow>[]>(
    () => [
      courierFilter(data, (r: PayRow) => r.p.cr),
      companyFilter(data, (r: PayRow) => r.p.co),
      // Demo seed: the prototype's two months. Real data: every month that has a payment, newest first.
      { key: 'm', allLabel: 'All payment months', options: data.demo ? ['Dec 2026', 'Nov 2026'] : payMonthsOf(rows.map((r) => r.x)), value: (r) => r.x },
    ],
    [data, rows],
  );
  return (
    <ListScreen
      title="Payments"
      sub="One row per payment. Click a row to see its invoices."
      columns={columns}
      rows={rows}
      rowKey={(r) => r.p.id}
      onRowClick={(r) => toggle(r.p.id)}
      expanded={(r) =>
        open === r.p.id ? (
          <Detail lines={r.detail} files={r.att} action={!r.p.mail && canPay ? { label: 'Send payment mail', on: () => mail.compose('payc', r.p.id) } : undefined} />
        ) : null
      }
      exportName="Payment register"
      actions={canPay ? [{ label: 'Make Payment', onClick: () => nav('/pay') }] : []}
      filters={filters}
      date={(r) => r.p.d}
      dateLabel="Payment date"
      searchPlaceholder="Search payment ID, UTR, date"
    />
  );
}
