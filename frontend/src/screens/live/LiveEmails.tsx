/**
 * The real email pages, on the backend's email API (backend/app/routers/api_email.py):
 *  - DisputeEmails  : the courier dispute emails of a reconciliation run, dry run and send (Weight Disputes › Dispute Emails)
 *  - LiveMailHistory: every email attempt from the database (sent, failed, not sent, dry run), pending emails, retry
 *  (Courier Mail IDs and the dispute email template are on the Settings pages, screens/settings/SettingsPages.tsx.)
 *  - LiveMailAccount: the Gmail / SMTP settings (never the password) and a connection test that sends nothing
 * The backend decides what may go out: open, verified disputes only (never on-hold or provisional ones), real
 * addresses only, approved runs only, and nothing at all while its sending switch is off. Send, retry, the SMTP
 * test and saving settings need a signed-in Admin or Finance account; for anyone else those controls are hidden.
 */
import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  api,
  emailDraftAttachmentUrl,
  emailLogAttachmentUrl,
  type EmailDraftInfo,
  type EmailDrafts,
  type EmailHistory,
  type EmailLogRow,
  type EmailRun,
  type EmailStatus,
  type RunReadiness,
} from '../../api/client';
import { DataTable, type Column } from '../../components/DataTable';
import { Modal } from '../../components/Modal';
import { Button, Card, Notice, PageHeader, Pill } from '../../components/ui';
import { inr } from '../../lib/money';
import { canPressSend, excludedLines, RUN_STATUS, statusLabel } from '../../live/emailModel';
import { LiveGate, useLive } from '../../live/LiveProvider';
import { BACKEND_TO_FRONT, fmtUtc } from '../../live/liveModel';
import { useData } from '../../store/data';
import { useUi } from '../../store/ui';

function useCourierName() {
  const { data } = useData();
  return (code: string) => data.couriers[BACKEND_TO_FRONT[code] as keyof typeof data.couriers]?.n ?? code;
}

/** Page frame: header, then the backend sign-in gate until the backend is reachable. */
function Live({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  const live = useLive();
  return (
    <main className="page">
      <PageHeader title={title} sub={sub} />
      {live.ready ? children : <LiveGate>{null}</LiveGate>}
    </main>
  );
}

const Err = ({ text }: { text: string }) => (text ? <Notice tone="red" style={{ marginTop: 12 }}>{text}</Notice> : null);

function SwitchNotice({ on }: { on: boolean }) {
  return on ? null : (
    <Notice tone="amber" style={{ marginTop: 12 }}>
      Email sending is switched <b>OFF</b> in the backend (EMAIL_SENDING_ENABLED=false). Nothing is sent: a send is only logged as "Not sent". Dry runs work.
    </Notice>
  );
}

function ViewOnlyNotice({ show, what }: { show: boolean; what: string }) {
  return show ? <Notice tone="blue" style={{ marginTop: 12 }}>You can view {what}. Changing or sending needs a signed-in Admin or Finance account.</Notice> : null;
}

// ================================================================ Dispute Emails (the composer)

const SUB_SEND = 'Dispute emails per courier, built by the backend from a reconciliation run, with the Excel list of disputes attached. Only open, verified disputes go out: on-hold and provisional disputes are never included.';

export function DisputeEmails() {
  return (
    <Live title="Dispute Emails" sub={SUB_SEND}>
      <DisputeEmailsBody />
    </Live>
  );
}

function DisputeEmailsBody() {
  const { onApiError } = useLive();
  const { toast } = useUi();
  const name = useCourierName();
  const [runs, setRuns] = useState<EmailRun[] | null>(null);
  const [runId, setRunId] = useState<number | null>(null);
  const [d, setD] = useState<EmailDrafts | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    api.emailRuns().then((r) => {
      setRuns(r.runs);
      setRunId((cur) => cur ?? r.runs.find((x) => !x.is_test_data)?.id ?? r.runs[0]?.id ?? null);
    }, (e) => setErr(onApiError(e)));
  }, [onApiError]);

  const load = useCallback(async () => {
    if (runId == null) return;
    try {
      setD(await api.emailDrafts(runId));
      setErr('');
    } catch (e) {
      setErr(onApiError(e));
    }
  }, [runId, onApiError]);
  useEffect(() => void load(), [load]);

  const act = async (courier: string, mode: 'dry_run' | 'send', confirm = '') => {
    if (runId == null) return;
    setBusy(courier + mode);
    try {
      const r = await api.sendEmails({ runId, courier, mode, confirm });
      toast((mode === 'send' ? 'Send: ' : 'Dry run: ') + r.results.map((x) => name(x.courier) + ' ' + statusLabel(x.status)[0].toLowerCase()).join(' · '));
      setErr('');
      await load();
    } catch (e) {
      setErr(onApiError(e));
    } finally {
      setBusy('');
    }
  };

  if (runs && !runs.length) return <Card style={{ marginTop: 14 }}><div className="muted">No reconciliation run yet.</div></Card>;
  const sendable = d ? d.drafts.filter((x) => x.sendable) : [];
  const excl = d ? excludedLines(d.excluded, name) : [];
  return (
    <>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
        <select className="inp" style={{ maxWidth: 420 }} aria-label="Reconciliation run" value={runId ?? ''} onChange={(e) => setRunId(Number(e.target.value))}>
          {(runs ?? []).map((r) => <option key={r.id} value={r.id}>#{r.id} · {r.period} · {r.label.slice(0, 60)}{r.is_test_data ? ' (TEST DATA)' : ''}</option>)}
        </select>
        {d && <Pill tone={d.run.sendable ? 'green' : 'amber'}>{RUN_STATUS[d.run.status] ?? d.run.status}</Pill>}
        <Link to="/mails" className="small">Mail History</Link>
      </div>
      <Err text={err} />
      {d && runId != null && <ReadyPanel runId={runId} status={d.run.status} onChanged={load} />}
      {d && (
        <>
          <SwitchNotice on={d.sending_enabled} />
          <ViewOnlyNotice show={!d.can_send} what="these emails" />
          {!d.run.sendable && (
            <Notice tone="amber" style={{ marginTop: 12 }}>
              {d.run.is_test_data ? 'This run uses test data: real sending is blocked.' : 'This run is not approved for emails. Real sending needs it marked "ready to dispute" first; dry runs work.'}
            </Notice>
          )}
          {excl.length > 0 && (
            <Card style={{ marginTop: 12 }}>
              <div style={{ fontWeight: 600 }}>Kept out of every email (never sent)</div>
              <ul style={{ margin: '6px 0 0 18px', fontSize: 13 }}>{excl.map((l) => <li key={l}>{l}</li>)}</ul>
              <div className="muted small" style={{ marginTop: 6 }}>Provisional disputes go out only after the courier's rate card is verified and the run is reconciled again. On-hold disputes are never emailed.</div>
            </Card>
          )}
          {d.drafts.length === 0 ? (
            <Card style={{ marginTop: 12 }}><div className="muted">No dispute can be emailed for this run.</div></Card>
          ) : (
            d.drafts.map((x) => <DraftCard key={x.courier} d={x} all={d} name={name(x.courier)} busy={busy} act={act} />)
          )}
          {d.can_send && sendable.length > 1 && <SendAll d={d} n={sendable.length} busy={busy} act={act} />}
        </>
      )}
    </>
  );
}

function DraftCard({ d, all, name, busy, act }: { d: EmailDraftInfo; all: EmailDrafts; name: string; busy: string; act: (c: string, m: 'dry_run' | 'send', confirm?: string) => void }) {
  const [typed, setTyped] = useState('');
  const [preview, setPreview] = useState(false);
  const ok = canPressSend({ canSend: all.can_send, sendable: d.sendable, sendingEnabled: all.sending_enabled, typed, word: all.confirm_word });
  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 700 }}>{name}</span>
        <span className="muted">{d.disputes.toLocaleString('en-IN')} disputes · {inr(d.amount)}</span>
        {d.sent_before && <Pill small tone="green">Sent before</Pill>}
        {d.problems.map((p) => <Pill small tone="red" key={p}>{p}</Pill>)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr', gap: '3px 10px', fontSize: 13, marginTop: 8 }}>
        <span className="muted">To</span><span>{d.to.join(', ') || '–'}</span>
        <span className="muted">CC</span><span>{d.cc.join(', ') || '–'}</span>
        <span className="muted">Reply-To</span><span>{d.reply_to || '–'}</span>
        <span className="muted">Subject</span><span>{d.subject}</span>
        <span className="muted">Attachment</span>
        <span><a href={emailDraftAttachmentUrl(all.run.id, d.courier)}>{d.attachment}</a> <span className="muted">({d.attachment_kb} KB)</span></span>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
        <Button size="sm" onClick={() => setPreview(!preview)}>{preview ? 'Hide email' : 'Preview email'}</Button>
        {all.can_send && (
          <>
            <Button size="sm" disabled={!!busy} onClick={() => act(d.courier, 'dry_run')}>{busy === d.courier + 'dry_run' ? 'Working…' : 'Dry run'}</Button>
            <div style={{ flex: 1 }} />
            <input className="inp" style={{ width: 130 }} aria-label={'Type ' + all.confirm_word + ' to send to ' + name} placeholder={'type ' + all.confirm_word}
              value={typed} disabled={!d.sendable || !all.sending_enabled} onChange={(e) => setTyped(e.target.value)} />
            <Button kind="primary" size="sm" disabled={!ok || !!busy}
              title={!all.sending_enabled ? 'Email sending is switched off in the backend' : !d.sendable ? d.problems.join('; ') : ''}
              onClick={() => { act(d.courier, 'send', typed); setTyped(''); }}>
              {busy === d.courier + 'send' ? 'Sending…' : 'Send to ' + name}
            </Button>
          </>
        )}
      </div>
      {preview && <iframe title={'Email to ' + name} sandbox="" srcDoc={d.body_html} style={{ width: '100%', height: 300, border: '1px solid var(--line)', borderRadius: 8, marginTop: 10, background: '#fff' }} />}
    </Card>
  );
}

function SendAll({ d, n, busy, act }: { d: EmailDrafts; n: number; busy: string; act: (c: string, m: 'dry_run' | 'send', confirm?: string) => void }) {
  const [typed, setTyped] = useState('');
  const ok = canPressSend({ canSend: d.can_send, sendable: true, sendingEnabled: d.sending_enabled, typed, word: d.confirm_word });
  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 600 }}>All {n} couriers that can be sent</span>
        <div style={{ flex: 1 }} />
        <input className="inp" style={{ width: 130 }} aria-label={'Type ' + d.confirm_word + ' to send all'} placeholder={'type ' + d.confirm_word} value={typed}
          disabled={!d.sending_enabled} onChange={(e) => setTyped(e.target.value)} />
        <Button kind="primary" size="sm" disabled={!ok || !!busy} onClick={() => { act('', 'send', typed); setTyped(''); }}>Send all</Button>
      </div>
    </Card>
  );
}

// ================================================================ Mark ready to dispute

const READY_REASON: Record<string, string> = {
  sendable: 'Can be emailed',
  duplicate: 'Duplicate AWB (kept out)',
  'on hold': 'On hold (kept out)',
  'provisional (rate card not verified)': 'Provisional: rate card not verified (kept out)',
  'already emailed': 'Already emailed',
};

/** Admin / Finance only: move a draft run to "ready to dispute" (type READY) or back to draft. Sends nothing. */
function ReadyPanel({ runId, status, onChanged }: { runId: number; status: string; onChanged: () => Promise<void> | void }) {
  const { user, onApiError } = useLive();
  const { toast } = useUi();
  const [r, setR] = useState<RunReadiness | null>(null);
  const [open, setOpen] = useState<'ready' | 'draft' | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const canChange = user?.role === 'admin' || user?.role === 'finance';

  useEffect(() => {
    setR(null);
    api.runReadiness(runId).then(setR, (e) => setErr(onApiError(e)));
  }, [runId, status, onApiError]);

  if (!r || !(status === 'draft' || status === 'ready_to_dispute')) return null;
  const keys = Object.keys(r.counts).sort((a, b) => (a === 'sendable' ? -1 : b === 'sendable' ? 1 : r.counts[b] - r.counts[a]));
  const total = keys.reduce((s, k) => s + r.counts[k], 0);
  const blocked = r.run.is_test_data ? 'This run uses test data: it cannot be marked ready.' : total === 0 ? 'This run has no disputes.' : '';

  const save = async () => {
    setBusy(true);
    try {
      const to = open === 'ready' ? 'ready_to_dispute' : 'draft';
      await api.setRunStatus(runId, to, open === 'ready' ? typed.trim() : '');
      toast(to === 'draft' ? 'Run #' + runId + ' is back to draft' : 'Run #' + runId + ' marked ready to dispute. Nothing was emailed.');
      setOpen(null);
      setTyped('');
      setErr('');
      await onChanged();
    } catch (e) {
      setErr(onApiError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 600 }}>Approval for courier emails</span>
        <Pill tone={status === 'ready_to_dispute' ? 'green' : 'amber'}>{RUN_STATUS[status] ?? status}</Pill>
        <div style={{ flex: 1 }} />
        {canChange && status === 'draft' && <Button kind="primary" size="sm" disabled={!!blocked} onClick={() => setOpen('ready')}>Mark ready to dispute</Button>}
        {canChange && status === 'ready_to_dispute' && <Button size="sm" onClick={() => setOpen('draft')}>Back to draft</Button>}
      </div>
      <table className="tbl" style={{ marginTop: 8, fontSize: 13 }}>
        <tbody>
          {keys.map((k) => (
            <tr key={k}><td>{READY_REASON[k] ?? k.charAt(0).toUpperCase() + k.slice(1)}</td><td className="num">{r.counts[k].toLocaleString('en-IN')}</td><td className="num">{inr(r.amounts[k] ?? 0)}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="muted small" style={{ marginTop: 6 }}>
        Marking a run ready only approves it. It sends no email, and it does not approve, settle or close any dispute.
        {!canChange && ' Changing this needs a signed-in Admin or Finance account.'}
      </div>
      {blocked && <Notice tone="amber" style={{ marginTop: 8 }}>{blocked}</Notice>}
      <Err text={err} />
      {open && (
        <Modal title={open === 'ready' ? 'Mark run #' + runId + ' ready to dispute' : 'Move run #' + runId + ' back to draft'} onClose={() => setOpen(null)}
          footer={<>
            <Button onClick={() => setOpen(null)}>Cancel</Button>
            <Button kind="primary" disabled={busy || (open === 'ready' && typed.trim() !== 'READY')} onClick={save}>{open === 'ready' ? 'Mark ready' : 'Back to draft'}</Button>
          </>}>
          {open === 'ready' ? (
            <>
              <p>{(r.counts.sendable ?? 0).toLocaleString('en-IN')} disputes ({inr(r.amounts.sendable ?? 0)}) could then be emailed from this page. {(total - (r.counts.sendable ?? 0)).toLocaleString('en-IN')} stay out.</p>
              {!r.email_sending_enabled && <p className="muted small">Email sending is OFF in the backend, so nothing can be sent even after this.</p>}
              <label className="small">Type READY to confirm</label>
              <input className="inp" aria-label="Type READY to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </>
          ) : (
            <p>The run will no longer be approved for emails. Nothing else changes.</p>
          )}
        </Modal>
      )}
    </Card>
  );
}

// ================================================================ Mail History

const SUB_HIST = 'Every courier email attempt from the database: sent, failed, not sent (switch off or blocked) and dry runs. Pending = approved runs with disputes not emailed yet.';
const PAGE = 100;

export function LiveMailHistory() {
  return (
    <Live title="Mail History" sub={SUB_HIST}>
      <HistoryBody />
    </Live>
  );
}

function HistoryBody() {
  const { onApiError } = useLive();
  const { toast } = useUi();
  const name = useCourierName();
  const [h, setH] = useState<EmailHistory | null>(null);
  const [rows, setRows] = useState<EmailLogRow[]>([]);
  const [status, setStatus] = useState('');
  const [courier, setCourier] = useState('');
  const [err, setErr] = useState('');
  const [view, setView] = useState<EmailLogRow | null>(null);
  const [retry, setRetry] = useState<EmailLogRow | null>(null);

  const load = useCallback(async (offset: number) => {
    try {
      const r = await api.emailHistory({ status, courier, offset, limit: PAGE });
      setH(r);
      setRows((old) => (offset ? [...old, ...r.rows] : r.rows));
      setErr('');
    } catch (e) {
      setErr(onApiError(e));
    }
  }, [status, courier, onApiError]);
  useEffect(() => void load(0), [load]);

  const open = async (r: EmailLogRow) => {
    try {
      setView((await api.emailLog(r.id)).row);
    } catch (e) {
      setErr(onApiError(e));
    }
  };

  const cols: Column<EmailLogRow>[] = [
    { key: 'at', head: 'Date', width: '150px', text: (r) => (r.at ? fmtUtc(r.at) : '–') },
    { key: 'courier', head: 'Courier', width: '140px', text: (r) => name(r.courier) },
    { key: 'run', head: 'Run', width: '60px', align: 'right', text: (r) => (r.run_id ? '#' + r.run_id : '–') },
    { key: 'to', head: 'To', width: 'minmax(170px,1fr)', text: (r) => r.to.join(', ') || '–' },
    { key: 'subject', head: 'Subject', width: 'minmax(200px,1.4fr)', text: (r) => r.subject },
    { key: 'disputes', head: 'Disputes', width: '80px', align: 'right', text: (r) => r.disputes },
    { key: 'amount', head: 'Amount', width: '110px', align: 'right', text: (r) => inr(r.amount) },
    { key: 'status', head: 'Status', width: '95px', text: (r) => statusLabel(r.status)[0], render: (r) => <Pill small tone={statusLabel(r.status)[1]}>{statusLabel(r.status)[0]}</Pill> },
    { key: 'why', head: 'Note', width: 'minmax(160px,1fr)', text: (r) => (r.trigger === 'retry' ? 'Retry. ' : '') + (r.error ?? '') },
    {
      key: 'act', head: '', width: '190px', noExport: true, interactive: true, text: () => '',
      render: (r) => (
        <span style={{ display: 'flex', gap: 6 }}>
          <Button size="sm" onClick={() => void open(r)}>View</Button>
          {r.has_attachment && <a className="b sm" href={emailLogAttachmentUrl(r.id)}>Excel</a>}
          {h?.can_retry && r.status === 'failed' && !r.dry_run && <Button size="sm" kind="primary" onClick={() => setRetry(r)}>Retry</Button>}
        </span>
      ),
    },
  ];
  const c = h?.counts ?? {};
  const pendingN = (h?.pending ?? []).length;
  return (
    <>
      <Err text={err} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginTop: 14 }}>
        {(['sent', 'failed', 'skipped', 'dry_run'] as const).map((s) => (
          <Card pad={14} key={s}>
            <div className="muted" style={{ fontSize: 12 }}>{statusLabel(s)[0]}</div>
            <div style={{ fontWeight: 700, fontSize: 18 }}>{(c[s] ?? 0).toLocaleString('en-IN')}</div>
          </Card>
        ))}
        <Card pad={14}>
          <div className="muted" style={{ fontSize: 12 }}>Pending</div>
          <div style={{ fontWeight: 700, fontSize: 18 }}>{pendingN.toLocaleString('en-IN')}</div>
        </Card>
      </div>
      {pendingN > 0 && (
        <Card style={{ marginTop: 12 }}>
          <div style={{ fontWeight: 600 }}>Pending: approved runs with disputes not emailed yet</div>
          <ul style={{ margin: '6px 0 0 18px', fontSize: 13 }}>
            {h!.pending.map((p) => <li key={p.run_id + p.courier}>Run #{p.run_id} ({p.period}) · {name(p.courier)} · {p.disputes.toLocaleString('en-IN')} disputes · {inr(p.amount)}</li>)}
          </ul>
          <Link to="/dispute-emails" className="small">Open Dispute Emails</Link>
        </Card>
      )}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
        <select className="inp" style={{ maxWidth: 200 }} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {(['sent', 'failed', 'skipped', 'dry_run'] as const).map((s) => <option key={s} value={s}>{statusLabel(s)[0]}</option>)}
        </select>
        <select className="inp" style={{ maxWidth: 200 }} aria-label="Courier" value={courier} onChange={(e) => setCourier(e.target.value)}>
          <option value="">All couriers</option>
          {Object.keys(BACKEND_TO_FRONT).map((x) => <option key={x} value={x}>{name(x)}</option>)}
        </select>
      </div>
      <DataTable rows={rows} rowKey={(r) => String(r.id)} columns={cols} empty={h && h.total === 0 && !status && !courier ? 'No email has been sent, failed or dry-run yet.' : 'No email matches'} />
      <div className="muted" style={{ fontSize: 13, marginTop: 8, display: 'flex', gap: 10, alignItems: 'center' }}>
        Showing {rows.length.toLocaleString('en-IN')} of {(h?.total ?? 0).toLocaleString('en-IN')}, newest first
        {h && rows.length < h.total && <Button size="sm" onClick={() => void load(rows.length)}>Show more</Button>}
      </div>
      {view && (
        <Modal width={760} onClose={() => setView(null)} title={<span>{name(view.courier)} · <Pill tone={statusLabel(view.status)[1]}>{statusLabel(view.status)[0]}</Pill></span>}
          banner={view.error ? { tone: view.status === 'failed' ? 'red' : 'amber', content: view.error } : undefined}>
          <div style={{ fontSize: 13 }}>
            <div style={{ fontWeight: 600 }}>{view.subject}</div>
            <div className="muted" style={{ marginTop: 4 }}>To: {view.to.join(', ') || '–'} · CC: {view.cc.join(', ') || '–'}</div>
            <iframe title="Email body" sandbox="" srcDoc={view.body_html ?? ''} style={{ width: '100%', height: 320, border: '1px solid var(--line)', borderRadius: 8, marginTop: 10, background: '#fff' }} />
          </div>
        </Modal>
      )}
      {retry && <RetryModal row={retry} name={name(retry.courier)} close={() => setRetry(null)} done={(t) => { toast(t); setRetry(null); void load(0); }} />}
    </>
  );
}

function RetryModal({ row, name, close, done }: { row: EmailLogRow; name: string; close: () => void; done: (t: string) => void }) {
  const { onApiError } = useLive();
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.retryEmail(row.id, typed);
      done('Retry for ' + name + ': ' + statusLabel(r.row.status)[0].toLowerCase() + (r.row.error ? ' (' + r.row.error + ')' : ''));
    } catch (e) {
      setErr(onApiError(e));
      setBusy(false);
    }
  };
  return (
    <Modal title={'Retry the failed email to ' + name} onClose={close}
      footer={<><Button kind="primary" disabled={typed.trim() !== 'SEND' || busy} onClick={() => void go()}>{busy ? 'Sending…' : 'Retry'}</Button><Button onClick={close}>Cancel</Button></>}>
      <div style={{ fontSize: 13 }}>
        The email is built again from run #{row.run_id}'s current disputes: disputes emailed, closed, put on hold or provisional since then are left out. It is logged as a new attempt.
        <div style={{ marginTop: 10 }}><input className="inp" aria-label="Type SEND to retry" placeholder="type SEND" value={typed} onChange={(e) => setTyped(e.target.value)} /></div>
        {err && <div className="field-error" role="alert" style={{ marginTop: 8 }}>{err}</div>}
      </div>
    </Modal>
  );
}

// ================================================================ Mail Account (SMTP)

export function LiveMailAccount() {
  return (
    <Live title="Mail Account" sub="The Gmail / SMTP account the backend sends from. Set in backend/.env; the password is never shown.">
      <AccountBody />
    </Live>
  );
}

function AccountBody() {
  const { onApiError } = useLive();
  const [s, setS] = useState<EmailStatus | null>(null);
  const [err, setErr] = useState('');
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.emailStatus().then(setS, (e) => setErr(onApiError(e)));
  }, [onApiError]);
  const run = async () => {
    setBusy(true);
    try {
      setTest(await api.smtpTest());
    } catch (e) {
      setErr(onApiError(e));
    } finally {
      setBusy(false);
    }
  };
  if (!s) return <Err text={err} />;
  const kv: [string, ReactNode][] = [
    ['SMTP server', s.host + ':' + s.port],
    ['Encryption', s.tls ? 'STARTTLS' : 'none'],
    ['Account', s.user || '–'],
    ['Password', s.password_set ? 'set (hidden)' : 'not set'],
    ['Sends as', (s.from_name ? s.from_name + ' ' : '') + (s.from ? '<' + s.from + '>' : '–')],
    ['Set up', s.configured ? <Pill small tone="green">Yes</Pill> : <Pill small tone="amber">Not complete</Pill>],
    ['Sending switch', s.sending_enabled ? <Pill small tone="green">ON</Pill> : <Pill small tone="amber">OFF</Pill>],
  ];
  return (
    <>
      <Err text={err} />
      <SwitchNotice on={s.sending_enabled} />
      <ViewOnlyNotice show={!s.can_send} what="the mail account" />
      <Card style={{ marginTop: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: '6px 10px', fontSize: 13 }}>
          {kv.map(([k, v]) => <Fragment key={k}><span className="muted">{k}</span><span>{v}</span></Fragment>)}
        </div>
        {s.can_send && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 14, flexWrap: 'wrap' }}>
            <Button kind="primary" disabled={busy} onClick={() => void run()}>{busy ? 'Testing…' : 'Test SMTP connection'}</Button>
            <span className="muted small">Connects and signs in, then disconnects. No email is sent.</span>
          </div>
        )}
        {test && <Notice tone={test.ok ? 'green' : 'red'} style={{ marginTop: 12 }}>{test.message}</Notice>}
      </Card>
    </>
  );
}
