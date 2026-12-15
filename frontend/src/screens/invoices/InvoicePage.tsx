/** Invoice page: header with status and actions, tabs (files, payments, dispute, mails, remarks, activity), Money panel. */
import { useState } from 'react';
import { useMail } from '../../mail/MailProvider';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FileSlot } from '../../components/files';
import { UnderlineTabs } from '../../components/tabs';
import { Button, Card, CourierLogo, Kv, Pill } from '../../components/ui';
import { disputePath, paymentPath } from '../../lib/paths';
import { addRemark, logDownload, requestPay, setInvoiceCompany, uploadInvoiceFile } from '../../store/actions';
import { Select } from '../../components/form';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import { NotFound } from '../Placeholder';
import { invoiceHeader, invoiceLines, invoiceMoney, invoiceSlots, LINE_EMPTY, type Line } from './invoiceModel';

type Tab = 'files' | 'payments' | 'wd' | 'mails' | 'remarks' | 'activity';

/** Route params arrive decoded; an id typed with a raw "%2F" is decoded once more. */
const routeId = (raw: string) => {
  try {
    return raw.includes('%') ? decodeURIComponent(raw) : raw;
  } catch {
    return raw;
  }
};

export function InvoicePage() {
  const { '*': raw = '' } = useParams();
  const id = routeId(raw);
  const { data } = useData();
  const i = data.inv.find((x) => x.id === id);
  // key: a new invoice opens on the Files tab with an empty remark box, as in the prototype.
  return i ? <InvoiceBody key={i.id} id={i.id} /> : <NotFound />;
}

function InvoiceBody({ id }: { id: string }) {
  const { data, update } = useData();
  const { me, can } = useSession();
  const { toast } = useUi();
  const nav = useNavigate();
  const mail = useMail();
  const [tab, setTab] = useState<Tab>('files');
  const [remText, setRemText] = useState('');
  const i = data.inv.find((x) => x.id === id)!;
  const h = invoiceHeader(data, i);
  const L = invoiceLines(data, i);
  // Real invoices come from the extraction without a company: it is set here first (payments are per courier + company).
  const noCo = !i.co;
  const canReq = !h.done && !h.requested && can('upload') && !noCo;
  const canPay = !h.done && can('pay') && !noCo;
  const accts = data.couriers[i.cr]?.accts ?? [];
  const coOptions: (readonly [string, string])[] = accts.map(([a, co]) => [a + '|' + co, co + ' · account ' + a] as const);

  const tabs: [Tab, string, number?][] = [
    ['files', 'Files'],
    ['payments', 'Payments', L.pays.length],
    ['wd', 'Weight dispute', L.wd.length],
    ['mails', 'Mails', L.mails.length],
    ['remarks', 'Remarks', i.rem.length],
    ['activity', 'Activity'],
  ];
  const lines: Record<string, Line[]> = { payments: L.pays, wd: L.wd, mails: L.mails, activity: L.act };

  const go = (l: Line) => {
    if (!l.to) return;
    if (l.to.kind === 'payment') nav(paymentPath(l.to.id));
    else if (l.to.kind === 'dispute') nav(disputePath({ id: l.to.id, mod: l.to.mod ?? 'wd' }));
    else if (l.to.kind === 'cn') nav('/cn');
    else mail.view(l.to.id);
  };

  return (
    <main className="page">
      <Link to="/register" style={{ fontSize: 13 }}>◀ Month Register</Link>
      <Card style={{ marginTop: 10, display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <CourierLogo cr={i.cr} size={38} radius={8} />
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="muted" style={{ fontSize: 13 }}>{h.party}</div>
          <h1 className="mono" style={{ fontSize: 20, fontWeight: 500, wordBreak: 'break-all', margin: 0 }}>{i.id}</h1>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {h.tags.map((t, k) => (
              <span key={k} className="box-tag" style={{ border: '1px solid var(--bd)', fontWeight: 400, fontSize: 12, padding: '1px 8px' }}>{t}</span>
            ))}
          </div>
          {!data.demo && (
            <div className="no-print" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap', fontSize: 13 }}>
              <span className="muted">Company / billing account</span>
              <Select value={i.co ? i.acct + '|' + i.co : ''} ariaLabel="Company and billing account" disabled={h.done || !can('upload')}
                options={[...(i.co ? [] : [['', 'Not set'] as const]), ...coOptions]}
                onChange={(v) => {
                  const [a, co] = v.split('|');
                  if (!co) return;
                  update((d) => setInvoiceCompany(d, me, i.id, a, co));
                  toast(i.id + ': company ' + co);
                }} />
              {noCo && <span style={{ color: 'var(--amber-fg)' }}>Set the company before requesting or making a payment.</span>}
            </div>
          )}
          {i.against && (
            <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
              Debit note against invoice <span className="mono">{i.against}</span>
            </div>
          )}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 22, fontWeight: 600 }} className="tnum">{h.amt}</div>
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 4, flexWrap: 'wrap' }}>
            <Pill tone={h.stTone}>{h.st}</Pill>
            {h.part && <span className="box-tag" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)', fontSize: 12 }}>{h.partT}</span>}
          </div>
          <div className="muted small" style={{ marginTop: 6 }}>Created by {i.by}</div>
          {h.reqInfo && <div className="small" style={{ color: 'var(--purple-fg)', marginTop: 4 }}>{h.reqInfo}</div>}
          <div className="no-print" style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 8, flexWrap: 'wrap' }}>
            {canReq && (
              <Button
                kind="outline"
                onClick={() => {
                  update((d) => void requestPay(d, me, [i.id]));
                  toast('Payment requested for ' + i.id + ' · payment pending');
                }}
              >
                Request Payment
              </Button>
            )}
            {canPay && (
              <Button
                kind="primary"
                onClick={() => nav('/pay', { state: { cr: i.cr, co: i.co, sel: [i.id], hint: 'Payment Done needs payment details. ' + i.id + ' is pre-selected.' } })}
              >
                Mark Payment Done
              </Button>
            )}
          </div>
        </div>
      </Card>

      <div className="cols">
        <Card pad={0} className="col-main">
          <div style={{ padding: '0 8px' }}>
            <UnderlineTabs
              inCard
              value={tab}
              onChange={(t) => setTab(t as Tab)}
              tabs={tabs.map(([k, t, n]) => ({ value: k, label: t + (n ? ' (' + n + ')' : '') }))}
            />
          </div>
          <div style={{ padding: '6px 14px 14px' }}>
            {tab === 'files' &&
              invoiceSlots(i).map((s) => (
                <div key={s.k} style={{ marginTop: 10 }}>
                  <FileSlot
                    label={s.label}
                    ext={s.ext}
                    tone={s.tone}
                    version={s.version}
                    name={s.name}
                    meta={s.meta}
                    stamp={s.stamp}
                    onPreview={() => toast('Preview: ' + s.name)}
                    onDownload={() => {
                      update((d) => logDownload(d, me, i.id, s.label));
                      toast('Downloaded ' + s.name);
                    }}
                    onUpload={
                      can('upload')
                        ? () => {
                            update((d) => uploadInvoiceFile(d, me, i.id, s.k, s.label));
                            toast(s.label + (s.version ? ' re-uploaded. Old version kept' : ' uploaded'));
                          }
                        : undefined
                    }
                  />
                </div>
              ))}
            {lines[tab] && (
              <>
                {lines[tab].map((l) => (
                  <div key={l.key} className={l.to ? 'line click' : 'line'} onClick={() => go(l)}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div className="line-a">{l.a}</div>
                      <div className="muted" style={{ fontSize: 12.5 }}>{l.b}</div>
                    </div>
                    {l.r && <div style={{ fontWeight: 600 }}>{l.r}</div>}
                    {l.pill && <Pill tone={l.tone}>{l.pill}</Pill>}
                  </div>
                ))}
                {!lines[tab].length && LINE_EMPTY[tab as keyof typeof LINE_EMPTY] && (
                  <div className="muted" style={{ padding: '22px 0' }}>{LINE_EMPTY[tab as keyof typeof LINE_EMPTY]}</div>
                )}
              </>
            )}
            {tab === 'remarks' && (
              <>
                {can('upload') && (
                  <form
                    style={{ display: 'flex', gap: 8, marginTop: 10 }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const t = remText.trim();
                      if (!t) return;
                      update((d) => addRemark(d, me, i.id, t));
                      setRemText('');
                    }}
                  >
                    <input className="inp" style={{ flex: 1 }} value={remText} onChange={(e) => setRemText(e.target.value)} placeholder="Add a remark" aria-label="Remark" />
                    <Button kind="primary" type="submit">Add</Button>
                  </form>
                )}
                {i.rem.map((r, k) => (
                  <div key={k} style={{ padding: '10px 0', borderBottom: '1px solid var(--bd2)' }}>
                    <div className="muted" style={{ fontSize: 12.5 }}>{r.d} · {r.by}</div>
                    <div>{r.t}</div>
                  </div>
                ))}
              </>
            )}
          </div>
        </Card>
        <Card pad={14} className="col-side">
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Money</div>
          <div>
            {invoiceMoney(data, i).map((m) => (
              <Kv key={m.l} label={m.l} value={m.v} strong={m.strong} />
            ))}
          </div>
        </Card>
      </div>
    </main>
  );
}
