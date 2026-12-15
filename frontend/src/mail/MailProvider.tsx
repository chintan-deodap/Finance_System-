/**
 * One mail composer and one mail viewer for the whole app. Screens call useMail().compose(kind, ref)
 * or useMail().view(mailId); the modals render over the current screen.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmailChips } from '../components/form';
import { Modal } from '../components/Modal';
import { Button, Pill } from '../components/ui';
import { useData } from '../store/data';
import { useSession } from '../store/session';
import { useUi } from '../store/ui';
import { finishSend, internalToast, KIND_SEND, KIND_TITLE, mailView, openDraft, sendInternal, sendToast, type Draft, type MailKind } from './mailModel';

interface MailApi {
  compose: (kind: MailKind, ref: string) => void;
  view: (id: string) => void;
}

const Ctx = createContext<MailApi | null>(null);

export function useMail(): MailApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('useMail must be used inside <MailProvider>');
  return c;
}

/** Real data: the prototype composer never opens, so nothing is ever "sent" in the browser. Courier dispute emails are
 *  sent by the backend from Weight Disputes › Dispute Emails (screens/live/LiveEmails.tsx); other mails (payments,
 *  manual disputes) are not connected to the backend. */
export const NOT_CONNECTED = 'Not sent: email sending from this page is off. Send it from your own mailbox. Courier dispute emails for reconciliation runs are on Weight Disputes › Dispute Emails.';
/** Same message, for the dispute pages' own buttons. */
export const EMAIL_OFF = NOT_CONNECTED;

export function MailProvider({ children }: { children: ReactNode }) {
  const { data } = useData();
  const { toast } = useUi();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const compose = useCallback((kind: MailKind, ref: string) => {
    if (!data.demo) {
      toast(NOT_CONNECTED);
      return;
    }
    setDraft(openDraft(data, kind, ref));
  }, [data, toast]);
  const view = useCallback((id: string) => setViewId(id), []);
  const api = useMemo(() => ({ compose, view }), [compose, view]);
  return (
    <Ctx.Provider value={api}>
      {children}
      {draft && <Composer draft={draft} setDraft={setDraft} />}
      {viewId && <Viewer id={viewId} close={() => setViewId(null)} />}
    </Ctx.Provider>
  );
}

function Composer({ draft: c, setDraft }: { draft: Draft; setDraft: (d: Draft | null) => void }) {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const up = (x: Partial<Draft>) => setDraft({ ...c, ...x });
  const timer = useRef<number>();
  const latest = useRef(c);
  latest.current = c;
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const finish = (draft: boolean) => {
    const cur = latest.current;
    const t = sendToast(data, cur, draft);
    update((d) => finishSend(d, me, cur, draft));
    setDraft(null);
    toast(t);
  };
  const send = () => {
    if (c.sending) return;
    if (!c.to.length) return up({ err: 'Add at least one To address.' });
    up({ sending: true, err: '' });
    timer.current = window.setTimeout(() => finish(false), 900);
  };

  return (
    <Modal
      title={KIND_TITLE[c.kind]}
      width={800}
      onClose={() => setDraft(null)}
      banner={data.mailMode === 'Save only' ? { tone: 'amber', content: 'Save only mode: nothing is sent. The mail is saved to Mail History. Change the mode in Settings › Mail Account.' } : undefined}
      footer={
        <>
          <Button kind="primary" size="lg" onClick={send} disabled={c.sending}>{c.sending ? 'Sending…' : KIND_SEND[c.kind]}</Button>
          {c.kind === 'payc' && (
            <Button
              onClick={() => {
                const t = internalToast(data);
                update((d) => sendInternal(d, me, c.ref));
                toast(t);
              }}
            >
              Send payment update to internal finance team
            </Button>
          )}
          <div style={{ flex: 1 }} />
          <Button onClick={() => finish(true)} disabled={c.sending}>Save draft</Button>
          <Button onClick={() => up({ preview: !c.preview })}>{c.preview ? 'Edit' : 'Preview'}</Button>
        </>
      }
    >
      <div className="comp-grid">
        <div className="muted" style={{ paddingTop: 5 }}>To</div>
        <EmailChips value={c.to} onChange={(to) => up({ to, err: '' })} onError={(err) => up({ err })} />
        <div className="muted" style={{ paddingTop: 5 }}>CC</div>
        <EmailChips tone="grey" value={c.cc} onChange={(cc) => up({ cc, err: '' })} onError={(err) => up({ err })} />
        <div className="muted" style={{ paddingTop: 7 }}>Subject</div>
        <input className="inp" style={{ fontWeight: 500 }} aria-label="Subject" value={c.subj} onChange={(e) => up({ subj: e.target.value })} />
      </div>
      {c.preview ? (
        <div className="mail-body" style={{ marginTop: 10, maxHeight: 320 }}>{c.body}</div>
      ) : (
        <textarea className="inp" aria-label="Body" rows={13} value={c.body} onChange={(e) => up({ body: e.target.value })} style={{ marginTop: 10, padding: 10, resize: 'vertical', fontSize: 13, lineHeight: 1.5 }} />
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 10, fontSize: 13 }}>
        <span className="muted">Attachments</span>
        {c.att.map((a, k) => (
          <button key={a.n + k} type="button" className="att-chip" aria-pressed={a.on} style={{ opacity: a.on ? 1 : 0.55 }}
            onClick={() => up({ att: c.att.map((x, j) => (j === k ? { n: x.n, on: !x.on } : x)) })}>
            <span className={a.on ? 'chk on' : 'chk'} style={{ width: 13, height: 13, fontSize: 9 }}>{a.on ? '✓' : ''}</span>
            <span className="mono" style={{ fontSize: 12 }}>{a.n}</span>
          </button>
        ))}
        <a onClick={() => up({ att: c.att.concat([{ n: 'attachment_' + (c.att.length + 1) + '.pdf', on: true }]) })}>Add file</a>
      </div>
      {c.err && <div className="field-error" style={{ marginTop: 8, fontSize: 13 }} role="alert">{c.err}</div>}
    </Modal>
  );
}

function Viewer({ id, close }: { id: string; close: () => void }) {
  const { data } = useData();
  const nav = useNavigate();
  const m = data.mails.find((x) => x.id === id);
  if (!m) return null;
  const v = mailView(m);
  return (
    <Modal
      width={720}
      onClose={close}
      title={
        <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>{v.type}</span>
          <Pill tone={v.tone}>{v.st}</Pill>
          <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>{v.dt} · {v.by}</span>
        </span>
      }
      banner={
        v.bounced
          ? {
              tone: 'red',
              content: (
                <>
                  Bounced: {v.reason} ·{' '}
                  <a style={{ color: 'var(--red-fg)', textDecoration: 'underline' }} onClick={() => { close(); nav('/settings/mail-ids'); }}>Fix address in Courier Mail IDs</a>
                </>
              ),
            }
          : undefined
      }
    >
      <div style={{ fontSize: 13 }}>
        <div style={{ fontWeight: 600, fontSize: 14.5 }}>{v.subj}</div>
        <div className="muted" style={{ marginTop: 6 }}>To: {v.to}</div>
        <div className="muted">CC: {v.cc}</div>
        <div className="mail-body" style={{ marginTop: 12, maxHeight: 340 }}>{v.body}</div>
        <div className="muted" style={{ marginTop: 10 }}>Attachments: {v.att}</div>
      </div>
    </Modal>
  );
}
