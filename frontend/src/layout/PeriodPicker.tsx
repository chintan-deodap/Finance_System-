/**
 * The top bar's period: ◀ [period ▾] ▶. Pick All dates, Today, Yesterday, Last 7 / 15 / 30 days, a month or a custom range.
 * Every dated list in the app follows it; the monthly pages (Dashboard, Month Register, Reports, courier uploads)
 * use the month picked, or the month the range ends in. ◀ ▶ step a whole month.
 */
import { useCallback, useRef, useState } from 'react';
import { allDates, DATE_PRESETS, monthRange, rangeLabel, type DateRange } from '../components/listFilter';
import { MS } from '../lib/calendar';
import { useUi } from '../store/ui';
import { useOutsideClose } from './useOutsideClose';

export function PeriodPicker() {
  const { state, setRange } = useUi();
  const r = state.range;
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState({ from: r.p === 'custom' ? r.from : '', to: r.p === 'custom' ? r.to : '' });
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useOutsideClose(ref, open, close);

  const mi = MS.indexOf(state.month);
  const pick = (x: DateRange) => {
    setRange(x);
    setOpen(false);
  };
  const step = (d: number) => setRange(monthRange(MS[mi + d]));
  const label = r.p ? rangeLabel(r) : state.month;
  const opt = (on: boolean) => 'menu-item' + (on ? ' on' : '');

  return (
    <div className="tb-month rel" ref={ref}>
      <button disabled={mi <= 0} onClick={() => step(-1)} aria-label="Previous month">◀</button>
      <button className="tb-period" onClick={() => setOpen(!open)} aria-label="Choose period" aria-expanded={open} title={r.p ? 'Monthly pages use ' + state.month : 'All dates in lists · monthly pages use ' + state.month}>
        {label} <span className="car">▾</span>
      </button>
      <button disabled={mi >= MS.length - 1} onClick={() => step(1)} aria-label="Next month">▶</button>
      {open && (
        <div className="menu period-menu" role="menu">
          {DATE_PRESETS.filter(([v]) => v !== 'custom').map(([v, t]) => (
            <div key={v || 'all'} role="menuitem" className={opt(r.p === v)} onClick={() => pick(v ? { p: v, from: '', to: '' } : allDates())}>
              {t}
              {!v && <span className="small muted"> · monthly pages: {state.month}</span>}
            </div>
          ))}
          <div role="menuitem" className={opt(r.p === 'month')} onClick={() => pick(monthRange(state.month))}>
            Month: {state.month} <span className="small muted">(◀ ▶ to change)</span>
          </div>
          <div className={'period-custom' + (r.p === 'custom' ? ' on' : '')}>
            <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Custom range</div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input className="inp" type="date" aria-label="Period from" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
              <span className="small muted">to</span>
              <input className="inp" type="date" aria-label="Period to" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </div>
            <button className="btn" style={{ marginTop: 8 }} disabled={!custom.from || !custom.to} onClick={() => pick({ p: 'custom', from: custom.from, to: custom.to })}>
              Apply
            </button>
          </div>
          <div className="small muted period-note">
            Lists follow this period. Monthly pages (Dashboard, Month Register, Reports, courier uploads) use <b>{state.month}</b>
            {r.p && r.p !== 'month' ? ', the month this period ends in' : ''}.
          </div>
        </div>
      )}
    </div>
  );
}
