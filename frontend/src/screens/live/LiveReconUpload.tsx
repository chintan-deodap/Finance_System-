/**
 * Courier reconciliation page, real mode: drop the courier's invoice Excel/CSV here; the backend reconciles it against
 * the real bookings (a new run) and the results below refresh. Plus this courier's upload log with every file uploaded.
 * The uploaded file is kept as it is; no dispute email is sent.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, reconUploadUrl, type ReconUpload } from '../../api/client';
import { DataTable, type Column } from '../../components/DataTable';
import { DateRangeFilter } from '../../components/DateRangeFilter';
import { inDateRange } from '../../components/listFilter';
import { usePeriodFilter } from '../../components/usePeriodFilter';
import { DropZone } from '../../components/files';
import { Button, Card, Pill } from '../../components/ui';
import { useLive } from '../../live/LiveProvider';
import { FRONT_TO_BACKEND, fmtUtc } from '../../live/liveModel';
import { useUi } from '../../store/ui';
import { sampleForFront, sampleUrl } from '../../live/samples';

const ACCEPT = '.xlsx,.xls,.csv';
const OK_EXT = /\.(xlsx|xls|csv)$/i;

/** "12.4 KB", "3.1 MB". */
export function fileSize(b: number): string {
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / 1024 / 1024).toFixed(1) + ' MB';
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The top bar's month ("Sep 2026") as the invoice period the backend wants ("2026-09"); '' when it is not a month. */
export function periodOf(month: string): string {
  const m = /^([A-Za-z]{3}) (\d{4})$/.exec(month.trim());
  const i = m ? MON.indexOf(m[1]) : -1;
  return i >= 0 && m ? `${m[2]}-${String(i + 1).padStart(2, '0')}` : '';
}

/** Split dropped files into ones the backend reads and ones it refuses. */
export function splitFiles(names: string[]): { ok: string[]; bad: string[] } {
  return { ok: names.filter((n) => OK_EXT.test(n)), bad: names.filter((n) => !OK_EXT.test(n)) };
}

export function LiveReconUpload({ cr, name, onDone }: { cr: string; name: string; onDone: () => void }) {
  const { ready, user, onApiError } = useLive();
  const { toast, state: ui } = useUi();
  const code = FRONT_TO_BACKEND[cr];
  const sample = sampleForFront(cr);
  const period = periodOf(ui.month);
  const [state, setState] = useState<{ pct: number; msg: string } | null>(null);
  const [err, setErr] = useState('');
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  if (!ready) return null;
  if (!code)
    return (
      <Card style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 600 }}>{name} invoices cannot be read yet</div>
        <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>The backend has no {name} invoice layout, so an upload here cannot be reconciled. Data not available.</div>
      </Card>
    );
  if (user?.role === 'viewer') return null;

  const upload = async (files: File[]) => {
    const { ok, bad } = splitFiles(files.map((f) => f.name));
    if (!ok.length) return setErr('Only .xlsx, .xls or .csv invoice files can be reconciled.');
    if (!period) return setErr('Pick the invoice month in the top bar first.');
    setErr('');
    setState({ pct: 2, msg: 'Uploading' });
    try {
      const { run } = await api.reconUpload(files.filter((f) => ok.includes(f.name)), code, period);
      for (;;) {
        await new Promise((r) => setTimeout(r, 1500));
        if (!alive.current) return;
        const p = await api.reconProgress(run.id);
        setState({ pct: p.progress.pct, msg: p.progress.msg });
        if (p.progress.done) {
          if (p.progress.error || p.run.failed) setErr('Reconciliation failed: ' + p.progress.msg);
          else toast(`${name}: ${p.run.rows.toLocaleString('en-IN')} lines reconciled (run #${run.id})` + (bad.length ? `; skipped ${bad.join(', ')}` : ''));
          break;
        }
      }
      onDone();
    } catch (e) {
      setErr(onApiError(e));
    } finally {
      if (alive.current) setState(null);
    }
  };

  return (
    <Card style={{ marginTop: 16 }}>
      <DropZone accept={ACCEPT} multiple padding={26} style={{ maxWidth: 320, borderRadius: 14, background: 'var(--sf)', textAlign: 'center' }}
        onFiles={(f) => { if (!state) void upload(f); }}>
        <div style={{ fontSize: 26 }} aria-hidden="true">📂</div>
        <div style={{ fontWeight: 600, marginTop: 6, color: 'var(--ink)' }}>Drop {name} invoice here</div>
        <div className="small" style={{ marginTop: 3 }}>or click to browse (.xlsx, .xls, .csv)</div>
        {sample && (
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--bd)' }}>
            <a href={sampleUrl(sample.file)} download={sample.file} onClick={(e) => e.stopPropagation()}>⬇ Download sample file</a>
          </div>
        )}
      </DropZone>
      {state && (
        <div style={{ marginTop: 10, maxWidth: 320 }} aria-live="polite">
          <div style={{ height: 8, borderRadius: 4, background: 'var(--bd)', overflow: 'hidden' }}>
            <div style={{ width: `${state.pct}%`, height: '100%', background: 'var(--acc)', transition: 'width .3s' }} />
          </div>
          <div className="muted" style={{ marginTop: 4, fontSize: 13 }}>{state.msg} · {state.pct}%</div>
        </div>
      )}
      {err && <div style={{ marginTop: 8, fontSize: 13, color: 'var(--red-fg)' }}>{err}</div>}
    </Card>
  );
}

export function ReconUploadLog({ cr, name }: { cr: string; name: string }) {
  const { ready, onApiError } = useLive();
  const code = FRONT_TO_BACKEND[cr];
  const [rows, setRows] = useState<ReconUpload[] | null>(null);
  const [dr, setDr] = usePeriodFilter();
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    if (!code) return;
    try {
      setRows((await api.reconUploads(code)).rows);
      setErr('');
    } catch (e) {
      setErr(onApiError(e));
    }
  }, [code, onApiError]);
  useEffect(() => {
    if (ready) void load();
  }, [ready, load]);
  if (!ready || !code) return null;

  const cols: Column<ReconUpload>[] = [
    { key: 'uploaded', head: 'Uploaded', width: '160px', text: (r) => (r.uploaded ? fmtUtc(r.uploaded) : '') },
    { key: 'file', head: 'File', width: 'minmax(200px,1fr)', text: (r) => r.file },
    { key: 'rows', head: 'Rows', width: '90px', align: 'right', text: (r) => r.rows.toLocaleString('en-IN') },
    { key: 'size', head: 'Size', width: '90px', align: 'right', text: (r) => fileSize(r.size) },
    { key: 'by', head: 'By', width: '120px', text: (r) => r.by },
    { key: 'run', head: 'Run', width: '130px', text: (r) => (r.run_id ? '#' + r.run_id + (r.run_test_data ? ' (test data)' : '') : 'not reconciled'),
      render: (r) => (r.run_id ? <span>#{r.run_id} {r.run_test_data && <Pill small tone="amber">Test data</Pill>}</span> : <span className="muted">not reconciled</span>) },
    { key: 'status', head: 'Status', width: '110px', text: (r) => r.status + (r.duplicate_of ? ' (same file as #' + r.duplicate_of + ')' : ''),
      render: (r) => <span title={r.error ?? undefined}><Pill small tone={r.status === 'done' ? 'green' : r.status === 'failed' ? 'red' : 'blue'}>{r.status}</Pill>{r.duplicate_of ? <span className="muted"> re-upload</span> : null}</span> },
    { key: 'dl', head: '', width: '100px', noExport: true, text: () => '', render: (r) => (r.has_file ? <a href={reconUploadUrl(r.id)}>Download</a> : null) },
  ];
  return (
    <section style={{ marginTop: 22 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <h3 style={{ margin: 0 }}>{name} upload log</h3>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <DateRangeFilter value={dr} onChange={setDr} label="Uploaded" />
          <Button size="sm" onClick={() => void load()}>Refresh</Button>
        </span>
      </div>
      <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>Every {name} invoice file uploaded for reconciliation, kept as uploaded and downloadable again.</div>
      {err && <div style={{ color: 'var(--red-fg)', marginTop: 6 }}>{err}</div>}
      <DataTable
        rows={(rows ?? []).filter((r) => inDateRange(r.uploaded ? fmtUtc(r.uploaded) : '', dr))}
        rowKey={(r) => String(r.id)}
        columns={cols}
        empty={!rows ? 'Loading…' : rows.length ? 'No files uploaded in this date range' : 'No files yet. Upload an invoice above; it is listed here automatically.'}
      />
    </section>
  );
}
