/**
 * One reusable list screen (the prototype's vGen): header with actions, optional status tabs,
 * search + dropdown filters, optional inline add form, and the DataTable.
 */
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useExport } from '../hooks/useExport';
import { DataTable, type Column } from './DataTable';
import { DateRangeFilter } from './DateRangeFilter';
import { usePeriodFilter } from './usePeriodFilter';
import { Select, type SelectOption } from './form';
import { emptyFilters, exportTable, filterRows, tabCounts, type FilterState, type ListFilter, type ListTabs } from './listFilter';
import { SegTabs } from './tabs';
import { Button, Card, kindForLabel, PageHeader, type ButtonKind } from './ui';

export interface ListAction {
  label: string;
  onClick: () => void;
  kind?: ButtonKind;
}

export interface FormFieldDef {
  key: string;
  label: string;
  placeholder?: string;
  /** Present = a dropdown; the first option is the default. */
  options?: readonly SelectOption[];
  flex: string;
  /** Input type for text fields (password fields are never pre-filled or kept). Default text. */
  type?: 'text' | 'email' | 'password';
}

export interface InlineFormDef {
  title: string;
  submitLabel: string;
  fields: FormFieldDef[];
  /** Return an error message to keep the form open, or nothing on success. May be async (backend calls). */
  onSubmit: (values: Record<string, string>) => string | void | Promise<string | void>;
}

export interface ListScreenProps<T> {
  title: string;
  sub?: ReactNode;
  columns: Column<T>[];
  rows: T[];
  rowKey: (r: T) => string;
  onRowClick?: (r: T) => void;
  expanded?: (r: T) => ReactNode | null;
  rowStyle?: (r: T) => CSSProperties | undefined;
  /** Adds Export Excel + Export PDF under this name. Excel holds the rows the filters show, as the prototype's genCsv does. */
  exportName?: string;
  actions?: ListAction[];
  searchPlaceholder?: string;
  filters?: ListFilter<T>[];
  tabs?: ListTabs<T>;
  /** The row's date as shown ("10 Dec 2026", "10 Dec 2026, 10:30 AM" or ISO). Present = the date filter (Today, Yesterday, Last 7/15/30 days, Custom range). */
  date?: (r: T) => string | null | undefined;
  /** What that date is, for the filter's label. Default "Date". */
  dateLabel?: string;
  form?: InlineFormDef;
  /** Shown when there is no data at all. */
  emptyText?: string;
  initial?: Partial<FilterState>;
  minWidth?: number | string;
}

const optValue = (o: SelectOption) => (typeof o === 'string' ? o : o[0]);

function InlineForm({ def }: { def: InlineFormDef }) {
  const blank = () => Object.fromEntries(def.fields.map((f) => [f.key, f.options ? optValue(f.options[0]) : '']));
  const [vals, setVals] = useState<Record<string, string>>(blank);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Card pad={14} style={{ marginTop: 12 }}>
      <div style={{ fontWeight: 600 }}>{def.title}</div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 10 }}>
        {def.fields.map((f) => (
          <div key={f.key} style={{ flex: f.flex, minWidth: 150 }}>
            <div className="field-label">{f.label}</div>
            {f.options ? (
              <Select value={vals[f.key]} options={f.options} onChange={(v) => (setVals({ ...vals, [f.key]: v }), setErr(''))} width="100%" />
            ) : (
              <input
                className="inp"
                type={f.type ?? 'text'}
                autoComplete={f.type === 'password' ? 'new-password' : 'off'}
                aria-label={f.label}
                value={vals[f.key]}
                placeholder={f.placeholder}
                onChange={(e) => (setVals({ ...vals, [f.key]: e.target.value }), setErr(''))}
              />
            )}
          </div>
        ))}
        <Button
          kind="primary"
          size="lg"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const e = await def.onSubmit(vals);
              if (e) setErr(e);
              else {
                setVals(blank());
                setErr('');
              }
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Saving…' : def.submitLabel}
        </Button>
      </div>
      <div className="field-error" style={{ marginTop: 6 }}>
        {err}
      </div>
    </Card>
  );
}

export function ListScreen<T>(p: ListScreenProps<T>) {
  const [s, setS] = useState<FilterState>({ ...emptyFilters(), ...p.initial });
  const ex = useExport();
  const filters = p.filters ?? [];
  const [dr, setDr] = usePeriodFilter();
  const rows = useMemo(() => filterRows(p.rows, p.columns, { ...s, dr }, filters, p.tabs, p.date), [p.rows, p.columns, s, dr, filters, p.tabs, p.date]);
  const counts = useMemo(() => (p.tabs ? tabCounts(p.rows, p.tabs) : {}), [p.rows, p.tabs]);

  const actions: ListAction[] = [
    ...(p.exportName
      ? [
          { label: 'Export Excel', onClick: () => { const t = exportTable(rows, p.columns); ex.excel(p.exportName!, t.heads, t.rows); } },
          { label: 'Export PDF', onClick: () => ex.pdf(p.exportName!) },
        ]
      : []),
    ...(p.actions ?? []),
  ];

  return (
    <main className="page">
      <PageHeader
        title={p.title}
        sub={p.sub}
        actions={
          actions.length ? (
            <>
              {actions.map((a) => (
                <Button key={a.label} kind={a.kind ?? kindForLabel(a.label)} onClick={a.onClick}>
                  {a.label}
                </Button>
              ))}
            </>
          ) : undefined
        }
      />
      {p.tabs && (
        <div style={{ marginTop: 14 }}>
          <SegTabs
            value={s.tab}
            onChange={(tab) => setS({ ...s, tab })}
            tabs={[''].concat(p.tabs.options).map((o) => ({ value: o, label: o || 'All', count: counts[o], tone: o ? p.tabs!.tones?.[o] : undefined }))}
          />
        </div>
      )}
      <div className="filters no-print">
        <input
          className="search"
          value={s.q}
          placeholder={p.searchPlaceholder ?? 'Search'}
          aria-label="Search this list"
          onChange={(e) => setS({ ...s, q: e.target.value })}
        />
        {filters.map((f) => (
          <Select
            key={f.key}
            value={s.f[f.key] ?? ''}
            options={[['', f.allLabel] as const, ...f.options]}
            onChange={(v) => setS({ ...s, f: { ...s.f, [f.key]: v } })}
            ariaLabel={f.allLabel}
          />
        ))}
        {p.date && <DateRangeFilter value={dr} label={p.dateLabel} onChange={setDr} />}
      </div>
      {p.form && <InlineForm key={p.form.title} def={p.form} />}
      <DataTable
        columns={p.columns}
        rows={rows}
        rowKey={p.rowKey}
        onRowClick={p.onRowClick}
        expanded={p.expanded}
        rowStyle={p.rowStyle}
        minWidth={p.minWidth}
        empty={p.rows.length ? 'Nothing matches these filters' : (p.emptyText ?? 'Nothing here yet')}
      />
    </main>
  );
}
