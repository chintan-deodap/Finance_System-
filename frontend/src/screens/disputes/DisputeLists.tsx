/** Reminders and CN Register, on the shared ListScreen (prototype vGen 'reminders' / 'cn'). */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Column } from '../../components/DataTable';
import { ListScreen } from '../../components/ListScreen';
import { companyFilter, courierFilter, type ListFilter } from '../../components/listFilter';
import { Button, CourierChip, Pill } from '../../components/ui';
import { inr } from '../../lib/money';
import { disputePath } from '../../lib/paths';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import { cnRows, logReminderSent, REM_ORDER, REM_TONE, reminderRows, reminderToast, resumeFromList, sendReminder } from './disputeModel';

type RemRow = ReturnType<typeof reminderRows>[number];
type CnRow = ReturnType<typeof cnRows>[number];

export function RemindersList() {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const nav = useNavigate();
  const rows = useMemo(() => reminderRows(data), [data]);
  const columns = useMemo<Column<RemRow>[]>(
    () => [
      { key: 'id', head: 'Dispute / refund', width: '200px', mono: true, text: (r) => r.w.id },
      { key: 'cr', head: 'Courier', width: '200px', text: (r) => data.couriers[r.w.cr]?.n ?? r.w.cr, render: (r) => <CourierChip cr={r.w.cr} /> },
      { key: 'co', head: 'Company', width: '70px', text: (r) => r.w.co },
      { key: 'rem', head: 'Reminder', width: '110px', text: (r) => r.reminder },
      { key: 'due', head: 'Due', width: '150px', text: (r) => r.due },
      { key: 'days', head: 'Days open', width: '80px', align: 'right', text: (r) => r.days },
      { key: 'ids', head: 'Recipients', width: '110px', text: (r) => r.ids },
      { key: 'st', head: 'State', width: '120px', text: (r) => r.st, render: (r) => <Pill tone={REM_TONE[r.st]}>{r.st}</Pill> },
      {
        key: 'act', head: '', width: '110px', interactive: true, noExport: true, text: (r) => r.action,
        render: (r) =>
          r.action ? (
            <Button
              size="sm"
              onClick={() => {
                if (r.action === 'Resume') {
                  update((d) => resumeFromList(d, me, r.w.id));
                  toast('Reminders resumed · ' + r.w.id);
                } else if (!data.demo) {
                  // Email sending is off: record a reminder sent from your own mailbox.
                  update((d) => logReminderSent(d, me, r.w.id));
                  toast('Reminder recorded as sent · ' + r.w.id);
                } else {
                  const t = reminderToast(data, r.w);
                  update((d) => sendReminder(d, me, r.w.id));
                  toast(t);
                }
              }}
            >
              {r.action === 'Send now' && !data.demo ? 'Mark sent' : r.action}
            </Button>
          ) : null,
      },
    ],
    [data, me, update, toast],
  );
  const filters = useMemo<ListFilter<RemRow>[]>(
    () => [courierFilter(data, (r: RemRow) => r.w.cr), companyFilter(data, (r: RemRow) => r.w.co), { key: 'st', allLabel: 'All states', options: [...REM_ORDER], value: (r) => r.st }],
    [data],
  );
  return (
    <ListScreen
      title="Reminders"
      sub={data.demo ? 'Scheduled reminders across all disputes' : 'Scheduled reminders across all disputes and refund claims. Email sending is off: send them from your mailbox, then mark them sent.'}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.w.id}
      onRowClick={(r) => nav(disputePath(r.w))}
      filters={filters}
      date={(r) => (r.due === '–' ? '' : r.due)}
      dateLabel="Due"
      emptyText="No reminders scheduled"
    />
  );
}

export function CnRegister() {
  const { data } = useData();
  const nav = useNavigate();
  const rows = useMemo(() => cnRows(data), [data]);
  const columns = useMemo<Column<CnRow>[]>(
    () => [
      { key: 'no', head: 'CN no', width: '200px', mono: true, text: (r) => r.w.cn!.no },
      { key: 'd', head: 'CN date', width: '96px', text: (r) => r.w.cn!.d },
      { key: 'amt', head: 'CN amount', width: '122px', align: 'right', bold: true, text: (r) => inr(r.w.cn!.amt) },
      { key: 'cr', head: 'Courier', width: '200px', text: (r) => data.couriers[r.w.cr]?.n ?? r.w.cr, render: (r) => <CourierChip cr={r.w.cr} /> },
      { key: 'co', head: 'Company', width: '70px', text: (r) => r.w.co },
      { key: 'id', head: 'Dispute', width: '200px', mono: true, text: (r) => r.w.id },
      { key: 'inv', head: 'Invoices', width: 'minmax(170px,1fr)', mono: true, text: (r) => r.w.inv.join(', ') || '–' },
      { key: 'f', head: 'Files', width: '90px', text: (r) => r.files, render: (r) => <Pill tone={r.filesTone}>{r.files}</Pill> },
    ],
    [data.couriers],
  );
  const filters = useMemo(() => [courierFilter(data, (r: CnRow) => r.w.cr), companyFilter(data, (r: CnRow) => r.w.co)], [data]);
  return (
    <ListScreen
      title="CN Register"
      sub="Credit notes received against weight disputes"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.w.id}
      onRowClick={(r) => nav(disputePath(r.w))}
      exportName="CN register"
      filters={filters}
      date={(r) => r.w.cn!.d}
      dateLabel="CN date"
      searchPlaceholder="Search CN number"
      emptyText="No credit notes received yet"
    />
  );
}
