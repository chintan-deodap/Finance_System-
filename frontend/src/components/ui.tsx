/**
 * Small shared building blocks: Pill, Tag, FileBadge, CourierChip, CourierLogo,
 * Card, PageHeader, Button, Notice, EmptyState, Kv.
 */
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { courierColor, courierTint, pill, type Tone } from '../lib/colors';
import { useData } from '../store/data';
import type { CourierCode } from '../types';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Rounded status pill using the theme's tone pairs. */
export function Pill({ tone = 'grey', small, children, title, onClick, style }: {
  tone?: Tone;
  small?: boolean;
  children: ReactNode;
  title?: string;
  onClick?: () => void;
  style?: CSSProperties;
}) {
  const p = pill(tone);
  return (
    <span
      className={cx('pill', small && 'sm')}
      style={{ background: p.bg, color: p.fg, cursor: onClick ? 'pointer' : undefined, ...style }}
      title={title}
      onClick={onClick}
    >
      {children}
    </span>
  );
}

/** Small bordered box, e.g. a company code (DIPL) or an invoice tag. */
export const Tag = ({ children, plain }: { children: ReactNode; plain?: boolean }) => (
  <span className={cx('tag', plain && 'plain')}>{children}</span>
);

/** XLS / PDF / VER file marker; dim when the file is missing. */
export function FileBadge({ kind, present = true, title }: { kind: 'XLS' | 'PDF' | 'VER' | string; present?: boolean; title?: string }) {
  const p = pill(kind === 'PDF' ? 'red' : 'green');
  return (
    <span className="filebadge" title={title} style={{ background: p.bg, color: p.fg, opacity: present ? 1 : 0.25 }}>
      {kind}
    </span>
  );
}

/** Courier code + name in a tinted rounded chip (tables). Unknown codes show as plain text. */
export function CourierChip({ cr, name }: { cr: CourierCode; name?: string }) {
  const { data } = useData();
  const c = data.couriers[cr];
  if (!c) return <span>{name ?? cr}</span>;
  return (
    <span className="cchip" style={{ background: courierTint(data.couriers, cr, 13), border: `1px solid ${courierTint(data.couriers, cr, 34)}` }}>
      <span className="cchip-dot" style={{ background: courierColor(c) }}>
        {cr}
      </span>
      <span className="cchip-name">{name ?? c.n}</span>
    </span>
  );
}

/** Square courier badge: 18 px (kanban), 22 (group headers), 26 (forms), 38 (page headers). */
export function CourierLogo({ cr, size = 22, radius, label }: { cr: CourierCode; size?: number; radius?: number; label?: string }) {
  const { data } = useData();
  return (
    <span
      className="clogo"
      style={{
        width: size,
        height: size,
        borderRadius: radius ?? (size >= 34 ? 9 : size >= 24 ? 8 : size >= 22 ? 5 : 4),
        fontSize: size >= 34 ? 14 : size >= 24 ? 11 : size >= 22 ? 10 : 9,
        background: label ? 'var(--amber-fg)' : courierColor(data.couriers[cr]),
      }}
    >
      {label ?? cr}
    </span>
  );
}

/** White card with the theme's border, radius and shadow. */
export function Card({ children, pad = 16, radius = 16, className, style, hero }: {
  children: ReactNode;
  pad?: 0 | 14 | 16 | 18;
  radius?: 16 | 20;
  className?: string;
  style?: CSSProperties;
  /** Dark "hero" card (dashboard Invoices tile). */
  hero?: boolean;
}) {
  return (
    <div
      className={cx('card', radius === 20 && 'r20', pad === 16 && 'pad', pad === 14 && 'pad14', pad === 18 && 'pad18', className)}
      style={hero ? { background: 'var(--hero)', color: 'var(--ink)', border: 0, ...style } : style}
      data-hero={hero ? '1' : undefined}
    >
      {children}
    </div>
  );
}

export const CardHeader = ({ title, meta }: { title: ReactNode; meta?: ReactNode }) => (
  <div className="card-head">
    <span className="card-title">{title}</span>
    {meta != null && <span className="card-meta">{meta}</span>}
  </div>
);

/** Page title + subtitle on the left, actions on the right. */
export function PageHeader({ title, sub, actions, children }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ph">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub != null && <div className="page-sub">{sub}</div>}
        {children}
      </div>
      {actions != null && <div className="ph-actions no-print">{actions}</div>}
    </div>
  );
}

export type ButtonKind = 'default' | 'primary' | 'outline' | 'excel' | 'pdf' | 'link';

/** Prototype fileTone(): labels mentioning Excel/XLS/CSV are green, PDF red. */
export const kindForLabel = (label: string): ButtonKind =>
  /excel|xls|csv/i.test(label) ? 'excel' : /pdf/i.test(label) ? 'pdf' : 'default';

export function Button({ kind = 'default', size, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: ButtonKind;
  size?: 'sm' | 'lg' | 'block';
}) {
  const k = kind === 'excel' ? 'green' : kind === 'pdf' ? 'red' : kind === 'default' ? '' : kind;
  return <button type="button" className={cx('b', k, size, className)} {...rest} />;
}

/** Tinted message strip. */
export function Notice({ tone = 'blue', children, style }: { tone?: Tone | 'acc'; children: ReactNode; style?: CSSProperties }) {
  const p = tone === 'acc' ? { bg: 'var(--accbg)', fg: 'var(--ink)' } : pill(tone);
  return (
    <div className="notice" style={{ background: p.bg, color: p.fg, marginTop: 10, ...style }}>
      {children}
    </div>
  );
}

export function EmptyState({ title, children, style }: { title?: ReactNode; children?: ReactNode; style?: CSSProperties }) {
  return (
    <div className="empty" style={style}>
      {title && <div className="empty-title">{title}</div>}
      {children && <div style={{ marginTop: title ? 4 : 0 }}>{children}</div>}
    </div>
  );
}

/** Label/value row for Money side panels. */
export function Kv({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className="kv" style={{ fontWeight: strong ? 600 : 400 }}>
      <span style={{ color: strong ? 'var(--ink)' : 'var(--mut)' }}>{label}</span>
      <span>{value}</span>
    </div>
  );
}
