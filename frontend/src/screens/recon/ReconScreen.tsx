/** Courier Invoice Reconciliation (one courier): upload, KPI chips, AWB table, push flagged to Weight Disputes, upload history. */
import { useNavigate } from 'react-router-dom';
import { LiveInvoicePanel } from '../../live/LiveInvoicePanel';
import { LiveRecon } from '../live/LiveRecon';
import { LiveReconUpload, ReconUploadLog } from '../live/LiveReconUpload';
import { useState } from 'react';
import { sampleForFront, sampleUrl } from '../../live/samples';
import { DropZone } from '../../components/files';
import { Button, Card, CourierLogo, Pill } from '../../components/ui';
import { useExport } from '../../hooks/useExport';
import { courierTint } from '../../lib/colors';
import { disputePath } from '../../lib/paths';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import { clearRecon, pushPlan, pushRecon, reconCsv, reconView, sampleTemplate, simRecon, simReconToast } from './reconModel';

export function ReconScreen({ cr }: { cr: string }) {
  const { data, update } = useData();
  const { me, can } = useSession();
  const { toast } = useUi();
  const nav = useNavigate();
  const ex = useExport();
  const v = reconView(data, cr);
  const [runKey, setRunKey] = useState(0);
  const canUpload = can('upload');
  // Couriers the backend extracts get their real invoice layout; BlueDart keeps the prototype's generic template.
  const sampleFile = sampleForFront(cr);
  const sample = () => {
    const t = sampleTemplate(data, cr);
    ex.excel(t.name, t.heads, t.rows);
  };
  const push = () => {
    const p = pushPlan(data, cr);
    if (!p.flagged.length) return toast('No weight discrepancies to dispute');
    update((d) => pushRecon(d, me, cr));
    nav(disputePath({ id: p.id, mod: 'wd' }));
    toast('Weight dispute ' + p.id + ' created from ' + p.flagged.length + ' flagged AWBs');
  };

  return (
    <main className="page">
      <div className="ph">
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          <CourierLogo cr={cr} size={34} radius={9} />
          <div>
            <h1 className="page-title">{v.name} · Invoice reconciliation</h1>
            <div className="page-sub">{data.demo ? 'Upload the courier invoice and reconcile booked vs charged weight against the ship panel' : 'The extracted invoice, checked line by line against real Ship Portal bookings'}</div>
          </div>
        </div>
        {v.rec && (
          <div className="ph-actions no-print">
            {canUpload && <Button onClick={() => { update((d) => clearRecon(d, cr)); toast('Ready for a fresh ' + v.name + ' upload'); }}>Re-upload</Button>}
            <Button kind="excel" onClick={() => { const t = reconCsv(data, cr); ex.excel(t.name, t.heads, t.rows); }}>Export Excel</Button>
            {can('wd') && <Button kind="primary" onClick={push}>Push flagged to Weight Disputes ({v.rec.flagN})</Button>}
          </div>
        )}
      </div>

      <LiveInvoicePanel cr={cr} name={v.name} />

      {!v.rec && !data.demo && (
        <>
          <LiveReconUpload cr={cr} name={v.name} onDone={() => setRunKey((k) => k + 1)} />
          <LiveRecon key={'r' + runKey} cr={cr} name={v.name} />
          <ReconUploadLog key={'l' + runKey} cr={cr} name={v.name} />
        </>
      )}

      {!v.rec && data.demo && (
        <div style={{ marginTop: 16 }}>
          {canUpload ? (
            <DropZone accept=".xlsx,.xls" padding={46} style={{ borderRadius: 16, background: 'var(--sf)' }}
              onFiles={() => { const t = simReconToast(data, cr); update((d) => simRecon(d, me, cr)); toast(t); }}>
              <div style={{ width: 46, height: 46, borderRadius: 12, background: courierTint(data.couriers, cr, 13), display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 22 }} aria-hidden="true">📄</div>
              <div style={{ fontWeight: 600, fontSize: 15, marginTop: 10, color: 'var(--ink)' }}>Drop {v.name} invoice Excel here</div>
              <div style={{ marginTop: 3 }}>or click to browse (.xlsx, .xls)</div>
              <div className="small" style={{ marginTop: 6 }}>The file is not read yet: the table shows the prototype's 11 sample AWBs for {v.name}.</div>
            </DropZone>
          ) : (
            <div className="placeholder">No {v.name} invoice reconciled yet. Your role cannot upload one.</div>
          )}
          <div style={{ marginTop: 10, textAlign: 'center' }}>
            {sampleFile ? (
              <a style={{ fontSize: 13 }} href={sampleUrl(sampleFile.file)} download title={'Real ' + sampleFile.name + ' layout with fictional rows · ' + sampleFile.note}>
                ⬇ Download sample template
              </a>
            ) : (
              <a style={{ fontSize: 13 }} onClick={sample} title="No extractor for this courier yet: generic column list">⬇ Download sample template</a>
            )}
          </div>
        </div>
      )}

      {v.rec && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
            {v.rec.chips.map((c) => (
              <Card key={c.l} pad={0} style={{ flex: '1 1 150px', minWidth: 0, borderRadius: 14, padding: '12px 14px' }}>
                <div className="muted small">{c.l}</div>
                <div className="tile-v" style={{ fontSize: 19, color: c.accent ? 'var(--acc)' : 'var(--ink)' }}>{c.v}</div>
              </Card>
            ))}
          </div>
          <div className="muted" style={{ marginTop: 8, fontSize: 12.5 }}>{v.rec.file} · reconciled {v.rec.when}</div>
          <div className="card" style={{ marginTop: 12, overflow: 'auto', maxHeight: 'calc(100vh - 380px)' }}>
            <div style={{ minWidth: 900, fontSize: 13 }} role="table" aria-label={v.name + ' reconciliation'}>
              <div className="recon-grid head" role="row">
                <div>AWB</div><div className="r">Panel wt</div><div className="r">Courier wt</div><div className="r">Weight Δ</div><div className="r">Expected</div><div className="r">Charged</div><div className="r">Δ amount</div><div>Status</div>
              </div>
              {v.rec.rows.map((r) => (
                <div key={r.awb} className="recon-grid" role="row">
                  <div className="mono ell" style={{ fontSize: 12.5 }}>{r.awb}</div>
                  <div className="r">{r.pw}</div><div className="r">{r.cw}</div><div className="r" style={{ fontWeight: 500 }}>{r.dw}</div>
                  <div className="r">{r.exp}</div><div className="r">{r.chg}</div><div className="r" style={{ fontWeight: 500 }}>{r.dc}</div>
                  <div><Pill tone={r.tone}>{r.st}</Pill></div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {v.logs.length > 0 && (
        <>
          <div style={{ marginTop: 18, fontWeight: 600 }}>{v.name} upload history</div>
          <div className="card" style={{ marginTop: 8, overflow: 'auto' }}>
            <div style={{ minWidth: 700, fontSize: 13 }} role="table" aria-label={v.name + ' upload history'}>
              <div className="rlog-grid head" role="row"><div>Uploaded</div><div>Type</div><div>File</div><div className="r">Rows</div><div className="r">Flagged</div><div>By</div></div>
              {v.logs.map((l, k) => (
                <div key={l.d + l.file + k} className="rlog-grid" role="row">
                  <div>{l.d}</div><div>{l.type}</div><div className="mono ell" style={{ fontSize: 12 }}>{l.file}</div>
                  <div className="r">{l.rows}</div><div className="r">{l.flag}</div><div className="muted">{l.by}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </main>
  );
}
