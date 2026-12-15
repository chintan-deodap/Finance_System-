/** The date filter shown on every dated list: All dates, Today, Yesterday, Last 7 / 15 / 30 days, or a custom range. */
import { Select } from './form';
import { allDates, DATE_PRESETS, rangeLabel, type DatePreset, type DateRange } from './listFilter';

export function DateRangeFilter({ value, onChange, label = 'Date' }: { value: DateRange | undefined; onChange: (r: DateRange) => void; label?: string }) {
  const r = value ?? allDates();
  return (
    <div className="date-range" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <Select
        value={r.p}
        options={[
          ...DATE_PRESETS.map(([v, t]) => [v, v ? t : 'All dates (' + label.toLowerCase() + ')'] as const),
          ...(r.p === 'month' ? [['month', rangeLabel(r)] as const] : []),
        ]}
        onChange={(v) => onChange({ ...r, p: v as DatePreset })}
        ariaLabel={label + ' range'}
      />
      {r.p === 'custom' && (
        <>
          <input className="inp" type="date" aria-label={label + ' from'} value={r.from} max={r.to || undefined} onChange={(e) => onChange({ ...r, from: e.target.value })} style={{ width: 150 }} />
          <span className="muted small">to</span>
          <input className="inp" type="date" aria-label={label + ' to'} value={r.to} min={r.from || undefined} onChange={(e) => onChange({ ...r, to: e.target.value })} style={{ width: 150 }} />
        </>
      )}
      {r.p && r.p !== 'custom' && r.p !== 'month' && <span className="muted small">{rangeLabel(r)}</span>}
    </div>
  );
}
