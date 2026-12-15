/** Settings pages: Courier Mail IDs, Mail Templates, Mail Account, Reminder Defaults. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type CourierEmailConfig } from '../../api/client';
import { LiveGate, useLiveOptional } from '../../live/LiveProvider';
import { FRONT_TO_BACKEND } from '../../live/liveModel';
import { EMAIL_OFF } from '../../mail/MailProvider';
import { CheckRow, Select } from '../../components/form';
import { Button, Card, CourierChip, CourierLogo, PageHeader } from '../../components/ui';
import { isEmail } from '../../components/form';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import { mIds, ovs } from '../../store/selectors';
import type { MailIdTab, ReminderDefaults, TemplateKind } from '../../types';
import {
  addMailId, addOverride, addRemOverride, MAIL_MODES, MAIL_TABS, mailFields, mailIdError, putBackMailId, REM_OPTS, REM_SKIPS,
  removeMailId, removeOverride, removeRemOverride, resetTemplate, sendTestMail, setMailMode, setRemDef, setTemplate, takeMailId,
  templateView, testMailToast, toggleRemDef, type MailField,
} from './settingsModel';

// ---------- Courier Mail IDs ----------

interface Adding {
  key: string;
  val: string;
  err: string;
  /** When editing an existing address: where it came from, to put it back on cancel. */
  from?: { j: number; v: string };
}

const MAIL_IDS_SUB = 'These addresses pre-fill the payment, weight dispute and refund claim mail composers. Click an address to edit it.';
const MAIL_IDS_SUB_REAL = 'Weight Dispute addresses are the ones the backend uses for the courier dispute emails (Weight Disputes › Dispute Emails). Payment and Refund addresses are saved for those mails. Click an address to edit it.';

/** Real data: each courier's dispute email settings from the backend (To, CC, Reply-To, on/off), by app courier code. */
interface RealMail {
  cfg: Record<string, CourierEmailConfig>;
  canEdit: boolean;
  save: (cr: string, patch: Partial<Pick<CourierEmailConfig, 'to' | 'cc' | 'reply_to' | 'enabled'>>) => Promise<string>;
}

export function MailIds() {
  const { data } = useData();
  const live = useLiveOptional();
  const { toast } = useUi();
  const real = !data.demo;
  const [tabs, setTabs] = useState<Record<string, MailIdTab>>({});
  const [adding, setAdding] = useState<Adding | null>(null);
  const [cfg, setCfg] = useState<Record<string, CourierEmailConfig>>({});
  const [canEdit, setCanEdit] = useState(false);
  const [err, setErr] = useState('');
  const ready = !!live?.ready;
  const onApiError = live?.onApiError;
  useEffect(() => {
    if (!real || !ready || !onApiError) return;
    api.emailConfigs().then(
      (r) => {
        setCfg(Object.fromEntries(r.rows.map((x) => [x.courier, x])));
        setCanEdit(r.can_edit);
      },
      (e) => setErr(onApiError(e)),
    );
  }, [real, ready, onApiError]);
  const save = useCallback<RealMail['save']>(
    async (cr, patch) => {
      const code = FRONT_TO_BACKEND[cr];
      const cur = cfg[code];
      if (!cur || !onApiError) return 'No backend settings for this courier';
      const next = { ...cur, ...patch };
      try {
        const r = await api.saveEmailConfig(code, { contact_name: next.contact_name, to: next.to, cc: next.cc, reply_to: next.reply_to, enabled: next.enabled });
        setCfg((o) => ({ ...o, [code]: r.row }));
        return '';
      } catch (e) {
        const m = onApiError(e);
        toast('Not saved: ' + m);
        return m;
      }
    },
    [cfg, onApiError, toast],
  );
  if (real && !ready)
    return (
      <main className="page">
        <PageHeader title="Courier Mail IDs" sub={MAIL_IDS_SUB_REAL} />
        <LiveGate>{null}</LiveGate>
      </main>
    );
  const rm: RealMail | undefined = real ? { cfg, canEdit, save } : undefined;
  return (
    <main className="page">
      <PageHeader title="Courier Mail IDs" sub={real ? MAIL_IDS_SUB_REAL : MAIL_IDS_SUB} />
      {err && <div className="warn-bar" role="alert" style={{ background: 'var(--red-bg)', color: 'var(--red-fg)' }}>{err}</div>}
      <div className="mi-grid">
        {Object.keys(data.couriers).map((cr) => (
          <MailIdCard key={cr} cr={cr} tab={tabs[cr] || 'pay'} setTab={(t) => (setTabs({ ...tabs, [cr]: t }), setAdding(null))} adding={adding} setAdding={setAdding} real={rm} />
        ))}
      </div>
    </main>
  );
}

function MailIdCard({ cr, tab, setTab, adding, setAdding, real }: { cr: string; tab: MailIdTab; setTab: (t: MailIdTab) => void; adding: Adding | null; setAdding: (a: Adding | null) => void; real?: RealMail }) {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const live = useLiveOptional();
  const c = data.couriers[cr];
  const m = mIds(data, cr, tab);
  const [ov, setOv] = useState<{ acct: string; email: string; err: string } | null>(null);
  // Real data: the Weight Dispute tab of a courier the backend reconciles shows the backend's dispute email settings.
  const bcfg = real && tab === 'wd' ? real.cfg[FRONT_TO_BACKEND[cr]] : undefined;
  const canEdit = !real || live?.user?.role === 'admin' || live?.user?.role === 'finance';

  const cancel = (a: Adding, f: MailField) => {
    if (a.from) update((d) => putBackMailId(d, cr, tab, f, a.from!.j, a.from!.v));
    setAdding(null);
  };
  const commit = (a: Adding, f: MailField) => {
    const v = a.val.trim();
    if (!v) return cancel(a, f);
    const err = mailIdError(v);
    if (err) return setAdding({ ...a, err });
    update((d) => addMailId(d, me, cr, tab, f, v));
    setAdding(null);
  };

  return (
    <Card pad={0} style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '12px 14px 0' }}>
        <CourierLogo cr={cr} size={24} radius={8} />
        <span style={{ fontWeight: 600 }}>{c.n}</span>
        <span className="muted" style={{ fontSize: 12.5 }}>{c.v ? 'Vendor' : 'Courier'}</span>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', borderBottom: '1px solid var(--bd)', padding: '10px 14px' }}>
        {MAIL_TABS.map(([k, t]) => (
          <button key={k} type="button" className={tab === k ? 'b primary' : 'b'} aria-pressed={tab === k} onClick={() => setTab(k)} style={{ fontWeight: tab === k ? 600 : 500 }}>{t}</button>
        ))}
      </div>
      <div style={{ padding: '4px 14px 12px' }}>
        {bcfg && real && <BackendWd cr={cr} cfg={bcfg} real={real} />}
        {(bcfg ? mailFields(tab).filter(([f]) => f === 'internal') : mailFields(tab)).map(([f, label]) => {
          const key = cr + '|' + tab + '|' + f;
          const on = adding?.key === key ? adding : null;
          return (
            <div key={f} style={{ marginTop: 10 }}>
              <div className="field-label">{label}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                {m[f].map((t, j) => (
                  <span key={t + j} className="chip" style={{ background: 'var(--accbg)', color: 'var(--acc)' }}>
                    <span title={canEdit ? 'Click to edit' : undefined} style={{ cursor: canEdit ? 'text' : undefined }}
                      onClick={() => {
                        if (!canEdit) return;
                        update((d) => takeMailId(d, cr, tab, f, j));
                        setAdding({ key, val: t, err: '', from: { j, v: t } });
                      }}>{t}</span>
                    {canEdit && <button type="button" title="Delete" aria-label={'Delete ' + t} onClick={() => update((d) => removeMailId(d, me, cr, tab, f, j))}>×</button>}
                  </span>
                ))}
                {!m[f].length && !canEdit && <span className="muted" style={{ fontSize: 12.5 }}>–</span>}
                {!on && canEdit && <a style={{ fontSize: 12.5 }} onClick={() => setAdding({ key, val: '', err: '' })}>+ Add</a>}
                {on && (
                  <>
                    <input autoFocus className="inp" style={{ width: 210, padding: '3px 8px', borderColor: 'var(--acc)', borderRadius: 99, fontSize: 12.5 }}
                      value={on.val} placeholder="name@courier.example, Enter" aria-label={label}
                      onChange={(e) => setAdding({ ...on, val: e.target.value, err: '' })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commit(on, f);
                        if (e.key === 'Escape') cancel(on, f);
                      }} />
                    <a style={{ fontSize: 12.5 }} onClick={() => commit(on, f)}>Save</a>
                    <span className="field-error" style={{ fontSize: 12 }}>{on.err}</span>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {!bcfg && <>
        <div className="muted small" style={{ marginTop: 12 }}>Billing account overrides · added to To when that account is paid</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 4, fontSize: 12.5 }}>
          {ovs(data, cr).map((o, j) => (
            <span key={o.acct + o.email} className="chip" style={{ background: 'var(--grey-bg)', color: 'var(--grey-fg)' }}>
              {o.acct} → {o.email}
              {canEdit && <button type="button" aria-label={'Remove override ' + o.acct} onClick={() => update((d) => removeOverride(d, me, cr, j))}>×</button>}
            </span>
          ))}
          {!ov && canEdit && c.accts.length > 0 && <a onClick={() => setOv({ acct: c.accts[0][0], email: '', err: '' })}>+ Add override</a>}
          {!ov && real && !c.accts.length && <span className="muted">No billing account yet (Settings › Couriers &amp; Accounts)</span>}
          {ov && (
            <>
              <Select value={ov.acct} ariaLabel="Billing account" options={c.accts.map((a) => [a[0], a[0] === a[1] ? a[0] : a[0] + ' → ' + a[1]] as const)} onChange={(v) => setOv({ ...ov, acct: v })} />
              <input className="inp" style={{ width: 200, padding: '5px 8px' }} value={ov.email} placeholder="name@courier.example" aria-label="Override email" onChange={(e) => setOv({ ...ov, email: e.target.value, err: '' })} />
              <a onClick={() => {
                if (!isEmail(ov.email.trim())) return setOv({ ...ov, err: 'Not a valid email address' });
                update((d) => addOverride(d, me, cr, ov.acct, ov.email));
                setOv(null);
              }}>Save</a>
              <a onClick={() => setOv(null)}>Cancel</a>
              <span className="field-error" style={{ fontSize: 12 }}>{ov.err}</span>
            </>
          )}
        </div>
        </>}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--bd2)', flexWrap: 'wrap' }}>
          <span className="muted small">{bcfg ? 'Saved in the backend · used by Weight Disputes › Dispute Emails' : data.mailIds[cr].edited}</span>
          <Button size="sm" onClick={() => {
            // Real data: nothing is sent from this page (the backend's sending switch decides, and only for dispute emails).
            if (real) return toast(EMAIL_OFF);
            const t = testMailToast(data, cr, tab); update((d) => sendTestMail(d, me, cr, tab)); toast(t);
          }}>Send test mail</Button>
        </div>
      </div>
    </Card>
  );
}

/** Real data, Weight Dispute tab: the backend's dispute email addresses for this courier (each change is saved at once). */
function BackendWd({ cr, cfg, real }: { cr: string; cfg: CourierEmailConfig; real: RealMail }) {
  const [add, setAdd] = useState<{ f: 'to' | 'cc' | 'reply'; val: string; err: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const list = (f: 'to' | 'cc' | 'reply') => (f === 'reply' ? (cfg.reply_to ? [cfg.reply_to] : []) : cfg[f]);
  const put = async (f: 'to' | 'cc' | 'reply', next: string[]) => {
    setBusy(true);
    const err = await real.save(cr, f === 'reply' ? { reply_to: next[0] ?? '' } : { [f]: next });
    setBusy(false);
    return err;
  };
  const commit = async () => {
    if (!add) return;
    const v = add.val.trim();
    if (!v) return setAdd(null);
    const e = mailIdError(v);
    if (e) return setAdd({ ...add, err: e });
    const cur = list(add.f);
    if (cur.includes(v)) return setAdd(null);
    const err = await put(add.f, add.f === 'reply' ? [v] : [...cur, v]);
    if (err) setAdd({ ...add, err });
    else setAdd(null);
  };
  const FIELDS: ['to' | 'cc' | 'reply', string][] = [['to', 'Primary email ID(s) · To'], ['cc', 'CC email IDs'], ['reply', 'Reply-To']];
  const problems = cfg.problems.filter((p) => p !== 'switched off');
  return (
    <>
      {FIELDS.map(([f, label]) => (
        <div key={f} style={{ marginTop: 10 }}>
          <div className="field-label">{label}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
            {list(f).map((t) => (
              <span key={t} className="chip" style={{ background: 'var(--accbg)', color: 'var(--acc)' }}>
                <span>{t}</span>
                {real.canEdit && <button type="button" title="Delete" aria-label={'Delete ' + t} disabled={busy} onClick={() => void put(f, list(f).filter((x) => x !== t))}>×</button>}
              </span>
            ))}
            {!list(f).length && !real.canEdit && <span className="muted" style={{ fontSize: 12.5 }}>–</span>}
            {real.canEdit && add?.f !== f && (f !== 'reply' || !cfg.reply_to) && <a style={{ fontSize: 12.5 }} onClick={() => setAdd({ f, val: '', err: '' })}>+ Add</a>}
            {add?.f === f && (
              <>
                <input autoFocus className="inp" style={{ width: 210, padding: '3px 8px', borderColor: 'var(--acc)', borderRadius: 99, fontSize: 12.5 }}
                  value={add.val} placeholder="billing@courier, Enter" aria-label={label} disabled={busy}
                  onChange={(e) => setAdd({ ...add, val: e.target.value, err: '' })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commit();
                    if (e.key === 'Escape') setAdd(null);
                  }} />
                <a style={{ fontSize: 12.5 }} onClick={() => void commit()}>Save</a>
                <span className="field-error" style={{ fontSize: 12 }}>{add.err}</span>
              </>
            )}
          </div>
        </div>
      ))}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 12, fontSize: 12.5 }}>
        <span className="muted">Dispute emails for this courier:</span>
        <span className="chip" style={{ background: cfg.enabled ? 'var(--green-bg)' : 'var(--grey-bg)', color: cfg.enabled ? 'var(--green-fg)' : 'var(--grey-fg)' }}>{cfg.enabled ? 'On' : 'Off'}</span>
        {real.canEdit && <a onClick={async () => {
          if (busy) return;
          setBusy(true);
          await real.save(cr, { enabled: !cfg.enabled });
          setBusy(false);
        }}>{cfg.enabled ? 'Switch off' : 'Switch on'}</a>}
        {problems.map((p) => <span key={p} className="chip" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>{p}</span>)}
      </div>
    </>
  );
}

// ---------- Mail Templates ----------

export function MailTemplates() {
  const { data, update } = useData();
  const live = useLiveOptional();
  const [kind, setKind] = useState<TemplateKind>('payc');
  const [cr, setCr] = useState('');
  const real = !data.demo;
  const canEdit = !real || live?.user?.role === 'admin' || live?.user?.role === 'finance';
  const v = templateView(data, kind, cr);
  const set = (patch: Parameters<typeof setTemplate>[3]) => canEdit && update((d) => setTemplate(d, kind, cr, patch));
  if (real && !live?.ready)
    return (
      <main className="page">
        <PageHeader title="Mail Templates" />
        <LiveGate>{null}</LiveGate>
      </main>
    );
  return (
    <main className="page">
      <PageHeader title="Mail Templates" />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12, alignItems: 'center' }}>
        {(Object.keys(data.tpl) as TemplateKind[]).map((k) => (
          <button key={k} type="button" className={k === kind ? 'opt on' : 'opt'} style={{ padding: '5px 11px', fontWeight: 500 }} aria-pressed={k === kind} onClick={() => setKind(k)}>{data.tpl[k].n}</button>
        ))}
      </div>
      {/* Real data: the courier dispute email is the backend's own template, per courier, sent from Dispute Emails. */}
      {real && kind === 'wdr' ? <BackendTemplate /> : <>
      {real && (
        <div className="warn-bar" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>
          This mail is not sent from the app while email sending is off; the text is saved for later. Courier dispute emails use the "{data.tpl.wdr.n}" template, sent by the backend.
        </div>
      )}
      <div className="cols">
        <Card className="col-main" style={{ flexBasis: 420 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="muted small">Applies to</span>
            <Select value={cr} ariaLabel="Applies to" options={[['', 'Global default'] as const, ...Object.keys(data.couriers).map((k) => [k, data.couriers[k].n] as const)]} onChange={setCr} />
            <span className="muted" style={{ fontSize: 12.5 }}>{v.scopeT}</span>
            {v.over && <a style={{ fontSize: 12.5 }} onClick={() => update((d) => resetTemplate(d, kind, cr))}>Reset to global default</a>}
          </div>
          <label style={{ display: 'block', marginTop: 12 }}>
            <div className="field-label">Subject pattern</div>
            <input className="inp" value={v.t.subj} onChange={(e) => set({ subj: e.target.value })} />
          </label>
          <label style={{ display: 'block', marginTop: 12 }}>
            <div className="field-label">Body</div>
            <textarea className="inp" rows={14} value={v.t.body} onChange={(e) => set({ body: e.target.value })} style={{ padding: 10, resize: 'vertical', fontSize: 13, lineHeight: 1.5 }} />
          </label>
          <div className="field-label" style={{ margin: '10px 0 4px' }}>Merge fields · click to insert</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {v.fields.map((f) => (
              <button key={f} type="button" className="merge-field" onClick={() => set({ body: v.t.body + ' ' + f })}>{f}</button>
            ))}
          </div>
          <div style={{ fontSize: 13, marginTop: 12 }}><span className="muted">Default attachments:</span> {v.t.att}</div>
        </Card>
        <Card style={{ flex: '1 1 380px', minWidth: 0 }}>
          <div className="section-label">Live preview · {v.sampleT}</div>
          <div style={{ fontWeight: 600, marginTop: 10 }}>{v.pSubj}</div>
          <div className="mail-body" style={{ marginTop: 10 }}>{v.pBody}</div>
        </Card>
      </div>
      </>}
    </main>
  );
}

type Preview = Awaited<ReturnType<typeof api.emailTemplatePreview>>;
const BACKEND_FIELDS = ['courier_name', 'contact_name', 'period', 'dispute_count', 'total_disputed_amount', 'top_disputes_table', 'attachment_name', 'provisional_note'];

/** Real data, "Dispute raise": each courier's dispute email template in the backend, with a live preview rendered by the
 *  backend from the latest real run (nothing is sent). */
function BackendTemplate() {
  const live = useLiveOptional();
  const { toast } = useUi();
  const [rows, setRows] = useState<CourierEmailConfig[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [code, setCode] = useState('');
  const [f, setF] = useState({ subject: '', body: '' });
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const onApiError = live?.onApiError;
  useEffect(() => {
    if (!onApiError) return;
    api.emailConfigs().then(
      (r) => {
        setRows(r.rows);
        setCanEdit(r.can_edit);
        setCode((c) => c || r.rows[0]?.courier || '');
      },
      (e) => setErr(onApiError(e)),
    );
  }, [onApiError]);
  const row = rows?.find((r) => r.courier === code);
  useEffect(() => {
    if (row) setF({ subject: row.subject_template, body: row.body_template });
    // only when another courier is picked (not after each save)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, !!row]);
  useEffect(() => {
    if (!row || !onApiError) return;
    const t = window.setTimeout(() => {
      api.emailTemplatePreview(code, { subject: f.subject, body: f.body, contact_name: row.contact_name, top_n: row.top_n }).then(setPv, (e) => setErr(onApiError(e)));
    }, 400);
    return () => window.clearTimeout(t);
  }, [code, f, row, onApiError]);

  if (!rows) return err ? <div className="warn-bar" role="alert" style={{ background: 'var(--red-bg)', color: 'var(--red-fg)' }}>{err}</div> : <Card style={{ marginTop: 14 }}><div className="muted">Loading from the backend…</div></Card>;
  const dirty = !!row && (f.subject !== row.subject_template || f.body !== row.body_template);
  const insert = (field: string) => {
    const tag = '{{ ' + field + ' }}';
    const el = bodyRef.current;
    const at = el ? el.selectionStart : f.body.length;
    setF({ ...f, body: f.body.slice(0, at) + tag + f.body.slice(at) });
  };
  const save = async () => {
    if (!row || !onApiError) return;
    setBusy(true);
    try {
      const r = await api.saveEmailConfig(code, { contact_name: row.contact_name, to: row.to, cc: row.cc, reply_to: row.reply_to, enabled: row.enabled, subject_template: f.subject, body_template: f.body });
      setRows((o) => (o ?? []).map((x) => (x.courier === code ? r.row : x)));
      setErr('');
      toast('Template saved: ' + r.row.courier_name);
    } catch (e) {
      setErr(onApiError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cols">
      <Card className="col-main" style={{ flexBasis: 420 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="muted small">Applies to</span>
          <Select value={code} ariaLabel="Applies to" options={rows.map((r) => [r.courier, r.courier_name] as const)} onChange={(c) => (dirty && !window.confirm('Discard the unsaved changes?') ? undefined : setCode(c))} />
          <span className="muted" style={{ fontSize: 12.5 }}>Each courier has its own dispute email, sent by the backend from Weight Disputes › Dispute Emails.</span>
        </div>
        <label style={{ display: 'block', marginTop: 12 }}>
          <div className="field-label">Subject pattern</div>
          <input className="inp" value={f.subject} readOnly={!canEdit} onChange={(e) => setF({ ...f, subject: e.target.value })} />
        </label>
        <label style={{ display: 'block', marginTop: 12 }}>
          <div className="field-label">Body (HTML)</div>
          <textarea ref={bodyRef} className="inp" rows={14} value={f.body} readOnly={!canEdit} onChange={(e) => setF({ ...f, body: e.target.value })} style={{ padding: 10, resize: 'vertical', fontSize: 13, lineHeight: 1.5 }} />
        </label>
        <div className="field-label" style={{ margin: '10px 0 4px' }}>Merge fields · click to insert</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {BACKEND_FIELDS.map((x) => (
            <button key={x} type="button" className="merge-field" disabled={!canEdit} onClick={() => insert(x)}>{'{{ ' + x + ' }}'}</button>
          ))}
        </div>
        <div style={{ fontSize: 13, marginTop: 12 }}><span className="muted">Default attachments:</span> Excel list of the disputes ({pv?.ok ? 'e.g. ' : ''}dispute_{code}_&lt;period&gt;_run&lt;n&gt;.xlsx)</div>
        {canEdit && (
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <Button kind="primary" disabled={!dirty || busy || (pv ? !pv.ok : false)} onClick={() => void save()}>{busy ? 'Saving…' : 'Save template'}</Button>
            <Button disabled={!dirty || busy} onClick={() => row && setF({ subject: row.subject_template, body: row.body_template })}>Discard changes</Button>
            {dirty && <span className="muted small" style={{ alignSelf: 'center' }}>Not saved yet</span>}
          </div>
        )}
        {!canEdit && <div className="muted small" style={{ marginTop: 12 }}>You can view this template. Changing it needs a signed-in Admin or Finance account.</div>}
        {err && <div className="field-error" role="alert" style={{ marginTop: 8 }}>{err}</div>}
      </Card>
      <Card style={{ flex: '1 1 380px', minWidth: 0 }}>
        <div className="section-label">Live preview · {pv ? pv.sample : 'loading…'}</div>
        {pv && !pv.ok && <div className="field-error" role="alert" style={{ marginTop: 10 }}>{pv.error}</div>}
        {pv?.ok && (
          <>
            <div style={{ fontWeight: 600, marginTop: 10 }}>{pv.subject}</div>
            {/* The backend renders the HTML in its sandbox; shown here in a locked frame (no scripts, no links out). */}
            <iframe title="Email preview" sandbox="" className="mail-body" style={{ marginTop: 10, width: '100%', height: 460, border: '1px solid var(--bd)', background: '#fff' }}
              srcDoc={'<!doctype html><meta charset="utf-8"><body style="font:13px/1.5 system-ui,sans-serif;color:#222;margin:12px">' + pv.body_html + '</body>'} />
          </>
        )}
      </Card>
    </div>
  );
}

// ---------- Mail Account ----------

export function MailAccount() {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const a = data.mailAcc;
  const setA = (k: keyof typeof a) => (e: { target: { value: string } }) => update((d) => void (d.mailAcc[k] = e.target.value));
  return (
    <main className="page">
      <PageHeader title="Mail Account" />
      <Card style={{ maxWidth: 640, marginTop: 14 }}>
        <div style={{ fontWeight: 600 }}>Mail mode</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, marginTop: 8 }}>
          {MAIL_MODES.map(([m, desc]) => (
            <button key={m} type="button" className={data.mailMode === m ? 'mode-card on' : 'mode-card'} aria-pressed={data.mailMode === m}
              onClick={() => { update((d) => setMailMode(d, me, m)); toast('Mail mode: ' + m); }}>
              <div className="mode-t">{m}</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{desc}</div>
            </button>
          ))}
        </div>
        {data.mailMode === 'Save only' && (
          <div className="warn-bar" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>Save only mode: nothing is sent. Every mail is saved to Mail History so the flow can be tested.</div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12, marginTop: 16 }}>
          <label><div className="field-label">SMTP host</div><input className="inp" value={a.host} onChange={setA('host')} /></label>
          <label><div className="field-label">Port</div><input className="inp" value={a.port} onChange={setA('port')} /></label>
          <label style={{ gridColumn: '1/3' }}><div className="field-label">From address</div><input className="inp" value={a.from} onChange={setA('from')} /></label>
          <label style={{ gridColumn: '1/3' }}><div className="field-label">Signature</div><textarea className="inp" rows={3} value={a.sig} onChange={setA('sig')} style={{ resize: 'vertical' }} /></label>
        </div>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>No mail server is connected in this build: every mode only writes to Mail History.</div>
      </Card>
    </main>
  );
}

// ---------- Reminder Defaults ----------

export function ReminderDefaults() {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const d = data.remDef;
  const C = data.couriers;
  const [escAdd, setEscAdd] = useState('');
  const crs = Object.keys(C).filter((k) => !C[k].v);
  const [ovCr, setOvCr] = useState(crs.includes('DT') ? 'DT' : crs[0]);
  const [ovDays, setOvDays] = useState('');
  const set = (p: Partial<ReminderDefaults>) => update((x) => setRemDef(x, p));
  const inp = (k: 'first' | 'time' | 'max' | 'escAfter') => (e: { target: { value: string } }) => set({ [k]: e.target.value });
  return (
    <main className="page">
      <PageHeader title="Reminder Defaults" />
      <Card style={{ maxWidth: 820, marginTop: 14 }}>
        <div className="field-label">Frequency</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[3, 5, 7].map((f) => (
            <button key={f} type="button" className={d.freq === f ? 'opt on' : 'opt'} style={{ padding: '5px 11px' }} aria-pressed={d.freq === f} onClick={() => set({ freq: f })}>Every {f} days</button>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 12, marginTop: 12 }}>
          <label><div className="field-label">Custom frequency (days)</div>
            <input className="inp" value={[3, 5, 7].includes(d.freq) ? '' : String(d.freq)} placeholder="e.g. 10" inputMode="numeric"
              onChange={(e) => { const v = parseInt(e.target.value, 10); set({ freq: v > 0 ? v : 3 }); }} /></label>
          <label><div className="field-label">First reminder after (days)</div><input className="inp" value={d.first} onChange={inp('first')} placeholder={'Same as frequency (' + d.freq + ')'} /></label>
          <label><div className="field-label">Send time (IST)</div><input className="inp" value={d.time} onChange={inp('time')} /></label>
          <label><div className="field-label">Stop after (number of reminders)</div><input className="inp" value={d.max} onChange={inp('max')} placeholder="No limit" /></label>
        </div>
        <div className="section-label" style={{ marginTop: 18 }}>Skip days</div>
        <div style={{ marginTop: 12 }}><CheckRow on={d.skip} onToggle={() => set({ skip: !d.skip })}>Skip Sundays</CheckRow></div>
        {REM_SKIPS.map(([k, t]) => (
          <div key={k} style={{ marginTop: 8 }}><CheckRow on={d[k]} onToggle={() => update((x) => toggleRemDef(x, me, k, t))}>{t}</CheckRow></div>
        ))}
        <div className="section-label" style={{ marginTop: 18 }}>Mail and recipients</div>
        {REM_OPTS.map(([k, t]) => (
          <div key={k} style={{ marginTop: 8 }}>
            {k === 'stop' ? <CheckRow on onToggle={() => undefined} locked>{t}</CheckRow> : <CheckRow on={d[k]} onToggle={() => update((x) => toggleRemDef(x, me, k, t))}>{t}</CheckRow>}
          </div>
        ))}
        <div className="section-label" style={{ marginTop: 18 }}>Escalation</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8, fontSize: 13.5 }}>
          <span>After</span>
          <input className="inp" style={{ width: 56, padding: '5px 8px', textAlign: 'center' }} value={d.escAfter} onChange={inp('escAfter')} placeholder="Off" aria-label="Escalate after reminders" />
          <span>reminders with no courier reply, add these IDs in CC:</span>
        </div>
        <div className="chips" style={{ marginTop: 8 }}>
          {d.escIds.map((t, j) => (
            <span key={t + j} className="chip" style={{ background: 'var(--accbg)', color: 'var(--acc)' }}>
              {t}
              <button type="button" aria-label={'Remove ' + t} onClick={() => set({ escIds: d.escIds.filter((_, i) => i !== j) })}>×</button>
            </span>
          ))}
          <input value={escAdd} placeholder="Add address, press Enter" aria-label="Add escalation address" onChange={(e) => setEscAdd(e.target.value)}
            onKeyDown={(e) => {
              const v = escAdd.trim();
              if (e.key === 'Enter' && isEmail(v)) {
                set({ escIds: d.escIds.concat([v]) });
                setEscAdd('');
              }
            }} />
        </div>
        <div className="section-label" style={{ marginTop: 18 }}>Courier-wise frequency</div>
        <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>A courier listed here uses its own frequency instead of the default.</div>
        {Object.keys(d.over).map((k) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--bd2)' }}>
            <CourierChip cr={k} />
            <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <span style={{ fontWeight: 500 }}>Every {d.over[k]} days</span>
              <a style={{ fontSize: 12.5 }} onClick={() => update((x) => removeRemOverride(x, k))}>Remove</a>
            </span>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
          <Select value={ovCr} ariaLabel="Courier" options={crs.map((k) => [k, C[k].n] as const)} onChange={setOvCr} />
          <input className="inp" style={{ width: 70, padding: '6px 8px' }} value={ovDays} placeholder="Days" aria-label="Days" onChange={(e) => setOvDays(e.target.value)} />
          <Button onClick={() => {
            const v = parseInt(ovDays, 10);
            if (!(v > 0)) return toast('Enter the number of days');
            update((x) => addRemOverride(x, me, ovCr, v));
            setOvDays('');
            toast(C[ovCr].n + ' reminders: every ' + v + ' days');
          }}>Add courier frequency</Button>
        </div>
        <div className="muted" style={{ marginTop: 12, fontSize: 13 }}>Applied when a dispute mail is sent. Each dispute can change its own schedule on its Reminders card.</div>
      </Card>
    </main>
  );
}
