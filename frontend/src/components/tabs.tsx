/** Tabs: boxed segment tabs with counts, underline tabs, and a two-way toggle. */
import type { Tone } from '../lib/colors';

export interface SegTab {
  value: string;
  label: string;
  count?: number;
  tone?: Tone;
}

/** Status tabs with a coloured dot and count (Month Register, list screens). */
export function SegTabs({ tabs, value, onChange }: { tabs: SegTab[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="seg" role="tablist">
      {tabs.map((t) => (
        <button
          type="button"
          role="tab"
          aria-selected={t.value === value}
          key={t.value}
          className={t.value === value ? 'seg-tab on' : 'seg-tab'}
          onClick={() => onChange(t.value)}
        >
          <span className="seg-dot" style={{ background: `var(--${t.tone ?? 'grey'}-fg)` }} />
          {t.label}
          {t.count != null && <span className="seg-n">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Underline tabs; `inCard` uses the tighter in-card spacing (invoice and dispute pages). */
export function UnderlineTabs({ tabs, value, onChange, inCard }: {
  tabs: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  inCard?: boolean;
}) {
  return (
    <div className={inCard ? 'utabs in-card' : 'utabs'} role="tablist">
      {tabs.map((t) => (
        <button
          type="button"
          role="tab"
          aria-selected={t.value === value}
          key={t.value}
          className={t.value === value ? 'utab on' : 'utab'}
          onClick={() => onChange(t.value)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Two or more joined buttons, one on (List | Kanban, Single invoice | Bulk upload). */
export function Toggle({ options, value, onChange }: { options: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="toggle">
      {options.map(([v, t]) => (
        <button type="button" key={v} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>
          {t}
        </button>
      ))}
    </div>
  );
}
