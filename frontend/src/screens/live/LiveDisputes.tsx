/**
 * Weight Disputes from the backend's disputes register: real reconciliation runs only (test runs kept apart).
 * Read only here: no status changes and no emails are sent from this page.
 */
import { useCallback, useEffect, useState } from 'react';
import { api, type DisputeRegister } from '../../api/client';
import { DataTable, type Column } from '../../components/DataTable';
import { DateRangeFilter } from '../../components/DateRangeFilter';
import { rangeDays } from '../../components/listFilter';
import { usePeriodFilter } from '../../components/usePeriodFilter';
import { Button, Card, PageHeader, Pill } from '../../components/ui';
import type { Tone } from '../../lib/colors';
import { inr } from '../../lib/money';
import { LiveGate, useLive } from '../../live/LiveProvider';
import { BACKEND_TO_FRONT, fmtUtc } from '../../live/liveModel';
import { useData } from '../../store/data';

type Row = DisputeRegister['rows'][number];
const PAGE = 100;
const SUB = 'Disputes raised by reconciliation against real Ship Portal bookings. All are provisional until each courier rate card is checked against its contract. Nothing is emailed from here.';
const TYPE: Record<string, [string, Tone]> = { weight: ['Weight', 'red'], rate: ['Rate', 'amber'], both: ['Weight + rate', 'red'] };
const kg = (v: number | null) => (v == null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 3 }));

export function LiveDisputes() {
  const live = useLive();
  if (!live.ready)
    return (
      <main className="page">
        <PageHeader title="Weight Disputes" sub={SUB} />
        <LiveGate>{null}</LiveGate>
      </main>
    );
  return <Body />;
}

function Body() {
  const { onApiError } = useLive();
  const { data } = useData();
  const [reg, setReg] = useState<DisputeRegister | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [courier, setCourier] = useState('');
  const [type, setType] = useState('');
  const [prov, setProv] = useState('');
  const [q, setQ] = useState('');
  const [dr, setDr] = usePeriodFilter();
  const { from, to } = rangeDays(dr);
  const [err, setErr] = useState('');
  const courierName = (code: string) => data.couriers[BACKEND_TO_FRONT[code] as keyof typeof data.couriers]?.n ?? code;

  const load = useCallback(async (offset: number) => {
    try {
      const r = await api.disputes({ courier: courier || undefined, type: type || undefined, provisional: prov === '' ? undefined : prov === 'yes', q, offset, limit: PAGE, dateFrom: from, dateTo: to });
      setReg(r);
      setRows((old) => (offset ? [...old, ...r.rows] : r.rows));
      setErr('');
    } catch (e) {
      setErr(onApiError(e));
    }
  }, [courier, type, prov, q, from, to, onApiError]);
  useEffect(() => {
    const t = window.setTimeout(() => void load(0), q ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [load, q]);

  const cols: Column<Row>[] = [
    { key: 'courier', head: 'Courier', width: '150px', text: (r) => courierName(r.courier) },
    { key: 'awb', head: 'AWB', width: '150px', mono: true, text: (r) => r.awb },
    { key: 'inv', head: 'Invoice', width: '120px', text: (r) => r.invoice_no ?? '' },
    { key: 'type', head: 'Type', width: '120px', text: (r) => TYPE[r.type]?.[0] ?? r.type, render: (r) => <Pill small tone={TYPE[r.type]?.[1] ?? 'grey'}>{TYPE[r.type]?.[0] ?? r.type}</Pill> },
    { key: 'kg', head: 'Booked / billed kg', width: '140px', align: 'right', text: (r) => `${kg(r.booked_kg)} / ${kg(r.billed_kg)}` },
    { key: 'billed', head: 'Billed', width: '105px', align: 'right', text: (r) => inr(r.billed) },
    { key: 'expected', head: 'Expected', width: '105px', align: 'right', text: (r) => inr(r.expected) },
    { key: 'amount', head: 'Disputed', width: '110px', align: 'right', bold: true, text: (r) => inr(r.amount) },
    { key: 'prov', head: 'Rates', width: '110px', text: (r) => (r.provisional ? 'Provisional' : 'Verified'),
      render: (r) => <Pill small tone={r.provisional ? 'purple' : 'green'}>{r.provisional ? 'Provisional' : 'Verified'}</Pill> },
    { key: 'status', head: 'Status', width: '100px', text: (r) => r.status },
    { key: 'emailed', head: 'Emailed', width: '150px', text: (r) => (r.emailed ? fmtUtc(r.emailed) : 'Not sent') },
    { key: 'run', head: 'Run', width: '70px', align: 'right', text: (r) => '#' + r.run_id },
  ];
  const couriers = reg?.by_courier ?? [];
  const filtered = !!(courier || type || prov || q || dr.p);
  return (
    <main className="page">
      <PageHeader title="Weight Disputes" sub={SUB} />
      {err && <Card style={{ marginTop: 14 }}><div style={{ color: 'var(--red-fg)' }}>{err}</div></Card>}
      {reg && reg.total === 0 && !filtered ? (
        <Card style={{ marginTop: 14 }}>
          <div style={{ fontWeight: 600 }}>Data not available</div>
          <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>No real reconciliation has raised a dispute yet.</div>
        </Card>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: 10, marginTop: 14 }}>
            <Card pad={14}>
              <div className="muted" style={{ fontSize: 12 }}>All disputes{filtered ? ' (filtered)' : ''}</div>
              <div style={{ fontWeight: 700, fontSize: 18 }}>{(reg?.total ?? 0).toLocaleString('en-IN')}</div>
              <div className="muted" style={{ fontSize: 12 }}>{inr(reg?.amount ?? 0)}</div>
            </Card>
            {couriers.map((c) => (
              <Card pad={14} key={c.courier}>
                <div className="muted" style={{ fontSize: 12 }}>{courierName(c.courier)}</div>
                <div style={{ fontWeight: 700, fontSize: 18 }}>{c.disputes.toLocaleString('en-IN')}</div>
                <div className="muted" style={{ fontSize: 12 }}>{inr(c.amount)} · {c.provisional.toLocaleString('en-IN')} provisional</div>
              </Card>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
            <select className="inp" style={{ maxWidth: 200 }} aria-label="Courier" value={courier} onChange={(e) => setCourier(e.target.value)}>
              <option value="">All couriers</option>
              {Object.keys(BACKEND_TO_FRONT).map((c) => <option key={c} value={c}>{courierName(c)}</option>)}
            </select>
            <select className="inp" style={{ maxWidth: 160 }} aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              <option value="weight">Weight</option>
              <option value="rate">Rate</option>
              <option value="both">Weight + rate</option>
            </select>
            <select className="inp" style={{ maxWidth: 170 }} aria-label="Rates" value={prov} onChange={(e) => setProv(e.target.value)}>
              <option value="">Provisional and verified</option>
              <option value="yes">Provisional only</option>
              <option value="no">Verified only</option>
            </select>
            <input className="inp" style={{ maxWidth: 240 }} placeholder="Search AWB or invoice no" aria-label="Search AWB or invoice no" value={q} onChange={(e) => setQ(e.target.value)} />
            <DateRangeFilter value={dr} onChange={setDr} label="Shipped" />
          </div>
          {dr.p && <div className="muted small" style={{ marginTop: 6 }}>By the booking's shipped date (Ship Portal).</div>}
          <DataTable rows={rows} rowKey={(r) => String(r.id)} columns={cols} empty="No disputes match" />
          <div className="muted" style={{ fontSize: 13, marginTop: 8, display: 'flex', gap: 10, alignItems: 'center' }}>
            Showing {rows.length.toLocaleString('en-IN')} of {(reg?.total ?? 0).toLocaleString('en-IN')}, largest first
            {reg && rows.length < reg.total && <Button size="sm" onClick={() => void load(rows.length)}>Show more</Button>}
          </div>
        </>
      )}
    </main>
  );
}
