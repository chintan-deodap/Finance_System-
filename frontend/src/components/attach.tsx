/**
 * Attach a real file (real data): click, pick a file, it is uploaded to the backend (POST /api/files) and the
 * caller gets its reference. Shows the file name with a link to download it, and a remove button.
 * The demo seed of the checks keeps its simulated attach buttons; this is only used on real data.
 */
import { useRef, useState, type CSSProperties } from 'react';
import { api, fileUrl, type FilePurpose } from '../api/client';
import type { FileRef } from '../types';

const ACCEPT: Record<FilePurpose, string> = {
  dispute_file: '.xlsx,.xls,.csv',
  proof: '.pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.eml,.msg,.zip',
  reply: '.pdf,.eml,.msg,.png,.jpg,.jpeg,.txt',
  cn_pdf: '.pdf',
  cn_xls: '.xlsx,.xls,.csv',
  pay_shot: '.png,.jpg,.jpeg,.webp,.pdf',
  pay_advice: '.pdf,.xlsx,.xls,.csv',
};

export const kb = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

/** Upload files one after another; resolves with their references (stops at the first error). */
export async function uploadAll(files: File[], purpose: FilePurpose): Promise<FileRef[]> {
  const out: FileRef[] = [];
  for (const f of files) {
    const r = await api.uploadFile(f, f.name, purpose);
    out.push({ uid: r.file.uid, name: r.file.name, size: r.file.size });
  }
  return out;
}

export function FileLink({ f }: { f: FileRef }) {
  return (
    <a href={fileUrl(f.uid)} target="_blank" rel="noreferrer" className="mono" style={{ fontSize: 12.5, wordBreak: 'break-all' }} onClick={(e) => e.stopPropagation()}>
      {f.name}
    </a>
  );
}

export function AttachFile({ purpose, value, onChange, empty, multiple, disabled, style }: {
  purpose: FilePurpose;
  value: FileRef[];
  onChange: (files: FileRef[]) => void;
  /** Text when nothing is attached yet. */
  empty: string;
  multiple?: boolean;
  disabled?: boolean;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    setBusy(true);
    setErr('');
    try {
      const refs = await uploadAll(files, purpose);
      onChange(multiple ? value.concat(refs) : refs.slice(0, 1));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = '';
    }
  };
  return (
    <div style={style}>
      <button type="button" className="attach" disabled={disabled || busy} style={{ width: '100%', padding: '7px 9px', color: 'var(--mut)', fontSize: 13, textAlign: 'left' }}
        onClick={() => ref.current?.click()}>
        {busy ? 'Uploading…' : value.length && !multiple ? 'Replace file' : multiple && value.length ? 'Add another file' : empty}
      </button>
      <input ref={ref} type="file" hidden accept={ACCEPT[purpose]} multiple={multiple} onChange={(e) => void pick(e.target.files)} aria-label={empty} />
      {value.map((f, k) => (
        <div key={f.uid} style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, fontSize: 12.5 }}>
          <FileLink f={f} />
          <span className="muted">· {kb(f.size)}</span>
          {!disabled && (
            <button type="button" aria-label={'Remove ' + f.name} style={{ border: 0, background: 'transparent', cursor: 'pointer', color: 'var(--mut)' }}
              onClick={() => onChange(value.filter((_, i) => i !== k))}>×</button>
          )}
        </div>
      ))}
      {err && <div className="field-error" role="alert" style={{ fontSize: 12.5, marginTop: 4 }}>{err}</div>}
    </div>
  );
}
