/**
 * Upload Invoice: single invoice (form + simulated PDF read + raw Excel total check) or bulk
 * (several PDFs read into a review table). Picked files stay in the browser; only their names
 * are shown. The read values are the prototype's sample invoice.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExtractInvoices } from '../live/ExtractInvoices';
import { DropZone, Reading } from '../../components/files';
import { Field, Select, TextArea, TextInput } from '../../components/form';
import { Toggle } from '../../components/tabs';
import { Button, Card, CourierLogo, FileBadge, PageHeader } from '../../components/ui';
import { MS, NOW } from '../../lib/calendar';
import { pill } from '../../lib/colors';
import { inr, num } from '../../lib/money';
import { invoicePath } from '../../lib/paths';
import { addInvoice } from '../../store/actions';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import type { InvoiceType } from '../../types';
import {
  amountInfo,
  applyPdfRead,
  BULK_SAMPLE,
  dateRule,
  DEFAULT_MONTH_HINT,
  extractedFields,
  newUploadForm,
  PDF_SAMPLE,
  rawCheck,
  uploadWarnings,
  type PdfRead,
  type UploadForm,
} from './invoiceModel';

const READ_RESULT: Record<PdfRead, 'ok' | 'warn' | 'fail'> = { 'All high confidence': 'ok', 'Fields to check': 'warn', 'Could not read': 'fail' };
const kb = (n: number) => Math.max(1, Math.round(n / 1024)).toLocaleString('en-IN') + ' KB';

export function UploadInvoice() {
  const { data } = useData();
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [bulkKey, setBulkKey] = useState(0);
  // The PDF read here is simulated (it always finds the prototype's sample invoice): demo seed only.
  // Real data: the backend reads the courier's invoice Excel / CSV files (the simulated PDF read is demo only).
  if (!data.demo) return <ExtractInvoices title="Upload Invoice" />;
  return (
    <main className="page">
      <PageHeader
        title="Upload Invoice"
        actions={
          <Toggle
            value={mode}
            onChange={(m) => {
              setMode(m as 'single' | 'bulk');
              if (m === 'bulk') setBulkKey((k) => k + 1);
            }}
            options={[['single', 'Single invoice'], ['bulk', 'Bulk upload']]}
          />
        }
      />
      {mode === 'single' ? <Single /> : <Bulk key={bulkKey} onRestart={() => setBulkKey((k) => k + 1)} />}
    </main>
  );
}

/** Clears pending simulated-read timers when the screen closes. */
function useTimers() {
  const t = useRef<number[]>([]);
  useEffect(() => () => t.current.forEach((x) => window.clearTimeout(x)), []);
  return (fn: () => void, ms: number) => t.current.push(window.setTimeout(fn, ms));
}

function Single() {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const nav = useNavigate();
  const later = useTimers();
  const C = data.couriers;
  const [u, setU] = useState<UploadForm>(() => newUploadForm(data));
  const [readAs, setReadAs] = useState<PdfRead>('All high confidence');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [rawFile, setRawFile] = useState<File | null>(null);
  const up = (p: Partial<UploadForm>) => setU((c) => ({ ...c, ...p }));
  const set = (k: keyof UploadForm) => (e: { target: { value: string } }) => up({ [k]: e.target.value, err: '' });

  const { warns, dup } = useMemo(() => uploadWarnings(data, u), [data, u]);
  const read = u.pdf === 'ok' || u.pdf === 'warn';
  const xc = rawCheck(u);
  const c = C[u.cr];

  const dropPdf = (files: File[]) => {
    setPdfFile(files[0] ?? null);
    up({ pdf: 'reading', auto: '' });
    const res = READ_RESULT[readAs];
    later(() => setU((cur) => (cur.pdf === 'reading' ? { ...cur, ...applyPdfRead(data, cur, res) } : cur)), 1300);
  };
  const save = () => {
    const no = u.no.trim();
    const amt = num(u.amt);
    if (!no || !amt) return up({ err: 'Enter the invoice number and amount.' });
    if (dup) return up({ err: 'Duplicate invoice number.' });
    update((d) =>
      addInvoice(d, me, {
        id: no, cr: u.cr, acct: u.acct, co: u.co, m: u.m, d: u.date || '10 Dec 2026', amt,
        type: u.type, against: u.against, notds: u.type === 'Debit note',
        f: { raw: u.raw ? 1 : 0, pdf: u.pdf ? 1 : 0, ver: 0 },
        rem: u.rem.trim() ? [{ d: '10 Dec 2026', by: me, t: u.rem.trim() }] : [],
      }),
    );
    nav(invoicePath(no));
    toast('Invoice ' + no + ' uploaded');
  };

  return (
    <div className="cols">
      <Card className="col-main" style={{ flexBasis: 460 }}>
        <div className="up-grid">
          <Field label="Courier" hint={c.p}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <CourierLogo cr={u.cr} size={26} />
              <Select
                value={u.cr}
                width="100%"
                ariaLabel="Courier"
                options={Object.keys(C).map((k) => [k, C[k].n + (C[k].v ? ' (Vendor)' : '')] as const)}
                onChange={(v) => up({ cr: v, acct: C[v].accts[0][0], co: C[v].accts[0][1] })}
              />
            </div>
          </Field>
          <Field label="Billing account">
            <Select
              value={u.acct}
              width="100%"
              ariaLabel="Billing account"
              options={c.accts.map((x) => [x[0], x[0] === x[1] ? x[0] : x[0] + ' → ' + x[1]] as const)}
              onChange={(v) => up({ acct: v, co: c.accts.find((x) => x[0] === v)![1] })}
            />
          </Field>
          <Field label="Company" hint="Auto-filled from the billing account">
            <Select value={u.co} width="100%" ariaLabel="Company" options={data.companies.map((x) => [x.code, x.code + ' · ' + x.name] as const)} onChange={(v) => up({ co: v })} />
          </Field>
          <Field label="Document type">
            <Select value={u.type} width="100%" ariaLabel="Document type" options={['Tax invoice', 'Debit note']} onChange={(v) => up({ type: v as InvoiceType })} />
          </Field>
          {u.type === 'Debit note' && (
            <Field label="Original invoice number">
              <TextInput mono value={u.against} onChange={set('against')} placeholder="SRF27HR000606166" />
            </Field>
          )}
          <Field label="Invoice month" hint={u.mHint || DEFAULT_MONTH_HINT}>
            <Select value={u.m} width="100%" ariaLabel="Invoice month" options={MS} onChange={(v) => up({ m: v, mHint: '' })} />
          </Field>
          <Field label="Invoice number">
            <TextInput mono value={u.no} onChange={set('no')} placeholder={c.pat} />
          </Field>
          <Field label="Invoice date">
            <TextInput value={u.date} onChange={(e) => up(dateRule(e.target.value))} placeholder="01 Dec 2026" />
          </Field>
          <Field label="Invoice amount (total incl. GST)" hint={amountInfo(u)}>
            <TextInput align="right" value={u.amt} onChange={set('amt')} placeholder="0.00" inputMode="decimal" />
          </Field>
        </div>
        {warns.map((w, k) => {
          const p = pill(w.tone);
          return (
            <div key={k} className="warn-bar" style={{ background: p.bg, color: p.fg, padding: '8px 11px' }} role={w.tone === 'red' ? 'alert' : undefined}>
              {w.t}
            </div>
          );
        })}
        <div style={{ marginTop: 12 }}>
          <Field label="Remarks">
            <TextArea rows={2} value={u.rem} onChange={set('rem')} />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button kind="primary" size="lg" onClick={save}>Save invoice</Button>
          <Button onClick={() => nav('/register')}>Cancel</Button>
          <span className="field-error" style={{ fontSize: 13 }}>{u.err}</span>
        </div>
      </Card>

      <div style={{ flex: '1 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Card pad={14}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 600 }}>
              <FileBadge kind="PDF" /> Invoice PDF copy
            </div>
            <label className="small muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              Simulated read
              <Select value={readAs} ariaLabel="Simulated PDF read result" options={Object.keys(READ_RESULT)} onChange={(v) => setReadAs(v as PdfRead)} />
            </label>
          </div>
          {!u.pdf && (
            <DropZone accept=".pdf,application/pdf" onFiles={dropPdf} style={{ marginTop: 8 }}>
              Drop the invoice PDF here, or click to choose
            </DropZone>
          )}
          {u.pdf && (
            <div style={{ marginTop: 8, fontSize: 12.5 }}>
              <span className="mono">{pdfFile?.name ?? 'Delhivery_EXJ2629356.pdf'}</span>{' '}
              <span className="muted">
                · {pdfFile ? kb(pdfFile.size) : '412 KB'} · {me} · {NOW} · <a onClick={() => toast('Preview opened')}>Preview</a> ·{' '}
                <a onClick={() => toast('File downloaded')}>Download</a> ·{' '}
                <a onClick={() => { setPdfFile(null); up({ pdf: '', auto: '' }); }}>Remove</a>
              </span>
            </div>
          )}
          {u.pdf === 'reading' && <div style={{ marginTop: 10 }}><Reading>Reading invoice PDF…</Reading></div>}
          {u.pdf === 'fail' && (
            <div className="warn-bar" style={{ background: 'var(--red-bg)', color: 'var(--red-fg)' }}>Could not read this PDF. Enter the amount by hand.</div>
          )}
          {read && (
            <>
              <div className="muted" style={{ marginTop: 10, fontSize: 12.5 }}>
                {u.pdf === 'warn' ? 'Read with 2 fields to check.' : 'Read with high confidence on every field.'} Values shown are the prototype's sample invoice.
              </div>
              {extractedFields(u).map((x) => {
                const p = pill(x.check ? 'amber' : 'green');
                return (
                  <div key={x.l} className="ext-row">
                    <div className="muted">{x.l}</div>
                    <div>
                      <div style={{ fontWeight: 500 }}>{x.v}</div>
                      <div className="snip">{x.snip}</div>
                    </div>
                    <div className="box-tag" style={{ justifySelf: 'end', background: p.bg, color: p.fg }}>{x.check ? '⚠ check' : '✓ high'}</div>
                  </div>
                );
              })}
              <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <Button
                  kind="primary"
                  onClick={() =>
                    up({ no: PDF_SAMPLE.no, date: PDF_SAMPLE.date, amt: PDF_SAMPLE.total.toFixed(2), m: 'Nov 2026', mHint: 'Dated 1st–7th, so the billing month defaults to Nov 2026.', err: '' })
                  }
                >
                  Re-apply PDF values
                </Button>
                <span className="muted" style={{ fontSize: 12.5 }}>Details were filled automatically. Edit any field by hand.</span>
              </div>
            </>
          )}
        </Card>

        <Card pad={14}>
          <div style={{ fontWeight: 600 }}>
            <FileBadge kind="XLS" /> Invoice raw Excel <span className="muted" style={{ fontWeight: 400, fontSize: 12.5 }}>· the courier's line-level file</span>
          </div>
          {!u.raw ? (
            <DropZone
              accept=".xlsx,.xls,.csv"
              padding={16}
              style={{ marginTop: 8 }}
              onFiles={(f) => {
                setRawFile(f[0] ?? null);
                up({ raw: true });
              }}
            >
              Drop the raw Excel here, or click to choose
            </DropZone>
          ) : (
            <>
              <div style={{ marginTop: 8, fontSize: 12.5 }}>
                <span className="mono">{rawFile?.name ?? 'Delhivery_Nov2026_raw.xlsx'}</span>{' '}
                <span className="muted">
                  · {rawFile ? kb(rawFile.size) : '186 KB'} · {me} · {NOW} · <a onClick={() => toast('Preview opened')}>Preview</a> ·{' '}
                  <a onClick={() => toast('File downloaded')}>Download</a>
                </span>
              </div>
              <div style={{ marginTop: 8, fontSize: 13 }}>1,842 rows · 1,842 AWBs · amount column sum {inr(185826.4)} <span className="muted">(sample)</span></div>
              <div className="box-tag" style={{ marginTop: 6, display: 'inline-block', fontSize: 12.5, padding: '2px 8px', ...toneStyle(xc.tone) }}>{xc.t}</div>
            </>
          )}
        </Card>

        <Card pad={14}>
          <div style={{ fontWeight: 600 }}>
            <FileBadge kind="XLS" /> Verified invoice Excel
          </div>
          <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>
            Uploaded later, after the audit, from the invoice page. It gets a "Verified by · date" stamp.
          </div>
        </Card>
      </div>
    </div>
  );
}

const toneStyle = (t: Parameters<typeof pill>[0]) => {
  const p = pill(t);
  return { background: p.bg, color: p.fg };
};

function Bulk({ onRestart }: { onRestart: () => void }) {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast, setMonth } = useUi();
  const nav = useNavigate();
  const later = useTimers();
  const [st, setSt] = useState<'' | 'reading' | 'ok'>('');
  const confirm = () => {
    update((d) =>
      BULK_SAMPLE.forEach(([id, co, amt]) => {
        if (!d.inv.find((i) => i.id === id)) addInvoice(d, me, { id, cr: 'EK', acct: co, co, m: 'Nov 2026', d: '03 Dec 2026', amt });
      }),
    );
    setMonth('Nov 2026');
    nav('/register');
    toast('3 invoices uploaded');
  };
  return (
    <Card style={{ marginTop: 14 }}>
      {st === '' && (
        <DropZone
          multiple
          accept=".pdf,application/pdf"
          padding={40}
          onFiles={() => {
            setSt('reading');
            later(() => setSt('ok'), 1400);
          }}
        >
          Drop several invoice PDFs here, or click to choose
        </DropZone>
      )}
      {st === 'reading' && <Reading>Reading 3 invoice PDFs…</Reading>}
      {st === 'ok' && (
        <>
          <div style={{ fontWeight: 600 }}>
            Review 3 invoices <span className="muted" style={{ fontWeight: 400 }}>· sample PDFs for the prototype</span>
          </div>
          <div style={{ overflow: 'auto', marginTop: 8 }}>
            <div style={{ minWidth: 860, fontSize: 13 }} role="table">
              <div className="bulk-grid head" role="row">
                <div>PDF file</div><div>Invoice no</div><div>Courier</div><div>Company</div><div>Date</div><div>Month</div><div className="r">Total amount</div><div>Read</div>
              </div>
              {BULK_SAMPLE.map(([no, co, amt, check]) => (
                <div key={no} className="bulk-grid" role="row">
                  <div className="mono ell" style={{ fontSize: 12 }}>Ekart_{co}_Nov26.pdf</div>
                  <div className="mono" style={{ fontSize: 12.5 }}>{no}</div>
                  <div>{data.couriers.EK.n}</div>
                  <div>{co}</div>
                  <div>03 Dec 2026</div>
                  <div>Nov 2026</div>
                  <div className="r">{inr(amt)}</div>
                  <div><span className="box-tag" style={toneStyle(check ? 'amber' : 'green')}>{check ? '⚠ check' : '✓ high'}</span></div>
                </div>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <Button kind="primary" size="lg" onClick={confirm}>Confirm all 3</Button>
            <Button onClick={onRestart}>Start over</Button>
          </div>
        </>
      )}
    </Card>
  );
}
