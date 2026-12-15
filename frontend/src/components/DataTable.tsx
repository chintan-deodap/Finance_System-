import { Fragment, type CSSProperties, type ReactNode } from 'react';

/** One table column. `text` feeds display (when no `render`), search and Excel export. */
export interface Column<T> {
  key: string;
  head: string;
  /** CSS grid track, e.g. "170px" or "minmax(200px,1fr)". */
  width: string;
  align?: 'right';
  text: (r: T) => string | number;
  render?: (r: T) => ReactNode;
  mono?: boolean;
  bold?: boolean;
  /** Leave out of Excel export (button columns). Default: exported. */
  noExport?: boolean;
  /** Clicks inside this cell do not trigger the row click (buttons). */
  interactive?: boolean;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (r: T) => string;
  onRowClick?: (r: T) => void;
  /** Detail block shown under a row (expanded rows); null for none. */
  expanded?: (r: T) => ReactNode | null;
  rowStyle?: (r: T) => CSSProperties | undefined;
  /** Shown when there are no rows. */
  empty?: ReactNode;
  /** Defaults to 128 px per column, like the prototype. */
  minWidth?: number | string;
  /** Cap the height to the viewport with a sticky header (default true). */
  capped?: boolean;
  /** Wrap in the standard card (default true). */
  card?: boolean;
  style?: CSSProperties;
}

/** Grid-based table: sticky header on --sf2, horizontal scroll past min-width, clickable rows. */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  expanded,
  rowStyle,
  empty = 'Nothing here yet',
  minWidth,
  capped = true,
  card = true,
  style,
}: DataTableProps<T>) {
  const grid = columns.map((c) => c.width).join(' ');
  const mw = minWidth ?? columns.length * 128;
  const cellCls = (c: Column<T>) =>
    ['dt-cell', c.align === 'right' && 'right', c.bold && 'b', c.mono && 'mono'].filter(Boolean).join(' ');
  return (
    <div className={[card && 'card', 'dt', capped && 'capped'].filter(Boolean).join(' ')} style={{ marginTop: 12, ...style }}>
      <div className="dt-inner" style={{ minWidth: mw }} role="table">
        <div className="dt-row dt-head" style={{ gridTemplateColumns: grid }} role="row">
          {columns.map((c) => (
            <div key={c.key} role="columnheader" style={{ textAlign: c.align === 'right' ? 'right' : 'left' }}>
              {c.head}
            </div>
          ))}
        </div>
        {rows.map((r) => {
          const detail = expanded ? expanded(r) : null;
          return (
            <Fragment key={rowKey(r)}>
              <div
                role="row"
                className={onRowClick ? 'dt-row click' : 'dt-row'}
                style={{ gridTemplateColumns: grid, ...(detail ? { background: 'var(--sf2)' } : null), ...rowStyle?.(r) }}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
              >
                {columns.map((c) => (
                  <div
                    key={c.key}
                    role="cell"
                    className={cellCls(c)}
                    onClick={c.interactive ? (e) => e.stopPropagation() : undefined}
                    title={c.render ? undefined : String(c.text(r))}
                  >
                    {c.render ? c.render(r) : c.text(r)}
                  </div>
                ))}
              </div>
              {detail && <div className="dt-detail">{detail}</div>}
            </Fragment>
          );
        })}
        {!rows.length && <div className="dt-empty">{empty}</div>}
      </div>
    </div>
  );
}
