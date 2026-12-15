/**
 * Make Payment: 1 pick invoices · 2 review deductions and the allocation · 3 payment details.
 * The only way an invoice reaches Payment Done.
 */
import { useMemo, useState } from 'react';
import { useMail } from '../../mail/MailProvider';
import { useLocation, useNavigate } from 'react-router-dom';
import { AttachFile } from '../../components/attach';
import { Select } from '../../components/form';
import { Button, Card, Pill } from '../../components/ui';
import { pill } from '../../lib/colors';
import { paymentPath, type PayIntent } from '../../lib/paths';
import { useData } from '../../store/data';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import { doneCount, doneTexts, newPayForm, PAY_RESET, payCalc, payError, payMonths, payTexts, nextPayId, submitPay, type PayForm } from './payModel';

/** A new visit (sidebar, Month Register, invoice page, request) starts a fresh form, as openPay() does. */
export function MakePayment() {
  const loc = useLocation();
  return <PayScreen key={loc.key} intent={(loc.state as PayIntent | null) ?? {}} />;
}

function PayScreen({ intent }: { intent: PayIntent }) {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const nav = useNavigate();
  const C = data.couriers;
  const [p, setP] = useState<PayForm>(() => newPayForm(data, intent));
  const [done, setDone] = useState<{ id: string; n: number } | null>(null);
  const mail = useMail();
  const up = (x: Partial<PayForm>) => setP((c) => ({ ...c, ...x }));
  const set = (k: keyof PayForm) => (e: { target: { value: string } }) => up({ [k]: e.target.value, err: '' } as Partial<PayForm>);
  const pick = (sel: Record<string, boolean>) => up({ sel, wd: null, tdsO: null, amount: null, err: '' });

  const c = useMemo(() => payCalc(data, p), [data, p]);
  const months = useMemo(() => payMonths(data, c), [data, c]);
  const t = payTexts(data, p, c);
  const cos = [...new Set(C[p.cr].accts.map((a) => a[1]))];
  // Real invoices without a company cannot be paid yet (payments are per courier + company).
  const noCo = data.demo ? 0 : data.inv.filter((i) => i.cr === p.cr && !i.co && i.st === 'New').length;

  const submit = () => {
    const err = payError(c, p);
    if (err) return up({ err });
    const id = nextPayId(data, p);
    const n = doneCount(c);
    update((d) => submitPay(d, me, p));
    setDone({ id, n });
    up({ sel: {}, err: '' });
    toast(n + ' invoice' + (n === 1 ? '' : 's') + ' marked Payment Done');
  };

  if (done) {
    const dt = doneTexts(data, done.id, done.n);
    return (
      <main className="page">
        <Header hint={p.hint} />
        <Card style={{ marginTop: 16, padding: 22, maxWidth: 640 }}>
          <Pill tone="green">Payment recorded</Pill>
          <div className="mono" style={{ fontSize: 18, fontWeight: 500, marginTop: 8 }}>{done.id}</div>
          <div className="muted" style={{ marginTop: 4 }}>{dt.doneT}</div>
          <div style={{ fontWeight: 600, marginTop: 18 }}>Send payment mail now?</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <Button kind="primary" size="lg" onClick={() => mail.compose('payc', done.id)}>To the courier</Button>
            <Button onClick={() => mail.compose('payi', done.id)}>To the internal finance team</Button>
            <Button kind="link" onClick={() => nav(paymentPath(done.id))}>Later</Button>
          </div>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>{dt.mailState}</div>
        </Card>
      </main>
    );
  }

  return (
    <main className="page">
      <Header hint={p.hint} />
      {noCo > 0 && <div className="warn-bar" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>{noCo} unpaid invoice{noCo === 1 ? '' : 's'} of {C[p.cr].n} {noCo === 1 ? 'has' : 'have'} no company yet. Open the invoice and set its company / billing account to pay {noCo === 1 ? 'it' : 'them'} here.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(340px,1fr))', gap: 14, marginTop: 14, alignItems: 'start' }}>
        <Card pad={14}>
          <div style={{ fontWeight: 600 }}>1 · Pick invoices</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <Select value={p.cr} ariaLabel="Courier" options={Object.keys(C).map((k) => [k, C[k].n] as const)} onChange={(v) => up({ cr: v, co: C[v].accts[0][1], ...PAY_RESET })} />
            <Select value={p.co} ariaLabel="Company" options={cos} onChange={(v) => up({ co: v, ...PAY_RESET })} />
          </div>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Unpaid invoices from every month (New or part-paid).</div>
          {months.map((g) => (
            <div key={g.m}>
              <div className="pay-month">
                <span>{g.m}</span>
                <a
                  onClick={() => {
                    const sel = { ...p.sel };
                    const on = !g.ids.every((k) => sel[k]);
                    g.ids.forEach((k) => (sel[k] = on));
                    pick(sel);
                  }}
                >
                  {g.allT}
                </a>
              </div>
              {g.rows.map((r) => {
                const on = !!p.sel[r.id];
                return (
                  <div key={r.id} className="pay-pick" role="checkbox" aria-checked={on} tabIndex={0}
                    onClick={() => pick({ ...p.sel, [r.id]: !on })}
                    onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), pick({ ...p.sel, [r.id]: !on }))}
                  >
                    <span className={on ? 'chk on' : 'chk'} style={{ width: 15, height: 15, fontSize: 10 }}>{on ? '✓' : ''}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className="mono ell" style={{ fontSize: 12.5 }}>{r.no}</div>
                      <div className="muted small">
                        {r.d} {r.chip && <span className="box-tag" style={{ padding: '0 6px', background: 'var(--amber-bg)', color: 'var(--amber-fg)', fontSize: 12 }}>{r.chip}</span>}
                      </div>
                    </div>
                    <div className="r" style={{ fontWeight: 500 }}>{r.bal}</div>
                  </div>
                );
              })}
            </div>
          ))}
          {!c.L.length && <div className="muted" style={{ padding: '26px 0', textAlign: 'center' }}>{t.noneT}</div>}
        </Card>

        <Card pad={14}>
          <div style={{ fontWeight: 600 }}>2 · Review</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', marginTop: 6 }}>
            <span>{t.selT}</span>
            <span style={{ fontWeight: 600 }}>{t.gross}</span>
          </div>
          <div className="section-label" style={{ marginTop: 6 }}>Deductions</div>
          <div className="ded-grid">
            <div>
              <div>Weight dispute held back</div>
              <div className="muted small">{t.wdHint}</div>
            </div>
            <input className="inp right" aria-label="Weight dispute held back" value={t.wd} onChange={set('wd')} />
            <div>Extra charges disputed</div>
            <input className="inp right" aria-label="Extra charges disputed" value={p.extra} onChange={set('extra')} placeholder="0.00" />
            <div>
              <div>TDS</div>
              <div className="muted small">{t.tdsHint}</div>
            </div>
            <input className="inp right" aria-label="TDS" value={t.tds} onChange={set('tdsO')} />
            <div>
              <div>Other</div>
              <input className="inp" aria-label="Reason for other deduction" value={p.otherWhy} onChange={set('otherWhy')} placeholder="Reason" style={{ marginTop: 3, padding: '4px 7px', fontSize: 12.5, borderRadius: 5 }} />
            </div>
            <input className="inp right" aria-label="Other deduction" value={p.other} onChange={set('other')} placeholder="0.00" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '12px 0 4px', marginTop: 10, borderTop: '1px solid var(--bd)' }}>
            <span style={{ fontWeight: 600 }}>Net payable</span>
            <span style={{ fontSize: 20, fontWeight: 600, color: 'var(--acc)' }}>{t.net}</span>
          </div>
          {t.credit && <div className="warn-bar" style={{ marginTop: 0, padding: '8px 11px', background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>{t.credit}</div>}
          <div className="section-label" style={{ marginTop: 12 }}>Allocation</div>
          {t.alloc.map((a) => {
            const tone = pill(a.done ? 'green' : 'amber');
            return (
              <div key={a.id} style={{ padding: '7px 0', borderBottom: '1px solid var(--bd2)', fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span className="mono ell" style={{ fontSize: 12.5 }}>{a.no}</span>
                  <span className="nowrap" style={{ fontWeight: 600 }}>{a.a}</span>
                </div>
                <div className="muted" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, marginTop: 2 }}>
                  <span>{a.sub}</span>
                  <span className="box-tag" style={{ padding: '0 6px', fontSize: 12, background: tone.bg, color: tone.fg }}>{a.res}</span>
                </div>
              </div>
            );
          })}
          {!c.rows.length && <div className="muted" style={{ padding: '14px 0', fontSize: 13 }}>Select invoices to see the split.</div>}
        </Card>

        <Card pad={14}>
          <div style={{ fontWeight: 600 }}>3 · Payment details</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
            <label>
              <div className="field-label">Payment date</div>
              <input className="inp" value={p.date} onChange={set('date')} />
            </label>
            <label>
              <div className="field-label">Payment amount</div>
              <input className="inp right" value={t.amount} onChange={set('amount')} inputMode="decimal" />
            </label>
          </div>
          {c.differs && (
            <div className="warn-bar" style={{ marginTop: 8, padding: '9px 11px', background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>
              {t.diffT}
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                {(['part', 'adj'] as const).map((k) => (
                  <button key={k} type="button" className="diff-opt" aria-pressed={p.diff === k} onClick={() => up({ diff: k })}
                    style={p.diff === k ? { background: 'var(--amber-fg)', color: 'var(--amber-bg)' } : undefined}
                  >
                    {k === 'part' ? 'Part payment' : 'Adjustment'}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label style={{ display: 'block', marginTop: 10 }}>
            <div className="field-label">UTR / reference no</div>
            <input className="inp mono" value={p.utr} onChange={set('utr')} placeholder="UTR from the bank" />
          </label>
          <div style={{ marginTop: 10 }}>
            <div className="field-label">Paid from</div>
            <Select value={p.bank} width="100%" ariaLabel="Paid from" options={data.banks.map((b) => [b.n, b.n + ' · ' + b.co] as const)} onChange={(v) => up({ bank: v })} />
          </div>
          <label style={{ display: 'block', marginTop: 10 }}>
            <div className="field-label">Remarks</div>
            <input className="inp" value={p.rem} onChange={set('rem')} />
          </label>
          {!data.demo ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
              <div>
                <div className="field-label">Payment screenshot</div>
                <AttachFile purpose="pay_shot" value={p.shotFile ? [p.shotFile] : []} empty="Click to add an image or PDF" onChange={(x) => up({ shotFile: x[0], shot: !!x[0] })} />
              </div>
              <div>
                <div className="field-label">Payment advice</div>
                <AttachFile purpose="pay_advice" value={p.advFile ? [p.advFile] : []} empty="Click to add a PDF or Excel" onChange={(x) => up({ advFile: x[0], adv: !!x[0] })} />
              </div>
            </div>
          ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
            <button type="button" className="attach" onClick={() => up({ shot: !p.shot })}>
              <div style={{ fontWeight: 600 }}>Payment screenshot</div>
              <div className="muted" style={{ marginTop: 2, wordBreak: 'break-all' }}>{t.shotT}</div>
            </button>
            <button type="button" className="attach" onClick={() => up({ adv: !p.adv })}>
              <div style={{ fontWeight: 600 }}>Payment advice</div>
              <div className="muted" style={{ marginTop: 2, wordBreak: 'break-all' }}>{t.advT}</div>
            </button>
          </div>
          )}
          <label style={{ display: 'block', marginTop: 10 }}>
            <div className="field-label">Payment advice description</div>
            <textarea className="inp" rows={2} value={p.advText} onChange={set('advText')} style={{ resize: 'vertical' }} />
          </label>
          {p.err && <div className="field-error" style={{ marginTop: 10, fontSize: 13 }} role="alert">{p.err}</div>}
          <Button kind="primary" size="lg" className="block" style={{ marginTop: 12, width: '100%', padding: 10 }} onClick={submit}>
            {t.submitT}
          </Button>
        </Card>
      </div>
    </main>
  );
}

function Header({ hint }: { hint: string }) {
  return (
    <>
      <h1 className="page-title">Make Payment</h1>
      <div className="page-sub">One payment, many invoices. Invoices move to Payment Done only through this form.</div>
      {hint && <div className="warn-bar" style={{ background: 'var(--blue-bg)', color: 'var(--blue-fg)' }}>{hint}</div>}
    </>
  );
}
