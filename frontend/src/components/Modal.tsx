import { useEffect, type ReactNode } from 'react';
import { pill, type Tone } from '../lib/colors';

/**
 * Centered dialog over a dimmed page (mail composer, mail viewer, Dispute Final, CN Received).
 * Closes with × or Escape. Clicking the backdrop does not close it, so typed input is not lost.
 */
export function Modal({ title, onClose, width = 520, banner, footer, children }: {
  title: ReactNode;
  onClose: () => void;
  width?: number;
  /** Strip under the header, e.g. Save-only notice or bounce warning. */
  banner?: { tone: Tone; content: ReactNode };
  footer?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  const p = banner ? pill(banner.tone) : null;
  return (
    <div className="modal-bg no-print">
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: width }}>
        <div className="modal-head">
          <div className="modal-title">{title}</div>
          <button type="button" className="modal-x" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        {banner && p && (
          <div className="modal-banner" style={{ background: p.bg, color: p.fg }}>
            {banner.content}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
