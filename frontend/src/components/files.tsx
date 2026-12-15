/** FileSlot (a versioned file on the invoice page) and DropZone (click or drop to add). */
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { pill, type Tone } from '../lib/colors';
import { Button } from './ui';

export interface FileSlotProps {
  label: string;
  /** Short marker shown in the coloured box: XLS, PDF, VER. */
  ext: string;
  tone: Tone;
  /** Current version number; 0 = not uploaded. */
  version: number;
  name: string;
  meta?: string;
  /** e.g. "Verified by Meera Joshi · 12 Dec 2026". */
  stamp?: string;
  onPreview?: () => void;
  onDownload?: () => void;
  /** Upload or re-upload; a re-upload keeps the older version. */
  onUpload?: () => void;
}

export function FileSlot({ label, ext, tone, version, name, meta, stamp, onPreview, onDownload, onUpload }: FileSlotProps) {
  const p = pill(tone);
  const has = version > 0;
  return (
    <div className="fslot">
      <span className="fslot-ext" style={{ background: p.bg, color: p.fg }}>
        {ext}
      </span>
      <div className="fslot-body">
        <div style={{ fontWeight: 600 }}>{label}</div>
        <div className="mono" style={{ fontSize: 12.5 }}>
          {has ? name : 'Not uploaded yet'}
        </div>
        {has && meta && <div className="small muted">{meta}</div>}
        {has && stamp && <div className="small" style={{ color: 'var(--green-fg)', fontWeight: 500 }}>{stamp}</div>}
        {version > 1 && (
          <div className="small muted">
            v{version} current · {version - 1} older version{version > 2 ? 's' : ''} kept
          </div>
        )}
      </div>
      {has && (
        <div className="fslot-acts">
          <Button onClick={onPreview} style={{ padding: '5px 10px' }}>Preview</Button>
          <Button onClick={onDownload} style={{ padding: '5px 10px' }}>Download</Button>
        </div>
      )}
      {onUpload && (
        <Button onClick={onUpload} style={{ padding: '5px 10px' }}>
          {has ? 'Re-upload' : 'Upload'}
        </Button>
      )}
    </div>
  );
}

/**
 * Dashed drop area. Click to choose files or drop them on it. The app reads only the
 * file names for now (reading is simulated), so any file the user picks stays on this PC.
 */
export function DropZone({ children, onFiles, accept, multiple, padding = 22, style }: {
  children: ReactNode;
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  padding?: number;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <label
      className={over ? 'drop over' : 'drop'}
      style={{ padding, ...style }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        ref={ref}
        type="file"
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          if (ref.current) ref.current.value = '';
        }}
      />
      {children}
    </label>
  );
}

/** Pulsing "Reading …" box used while a file read is simulated. */
export const Reading = ({ children }: { children: ReactNode }) => <div className="reading">{children}</div>;
