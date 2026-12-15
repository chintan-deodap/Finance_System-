/** All Disputes / All Refunds: status tabs, list or kanban, refund type filter, Excel export. */
import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DataTable, type Column } from '../../components/DataTable';
import { Select } from '../../components/form';
import { Toggle, UnderlineTabs } from '../../components/tabs';
import { Button, CourierChip, CourierLogo, PageHeader, Pill } from '../../components/ui';
import { useExport } from '../../hooks/useExport';
import { disputePath } from '../../lib/paths';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import type { DisputeModule, RefundType } from '../../types';
import { REFUND_TYPES, STS, wdCsv, wdList, type WdCard, type WdTab } from './disputeModel';

const Dot = () => <span title="Reminder failed" className="fail-dot" />;

export function DisputeList({ mod }: { mod: DisputeModule }) {
  const { data } = useData();
  const { can } = useSession();
  const nav = useNavigate();
  const ex = useExport();
  const [params, setParams] = useSearchParams();
  const tab = ((['All', ...STS] as string[]).includes(params.get('tab') ?? '') ? params.get('tab') : 'All') as WdTab;
  const view = params.get('view') === 'kanban' ? 'kanban' : 'list';
  const rtype = (REFUND_TYPES as string[]).includes(params.get('type') ?? '') ? (params.get('type') as RefundType) : '';
  const setParam = (k: string, v: string, def: string) => {
    const p = new URLSearchParams(params);
    if (v === def) p.delete(k);
    else p.set(k, v);
    setParams(p, { replace: true });
  };
  const v = useMemo(() => wdList(data, mod, tab, rtype), [data, mod, tab, rtype]);
  const open = (r: WdCard) => nav(disputePath(r));

  const columns = useMemo<Column<WdCard>[]>(
    () => [
      { key: 'id', head: v.hId, width: '196px', text: (r) => r.id, render: (r) => <span className="mono" style={{ fontSize: 12.5, color: 'var(--acc)' }}>{r.id}</span> },
      { key: 'cr', head: 'Courier', width: '196px', text: (r) => r.crn, render: (r) => <CourierChip cr={r.cr} /> },
      { key: 'co', head: 'Company', width: '68px', text: (r) => r.co, render: (r) => <span className="box-tag" style={{ border: '1px solid var(--bd)', padding: '1px 6px' }}>{r.co}</span> },
      { key: 'm', head: 'Month', width: '76px', text: (r) => r.m },
      { key: 'inv', head: v.hInv, width: 'minmax(150px,1.2fr)', text: (r) => r.invT, render: (r) => <span className="mono ell" style={{ fontSize: 12, display: 'block' }}>{r.invT}</span> },
      { key: 'awb', head: 'AWBs', width: '60px', align: 'right', text: (r) => r.awb },
      { key: 'amt', head: v.hAmt, width: '108px', align: 'right', text: (r) => r.amt, render: (r) => <span style={{ fontWeight: 500 }}>{r.amt}</span> },
      { key: 'acc', head: 'Accepted ₹', width: '108px', align: 'right', text: (r) => r.acc },
      { key: 'cn', head: 'CN ₹', width: '108px', align: 'right', text: (r) => r.cn },
      { key: 'st', head: 'Status', width: '122px', text: (r) => r.st, render: (r) => <Pill tone={r.tone} style={{ whiteSpace: 'nowrap' }}>{r.st}</Pill> },
      { key: 'days', head: 'Days open', width: '70px', align: 'right', text: (r) => r.days },
      { key: 'rem', head: 'Reminders', width: '80px', align: 'right', text: (r) => r.remN },
      { key: 'next', head: 'Next reminder', width: '100px', text: (r) => r.next, render: (r) => <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>{r.dot && <Dot />}{r.next}</span> },
      { key: 'last', head: 'Last mail', width: '160px', text: (r) => r.last, render: (r) => <span className="muted ell" style={{ display: 'block' }}>{r.last}</span> },
    ],
    [v.hId, v.hInv, v.hAmt],
  );

  return (
    <main className="page">
      <PageHeader
        title={v.title}
        actions={
          <>
            {mod === 'rf' && (
              <Select value={rtype} ariaLabel="Refund type" options={[['', 'All refund types'] as const, ...REFUND_TYPES]} onChange={(x) => setParam('type', x, '')} />
            )}
            <Toggle value={view} onChange={(x) => setParam('view', x, 'list')} options={[['list', 'List'], ['kanban', 'Kanban']]} />
            <Button kind="excel" onClick={() => { const t = wdCsv(data, mod); ex.excel(t.name, t.heads, t.rows); }}>Export Excel</Button>
            {can('wd') && <Button kind="primary" onClick={() => nav(mod === 'rf' ? '/refunds/new' : '/disputes/new')}>{v.addT}</Button>}
          </>
        }
      />
      {view === 'list' ? (
        <>
          <div style={{ marginTop: 12 }}>
            <UnderlineTabs value={tab} onChange={(t) => setParam('tab', t, 'All')} tabs={v.tabs.map((t) => ({ value: t.key, label: t.label }))} />
          </div>
          <DataTable columns={columns} rows={v.rows} rowKey={(r) => r.id} onRowClick={open} minWidth={1600} empty={v.emptyT} />
        </>
      ) : (
        <div className="kanban">
          {v.cols.map((c) => (
            <div key={c.st} className="kan-col">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <Pill tone={c.tone}>{c.label}</Pill>
                <span className="muted" style={{ fontSize: 12.5 }}>{c.n} · {c.sum}</span>
              </div>
              {c.cards.map((r) => (
                <button key={r.id} type="button" className="kan-card" onClick={() => open(r)}>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--acc)' }}>{r.id}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, marginTop: 5 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <CourierLogo cr={r.cr} size={18} />
                      {r.crn} · {r.co}
                    </span>
                    <span style={{ fontWeight: 600 }}>{r.amt}</span>
                  </div>
                  <div className="muted small" style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
                    {r.dot && <Dot />}
                    {r.sub}
                  </div>
                </button>
              ))}
              {!c.cards.length && <div className="muted" style={{ padding: '22px 6px', textAlign: 'center', fontSize: 13 }}>{c.emptyT}</div>}
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
