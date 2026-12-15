/** Reports: one Excel (CSV) and one PDF (print) export per register. */
import { useMemo } from 'react';
import type { Column } from '../../components/DataTable';
import { ListScreen } from '../../components/ListScreen';
import { Button } from '../../components/ui';
import { useExport } from '../../hooks/useExport';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import { REPORTS } from './dashModel';
import { reportCsv } from './reportsModel';

type Row = [string, string];

export function Reports() {
  const { data } = useData();
  const { state } = useUi();
  const { can } = useSession();
  const ex = useExport();
  const columns = useMemo<Column<Row>[]>(
    () => [
      { key: 'n', head: 'Export', width: '230px', bold: true, text: (r) => r[0] },
      { key: 'c', head: 'Contents', width: 'minmax(260px,1fr)', text: (r) => r[1] },
      {
        key: 'x', head: '', width: '90px', interactive: true, noExport: true, text: () => 'Excel',
        render: (r) => (
          <Button size="sm" kind="excel" onClick={() => { const t = reportCsv(data, r[0], state.month, state.dash, can('pay')); ex.excel(t.name, t.heads, t.rows); }}>Excel</Button>
        ),
      },
      { key: 'p', head: '', width: '90px', interactive: true, noExport: true, text: () => 'PDF', render: (r) => <Button size="sm" kind="pdf" onClick={() => ex.pdf(r[0])}>PDF</Button> },
    ],
    [data, state.month, state.dash, can, ex],
  );
  return (
    <ListScreen
      title="Reports"
      sub="Exports use the filters set on the dashboard"
      columns={columns}
      rows={REPORTS}
      rowKey={(r) => r[0]}
    />
  );
}
