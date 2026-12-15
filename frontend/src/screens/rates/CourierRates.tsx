/**
 * Courier Rates: dark header, six tabs (Calculator, Compare, COD & terms, Rate config, PIN lists,
 * Cheapest map). Prices come from the contracted rate cards in src/data/rateData.ts, which are
 * provisional until confirmed against the signed contracts.
 */
import { useState } from 'react';
import { Select } from '../../components/form';
import { NOW } from '../../lib/calendar';
import { pill } from '../../lib/colors';
import { useUi } from '../../store/ui';
import {
  ASSUMPTIONS, COMPARE_ZONES, newRateCalc, OVERRIDE_OPTS, PINS, RATE_TABS, ratesView, submitZone, ZL, ZONE_CARDS,
  type RateCalc, type RateTab,
} from './ratesModel';
import type { Zone } from '../../lib/rates';

type Row = ReturnType<typeof ratesView>['cRows'][number];

function PriceTable({ rows }: { rows: Row[] }) {
  const g = pill('green');
  const gr = pill('grey');
  return (
    <div style={{ minWidth: 820, fontSize: 13 }} role="table">
      <div className="rate-grid head" role="row">
        <div>Courier service</div><div>Pricing</div><div className="r">Freight</div><div className="r">Fuel</div><div className="r">COD</div><div className="r">GST</div><div className="r">Total</div><div className="r">vs cheapest</div>
      </div>
      {rows.map((r) => (
        <div key={r.id} className="rate-grid" role="row" style={{ background: r.best ? 'var(--green-bg)' : 'transparent' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <span className="svc-badge" style={{ background: r.badge }}>{r.init}</span>
            <span className="ell" style={{ fontWeight: 500 }}>{r.name}</span>
          </div>
          <div className="muted">{r.model}</div>
          <div className="r">{r.freight}</div><div className="r">{r.fuel}</div><div className="r">{r.cod}</div><div className="r">{r.gst}</div>
          <div className="r" style={{ fontWeight: 700 }}>{r.total}</div>
          <div className="r"><span className="pill" style={{ background: r.best ? g.bg : gr.bg, color: r.best ? g.fg : gr.fg }}>{r.delta}</span></div>
        </div>
      ))}
    </div>
  );
}

export function CourierRates() {
  const { toast } = useUi();
  const [rc, setRc] = useState<RateCalc>(newRateCalc);
  const up = (x: Partial<RateCalc>) => setRc((c) => ({ ...c, ...x }));
  const v = ratesView(rc);
  const tab = rc.tab;

  return (
    <main className="rates-page">
      <div className="rates-head">
        <div style={{ fontSize: 11, letterSpacing: '.14em', color: '#8ea0c4', fontWeight: 600 }}>DABSTER / DEODAP · CONTRACTED RATES</div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginTop: 5 }}>
          <div>
            <h1 style={{ fontSize: 21, fontWeight: 600, margin: 0 }}>Courier rate comparison</h1>
            <div style={{ fontSize: 12.5, color: '#aab6d0', marginTop: 3 }}>◉ Origin Rajkot 360003 · zones mapped from this dispatch PIN</div>
          </div>
          <div className="no-print" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="rh-btn light" onClick={() => toast('Config is stored in this browser only · Excel export is a stub in the demo')}>⬇ Download configured Excel</button>
            <button type="button" className="rh-btn" onClick={() => toast('Original contracted Excel — stub in the demo')}>Original contracted Excel</button>
            <button type="button" className="rh-btn" onClick={() => up({ tab: 'Calculator' })}>ⓘ Assumptions</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 3, marginTop: 14, flexWrap: 'wrap' }} role="tablist">
          {RATE_TABS.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={t === tab} className={t === tab ? 'rh-tab on' : 'rh-tab'} onClick={() => up({ tab: t as RateTab })}>{t}</button>
          ))}
        </div>
      </div>

      <div style={{ padding: '16px 24px' }}>
        {tab === 'Calculator' && (
          <>
            <div className="card pad">
              <div style={{ fontWeight: 600, fontSize: 15 }}>Shipment calculator</div>
              <div style={{ color: 'var(--amber-fg)', fontSize: 12.5, marginTop: 4 }}>
                Enter destination pincode, weight and COD, then click Submit. Zone is mapped from origin Rajkot 360003. Couriers you imported a PIN list for are only priced when that PIN is serviceable.
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12, marginTop: 12 }}>
                <div>
                  <div className="field-label">Origin (locked)</div>
                  <div className="inp" style={{ background: 'var(--sf2)', borderColor: 'var(--bd2)', color: 'var(--mut)' }}>◉ Rajkot 360003</div>
                </div>
                <label><div className="field-label">Destination pincode</div><input className="inp" value={rc.dest} onChange={(e) => up({ dest: e.target.value })} placeholder="e.g. 380001" inputMode="numeric" /></label>
                <label><div className="field-label">Chargeable weight (kg)</div><input className="inp" value={rc.wt} onChange={(e) => up({ wt: e.target.value })} inputMode="decimal" /></label>
                <label><div className="field-label">COD collect amount (₹) — 0 if prepaid</div><input className="inp" value={rc.cod} onChange={(e) => up({ cod: e.target.value })} inputMode="decimal" /></label>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                {PINS.map(([n, p]) => (
                  <button key={p} type="button" className="pin-chip" onClick={() => up({ dest: p })}>{n} {p}</button>
                ))}
              </div>
              <div className="zone-bar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, letterSpacing: '.08em', color: 'var(--mut)', fontWeight: 600 }}>MAPPED ZONE</span>
                  <span className="pill" style={{ fontSize: 12.5, padding: '2px 10px', background: 'var(--green-bg)', color: 'var(--green-fg)' }}>{v.zoneLabel}</span>
                  <span className="muted">{v.zoneHint}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }} className="muted">
                  Zone override (if the map is wrong)
                  <Select value={v.overrideValue} options={OVERRIDE_OPTS} onChange={(z) => up({ override: z as Zone })} ariaLabel="Zone override" />
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
                <button type="button" className="rh-submit"
                  onClick={() => {
                    const z = submitZone(rc);
                    if (!z) return toast('Enter a 6-digit destination pincode');
                    up({ result: { zone: z, wt: rc.wt || '1', cod: rc.cod || '0' } });
                    toast('Priced for ' + ZL[z] + ' zone');
                  }}>Submit — show courier charges</button>
                <span className="muted" style={{ fontSize: 12.5 }}>Origin Rajkot 360003. Results stay until you submit again.</span>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 10, marginTop: 12 }}>
              {ZONE_CARDS.map(([n, sub, desc, z]) => (
                <div key={z} className="zone-card" style={{ background: v.curZone === z ? 'var(--accbg)' : 'var(--sf)', borderLeft: '3px solid ' + (v.curZone === z ? 'var(--acc)' : 'transparent') }}>
                  <div style={{ fontWeight: 700 }}>{n}</div>
                  <div className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{sub}</div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 5, lineHeight: 1.5 }}>{desc}</div>
                </div>
              ))}
            </div>

            {rc.result && v.resRows.length > 0 && (
              <>
                <div style={{ marginTop: 14, fontWeight: 600 }}>Courier charges · {v.resZone} · {v.resMeta}</div>
                <div className="card" style={{ marginTop: 8, overflow: 'auto' }}><PriceTable rows={v.resRows} /></div>
              </>
            )}
            {!rc.result && <div className="placeholder" style={{ marginTop: 14, textAlign: 'center', padding: 22 }}>Enter destination pincode and COD above, then click Submit.</div>}

            <button type="button" className="chk-row" style={{ marginTop: 12, color: 'var(--mut)' }} aria-pressed={rc.showExtra} onClick={() => up({ showExtra: !rc.showExtra })}>
              <span style={{ fontSize: 15 }}>{rc.showExtra ? '☑' : '☐'}</span>Show DTDC 7X &amp; Trackon Prime
            </button>

            <div className="card pad" style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 600 }}>Assumptions on the original cards</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>These still apply to the contracted baseline. Rate config lets you override slabs, COD, increment and extra charges without changing these notes.</div>
              <ol className="assump">
                {ASSUMPTIONS.map((t, i) => (
                  <li key={i}><span className="assump-n">{i + 1}</span><span style={{ lineHeight: 1.5 }}>{t}</span></li>
                ))}
              </ol>
              <div className="muted small" style={{ marginTop: 10 }}>Rates as of {NOW.split(',')[0]} are provisional until checked against the signed contracts. Nothing on this page is saved.</div>
            </div>
          </>
        )}

        {tab === 'Compare' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontWeight: 600 }}>Compare · zone {v.cZl}</div>
              <div className="muted" style={{ fontSize: 13 }}>Cheapest {v.cCheapest} · <span style={{ color: 'var(--acc)' }}>{v.cCheapestT}</span></div>
            </div>
            <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 10, alignItems: 'flex-end', padding: 14 }}>
              <div style={{ flex: '1 1 170px', minWidth: 150 }}><div className="field-label">Zone</div><Select value={rc.czone} width="100%" ariaLabel="Zone" options={COMPARE_ZONES} onChange={(z) => up({ czone: z as Zone })} /></div>
              <label style={{ flex: '0 1 130px' }}><div className="field-label">Weight (kg)</div><input className="inp right" value={rc.cwt} onChange={(e) => up({ cwt: e.target.value })} inputMode="decimal" /></label>
              <label style={{ flex: '0 1 150px' }}><div className="field-label">Order value (₹)</div><input className="inp right" value={rc.cov} onChange={(e) => up({ cov: e.target.value })} inputMode="decimal" /></label>
              <div style={{ flex: '0 1 150px' }}><div className="field-label">Payment</div><Select value={rc.cmode} width="100%" ariaLabel="Payment" options={['Prepaid', 'COD']} onChange={(m) => up({ cmode: m as 'Prepaid' | 'COD' })} /></div>
            </div>
            <div className="card" style={{ marginTop: 12, overflow: 'auto' }}>
              <PriceTable rows={v.cRows} />
              {!v.cRows.length && <div className="muted" style={{ padding: 40, textAlign: 'center' }}>No service prices this weight/zone.</div>}
            </div>
          </>
        )}

        {tab === 'COD & terms' && (
          <div className="card" style={{ overflow: 'auto' }}>
            <div style={{ minWidth: 640, fontSize: 13 }} role="table">
              <div className="cod-grid head" role="row"><div>Courier service</div><div>COD fee</div><div className="r">Fuel</div><div className="r">GST</div><div>RTO</div></div>
              {v.codRows.map((r) => (
                <div key={r.id} className="cod-grid" role="row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}><span className="svc-badge sm" style={{ background: r.badge }}>{r.init}</span>{r.name}</div>
                  <div>{r.cod}</div><div className="r">{r.fuel}</div><div className="r">{r.gst}</div><div className="muted">{r.rto}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'Rate config' && (
          <>
            <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>Read-only in the demo — in the full app you can override slabs, COD, increments and extras per courier.</div>
            <div className="card" style={{ overflow: 'auto' }}>
              <div style={{ minWidth: 620, fontSize: 13 }} role="table">
                <div className="cfg-grid head" role="row"><div>Courier service</div><div>Pricing model</div><div className="r">GST</div><div className="r">Fuel</div><div>COD</div></div>
                {v.cfgRows.map((r) => (
                  <div key={r.id} className="cfg-grid" role="row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}><span className="svc-badge sm" style={{ background: r.badge }}>{r.init}</span>{r.name}</div>
                    <div className="muted">{r.model}</div><div className="r">{r.gst}</div><div className="r">{r.fuel}</div><div className="muted">{r.cod}</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {tab === 'PIN lists' && (
          <>
            <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>How a destination pincode maps to a zone from origin Rajkot 360003.</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {ZONE_CARDS.map(([n, sub, desc]) => (
                <div key={n} className="zone-card">
                  <div style={{ fontWeight: 600 }}>{n} · <span className="muted" style={{ fontWeight: 400 }}>{sub}</span></div>
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 4, lineHeight: 1.5 }}>{desc}</div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'Cheapest map' && (
          <>
            <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>Cheapest courier per zone at 0.5 kg, prepaid.</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 10 }}>
              {v.mapRows.map((m) => (
                <div key={m.zone} className="zone-card" style={{ padding: 14 }}>
                  <div className="muted small">{m.zone}</div>
                  <div style={{ fontWeight: 600, marginTop: 4 }}>{m.courier}</div>
                  <div style={{ color: 'var(--acc)', fontWeight: 600 }}>{m.total}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
