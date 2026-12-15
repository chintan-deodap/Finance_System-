/** Dispute / refund claim page: status stepper, actions, mail thread · files · history, Money and Reminders. */
import { useState } from 'react';
import { EMAIL_OFF, useMail } from '../../mail/MailProvider';
import { AttachFile } from '../../components/attach';
import { TODAY } from '../../lib/calendar';
import { Link, useParams } from 'react-router-dom';
import { EmailChips } from '../../components/form';
import { Modal } from '../../components/Modal';
import { UnderlineTabs } from '../../components/tabs';
import { Button, Card, CourierLogo, Kv, Pill } from '../../components/ui';
import { pill } from '../../lib/colors';
import { invoicePath } from '../../lib/paths';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import type { Dispute } from '../../types';
import { NotFound } from '../Placeholder';
import {
  cnView, disputeActions, disputeView, finalView, findW, logReminderSent, markRaised, newCnForm, newFinalForm, REFUND_TYPES, reminderCard, reminderToast,
  saveCn, saveFinal, sendReminder, setFreq, setRecipients, setRefundType, setStart, setTime, toggleSkip, togglePause,
  type CnForm, type FinalForm,
} from './disputeModel';

export function DisputePage() {
  const { id = '' } = useParams();
  const { data } = useData();
  const w = findW(data, id);
  return w ? <Body key={w.id} id={w.id} /> : <NotFound />;
}

function Body({ id }: { id: string }) {
  const { data, update } = useData();
  const { me, can } = useSession();
  const { toast } = useUi();
  const w = findW(data, id)!;
  const v = disputeView(data, w);
  const isR = w.mod === 'rf';
  const mail = useMail();
  const [tab, setTab] = useState('thread');
  const [fin, setFin] = useState<FinalForm | null>(null);
  const [cnf, setCnf] = useState<CnForm | null>(null);
  const [raise, setRaise] = useState<{ date: string; subj: string } | null>(null);
  const real = !data.demo;
  // Real data: email sending from these pages is off, so "Send dispute mail" records that it was sent from your mailbox.
  const acts = disputeActions(w, (k) => can(k)).map((a) => (real && a.key === 'mail' ? { ...a, t: isR ? 'Mark refund claim raised' : 'Mark dispute raised' } : a));
  const lines = v.lines[tab];

  const act = (k: string) => {
    if (k === 'final') setFin(newFinalForm());
    else if (k === 'cn') setCnf(newCnForm(w));
    else if (k === 'mail') real ? setRaise({ date: TODAY, subj: '' }) : mail.compose(isR ? 'rfr' : 'wdr', w.id);
    else if (real) toast(EMAIL_OFF);
    else mail.compose('cnreq', w.id);
  };

  return (
    <main className="page">
      <Link to={v.backTo} style={{ fontSize: 13 }}>{v.backT}</Link>
      <Card style={{ marginTop: 10, display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <CourierLogo cr={w.cr} size={38} radius={8} />
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="muted" style={{ fontSize: 13 }}>{v.party}</div>
          <h1 className="mono" style={{ fontSize: 20, fontWeight: 500, margin: 0 }}>{w.id}</h1>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
            {v.tags.map((t) => (
              <span key={t} className="box-tag" style={{ border: '1px solid var(--bd)', fontWeight: 400, fontSize: 12, padding: '1px 8px' }}>{t}</span>
            ))}
            {w.inv.map((x) =>
              data.inv.find((i) => i.id === x) ? (
                <Link key={x} to={invoicePath(x)} className="mono" style={{ fontSize: 12.5 }}>{x}</Link>
              ) : (
                <a key={x} className="mono" style={{ fontSize: 12.5 }}>{x}</a>
              ),
            )}
            {isR &&
              REFUND_TYPES.map((t) => (
                <button key={t} type="button" title="Change refund type" className={w.rtype === t ? 'opt pillish on' : 'opt pillish'} aria-pressed={w.rtype === t}
                  disabled={!can('wd')}
                  onClick={() => {
                    if (w.rtype === t) return;
                    update((d) => setRefundType(d, me, w.id, t));
                    toast('Refund type: ' + t);
                  }}
                >
                  {t}
                </button>
              ))}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <Pill tone={v.tone} style={{ fontSize: 12.5, padding: '2px 9px' }}>{v.st}</Pill>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{v.remLine}</div>
          <div className="no-print" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8, flexWrap: 'wrap' }}>
            {acts.map((a) => (
              <Button key={a.key} kind={a.primary ? 'primary' : 'default'} size="lg" onClick={() => act(a.key)}>{a.t}</Button>
            ))}
          </div>
        </div>
      </Card>

      <Card className="stepper" style={{ marginTop: 14, display: 'flex', padding: '16px 16px 14px' }}>
        {v.steps.map((s) => (
          <div key={s.n} style={{ flex: 1, minWidth: 0 }} aria-current={s.cur ? 'step' : undefined}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <span className="step-dot" style={{ background: s.on ? s.color : 'transparent', color: s.on ? 'var(--sf)' : 'var(--mut)', borderColor: s.on ? s.color : 'var(--bd)' }}>{s.n}</span>
              <div style={{ flex: 1, height: 2, margin: '0 6px', background: s.n === 4 ? 'transparent' : s.done ? s.color : 'var(--bd)' }} />
            </div>
            <div style={{ marginTop: 6, fontWeight: s.cur ? 600 : 400 }}>{s.t}</div>
            <div className="muted small">{s.d}</div>
          </div>
        ))}
      </Card>
      {v.notes.map((n, k) => {
        const p = pill(n.tone);
        return <div key={k} className="warn-bar" style={{ fontWeight: 500, background: p.bg, color: p.fg }}>{n.t}</div>;
      })}

      <div className="cols">
        <Card pad={0} className="col-main" style={{ flexBasis: 460 }}>
          <div style={{ padding: '0 8px' }}>
            <UnderlineTabs inCard value={tab} onChange={setTab} tabs={v.tabs.map(([value, label]) => ({ value, label }))} />
          </div>
          <div style={{ padding: '6px 14px 14px' }}>
            {lines.map((l) => (
              <div key={l.key} className={l.mailId || l.download || l.href ? 'line click' : 'line'} style={{ alignItems: 'flex-start' }}
                onClick={() => (l.href ? window.open(l.href, '_blank') : l.download ? toast(real ? 'This file was not uploaded to the backend' : 'Downloaded ' + l.download) : l.mailId ? mail.view(l.mailId) : undefined)}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div className="line-a">{l.a}</div>
                  <div className="muted" style={{ fontSize: 12.5 }}>{l.b}</div>
                  {l.c && <div style={{ fontSize: 13, marginTop: 3 }}>{l.c}</div>}
                </div>
                {l.pill && <Pill tone={l.tone}>{l.pill}</Pill>}
              </div>
            ))}
            {!lines.length && v.linesEmpty[tab] && <div className="muted" style={{ padding: '22px 0' }}>{v.linesEmpty[tab]}</div>}
          </div>
        </Card>
        <div style={{ flex: '1 1 320px', maxWidth: 420, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Card pad={14}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Money</div>
            <div>
              {v.money.map((m) => <Kv key={m.l} label={m.l} value={m.v} strong={m.strong} />)}
            </div>
          </Card>
          <Reminders w={w} />
        </div>
      </div>

      {fin && <FinalModal w={w} f={fin} setF={setFin} />}
      {cnf && <CnModal w={w} c={cnf} setC={setCnf} />}
      {raise && (
        <Modal title={(isR ? 'Refund claim raised · ' : 'Dispute raised · ') + w.id} onClose={() => setRaise(null)}
          footer={<Button kind="primary" size="lg" onClick={() => { update((d) => markRaised(d, me, w.id, raise.date, raise.subj)); setRaise(null); toast(w.id + ' marked raised. Reminders are scheduled (tracked, not sent).'); }}>Mark raised</Button>}>
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
            Email sending from this app is off, so the app does not send this to the courier. Send the {isR ? 'refund claim' : 'dispute'} from your own mailbox first, then record it
            here. The status moves to Raised and reminders are scheduled from Settings › Reminder Defaults; they are listed on Reminders but not sent.
          </div>
          <div className="form-grid" style={{ marginTop: 12 }}>
            <label>
              <div className="field-label">Date sent</div>
              <input className="inp" value={raise.date} onChange={(e) => setRaise({ ...raise, date: e.target.value })} />
            </label>
            <label>
              <div className="field-label">Mail subject (optional)</div>
              <input className="inp" value={raise.subj} onChange={(e) => setRaise({ ...raise, subj: e.target.value })} />
            </label>
          </div>
        </Modal>
      )}
    </main>
  );
}

function Reminders({ w }: { w: Dispute }) {
  const { data, update } = useData();
  const { me, can } = useSession();
  const { toast } = useUi();
  const rc = reminderCard(data, w);
  const edit = can('wd');
  const st = pill(rc.tone);
  return (
    <Card pad={14}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontWeight: 600 }}>Reminders</span>
        <span className="pill" style={{ background: st.bg, color: st.fg }}>{rc.stateT}</span>
      </div>
      {rc.msg && <div className="muted" style={{ marginTop: 8, fontSize: 13 }}>{rc.msg}</div>}
      {rc.active && (
        <fieldset disabled={!edit} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="field-label" style={{ margin: '10px 0 4px' }}>Frequency</div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            {[3, 5, 7].map((f) => (
              <button key={f} type="button" className={rc.freq === f ? 'opt on' : 'opt'} aria-pressed={rc.freq === f} onClick={() => update((d) => setFreq(d, me, w.id, f))}>
                Every {f} days
              </button>
            ))}
            <CustomDays value={rc.custom} onDays={(n) => update((d) => setFreq(d, me, w.id, n))} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
            <label>
              <div className="field-label">Start date</div>
              <input className="inp" style={{ padding: '6px 8px' }} value={rc.start} onChange={(e) => update((d) => setStart(d, w.id, e.target.value))} />
            </label>
            <label>
              <div className="field-label">Send time (IST)</div>
              <input className="inp" style={{ padding: '6px 8px' }} value={rc.time} onChange={(e) => update((d) => setTime(d, w.id, e.target.value))} />
            </label>
          </div>
          <button type="button" className="chk-row" style={{ marginTop: 10 }} onClick={() => update((d) => toggleSkip(d, me, w.id))} aria-pressed={rc.skip}>
            <span className={rc.skip ? 'chk on' : 'chk'} style={{ width: 15, height: 15, fontSize: 10 }}>{rc.skip ? '✓' : ''}</span>
            Skip Sundays
          </button>
          <div className="field-label" style={{ margin: '10px 0 4px' }}>Recipients · same mail thread ("Re: …")</div>
          <EmailChips tone="grey" placeholder="Add, press Enter" value={rc.to} onChange={(to) => update((d) => setRecipients(d, w.id, to))} onError={toast} />
          <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: 'var(--sf2)' }}>
            <div className="muted small">Next reminder</div>
            <div style={{ fontWeight: 600 }}>{rc.nextT}</div>
            <div className="muted" style={{ fontSize: 12.5 }}>{rc.nextSub}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <Button
              onClick={() => {
                const willPause = !w.rem!.paused;
                update((d) => togglePause(d, me, w.id));
                toast(willPause ? 'Reminders paused' : 'Reminders resumed');
              }}
            >
              {rc.pauseT}
            </Button>
            {data.demo ? (
              <Button kind="primary" onClick={() => { const t = reminderToast(data, w); update((d) => sendReminder(d, me, w.id)); toast(t); }}>Send now</Button>
            ) : (
              <Button kind="primary" title="Email sending is off: record a reminder you sent from your own mailbox" onClick={() => { update((d) => logReminderSent(d, me, w.id)); toast('Reminder recorded as sent'); }}>Mark reminder sent</Button>
            )}
          </div>
          {!data.demo && <div className="muted small" style={{ marginTop: 6 }}>Email sending is off: the app tracks reminders but does not send them.</div>}
        </fieldset>
      )}
      {rc.log.length > 0 && (
        <>
          <div className="field-label" style={{ margin: '12px 0 2px' }}>Past reminders</div>
          {rc.log.map((l) => {
            const p = pill(l.tone);
            return (
              <div key={l.n} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '6px 0', borderTop: '1px solid var(--bd2)', fontSize: 13 }}>
                <div>
                  <div>Reminder {l.n}</div>
                  <div className="muted small">{l.d} · {l.to}</div>
                </div>
                <span className="pill sm" style={{ background: p.bg, color: p.fg }}>{l.st}</span>
              </div>
            );
          })}
        </>
      )}
    </Card>
  );
}

/** "Custom days": typed freely; any positive whole number sets the frequency. Cleared when 3/5/7 is picked. */
function CustomDays({ value, onDays }: { value: string; onDays: (n: number) => void }) {
  const [t, setT] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value === '' || parseInt(t, 10) !== parseInt(value, 10)) setT(value);
  }
  return (
    <input className="inp" style={{ width: 96, padding: '4px 8px' }} aria-label="Custom days" placeholder="Custom days" value={t} inputMode="numeric"
      onChange={(e) => {
        setT(e.target.value);
        const n = parseInt(e.target.value, 10);
        if (n > 0) onDays(n);
      }}
    />
  );
}

function FinalModal({ w, f, setF }: { w: Dispute; f: FinalForm; setF: (f: FinalForm | null) => void }) {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const v = finalView(w, f);
  const set = (k: keyof FinalForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value, err: '' });
  const save = () => {
    if (v.err) return setF({ ...f, err: v.err });
    update((d) => saveFinal(d, me, w.id, f));
    setF(null);
    toast('Dispute finalised. Reminders stopped');
  };
  return (
    <Modal
      title={v.title}
      onClose={() => setF(null)}
      footer={
        <>
          <Button kind="primary" size="lg" onClick={save}>{v.saveT}</Button>
          <span className="field-error" style={{ fontSize: 13 }} role={f.err ? 'alert' : undefined}>{f.err}</span>
        </>
      }
    >
      <div className="form-grid">
        <div>
          <div className="field-label">Original amount</div>
          <div className="inp right" style={{ background: 'var(--sf2)', borderColor: 'var(--bd2)' }}>{v.orig}</div>
        </div>
        <label>
          <div className="field-label">Accepted by courier</div>
          <input className="inp right" value={f.acc} onChange={set('acc')} placeholder="0.00" autoFocus inputMode="decimal" />
        </label>
        <label>
          <div className="field-label">Rejected (auto = original − accepted)</div>
          <input className="inp right" value={v.rej} onChange={set('rej')} inputMode="decimal" />
        </label>
        <label>
          <div className="field-label">Final amount received / adjusted</div>
          <input className="inp right" value={f.recv} onChange={set('recv')} inputMode="decimal" />
        </label>
        <label>
          <div className="field-label">Finalisation date</div>
          <input className="inp" value={f.date} onChange={set('date')} />
        </label>
        <div>
          <div className="field-label">Courier's final reply</div>
          {data.demo ? (
            <button type="button" className="attach" style={{ width: '100%', padding: '7px 9px', color: 'var(--mut)', fontSize: 13 }} onClick={() => setF({ ...f, reply: !f.reply })}>{v.replyT}</button>
          ) : (
            <AttachFile purpose="reply" value={f.replyFile ? [f.replyFile] : []} empty="Click to attach the mail (PDF, EML, MSG) or a screenshot"
              onChange={(x) => setF({ ...f, replyFile: x[0], reply: !!x[0] })} />
          )}
        </div>
        <label style={{ gridColumn: '1/3' }}>
          <div className="field-label">Remarks</div>
          <input className="inp" value={f.rem} onChange={set('rem')} />
        </label>
        {v.notes.map((n, k) => {
          const p = pill(n.tone);
          return <div key={k} className="warn-bar" style={{ gridColumn: '1/3', margin: 0, padding: '8px 11px', fontWeight: 500, background: p.bg, color: p.fg }}>{n.t}</div>;
        })}
      </div>
    </Modal>
  );
}

function CnModal({ w, c, setC }: { w: Dispute; c: CnForm; setC: (c: CnForm | null) => void }) {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const v = cnView(w, c);
  const set = (k: keyof CnForm) => (e: { target: { value: string } }) => setC({ ...c, [k]: e.target.value, err: '' });
  const save = () => {
    if (v.err) return setC({ ...c, err: v.err });
    update((d) => saveCn(d, me, w.id, c));
    setC(null);
    toast('Credit note ' + c.no.trim() + ' recorded');
  };
  return (
    <Modal
      title={'CN Received · ' + w.id}
      onClose={() => setC(null)}
      footer={
        <>
          <Button kind="primary" size="lg" onClick={save}>Save as CN Received</Button>
          <span className="field-error" style={{ fontSize: 13 }} role={c.err ? 'alert' : undefined}>{c.err}</span>
        </>
      }
    >
      <div className="form-grid">
        <label style={{ gridColumn: '1/3' }}>
          <div className="field-label">CN number</div>
          <input className="inp mono" value={c.no} onChange={set('no')} autoFocus />
        </label>
        <label>
          <div className="field-label">CN date</div>
          <input className="inp" value={c.date} onChange={set('date')} />
        </label>
        <label>
          <div className="field-label">CN amount · accepted {v.accT}</div>
          <input className="inp right" value={c.amt} onChange={set('amt')} placeholder="0.00" inputMode="decimal" />
        </label>
        <div>
          <div className="field-label">CN PDF copy (required)</div>
          {data.demo ? (
            <button type="button" className="attach" style={{ width: '100%', padding: '7px 9px', color: 'var(--mut)', fontSize: 13 }} onClick={() => setC({ ...c, pdf: !c.pdf, err: '' })}>{v.pdfT}</button>
          ) : (
            <AttachFile purpose="cn_pdf" value={c.pdfFile ? [c.pdfFile] : []} empty="Click to attach the CN PDF" onChange={(x) => setC({ ...c, pdfFile: x[0], pdf: !!x[0], err: '' })} />
          )}
        </div>
        <div>
          <div className="field-label">CN Excel file (optional)</div>
          {data.demo ? (
            <button type="button" className="attach" style={{ width: '100%', padding: '7px 9px', color: 'var(--mut)', fontSize: 13 }} onClick={() => setC({ ...c, xls: !c.xls })}>{v.xlsT}</button>
          ) : (
            <AttachFile purpose="cn_xls" value={c.xlsFile ? [c.xlsFile] : []} empty="Click to attach an Excel" onChange={(x) => setC({ ...c, xlsFile: x[0], xls: !!x[0] })} />
          )}
        </div>
        <label style={{ gridColumn: '1/3' }}>
          <div className="field-label">Remarks</div>
          <input className="inp" value={c.rem} onChange={set('rem')} />
        </label>
        {v.diff && <div className="warn-bar" style={{ gridColumn: '1/3', margin: 0, padding: '8px 11px', fontWeight: 500, background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>{v.diff}</div>}
      </div>
    </Modal>
  );
}
