/** New Dispute / New Refund Claim: courier, company, month, linked invoices or refund type, Excel read, split. */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { AttachFile, kb } from '../../components/attach';
import { DropZone, Reading } from '../../components/files';
import { Field, Select, TextArea } from '../../components/form';
import { Button, Card } from '../../components/ui';
import { MS, NOW } from '../../lib/calendar';
import { disputePath } from '../../lib/paths';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import type { DisputeModule } from '../../types';
import { afterRead, createDispute, createError, createSplit, duplicateAwbError, mkWdId, newWdForm, newWdView, realColumns, REFUND_TYPES, splitPlan, type NewWdForm } from './disputeModel';

export function NewDispute({ mod }: { mod: DisputeModule }) {
  const loc = useLocation();
  // A new visit starts an empty form, as openNewWd() does.
  return <Form key={loc.key + mod} mod={mod} />;
}

function Form({ mod }: { mod: DisputeModule }) {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const nav = useNavigate();
  const C = data.couriers;
  const [n, setN] = useState<NewWdForm>(() => newWdForm(mod));
  const up = (x: Partial<NewWdForm>) => setN((c) => ({ ...c, ...x }));
  const set = (k: keyof NewWdForm) => (e: { target: { value: string } }) => up({ [k]: e.target.value, err: '' } as Partial<NewWdForm>);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const v = newWdView(data, n);
  const isR = mod === 'rf';
  const [col, setCol] = useState(v.colOptions[0]);

  const drop = (files: File[]) => {
    if (data.demo) {
      up({ file: 'reading' });
      timer.current = window.setTimeout(() => setN((c) => (c.file === 'reading' ? { ...c, ...afterRead(data, c) } : c)), 1200);
      return;
    }
    // Real data: upload the file, let the backend read its sheets (AWBs and column totals), pick the amount column.
    const f = files[0];
    if (!f) return;
    up({ file: 'reading', err: '' });
    void (async () => {
      try {
        const r = await api.uploadFile(f, f.name, 'dispute_file');
        const read = await api.readDisputeFile(r.file.uid);
        const cols = realColumns({ real: { file: r.file, sheets: read.sheets, col: '' } });
        const pick = cols.find((c) => /diff|excess|dispute|claim|amount|charge/i.test(c)) ?? cols[0] ?? '';
        setCol(pick);
        setN((c) => {
          const next = { ...c, real: { file: { uid: r.file.uid, name: r.file.name, size: r.file.size }, sheets: read.sheets, col: pick } };
          return { ...next, ...afterRead(data, next) };
        });
      } catch (e) {
        up({ file: '', err: e instanceof Error ? e.message : 'Could not read the file' });
      }
    })();
  };
  const pickCol = (c: string) => {
    setCol(c);
    if (n.real) up({ real: { ...n.real, col: c }, amt: '' });
  };
  const create = () => {
    const err = createError(n) || duplicateAwbError(data, n);
    if (err) return up({ err });
    const id = mkWdId(data, n.cr, n.co, n.m, n.mod);
    update((d) => createDispute(d, me, n));
    nav(disputePath({ id, mod }));
    toast((isR ? 'Refund claim ' : 'Dispute ') + id + ' created');
  };
  const split = () => {
    const dup = duplicateAwbError(data, n);
    if (dup) return up({ err: dup });
    const plan = splitPlan(data, n);
    update((d) => createSplit(d, me, n));
    nav(disputePath({ id: plan.open, mod: 'wd' }));
    toast(plan.n + ' disputes created');
  };

  return (
    <main className="page">
      <h1 className="page-title">{v.title}</h1>
      <div className="cols">
        <Card className="col-main" style={{ flexBasis: 440 }}>
          <div className="up-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))' }}>
            <Field label="Courier">
              <Select value={n.cr} width="100%" ariaLabel="Courier" options={Object.keys(C).filter((k) => !C[k].v).map((k) => [k, C[k].n] as const)}
                onChange={(x) => up({ cr: x, co: C[x].accts[0][1], inv: {}, file: '', amt: '' })} />
            </Field>
            <Field label="Company">
              <Select value={n.co} width="100%" ariaLabel="Company" options={[...new Set(C[n.cr].accts.map((a) => a[1]))]} onChange={(x) => up({ co: x })} />
            </Field>
            <Field label="Month">
              <Select value={n.m} width="100%" ariaLabel="Month" options={MS} onChange={(x) => up({ m: x, inv: {} })} />
            </Field>
          </div>
          {isR && (
            <div style={{ marginTop: 12 }}>
              <Field label="Refund type" hint="No invoice number is needed for a refund claim.">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {REFUND_TYPES.map((t) => (
                    <button key={t} type="button" className={n.rtype === t ? 'opt big on' : 'opt big'} aria-pressed={n.rtype === t} onClick={() => up({ rtype: t, amt: '' })}>{t}</button>
                  ))}
                </div>
              </Field>
            </div>
          )}
          {!isR && (
            <div style={{ marginTop: 12 }}>
              <div className="field-label">Linked invoice number(s)</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {v.invs.map((i) => (
                  <button key={i.id} type="button" className={i.on ? 'opt mono on' : 'opt mono'} aria-pressed={i.on} style={{ fontSize: 12.5 }}
                    onClick={() => up({ inv: { ...n.inv, [i.id]: !i.on } })}>{i.t}</button>
                ))}
                {!v.invs.length && <span className="muted" style={{ fontSize: 13 }}>No invoices of this courier in this month.</span>}
              </div>
            </div>
          )}
          <div className="up-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', marginTop: 12 }}>
            <Field label="Reference no (ours or the courier's)">
              <input className="inp" value={n.ref} onChange={set('ref')} />
            </Field>
            <Field label="Total amount">
              <input className="inp right" value={n.amt} onChange={set('amt')} placeholder="0.00" inputMode="decimal" />
            </Field>
          </div>
          <div style={{ marginTop: 12 }}>
            <div className="field-label">Supporting PDFs / proofs (photos, scale images)</div>
            {data.demo ? (
              <button type="button" className="attach" style={{ width: '100%', color: 'var(--mut)', fontSize: 13 }} onClick={() => up({ proofs: n.proofs + 1 })}>{v.proofT}</button>
            ) : (
              <AttachFile purpose="proof" multiple value={n.proofFiles ?? []} empty="Click to add PDFs, photos or scale images"
                onChange={(x) => up({ proofFiles: x, proofs: x.length })} />
            )}
          </div>
          <div style={{ marginTop: 12 }}>
            <Field label="Remarks">
              <TextArea rows={2} value={n.rem} onChange={set('rem')} />
            </Field>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button kind="primary" size="lg" onClick={create}>{v.createT}</Button>
            <span className="mono muted" style={{ fontSize: 12.5 }}>{v.idT}</span>
            <span className="field-error" style={{ fontSize: 13 }} role={n.err ? 'alert' : undefined}>{n.err}</span>
          </div>
        </Card>

        <Card pad={14} style={{ flex: '1 1 380px', minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{v.fileT}</div>
          {n.file === '' && (
            <DropZone accept=".xlsx,.xls,.csv" padding={26} style={{ marginTop: 8 }} onFiles={drop}>
              Drop the Excel file here, or click to choose
            </DropZone>
          )}
          {n.file === '' && n.err && !data.demo && <div className="field-error" role="alert" style={{ marginTop: 8, fontSize: 13 }}>{n.err}</div>}
          {n.file === 'reading' && <div style={{ marginTop: 10 }}><Reading>{data.demo ? 'Reading sheets…' : 'Uploading and reading the sheets…'}</Reading></div>}
          {n.file === 'ok' && (
            <>
              <div style={{ marginTop: 8, fontSize: 12.5 }}>
                <span className="mono">{v.fileName}</span> <span className="muted">· {n.real ? kb(n.real.file.size) : '94 KB'} · {me} · {NOW}</span>
                {n.real && <> · <a onClick={() => up({ file: '', real: undefined, inv: {}, amt: '' })}>Choose another file</a></>}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, fontSize: 13, flexWrap: 'wrap' }}>
                <span className="muted">Amount column</span>
                <Select value={col} ariaLabel="Amount column" options={v.colOptions.length ? v.colOptions : ['(no number columns)']} onChange={pickCol} />
                <span className="muted small">{n.real ? 'Totals below use this column' : v.colNote}</span>
              </div>
              <div style={{ marginTop: 10, fontSize: 13 }} role="table">
                <div className="sheet-grid head" role="row"><div>Sheet</div><div className="r">AWBs</div><div className="r">Total</div><div>Matches</div></div>
                {v.sheets.map((s) => (
                  <div key={s.name} className="sheet-grid" role="row">
                    <div className="mono ell" style={{ fontSize: 12.5 }}>{s.name}</div>
                    <div className="r">{s.awb}</div>
                    <div className="r">{s.total}</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>{s.match}</div>
                  </div>
                ))}
                {v.skipped.length > 0 && <div className="muted small" style={{ padding: '4px 8px' }}>Left out (no AWBs): {v.skipped.join(', ')}</div>}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 8, fontWeight: 600, flexWrap: 'wrap', gap: 6 }}>
                  <span>{v.sumT}</span>
                  <a onClick={() => up({ amt: v.tot.toFixed(2), err: '' })}>Use as dispute amount</a>
                </div>
              </div>
              {v.canSplit && (
                <div className="warn-bar" style={{ marginTop: 8, padding: '10px 12px', background: 'var(--blue-bg)', color: 'var(--blue-fg)' }}>
                  {v.splitT}
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <Button kind="primary" onClick={split}>Create {v.sheets.length} disputes</Button>
                    <Button onClick={() => up({ noSplit: true, amt: v.tot.toFixed(2) })}>Keep as one</Button>
                  </div>
                </div>
              )}
            </>
          )}
        </Card>
      </div>
    </main>
  );
}
