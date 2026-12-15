/** All Invoices: every invoice across months, on the shared ListScreen (prototype vGen 'allInv'). */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Column } from '../../components/DataTable';
import { ListScreen } from '../../components/ListScreen';
import { companyFilter, courierFilter } from '../../components/listFilter';
import { CourierChip, Pill } from '../../components/ui';
import type { Tone } from '../../lib/colors';
import { inr } from '../../lib/money';
import { invoicePath } from '../../lib/paths';
import { useData } from '../../store/data';
import { reqOf, stName } from '../../store/selectors';
import type { AppData, Invoice } from '../../types';
import { STATUS_TONE } from './registerModel';

interface Row {
  i: Invoice;
  st: string;
  stTone: Tone;
  bal: string;
  balTone: Tone;
  /** Tab value: Part paid, or the status name. */
  x: string;
}

export function allInvoiceRows(d: AppData): Row[] {
  return d.inv.map((i) => {
    const part = i.st === 'New' && i.paid > 0;
    return {
      i,
      st: stName(d, i),
      stTone: i.st !== 'New' ? 'green' : reqOf(d, i) ? 'purple' : 'blue',
      bal: part ? 'Part paid · ' + inr(i.amt - i.ded - i.paid) + ' due' : i.st === 'New' ? 'Unpaid' : 'Settled',
      balTone: part ? 'amber' : i.st === 'New' ? 'blue' : 'green',
      x: part ? 'Part paid' : stName(d, i),
    };
  });
}

export function AllInvoices() {
  const { data } = useData();
  const nav = useNavigate();
  const rows = useMemo(() => allInvoiceRows(data), [data]);
  const columns = useMemo<Column<Row>[]>(
    () => [
      { key: 'no', head: 'Invoice no', width: 'minmax(170px,1.3fr)', text: (r) => r.i.id, mono: true },
      { key: 'cr', head: 'Courier', width: '200px', text: (r) => data.couriers[r.i.cr]?.n ?? r.i.cr, render: (r) => <CourierChip cr={r.i.cr} /> },
      { key: 'co', head: 'Company', width: '70px', text: (r) => r.i.co },
      { key: 'm', head: 'Month', width: '84px', text: (r) => r.i.m },
      { key: 'd', head: 'Date', width: '96px', text: (r) => r.i.d },
      { key: 'amt', head: 'Amount', width: '122px', align: 'right', text: (r) => inr(r.i.amt) },
      { key: 'st', head: 'Status', width: '110px', text: (r) => r.st, render: (r) => <Pill tone={r.stTone}>{r.st}</Pill> },
      { key: 'bal', head: 'Balance', width: '190px', text: (r) => r.bal, render: (r) => <Pill tone={r.balTone}>{r.bal}</Pill> },
      {
        key: 'pm', head: 'Payment mail', width: '110px', text: (r) => r.i.payMail || '–',
        render: (r) => (r.i.payMail ? <Pill tone={r.i.payMail.indexOf('Saved') === 0 ? 'grey' : 'green'}>{r.i.payMail}</Pill> : '–'),
      },
    ],
    [data.couriers],
  );
  const filters = useMemo(() => [courierFilter(data, (r: Row) => r.i.cr), companyFilter(data, (r: Row) => r.i.co)], [data]);
  const tabs = useMemo(() => ({ value: (r: Row) => r.x, options: ['New', 'Payment Requested', 'Part paid', 'Payment Done'], tones: STATUS_TONE }), []);
  return (
    <ListScreen
      title="All Invoices"
      sub="Every invoice across months"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.i.id}
      onRowClick={(r) => nav(invoicePath(r.i.id))}
      exportName="Invoice register"
      filters={filters}
      tabs={tabs}
      date={(r) => r.i.d || r.i.rem[0]?.d}
      dateLabel="Invoice / upload date"
    />
  );
}
