/**
 * Fills the app's own pages with real rows from the backend (the app no longer starts with demo data):
 *   invoices  ← every invoice in the latest extraction of each courier (/api/invoices; needs sign-in)
 *   uploads   ← the extraction history (/api/extract/history; needs sign-in)
 *   audit     ← the backend audit log (/api/audit; this PC, or an admin elsewhere: only asked for then)
 * Loaded when the backend answers, again after signing in or out, and on every page change (so a new
 * extraction shows up). Payments, payment requests, manual disputes, refunds and settings are loaded and saved by
 * LiveRecords.tsx; courier dispute emails by the Dispute Emails pages. A slim bar at the bottom says what is shown.
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api/client';
import { useData } from '../store/data';
import { useUi } from '../store/ui';
import { useLive } from './LiveProvider';
import { latestMonth, toAppAudit, toAppInvoices, toAppUploads } from './liveModel';
import { unsavedInvoiceStates, withSavedInvoiceState } from './LiveRecords';

export function LiveDataSync() {
  const live = useLive();
  const { data, update } = useData();
  const { setMonth, setDash } = useUi();
  const { pathname } = useLocation();
  const seq = useRef(0);
  const monthSet = useRef(false);
  const [info, setInfo] = useState<{ invoices: number; error: string } | null>(null);
  const [hidden, setHidden] = useState(false);
  const signedIn = live.ready; // signed in, or on this PC (no sign-in needed)
  const online = live.ready || live.status === 'signed-out';
  // The audit log is for an admin (or this PC without sign-in); asking for it otherwise only gets refused.
  const canAudit = live.status === 'local' || live.user?.role === 'admin';

  useEffect(() => {
    if (data.demo || !online) return;
    const mine = ++seq.current; // only the newest load is applied
    void (async () => {
      const [inv, hist, aud] = await Promise.allSettled([
        signedIn ? api.invoices() : Promise.reject(new Error('signed out')),
        signedIn ? api.history() : Promise.reject(new Error('signed out')),
        canAudit ? api.audit(500) : Promise.reject(new Error('admin only')),
      ]);
      if (mine !== seq.current) return;
      update((d) => {
        if (inv.status === 'fulfilled') {
          const unsaved = unsavedInvoiceStates(d.inv); // an edit made a moment ago whose save has not run yet
          d.inv = toAppInvoices(inv.value.rows, d.couriers);
          withSavedInvoiceState(d, unsaved); // payments, deductions, company and remarks saved in the backend
        } else if (!signedIn) d.inv = [];
        d.uploads = hist.status === 'fulfilled' ? toAppUploads(hist.value.rows) : signedIn ? d.uploads : [];
        d.audit = aud.status === 'fulfilled' ? toAppAudit(aud.value.rows) : [];
      });
      if (inv.status === 'fulfilled') {
        const m = latestMonth(toAppInvoices(inv.value.rows, data.couriers));
        if (m && !monthSet.current) {
          monthSet.current = true;
          setMonth(m);
          setDash({ m });
        }
        setInfo({ invoices: inv.value.rows.length, error: '' });
      } else setInfo({ invoices: 0, error: signedIn && inv.reason instanceof Error ? inv.reason.message : '' });
    })();
    // data.couriers is settings and does not change while loading; leaving it out avoids reloading on every edit.
  }, [data.demo, online, signedIn, canAudit, pathname, update, setMonth, setDash]);

  if (data.demo || hidden || live.status === 'checking') return null;
  const text =
    live.status === 'offline'
      ? 'The backend is not running, so no data is shown. Start everything with "npm run dev".'
      : !signedIn
        ? 'Signed out: sign in again to see the data.'
        : info?.error
          ? 'Could not load the invoices: ' + info.error
          : 'Real data: ' + (info ? info.invoices + ' invoices from the latest courier extractions' : 'loading invoices…') +
            '. Payments, disputes, refunds, credit notes, reminders and settings are saved in the backend database. Email sending is controlled by the backend (Dispute Emails).';
  return (
    <div className="no-print" role="status" style={{ position: 'fixed', left: 216, right: 0, bottom: 0, zIndex: 40, display: 'flex', gap: 10, alignItems: 'center', padding: '6px 16px', fontSize: 12.5, background: 'var(--blue-bg, #eef3ff)', color: 'var(--blue-fg, #1d3f8f)', borderTop: '1px solid var(--line, #dde3ee)' }}>
      <span style={{ flex: 1 }}>{text}</span>
      <button type="button" aria-label="Hide this message" onClick={() => setHidden(true)} style={{ border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 15 }}>×</button>
    </div>
  );
}
