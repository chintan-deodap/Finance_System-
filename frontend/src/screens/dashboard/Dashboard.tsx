/**
 * Dashboard: filter bar + chips, Invoices (hero) and Weight disputes tiles, Dispute funnel,
 * Monthly invoice chart (Jan–Nov on the demo seed, the 12 months up to the selected month on real data), disputed vs CN chart, Needs attention, Courier-wise position.
 * Charts are hand-written divs and SVG, as in the prototype. Each has a title tooltip per bar and a
 * screen-reader table, because the light "Amount" bar is low-contrast on white.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Select } from '../../components/form';
import { Card, CourierChip, Pill } from '../../components/ui';
import { NOW } from '../../lib/calendar';
import { pill } from '../../lib/colors';
import { disputePath, paymentPath } from '../../lib/paths';
import { useData } from '../../store/data';
import { useUi } from '../../store/ui';
import { dashMonths, dashView, type Attn } from './dashModel';

const STS = ['New', 'Dispute Raised', 'Dispute Final', 'CN Received'];
const IST = ['New', 'Payment Requested', 'Part paid', 'Payment Done'];

export function Dashboard() {
  const { data } = useData();
  const { state, setDash, setMonth } = useUi();
  const nav = useNavigate();
  const f = state.dash;
  const v = useMemo(() => dashView(data, f), [data, f]);
  const C = data.couriers;
  const open = (a: Attn) => {
    const t = a.to;
    if (t.kind === 'register') {
      setMonth(data.demo ? 'Nov 2026' : f.m);
      nav('/register');
    } else if (t.kind === 'dispute') nav(disputePath({ id: t.id, mod: t.mod }));
    else if (t.kind === 'payReq') nav('/payment-requests');
    else nav(paymentPath(t.id));
  };

  return (
    <main className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
        <h1 className="page-title">Dashboard</h1>
        <div className="muted" style={{ fontSize: 13 }}>As of {NOW} IST</div>
      </div>
      <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14, alignItems: 'center', fontSize: 13 }}>
        <Select value={v.fy} options={[v.fy]} onChange={() => undefined} ariaLabel="Financial year" />
        <Select value={f.m} options={dashMonths(data, f.m)} onChange={(m) => setDash({ m })} ariaLabel="Month" />
        <Select value={f.cr} options={[['', 'All couriers'] as const, ...Object.keys(C).filter((k) => !C[k].v).map((k) => [k, C[k].n] as const)]} onChange={(cr) => setDash({ cr })} ariaLabel="Courier" />
        <Select value={f.co} options={[['', 'All companies'] as const, ...data.companies.map((c) => c.code)]} onChange={(co) => setDash({ co })} ariaLabel="Company" />
        <Select value={f.ist} options={[['', 'All invoice statuses'] as const, ...IST]} onChange={(ist) => setDash({ ist })} ariaLabel="Invoice status" />
        <Select value={f.dst} options={[['', 'All dispute statuses'] as const, ...STS]} onChange={(dst) => setDash({ dst })} ariaLabel="Dispute status" />
        <input className="inp" style={{ width: 130, padding: '6px 8px' }} value={f.ino} onChange={(e) => setDash({ ino: e.target.value })} placeholder="Invoice no" aria-label="Invoice no" />
        <input className="inp" style={{ width: 110, padding: '6px 8px' }} value={f.cno} onChange={(e) => setDash({ cno: e.target.value })} placeholder="CN no" aria-label="CN no" />
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {v.chips.map((c) => (
          <span key={c.t} className="dchip">
            {c.t}
            {c.k && <button type="button" aria-label={'Clear ' + c.t} onClick={() => setDash({ [c.k!]: '' })}>×</button>}
          </span>
        ))}
      </div>

      <div className="dash-row" style={{ marginTop: 18 }}>
        <Card hero pad={18} radius={20} style={{ flex: '1 1 300px', minWidth: 0 }}>
          <TileHead title="Invoices" tag={f.m} />
          <div className="tiles">
            {v.tilesInv.map((t) => <Tile key={t.l} l={t.l} v={t.v} accent={t.accent} />)}
          </div>
        </Card>
        <Card pad={18} radius={20} style={{ flex: '1 1 300px', minWidth: 0 }}>
          <TileHead title="Weight disputes" tag={f.m} />
          <div className="tiles">
            {v.tilesWd.map((t) => <Tile key={t.l} l={t.l} v={t.v} sub={t.sub} accent={t.accent} />)}
          </div>
        </Card>
        <Card pad={18} radius={20} style={{ flex: '1 1 300px', minWidth: 0 }}>
          <div className="card-row"><span className="dash-h">Dispute funnel</span><span className="muted" style={{ fontSize: 12.5 }}>All months</span></div>
          {v.funnel.map((s) => (
            <div key={s.t} style={{ marginTop: 16 }}>
              <div className="card-row"><Pill tone={s.tone}>{s.t}</Pill><span style={{ fontSize: 13 }}><b>{s.n}</b> · {s.amt}</span></div>
              <div className="funnel-track" role="img" aria-label={`${s.t}: ${s.n} disputes, ${s.amt}`}>
                <div style={{ height: 10, borderRadius: 99, background: pill(s.tone).fg, width: s.w, minWidth: 4 }} />
              </div>
            </div>
          ))}
        </Card>
      </div>

      <div className="dash-row" style={{ marginTop: 14 }}>
        <Card pad={18} radius={20} style={{ flex: '1 1 380px', minWidth: 0 }}>
          <div className="card-row"><span className="dash-h">Invoice amount, paid and pending</span><span className="muted" style={{ fontSize: 12.5 }}>{v.range}</span></div>
          <div className="legend">
            <span><i style={{ background: 'var(--ch1)' }} />Amount</span>
            <span><i style={{ background: 'var(--ch2)' }} />Paid</span>
            <span><i style={{ background: 'var(--ch3)' }} />Pending</span>
          </div>
          <div className="bars" aria-hidden="true">
            {v.mChart.map((m) => (
              <div key={m.m} className="bar-col">
                <div className="bar-plot" style={{ gap: 2 }}>
                  <div title={m.t1} className="bar" style={{ width: '30%', maxWidth: 12, background: 'var(--ch1)', height: m.h1 }} />
                  <div title={m.t2} className="bar" style={{ width: '30%', maxWidth: 12, background: 'var(--ch2)', height: m.h2 }} />
                  <div title={m.t3} className="bar" style={{ width: '30%', maxWidth: 12, background: 'var(--ch3)', height: m.h3 }} />
                </div>
                <div className="bar-m">{m.m}</div>
                <div className="bar-v">{m.v}</div>
              </div>
            ))}
          </div>
          <table className="sr-only">
            <caption>Invoice amount, paid and pending by month, {v.range}</caption>
            <thead><tr><th>Month</th><th>Amount</th><th>Paid</th><th>Pending</th></tr></thead>
            <tbody>{v.mChart.map((m) => <tr key={m.m}><td>{m.m}</td><td>{m.t1}</td><td>{m.t2}</td><td>{m.t3}</td></tr>)}</tbody>
          </table>
        </Card>
        <Card pad={18} radius={20} style={{ flex: '1 1 380px', minWidth: 0 }}>
          <div className="card-row"><span className="dash-h">Disputed ₹ and CN received ₹</span><span className="muted" style={{ fontSize: 12.5 }}>By dispute month</span></div>
          <div className="legend">
            <span><i style={{ background: 'var(--ch1)' }} />Disputed</span>
            <span><i style={{ background: 'var(--ch2)', width: 14, height: 2, verticalAlign: 'middle' }} />CN received</span>
          </div>
          <div style={{ position: 'relative' }} aria-hidden="true">
            <div className="bars">
              {v.wChart.map((m) => (
                <div key={m.m} className="bar-col">
                  <div className="bar-plot"><div title={m.t1} className="bar" style={{ width: '60%', maxWidth: 22, background: 'var(--ch1)', height: m.h1 }} /></div>
                  <div className="bar-m">{m.m}</div>
                  <div className="bar-v">{m.v}</div>
                </div>
              ))}
            </div>
            <div style={{ position: 'absolute', left: 0, right: 0, top: 14, height: 160, pointerEvents: 'none' }}>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ width: '100%', height: '100%', display: 'block' }}>
                <polyline points={v.cnPoints} fill="none" stroke="var(--ch2)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
              </svg>
            </div>
          </div>
          <table className="sr-only">
            <caption>Disputed and CN received by dispute month</caption>
            <thead><tr><th>Month</th><th>Disputed and CN</th></tr></thead>
            <tbody>{v.wChart.map((m) => <tr key={m.m}><td>{m.m}</td><td>{m.t1}</td></tr>)}</tbody>
          </table>
        </Card>
      </div>

      <div className="dash-row" style={{ marginTop: 14, alignItems: 'flex-start' }}>
        <Card pad={18} radius={20} style={{ flex: '1 1 300px', minWidth: 0 }}>
          <div className="card-row"><span className="dash-h">Needs attention</span></div>
          <div style={{ maxHeight: 340, overflow: 'auto', marginTop: 6 }}>
            {v.attn.map((a, k) => (
              <button key={k} type="button" className="attn" onClick={() => open(a)}>
                <span className="card-row">
                  <Pill tone={a.tone} small style={{ whiteSpace: 'nowrap' }}>{a.tag}</Pill>
                  <span style={{ color: 'var(--acc)', fontWeight: 600 }}>Open</span>
                </span>
                <span>{a.t}</span>
              </button>
            ))}
            {!v.attn.length && <div className="muted" style={{ padding: '14px 0', fontSize: 13 }}>Nothing needs attention.</div>}
          </div>
        </Card>
        <Card pad={0} radius={20} style={{ flex: '2.4 1 520px', minWidth: 0, overflow: 'auto' }}>
          <div className="card-row" style={{ padding: '16px 18px 12px' }}>
            <span className="dash-h">Courier-wise position</span>
            <span className="muted" style={{ fontSize: 12.5 }}>{f.m} · invoices and disputes side by side</span>
          </div>
          <div style={{ minWidth: 1080, fontSize: 13 }} role="table" aria-label="Courier-wise position">
            <div className="crpos head" role="row">
              <div>Courier</div><div className="r">Invoices</div><div className="r">Amount</div><div className="r">Paid</div><div className="r">Pending</div>
              <div className="r sep">Disputes</div><div className="r">Disputed ₹</div><div className="r">Accepted ₹</div><div className="r">CN ₹</div><div className="r">Pending ₹</div><div className="r">% of invoice</div>
            </div>
            {v.crRows.map((r) => (
              <div key={r.code} className="crpos" role="row">
                <div style={{ minWidth: 0 }}><CourierChip cr={r.code} /></div>
                <div className="r">{r.n}</div><div className="r">{r.amt}</div><div className="r">{r.paid}</div><div className="r" style={{ fontWeight: 600 }}>{r.pend}</div>
                <div className="r sep">{r.wn}</div><div className="r">{r.dis}</div><div className="r">{r.acc}</div><div className="r">{r.cn}</div><div className="r" style={{ fontWeight: 600 }}>{r.wpend}</div><div className="r">{r.pct}</div>
              </div>
            ))}
            {!v.crRows.length && <div className="muted" style={{ padding: '22px 18px' }}>No invoices or disputes match these filters.</div>}
          </div>
        </Card>
      </div>
    </main>
  );
}

const TileHead = ({ title, tag }: { title: string; tag: string }) => (
  <div className="card-row">
    <span className="dash-h">{title}</span>
    <span className="pill" style={{ background: 'var(--accbg)', color: 'var(--ink)', padding: '2px 9px' }}>{tag}</span>
  </div>
);

const Tile = ({ l, v, sub, accent }: { l: string; v: string | number; sub?: string; accent: boolean }) => (
  <div className="tile" style={{ background: accent ? 'var(--accbg)' : 'var(--sf2)' }}>
    <div className="muted small">{l}</div>
    <div className="tile-v" style={{ color: accent ? 'var(--acc)' : 'var(--ink)' }}>{v}</div>
    {sub != null && <div className="muted" style={{ fontSize: 11.5 }}>{sub}</div>}
  </div>
);
