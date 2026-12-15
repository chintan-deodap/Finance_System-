/**
 * Extract Invoices (live): upload courier invoice files to the backend, follow the extraction, then
 * download the courier-wise Excel files, the combined workbook and the ZIP. Uses the backend's own
 * extraction (backend/app/services/extract.py); nothing here is simulated.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, downloadUrl, type Job } from '../../api/client';
import { DropZone } from '../../components/files';
import { CheckRow } from '../../components/form';
import { Button, Card, PageHeader, Pill } from '../../components/ui';
import { pill } from '../../lib/colors';
import { inr } from '../../lib/money';
import { LiveGate, useLive } from '../../live/LiveProvider';
import { fmtIso, isRunning, JOB_TONE, jobCards } from '../../live/liveModel';
import { SAMPLE_FILES, sampleUrl } from '../../live/samples';

const kb = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

export function ExtractInvoices({ title = 'Extract Invoices' }: { title?: string }) {
  return (
    <main className="page">
      <PageHeader
        title={title}
        sub="Upload courier invoice files (.xlsx, .xls, .csv). Each file is detected and extracted into a courier-wise Excel, plus one combined workbook and a ZIP. Every invoice in them then shows on Month Register, All Invoices and the Dashboard. No reconciliation, disputes or emails are started."
      />
      <LiveGate>
        <ExtractBody />
      </LiveGate>
    </main>
  );
}

function ExtractBody() {
  const live = useLive();
  const [params, setParams] = useSearchParams();
  const jobId = params.get('job') || '';
  const [files, setFiles] = useState<File[]>([]);
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [recent, setRecent] = useState<Job[]>([]);
  const readOnly = live.user?.role === 'viewer';

  const loadRecent = useCallback(async () => {
    try {
      setRecent((await api.jobs(8)).jobs);
    } catch (e) {
      setErr(live.onApiError(e));
    }
  }, [live]);
  useEffect(() => void loadRecent(), [loadRecent]);

  // Follow the selected run; poll every 1.5 s while it is still extracting.
  const timer = useRef<number>();
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!jobId) return setJob(null);
    let stop = false;
    const tick = async () => {
      try {
        const j = (await api.job(jobId)).job;
        if (stop) return;
        setJob(j);
        if (isRunning(j)) timer.current = window.setTimeout(tick, 1500);
        else void loadRecent();
      } catch (e) {
        if (!stop) setErr(live.onApiError(e));
      }
    };
    void tick();
    return () => {
      stop = true;
      window.clearTimeout(timer.current);
    };
  }, [jobId, live, loadRecent]);

  const upload = async () => {
    if (!files.length) return setErr('Choose at least one invoice file.');
    setBusy(true);
    setErr('');
    setNotes([]);
    try {
      const r = await api.extract(files, files.map((f) => f.name), force);
      setNotes(r.notes);
      if (r.job_id) {
        setFiles([]);
        setForce(false);
        setParams({ job: r.job_id });
      } else if (r.already_extracted.length) {
        setNotes([...r.notes, "Nothing new was extracted. Tick 'Extract again anyway' to create a new run."]);
        setParams({ job: r.already_extracted[r.already_extracted.length - 1].job_id });
      }
    } catch (e) {
      setErr(live.onApiError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>
        Signed in to the backend as <b>{live.user?.name || live.user?.email}</b> ({live.user?.role}) · <a onClick={() => void live.logout()}>Sign out</a>
      </div>

      {readOnly ? (
        <Card style={{ marginTop: 14 }}><div className="muted">Your backend account is read-only: you can view and download runs, but not upload.</div></Card>
      ) : (
        <Card style={{ marginTop: 14 }}>
          <DropZone multiple accept=".xlsx,.xls,.csv" padding={26} onFiles={(f) => { setFiles((cur) => cur.concat(f)); setErr(''); }}>
            Drop courier invoice files here, or click to choose (several at once is fine)
          </DropZone>
          {files.length > 0 && (
            <div style={{ marginTop: 10 }}>
              {files.map((f, k) => (
                <div key={f.name + k} className="line" style={{ padding: '6px 0' }}>
                  <span className="mono" style={{ flex: 1, fontSize: 12.5 }}>{f.name}</span>
                  <span className="muted small">{kb(f.size)}</span>
                  <a style={{ fontSize: 12.5 }} onClick={() => setFiles(files.filter((_, j) => j !== k))}>Remove</a>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
            <Button kind="primary" size="lg" onClick={upload} disabled={busy || !files.length}>{busy ? 'Uploading…' : 'Upload and Extract'}</Button>
            <CheckRow on={force} onToggle={() => setForce(!force)}>Extract again anyway (files already extracted)</CheckRow>
            <span className="muted small">{files.length} file{files.length === 1 ? '' : 's'} selected</span>
          </div>
        </Card>
      )}
      {err && <div className="warn-bar" role="alert" style={{ background: 'var(--red-bg)', color: 'var(--red-fg)' }}>{err}</div>}
      {notes.map((n, k) => <div key={k} className="warn-bar" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>{n}</div>)}

      {job && <JobView job={job} />}

      <div style={{ marginTop: 18, fontWeight: 600 }}>Recent runs</div>
      <Card pad={0} style={{ marginTop: 8 }}>
        {recent.map((j) => {
          const c = jobCards(j);
          return (
            <button key={j.job_id} type="button" className={j.job_id === jobId ? 'run-row on' : 'run-row'} onClick={() => setParams({ job: j.job_id })}>
              <span className="mono" style={{ fontSize: 12.5 }}>{j.job_id}</span>
              <span className="muted">{fmtIso(j.created)}</span>
              <span>{c.uploaded} file{c.uploaded === 1 ? '' : 's'} · {c.couriers} courier{c.couriers === 1 ? '' : 's'} · {c.rows.toLocaleString('en-IN')} rows</span>
              <Pill tone={JOB_TONE[j.status] ?? 'grey'}>{j.status}</Pill>
            </button>
          );
        })}
        {!recent.length && <div className="muted" style={{ padding: 16 }}>No extraction runs yet.</div>}
      </Card>
      <div className="muted small" style={{ marginTop: 14 }}>
        Sample files in each courier's layout (fictional rows):{' '}
        {Object.values(SAMPLE_FILES).map((f, k) => (
          <span key={f.file}>
            {k > 0 && ' · '}
            <a href={sampleUrl(f.file)} download title={f.note}>{f.name}</a>
          </span>
        ))}
      </div>
      <div className="muted small" style={{ marginTop: 8 }}>
        Every uploaded file: <Link to="/upload-log">Upload Log</Link> · every invoice: <Link to="/invoices">All Invoices</Link>
      </div>
    </>
  );
}

function JobView({ job }: { job: Job }) {
  const c = jobCards(job);
  const running = isRunning(job);
  const avail = new Set(job.files_available ?? []);
  const dl = (file?: string | null) => (file && avail.has(file) ? downloadUrl(job.job_id, file) : null);
  const cards: [string, string | number, boolean?][] = [
    ['Uploaded files', c.uploaded],
    ['Detected couriers', c.couriers],
    ['Extracted rows', c.rows.toLocaleString('en-IN')],
    ['Failed rows', c.failed.toLocaleString('en-IN'), c.failed > 0],
  ];
  return (
    <Card style={{ marginTop: 14 }}>
      <div className="card-row">
        <div>
          <div style={{ fontWeight: 600 }}>Run <span className="mono">{job.job_id}</span></div>
          <div className="muted small">Started {fmtIso(job.created)}{job.finished ? ' · finished ' + fmtIso(job.finished) : ''}{job.inputs_unchanged ? ' · ✓ originals unchanged' : ''}</div>
        </div>
        <Pill tone={JOB_TONE[job.status] ?? 'grey'}>{job.status}</Pill>
      </div>
      {running && (
        <div style={{ marginTop: 12 }} aria-live="polite">
          <div className="muted small">{job.progress.msg} · {job.progress.pct}%</div>
          <div className="funnel-track" role="progressbar" aria-valuenow={job.progress.pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ height: 10, borderRadius: 99, background: 'var(--acc)', width: job.progress.pct + '%', minWidth: 4, transition: 'width .4s' }} />
          </div>
        </div>
      )}
      {job.status === 'failed' && <div className="warn-bar" style={{ background: 'var(--red-bg)', color: 'var(--red-fg)' }}>The extraction failed{job.error ? ': ' + job.error : '.'}</div>}
      {!running && job.status === 'done' && (
        <>
          <div className="tiles" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
            {cards.map(([l, v, warn]) => (
              <div key={l} className="tile" style={{ background: warn ? 'var(--amber-bg)' : 'var(--sf2)' }}>
                <div className="muted small">{l}</div>
                <div className="tile-v" style={{ color: warn ? 'var(--amber-fg)' : 'var(--ink)' }}>{v}</div>
              </div>
            ))}
          </div>
          <div className="muted small" style={{ marginTop: 8 }}>Billed total across couriers {inr(c.billed)}{c.unrecognised ? ' · ' + c.unrecognised + ' sheet(s) not recognised (see the combined workbook)' : ''}</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            {dl(job.combined_file) && <a className="b green" href={dl(job.combined_file)!} download>⬇ Combined Excel</a>}
            {dl(job.zip_file) && <a className="b" href={dl(job.zip_file)!} download>⬇ ZIP of all files</a>}
          </div>
          <div className="section-label" style={{ marginTop: 16 }}>Courier-wise results</div>
          <div style={{ overflow: 'auto', marginTop: 6 }}>
            <div style={{ minWidth: 980, fontSize: 13 }} role="table">
              <div className="xr-grid head" role="row"><div>Courier</div><div>Invoice no(s)</div><div className="r">Rows</div><div className="r">Failed</div><div className="r">Ignored</div><div className="r">Billed total</div><div>Matches invoice</div><div>Excel</div></div>
              {(job.couriers ?? []).map((k) => (
                <div key={k.code} className="xr-grid" role="row">
                  <div><div style={{ fontWeight: 600 }}>{k.name}</div><div className="muted small ell">{k.source_files.join(', ')}</div></div>
                  <div className="mono ell" style={{ fontSize: 12 }}>{k.invoice_nos.join(', ') || '–'}</div>
                  <div className="r">{k.records.toLocaleString('en-IN')}</div>
                  <div className="r" style={{ color: k.failed ? 'var(--red-fg)' : undefined }}>{k.failed}</div>
                  <div className="r">{k.ignored}</div>
                  <div className="r" style={{ fontWeight: 600 }}>{inr(k.billed_total)}</div>
                  <div>{k.control_ok ? <Pill tone="green">Yes</Pill> : <Pill tone="red" title={'Invoice total ' + inr(k.control_original_total)}>No · check</Pill>}</div>
                  <div>{dl(k.file) ? <a className="b sm green" href={dl(k.file)!} download>⬇ Excel</a> : <span className="muted">–</span>}</div>
                </div>
              ))}
            </div>
          </div>
          <details style={{ marginTop: 12 }}>
            <summary className="muted" style={{ cursor: 'pointer', fontSize: 13 }}>Files and sheets in this run ({(job.files ?? []).length})</summary>
            <div style={{ overflow: 'auto', marginTop: 6 }}>
              <div style={{ minWidth: 860, fontSize: 13 }} role="table">
                <div className="xf-grid head" role="row"><div>File</div><div>Sheet</div><div>Detected courier</div><div className="r">Successful</div><div className="r">Ignored</div><div className="r">Failed</div><div>Status</div></div>
                {(job.files ?? []).map((f, i) => {
                  const p = pill(f.status === 'ok' ? 'green' : f.status === 'partial' ? 'amber' : 'red');
                  return (
                    <div key={f.file + f.sheet + i} className="xf-grid" role="row" title={f.note}>
                      <div className="mono ell" style={{ fontSize: 12 }}>{f.file}</div><div className="ell">{f.sheet}</div><div>{f.courier_name || '–'}</div>
                      <div className="r">{Number(f.successful ?? f.records ?? 0).toLocaleString('en-IN')}</div><div className="r">{f.ignored}</div><div className="r">{f.failed}</div>
                      <div><span className="pill" style={{ background: p.bg, color: p.fg }}>{f.status}</span></div>
                    </div>
                  );
                })}
              </div>
            </div>
          </details>
        </>
      )}
    </Card>
  );
}
