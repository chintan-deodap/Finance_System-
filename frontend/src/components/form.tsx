/** Form controls: Field, TextInput, TextArea, Select, Check, CheckRow, EmailChips, Options. */
import { useState, type CSSProperties, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Label above a control, optional hint below. */
export function Field({ label, hint, children, style }: { label: ReactNode; hint?: ReactNode; children: ReactNode; style?: CSSProperties }) {
  return (
    <div style={style}>
      <div className="field-label">{label}</div>
      {children}
      {hint != null && hint !== '' && <div className="field-hint">{hint}</div>}
    </div>
  );
}

export function TextInput({ align, mono, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { align?: 'right'; mono?: boolean }) {
  return <input className={cx('inp', align === 'right' && 'right', mono && 'mono', className)} {...rest} />;
}

export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx('inp', className)} rows={2} {...rest} />;
}

/** Option list: plain strings, or [value, label] pairs (prototype selEl). */
export type SelectOption = string | readonly [string, string];

export function Select({ value, options, onChange, width, ariaLabel, disabled }: {
  value: string;
  options: readonly SelectOption[];
  onChange: (v: string) => void;
  width?: string | number;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  return (
    <select className="sel" value={value} onChange={(e) => onChange(e.target.value)} style={{ width }} aria-label={ariaLabel} disabled={disabled}>
      {options.map((o) => {
        const [v, t] = typeof o === 'string' ? [o, o] : o;
        return (
          <option key={v} value={v}>
            {t}
          </option>
        );
      })}
    </select>
  );
}

/** The prototype's square checkbox. */
export function Check({ on, onToggle, disabled, label }: { on: boolean; onToggle?: () => void; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      className={cx('chk', on && 'on')}
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.();
      }}
    >
      {on ? '✓' : ''}
    </button>
  );
}

/** Checkbox with a text label, e.g. "Skip Sundays". */
export function CheckRow({ on, onToggle, children, locked }: { on: boolean; onToggle: () => void; children: ReactNode; locked?: boolean }) {
  return (
    <button type="button" className="chk-row" onClick={() => !locked && onToggle()} style={{ opacity: locked ? 0.6 : 1 }}>
      <span className={cx('chk', (on || locked) && 'on')} style={{ width: 15, height: 15, fontSize: 10 }}>
        {on || locked ? '✓' : ''}
      </span>
      {children}
    </button>
  );
}

export const isEmail = (a: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a);

/** Email addresses as removable chips; type one and press Enter to add. */
export function EmailChips({ value, onChange, tone = 'acc', placeholder = 'Add address, press Enter', onError }: {
  value: string[];
  onChange: (v: string[]) => void;
  tone?: 'acc' | 'grey';
  placeholder?: string;
  onError?: (msg: string) => void;
}) {
  const [text, setText] = useState('');
  const colors = tone === 'acc' ? { background: 'var(--accbg)', color: 'var(--acc)' } : { background: 'var(--grey-bg)', color: 'var(--grey-fg)' };
  return (
    <div className="chips">
      {value.map((t, k) => (
        <span key={t + k} className="chip" style={colors}>
          {t}
          <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((_, j) => j !== k))}>
            ×
          </button>
        </span>
      ))}
      <input
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const a = text.trim();
          if (!a) return;
          if (!isEmail(a)) return onError?.(`"${a}" is not a valid email address.`);
          onChange(value.concat([a]));
          setText('');
        }}
      />
    </div>
  );
}

/** A row of pick-one option chips (frequency, refund type …). */
export function Options<T extends string | number>({ value, options, onChange, label }: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  label?: (v: T) => string;
}) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {options.map(([v, t]) => (
        <button type="button" key={String(v)} className={cx('opt', v === value && 'on')} onClick={() => onChange(v)}>
          {label ? label(v) : t}
        </button>
      ))}
    </div>
  );
}
