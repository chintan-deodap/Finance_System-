/**
 * Real reconciliation results for one courier, from the latest real backend run (no synthetic bookings):
 * invoice lines, matched and unmatched bookings, weight and rate differences, provisional disputes, and the lines themselves.
 * Read only. No emails are sent from here.
 */
import { useCallback, useEffect, useState } from 'react';
import { api, type ReconCounts, type ReconLine, type ReconSummary } from '../../api/client';
import { DataTable, type Column } from '../../components/DataTable';
import { DateRangeFilter } from '../../components/DateRangeFilter';
import { rangeDays } from '../../components/listFilter';
import { usePeriodFilter } from '../../components/usePeriodFilter';
import { SegTabs } from '../../components/tabs';
import { Button, Card, Pill } from '../../components/ui';
import type { Tone } from '../../lib/colors';
import { inr } from '../../lib/money';
import { useLive } from '../../live/LiveProvider';
import { FRONT_TO_BACKEND, fmtUtc } from '../../live/liveModel';

const PAGE = 100;
const kg = (v: number | null) => (v == null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 3 }));
const n = (v: number | undefined) => (v ?? 0).toLocaleString('en-IN');
const TYPE: Record<string, [string, Tone]> = { weight: ['Weight', 'red'], rate: ['Rate', 'amber'], both: ['Weight + rate', 'red'], none: ['OK', 'green'] };

/** The view tabs with their counts from the run summary. */
export function reconTabs(c: ReconCounts | undefined) {
  const z = c ?? ({} as ReconCounts);
  return [
    { value: 'all', label: 'All lines', count: z.rows ?? 0 },
    { value: 'matched', label: 'Matched', count: z.matched ?? 0, tone: 'green' as Tone },
    { value: 'unmatched', label: 'No booking', count: z.unmatched ?? 0, tone: 'amber' as Tone },
    { value: 'weight', label: 'Weight', count: z.weight_disputes ?? 0, tone: 'red' as Tone },
    { value: 'rate', label: 'Rate', count: z.rate_disputes ?? 0, tone: 'amber' as Tone },
    { value: 'provisional', label: 'Provisional disputes', count: z.provisional_disputes ?? 0, tone: 'purple' as Tone },
  ];
}

export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

export function LiveRecon({ cr, name }: { cr: string; name: string }) {
  const live = useLive();
  const code = FRONT_TO_BACKEND[cr];
  const [sum, setSum] = useState<ReconSummary | null>(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState('all');
  const [q, setQ] = useState('');
  const [dr, setDr] = usePeriodFilter();
  const { from, to } = rangeDays(dr);
  const [rows, setRows] = useState<ReconLine[]>([]);
  const [total, setTotal] = useState(0);
  const { onApiError, ready } = live;

  useEffect(() => {
    if (!ready || !code) return;
    api.reconSummary({ courier: code }).then(setSum, (e) => setErr(onApiError(e)));
  }, [ready, code, onApiError]);

  const runId = sum?.run?.id;
  const load = useCallback(async (offset: number) => {
    if (!runId || !code) return;
    try {
      const r = await api.reconRows({ runId, courier: code, view, q, offset, limit: PAGE, dateFrom: from, dateTo: to });
      setRows((old) => (offset ? [...old, ...r.rows] : r.rows));
      setTotal(r.total);
    } catch (e) {
      setErr(onApiError(e));
    }
  }, [runId, code, view, q, from, to, onApiError]);
  useEffect(() => {
    const t = window.setTimeout(() => void load(0), q ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [load, q]);

  if (!code)
    return (
      <Card style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 600 }}>Data not available</div>
        <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>There is no {name} invoice in the backend yet (no extractor and no invoice file), so there is nothing to reconcile.</div>
      </Card>
    );
  if (!ready) return null;
  if (err) return <Card style={{ marginTop: 16 }}><div style={{ color: 'var(--red-fg)' }}>{err}</div></Card>;
  if (!sum) return <div className="muted" style={{ marginTop: 16 }}>Loading reconciliation…</div>;
  const c = sum.couriers[code];
  if (!sum.run || !c)
    return (
      <Card style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 600 }}>Data not available</div>
        <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>
          No real reconciliation includes {name} yet. Upload a {name} invoice above: it is checked against the real bookings from Data Sync.
        </div>
      </Card>
    );

  const cols: Column<ReconLine>[] = [
    { key: 'awb', head: 'AWB', width: '150px', mono: true, text: (r) => r.awb },
    { key: 'inv', head: 'Invoice', width: '120px', text: (r) => r.invoice_no ?? '' },
    { key: 'leg', head: 'Leg', width: '80px', text: (r) => r.leg },
    { key: 'booking', head: 'Booking', width: '100px', text: (r) => (r.matched ? 'Found' : 'Not found'),
      render: (r) => <Pill small tone={r.matched ? 'green' : 'amber'}>{r.matched ? 'Found' : 'Not found'}</Pill> },
    { key: 'booked', head: 'Booked kg', width: '95px', align: 'right', text: (r) => kg(r.booked_kg) },
    { key: 'billed_kg', head: 'Billed kg', width: '90px', align: 'right', text: (r) => kg(r.billed_kg) },
    { key: 'slabs', head: 'Slab exp. / billed', width: '130px', align: 'right', text: (r) => `${kg(r.expected_slab_kg)} / ${kg(r.billed_slab_kg)}` },
    { key: 'over_kg', head: 'Extra kg', width: '85px', align: 'right', text: (r) => (r.weight_over_kg ? kg(r.weight_over_kg) : '') },
    { key: 'billed', head: 'Billed', width: '105px', align: 'right', text: (r) => inr(r.billed) },
    { key: 'expected', head: 'Expected', width: '105px', align: 'right', text: (r) => inr(r.expected) },
    { key: 'over', head: 'Overbilled', width: '105px', align: 'right', bold: true, text: (r) => (r.overbilled > 0 && r.dispute_type !== 'none' ? inr(r.overbilled) : '') },
    { key: 'type', head: 'Result', width: '150px', text: (r) => (TYPE[r.dispute_type]?.[0] ?? r.dispute_type) + (r.provisional && r.dispute_type !== 'none' ? ' (provisional)' : ''),
      render: (r) => (
        <span style={{ display: 'inline-flex', gap: 4 }}>
          <Pill small tone={TYPE[r.dispute_type]?.[1] ?? 'grey'}>{TYPE[r.dispute_type]?.[0] ?? r.dispute_type}</Pill>
          {r.provisional && r.dispute_type !== 'none' && <Pill small tone="purple">Provisional</Pill>}
        </span>
      ) },
  ];

  const chips: [string, string, string?][] = [
    ['Invoice lines', n(c.rows), `${n(c.awbs)} AWBs`],
    ['Matched to a booking', n(c.matched), `${pct(c.matched, c.rows)}%`],
    ['No booking found', n(c.unmatched), `${pct(c.unmatched, c.rows)}%`],
    ['Billed heavier than booked', n(c.heavier_billed), `${kg(c.weight_over_kg)} kg extra in slabs`],
    ['Weight disputes', n(c.weight_disputes), ''],
    ['Rate disputes', n(c.rate_disputes), ''],
    ['Billed', inr(c.billed), `expected ${inr(c.expected)}`],
    ['Overbilled (disputes)', inr(c.disputed_amount), `${n(c.disputes)} disputes`],
    ['Provisional', inr(c.provisional_amount), `${n(c.provisional_disputes)} disputes on unverified rates`],
  ];
  return (
    <section style={{ marginTop: 16 }}>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 600 }}>Reconciliation against real bookings: run #{sum.run.id}</div>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              {sum.run.label || 'Reconciliation'} · invoice month {sum.run.period}{sum.run.created ? ` · run ${fmtUtc(sum.run.created)}` : ''}. Bookings from the Ship Portal; no test bookings.
            </div>
          </div>
          <Pill tone="purple">Rates provisional</Pill>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 10, marginTop: 12 }}>
          {chips.map(([label, value, sub]) => (
            <div key={label} style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--sf)' }}>
              <div className="muted" style={{ fontSize: 12 }}>{label}</div>
              <div style={{ fontWeight: 700, fontSize: 18, marginTop: 2 }}>{value}</div>
              {sub && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{sub}</div>}
            </div>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 10, lineHeight: 1.5 }}>
          Every dispute is provisional until the {name} rate card is checked against the signed contract. No dispute email is sent from this page.
          {c.no_booked_weight ? ` ${n(c.no_booked_weight)} lines have no usable booked weight (no booking, or a booking without weight): they cannot be weight disputes.` : ''}
        </div>
      </Card>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
        <SegTabs tabs={reconTabs(c)} value={view} onChange={(v) => setView(v)} />
        <input className="inp" placeholder="Search AWB or invoice no" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search AWB or invoice no" style={{ maxWidth: 240 }} />
        <DateRangeFilter value={dr} onChange={setDr} label="Shipped" />
      </div>
      {dr.p && (
        <div className="muted small" style={{ marginTop: 6 }}>
          The table shows lines whose booking was shipped in this range (Ship Portal date); lines with no booking are left out. The counts above are for the whole invoice.
        </div>
      )}
      <DataTable rows={rows} rowKey={(r) => String(r.id)} columns={cols} empty="No lines in this view" />
      <div className="muted" style={{ fontSize: 13, marginTop: 8, display: 'flex', gap: 10, alignItems: 'center' }}>
        Showing {n(rows.length)} of {n(total)}
        {rows.length < total && <Button size="sm" onClick={() => void load(rows.length)}>Show {Math.min(PAGE, total - rows.length)} more</Button>}
      </div>
    </section>
  );
}
