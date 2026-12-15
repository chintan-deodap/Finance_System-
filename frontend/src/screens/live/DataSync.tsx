/**
 * Data Sync: pull real bookings from the Ship Portal into the backend, by month, by hand.
 * Shows each source (and why Shopify and Wukusy are not connected yet), the bookings saved per month
 * and courier, and the history of every sync. Keys never reach this page: the backend reads them from .env.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type SyncRun, type SyncStatus } from '../../api/client';
import type { Column } from '../../components/DataTable';
import { DataTable } from '../../components/DataTable';
import { DateRangeFilter } from '../../components/DateRangeFilter';
import { DATE_PRESETS, inDateRange, rangeDays, rangeLabel, type DatePreset, type DateRange } from '../../components/listFilter';
import { usePeriodFilter } from '../../components/usePeriodFilter';
import { Button, Card, EmptyState, PageHeader, Pill } from '../../components/ui';
import type { Tone } from '../../lib/colors';
import { LiveGate, useLive } from '../../live/LiveProvider';
import { fmtUtc } from '../../live/liveModel';
import { useUi } from '../../store/ui';

const SUB = 'Real bookings from the Ship Portal, saved by AWB: syncing a month again updates the same bookings, it never adds duplicates. Nothing is ever written back to the portal.';
const STATUS: Record<SyncRun['status'], [string, Tone]> = { running: ['Running', 'blue'], done: ['Done', 'green'], failed: ['Failed', 'red'], stopped: ['Stopped', 'amber'] };
const SOURCE_NAME: Record<string, string> = { ship_portal: 'Ship Portal', shopify_deodap: 'Shopify Deodap', shopify_natation: 'Shopify Natation', wukusy: 'Wukusy' };
const n = (v: number | null | undefined) => (v == null ? '' : v.toLocaleString('en-IN'));

/** The months a sync can be started for: this month and the 11 before it, newest first ("2026-12"). */
export function syncMonths(today = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-09" -> "Sep 2026", the way the rest of the app names months. */
export function monthLabel(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return MON[mo - 1] ? `${MON[mo - 1]} ${y}` : m;
}

/** "12 of 87 pages" while running; the row counts when finished. */
export function runProgress(r: SyncRun): string {
  if (r.status === 'running') return r.total_pages ? `${r.pages} of ${r.total_pages} pages` : r.pages ? `${r.pages} pages` : 'Starting';
  return `${n(r.inserted)} new, ${n(r.updated)} updated` + (r.skipped ? `, ${n(r.skipped)} skipped` : '');
}

export function DataSync() {
  const live = useLive();
  if (!live.ready)
    return (
      <main className="page">
        <PageHeader title="Data Sync" sub={SUB} />
        <LiveGate>{null}</LiveGate>
      </main>
    );
  return <SyncBody />;
}

function SyncBody() {
  const { onApiError, user } = useLive();
  const { toast } = useUi();
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [err, setErr] = useState('');
  // What to sync: a day preset (Today, Yesterday, Last 7/15/30 days, Custom range) or a whole month ("2026-09").
  const [month, setMonth] = useState(() => syncMonths()[1] ?? syncMonths()[0]);
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [hist, setHist] = usePeriodFilter();
  const [busy, setBusy] = useState(false);
  const [newOnly, setNewOnly] = useState(false);
  const months = useMemo(() => syncMonths(), []);
  const viewer = user?.role === 'viewer';

  const reload = useCallback(async () => {
    try {
      setSt(await api.sync());
      setErr('');
    } catch (e) {
      setErr(onApiError(e));
    }
  }, [onApiError]);
  useEffect(() => void reload(), [reload]);
  const running = st?.runs.find((r) => r.status === 'running') ?? null;
  // Poll while a sync runs, so progress moves without reloading.
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(t);
  }, [running, reload]);

  const preset = DATE_PRESETS.some(([v]) => v && v === month) ? (month as DatePreset) : null;
  const pick: DateRange = { p: preset ?? '', from: custom.from, to: custom.to };
  const days = preset ? rangeDays(pick) : null;
  const ready = !preset || (!!days?.from && !!days.to);
  const start = async () => {
    setBusy(true);
    try {
      const mode = newOnly ? 'new_only' : 'update';
      if (days) await api.syncShipPortal({ from: days.from, to: days.to }, mode);
      else await api.syncShipPortal(month, mode);
      toast(`Ship Portal sync started for ${days ? rangeLabel(pick) : monthLabel(month)}${newOnly ? ' (new bookings only)' : ''}`);
      await reload();
    } catch (e) {
      setErr(onApiError(e));
    } finally {
      setBusy(false);
    }
  };
  const resume = async (r: SyncRun) => {
    try {
      const x = await api.syncResume(r.id);
      toast(`Resumed from page ${x.run.meta?.start_page ?? 1}`);
      await reload();
    } catch (e) {
      setErr(onApiError(e));
    }
  };
  const stop = async (r: SyncRun) => {
    try {
      await api.syncStop(r.id);
      toast('Stopping after the current page');
      await reload();
    } catch (e) {
      setErr(onApiError(e));
    }
  };

  const cols: Column<SyncRun>[] = [
    { key: 'started', head: 'Started', width: '150px', text: (r) => (r.started ? fmtUtc(r.started) : '') },
    { key: 'source', head: 'Source', width: '120px', text: (r) => SOURCE_NAME[r.source] ?? r.source },
    { key: 'dates', head: 'Orders from', width: '190px', text: (r) => (r.from && r.to ? `${r.from} to ${r.to}` : '') },
    { key: 'status', head: 'Status', width: '100px', text: (r) => STATUS[r.status]?.[0] ?? r.status, render: (r) => <Pill small tone={STATUS[r.status]?.[1] ?? 'grey'}>{STATUS[r.status]?.[0] ?? r.status}</Pill> },
    { key: 'fetched', head: 'Orders read', width: '110px', align: 'right', text: (r) => n(r.fetched) },
    { key: 'result', head: 'Result', width: 'minmax(220px,1fr)', text: (r) => (r.error ? `${runProgress(r)}. ${r.error}` : runProgress(r)),
      render: (r) => (
        <span>
          {runProgress(r)}
          {r.meta?.mode === 'new_only' && <span className="muted"> · new bookings only</span>}
          {r.meta?.resumed_from != null && <span className="muted"> · resumed run #{r.meta.resumed_from} from page {r.meta.start_page ?? 1}</span>}
          {r.error && <span className="muted"> · {r.error}</span>}
        </span>
      ) },
    { key: 'by', head: 'By', width: '120px', text: (r) => r.by },
    { key: 'stop', head: '', width: '100px', noExport: true, text: () => '', render: (r) =>
      viewer ? null
      : r.status === 'running' ? <Button size="sm" onClick={() => void stop(r)}>Stop</Button>
      : (r.status === 'failed' || r.status === 'stopped') && r.source === 'ship_portal' && !running && !resumedLater(r) ? <Button size="sm" title={`Continue from page ${Math.max(r.meta?.start_page ?? 1, r.pages || 1)}`} onClick={() => void resume(r)}>Resume</Button>
      : null },
  ];

  /** A later run already resumed this one: Resume is shown only on the newest of a chain. */
  const resumedLater = (r: SyncRun) => !!st?.runs.some((x) => x.meta?.resumed_from === r.id);
  const ship = st?.sources.find((s) => s.key === 'ship_portal');
  const others = st?.sources.filter((s) => s.key !== 'ship_portal') ?? [];
  const portalRows = st?.bookings.ship_portal ?? [];
  const byMonth = useMemo(() => {
    const m = new Map<string, { bookings: number; rto: number; cod: number; couriers: string[] }>();
    for (const r of portalRows) {
      const x = m.get(r.month) ?? { bookings: 0, rto: 0, cod: 0, couriers: [] };
      x.bookings += r.bookings;
      x.rto += r.rto;
      x.cod += r.cod;
      x.couriers.push(`${r.courier || 'unknown'} ${n(r.bookings)}`);
      m.set(r.month, x);
    }
    return [...m.entries()].map(([month, v]) => ({ month, ...v }));
  }, [portalRows]);
  const testRows = Object.entries(st?.bookings.by_source ?? {}).filter(([k]) => k === 'synthetic');

  return (
    <main className="page">
      <PageHeader title="Data Sync" sub={SUB} />
      {err && (
        <Card style={{ marginTop: 14 }}>
          <div style={{ color: 'var(--red, #b42318)' }}>{err}</div>
        </Card>
      )}
      {!st && !err && <div className="muted" style={{ marginTop: 14 }}>Loading…</div>}
      {st && (
        <>
          <Card style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 320px' }}>
                <div style={{ fontWeight: 600 }}>{ship?.name ?? 'Ship Portal'}</div>
                <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{ship?.gives}</div>
                {!ship?.configured && <div style={{ fontSize: 13, marginTop: 6, color: 'var(--red, #b42318)' }}>The Ship Portal key is not set in backend/.env (SHIP_PORTAL_API_KEY).</div>}
              </div>
              <label style={{ fontSize: 13 }}>
                Sync{' '}
                <select aria-label="Days to sync" value={month} onChange={(e) => setMonth(e.target.value)} disabled={!!running || busy}>
                  <optgroup label="Days">
                    {DATE_PRESETS.filter(([v]) => v).map(([v, t]) => (
                      <option key={v} value={v}>{t}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Whole month">
                    {months.map((m) => (
                      <option key={m} value={m}>{monthLabel(m)}</option>
                    ))}
                  </optgroup>
                </select>
              </label>
              {preset === 'custom' && (
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input className="inp" type="date" aria-label="Sync from" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} style={{ width: 150 }} />
                  <span className="muted small">to</span>
                  <input className="inp" type="date" aria-label="Sync to" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} style={{ width: 150 }} />
                </span>
              )}
              {preset && preset !== 'custom' && <span className="muted small">{rangeLabel(pick)}</span>}
              <label style={{ fontSize: 13, display: 'flex', gap: 4, alignItems: 'center' }} title="Add bookings that are not saved yet; saved bookings are left exactly as they are">
                <input type="checkbox" checked={newOnly} disabled={!!running || busy} onChange={(e) => setNewOnly(e.target.checked)} /> New bookings only
              </label>
              <Button kind="primary" disabled={!ship?.can_sync || !!running || busy || viewer || !ready} onClick={() => void start()} title={viewer ? 'Read-only account' : !ready ? 'Pick a from and to date' : undefined}>
                {running ? 'Sync running…' : busy ? 'Starting…' : 'Sync now'}
              </Button>
            </div>
            {running && (
              <div className="muted" style={{ marginTop: 10, fontSize: 13 }}>
                Syncing {running.from} to {running.to}: {runProgress(running)}{running.total_records ? ` (${n(running.total_records)} orders)` : ''}. A day takes about a minute and a full month over an hour; you can leave this page.
              </div>
            )}
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 12, marginTop: 12 }}>
            {others.map((s) => (
              <Card key={s.key}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ fontWeight: 600 }}>{s.name}</div>
                  <Pill small tone="amber">Not connected</Pill>
                </div>
                <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>{s.note}</div>
              </Card>
            ))}
          </div>

          <h3 style={{ marginTop: 22 }}>Bookings saved from the Ship Portal</h3>
          {byMonth.length ? (
            <DataTable
              rows={byMonth}
              rowKey={(r) => r.month}
              columns={[
                { key: 'month', head: 'Order month', width: '120px', text: (r) => monthLabel(r.month) },
                { key: 'bookings', head: 'Bookings', width: '110px', align: 'right', bold: true, text: (r) => n(r.bookings) },
                { key: 'rto', head: 'RTO', width: '90px', align: 'right', text: (r) => n(r.rto) },
                { key: 'cod', head: 'COD', width: '90px', align: 'right', text: (r) => n(r.cod) },
                { key: 'couriers', head: 'By courier', width: 'minmax(260px,1fr)', text: (r) => r.couriers.join(' · ') },
              ]}
            />
          ) : (
            <EmptyState title="Data not available">No bookings synced yet. Pick the days or a month and press Sync now.</EmptyState>
          )}
          {testRows.length > 0 && (
            <div className="muted" style={{ fontSize: 13, marginTop: 8 }}>
              Test bookings still in the database: {testRows.map(([, v]) => n(v)).join(', ')}. They are kept apart and replaced when a real booking has the same AWB.
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 22, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>Sync history</h3>
            <DateRangeFilter value={hist} onChange={setHist} label="Started" />
          </div>
          <DataTable
            rows={st.runs.filter((r) => inDateRange(r.started ? fmtUtc(r.started) : '', hist))}
            rowKey={(r) => String(r.id)}
            columns={cols}
            empty={st.runs.length ? 'No syncs started in this date range' : 'No syncs yet'}
          />
        </>
      )}
    </main>
  );
}
