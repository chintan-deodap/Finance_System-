/** On a courier's reconciliation page: that courier's latest REAL extracted invoice, from the backend. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, downloadUrl, type CourierInvoiceRow } from '../api/client';
import { Card, Pill } from '../components/ui';
import { inr } from '../lib/money';
import { useLive } from './LiveProvider';
import { fmtIso, FRONT_TO_BACKEND, latestFor } from './liveModel';

export function LiveInvoicePanel({ cr, name }: { cr: string; name: string }) {
  const live = useLive();
  const [row, setRow] = useState<CourierInvoiceRow | null | undefined>(undefined);
  const supported = !!FRONT_TO_BACKEND[cr];
  useEffect(() => {
    if (!live.ready || !supported) return;
    let stop = false;
    api.courierInvoices().then(
      (r) => !stop && setRow(latestFor(r.rows, cr) ?? null),
      (e) => !stop && (live.onApiError(e), setRow(undefined)),
    );
    return () => {
      stop = true;
    };
  }, [live, cr, supported]);

  let body;
  if (!supported) body = <span className="muted">The backend has no invoice extractor for {name} yet, so only the sample reconciliation below is available.</span>;
  else if (!live.ready)
    body = <span className="muted">{live.status === 'offline' ? 'The backend is not running.' : 'Not signed in to the backend.'} <Link to="/upload">Open Upload Invoice</Link> to see {name}'s real extracted invoice here.</span>;
  else if (row === undefined) body = <span className="muted">Loading from the backend…</span>;
  else if (row === null) body = <span className="muted">No {name} invoice extracted yet. <Link to="/upload">Upload it on Upload Invoice</Link>.</span>;
  else
    body = (
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <span><span className="muted">Invoice </span><span className="mono">{row.invoice_nos.join(', ') || '–'}</span></span>
        <span><b>{row.records.toLocaleString('en-IN')}</b> <span className="muted">rows</span></span>
        <span><span className="muted">Billed </span><b>{inr(row.billed_total)}</b></span>
        {row.control_ok ? <Pill tone="green">Matches invoice total</Pill> : <Pill tone="red">Does not match invoice total</Pill>}
        <span className="muted">Extracted {fmtIso(row.created)}</span>
        {row.file && <a className="b sm green" href={downloadUrl(row.job_id, row.file)} download>⬇ Extracted Excel</a>}
        <Link to={'/upload?job=' + row.job_id} style={{ fontSize: 12.5 }}>Open run</Link>
      </div>
    );
  return (
    <Card pad={14} style={{ marginTop: 14, borderLeft: '3px solid var(--acc)' }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>Real extracted invoice <span className="muted" style={{ fontWeight: 400, fontSize: 12.5 }}>· live from the backend</span></div>
      {body}
    </Card>
  );
}
