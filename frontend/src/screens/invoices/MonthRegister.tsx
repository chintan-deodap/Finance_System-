/** Month Register: invoices of the selected month grouped by courier + company, with subtotals. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Select } from '../../components/form';
import { SegTabs } from '../../components/tabs';
import { Button, Card, CourierLogo, FileBadge, Pill } from '../../components/ui';
import { useExport } from '../../hooks/useExport';
import { courierTint, pill } from '../../lib/colors';
import { fyOf } from '../../lib/calendar';
import { disputePath, invoicePath, type PayIntent } from '../../lib/paths';
import { addBulkRemark, missingCompany, requestCount, requestPay } from '../../store/actions';
import { useData } from '../../store/data';
import { mailMark } from '../../store/selectors';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import type { InvoiceStatus } from '../../types';
import { REG_TABS, registerCsv, registerView, type RegGroup, type RegRow } from './registerModel';

const HEADS = ['', 'Account', 'Invoice no', 'Date', 'Amount', 'Company', 'Weight dispute', 'WD mail', 'Payment mail', 'TDS', 'Net', 'Status', 'Remarks', 'Files'];
const RIGHT = new Set(['Amount', 'TDS', 'Net']);

export function MonthRegister() {
  const { data, update } = useData();
  const { me, can } = useSession();
  const { state, toast } = useUi();
  const nav = useNavigate();
  const ex = useExport();
  const M = state.month;
  const [params, setParams] = useSearchParams();
  const st = (REG_TABS as string[]).includes(params.get('st') ?? '') ? ((params.get('st') ?? '') as '' | InvoiceStatus) : '';
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [warn, setWarn] = useState('');
  const [bulk, setBulk] = useState<string | null>(null);

  // The prototype clears the selection and the warning when the month changes.
  useEffect(() => {
    setSel({});
    setWarn('');
  }, [M]);

  const v = useMemo(() => registerView(data, M, st), [data, M, st]);
  const ids = Object.keys(sel).filter((k) => sel[k]);
  const canPay = can('pay');
  const canEdit = can('upload');

  const setTab = (k: string) => {
    setParams(k ? { st: k } : {}, { replace: true });
    setSel({});
    setWarn('');
  };
  const openPay = (intent: PayIntent) => nav('/pay', { state: intent });
  const payDone = (r: RegRow) => {
    if (!r.done && canPay) {
      const i = data.inv.find((x) => x.id === r.id)!;
      openPay({ cr: i.cr, co: i.co, sel: [i.id], hint: 'Payment Done needs payment details. ' + i.id + ' is pre-selected.' });
    }
  };

  const onRequest = () => {
    if (!ids.length) return setWarn('Select the invoices to request payment for.');
    const n = requestCount(data, ids);
    const noCo = missingCompany(data, ids).length;
    if (n) update((d) => void requestPay(d, me, ids));
    setSel({});
    const coWarn = noCo ? noCo + ' selected invoice' + (noCo > 1 ? 's have' : ' has') + ' no company yet: open ' + (noCo > 1 ? 'each one' : 'it') + ' and set the company first.' : '';
    setWarn(n ? coWarn : coWarn || 'The selected invoices are already requested or paid.');
    if (n) toast(n + ' payment request' + (n > 1 ? 's' : '') + ' created · payment pending');
  };
  const onPay = () => {
    if (!ids.length) return openPay({});
    const li = ids.map((k) => data.inv.find((i) => i.id === k)!);
    const crs = [...new Set(li.map((i) => i.cr))];
    if (crs.length > 1)
      return setWarn('The selected invoices belong to different couriers (' + crs.map((k) => data.couriers[k].n).join(', ') + '). One payment covers one courier only.');
    const co = li[0].co;
    openPay({ cr: crs[0], co, sel: li.filter((i) => i.co === co).map((i) => i.id) });
  };
  const onBulk = () => {
    const t = (bulk || '').trim();
    if (!t || !ids.length) return;
    update((d) => addBulkRemark(d, me, ids, t));
    setBulk(null);
    setSel({});
    toast('Remark added to ' + ids.length + ' invoices');
  };
  const onExcel = () => {
    const t = registerCsv(data, M);
    ex.excel('Month register ' + M, t.heads, t.rows);
  };

  return (
    <main className="page">
      <div className="ph">
        <div>
          <h1 className="page-title">Month Register · {M}</h1>
          <div className="page-sub">{v.stat}</div>
        </div>
        <div className="ph-actions no-print">
          <Select value={fyOf(M)} options={[fyOf(M)]} onChange={() => undefined} ariaLabel="Financial year" />
          <Button kind="excel" onClick={onExcel}>Export Excel</Button>
          <Button kind="pdf" onClick={() => ex.pdf('Month register')}>Export PDF</Button>
          {canEdit && <Button onClick={() => setBulk(bulk == null ? '' : null)}>Bulk add remark</Button>}
          {canEdit && <Button onClick={() => nav('/upload')}>Upload Invoice</Button>}
          {canEdit && (
            <Button kind="outline" onClick={onRequest}>
              Request Payment{ids.length ? ' (' + ids.length + ')' : ''}
            </Button>
          )}
          {canPay && (
            <Button kind="primary" onClick={onPay}>
              Make Payment{ids.length ? ' (' + ids.length + ')' : ''}
            </Button>
          )}
        </div>
      </div>

      {warn && <div className="warn-bar" style={{ background: 'var(--red-bg)', color: 'var(--red-fg)' }} role="alert">{warn}</div>}
      {bulk != null && (
        <Card pad={0} style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', padding: '10px 12px' }}>
          <span className="muted nowrap" style={{ fontSize: 13 }}>{ids.length ? ids.length + ' selected' : 'Select invoices first'}</span>
          <input className="inp" style={{ flex: 1 }} value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder="Remark for the selected invoices" />
          <Button kind="primary" onClick={onBulk}>Add remark</Button>
        </Card>
      )}
      {v.note && <div className="warn-bar" style={{ background: 'var(--accbg)', color: 'var(--ink)' }}>{v.note}</div>}
      {v.empty && (
        <div className="placeholder" style={{ marginTop: 16, textAlign: 'center', padding: '48px 20px' }}>
          <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)' }}>{v.emptyT}</div>
          <div style={{ marginTop: 4 }}>Uploaded invoices appear here, grouped by courier and company.</div>
        </div>
      )}
      {v.has && (
        <>
          <div style={{ marginTop: 14 }}>
            <SegTabs value={st} onChange={setTab} tabs={v.tabs.map((t) => ({ value: t.key, label: t.label, count: t.n, tone: t.tone }))} />
          </div>
          {v.noRows && (
            <div className="placeholder" style={{ marginTop: 12, padding: '10px 12px', fontSize: 13 }}>No invoices with this status in {M}.</div>
          )}
          <div className="card reg">
            <div className="reg-inner" role="table" aria-label={'Month Register ' + M}>
              <div className="reg-grid reg-head" role="row">
                {HEADS.map((h, k) => (
                  <div key={k} role="columnheader" className={RIGHT.has(h) ? 'r' : undefined}>{h}</div>
                ))}
              </div>
              {v.groups.map((g) => (
                <Group key={g.key} g={g} sel={sel} onToggle={(id) => { setSel((z) => ({ ...z, [id]: !z[id] })); setWarn(''); }} onStatus={payDone} />
              ))}
            </div>
          </div>
        </>
      )}
    </main>
  );
}

function Group({ g, sel, onToggle, onStatus }: { g: RegGroup; sel: Record<string, boolean>; onToggle: (id: string) => void; onStatus: (r: RegRow) => void }) {
  const { data } = useData();
  const nav = useNavigate();
  const hbg = g.carried ? 'var(--amber-bg)' : courierTint(data.couriers, g.code, 11);
  return (
    <>
      <div className="reg-ghead" style={{ background: hbg }}>
        <CourierLogo cr={g.code} size={22} label={g.carried ? 'CF' : undefined} />
        <span style={{ fontWeight: 600 }}>{g.title}</span>
        <span className="muted">{g.sub}</span>
        {g.co && <span className="box-tag" style={{ border: '1px solid var(--bd)', background: 'var(--sf)' }}>{g.co}</span>}
      </div>
      {g.rows.map((r) => {
        const on = !!sel[r.id];
        const wm = mailMark(r.wdMail === '–' ? '' : r.wdMail);
        const pm = mailMark(r.payMail === '–' ? '' : r.payMail);
        const sp = pill(r.stTone);
        return (
          <div key={r.id} className="reg-grid reg-row" role="row">
            <button
              type="button"
              className={on ? 'chk on' : 'chk'}
              role="checkbox"
              aria-checked={on}
              aria-label={'Select ' + r.no}
              disabled={r.done}
              style={{ opacity: r.done ? 0.3 : 1 }}
              onClick={() => !r.done && onToggle(r.id)}
            >
              {on ? '✓' : ''}
            </button>
            <div className="muted ell">{r.acct}</div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}>
              <a className="mono ell" style={{ fontSize: 12.5 }} href={invoicePath(r.id)} onClick={(e) => { e.preventDefault(); nav(invoicePath(r.id)); }}>{r.no}</a>
              {r.isDN && <span className="chip-dn">DN</span>}
            </div>
            <div>{r.date}</div>
            <div className="r">{r.amt}</div>
            <div><span className="box-tag" style={{ border: '1px solid var(--bd)' }}>{r.co}</span></div>
            <div>
              {r.wdId && (
                <Pill tone={r.wdTone} onClick={() => nav(disputePath({ id: r.wdId, mod: r.wdMod || 'wd' }))} style={{ whiteSpace: 'nowrap' }}>
                  WD {r.wdT}
                </Pill>
              )}
            </div>
            <div className="nowrap"><span className="pill" style={{ background: wm.bg, color: wm.fg }}>{r.wdMail}</span></div>
            <div className="nowrap"><span className="pill" style={{ background: pm.bg, color: pm.fg }}>{r.payMail}</span></div>
            <div className="r">{r.tds}</div>
            <div className="r" style={{ fontWeight: 500 }}>{r.net}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
              <span
                className="pill nowrap"
                style={{ background: sp.bg, color: sp.fg, cursor: r.done ? 'default' : 'pointer' }}
                title={r.done ? undefined : 'Mark Payment Done through Make Payment'}
                onClick={() => onStatus(r)}
              >
                {r.st}
              </span>
              {r.part && <span className="box-tag" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>{r.partT}</span>}
            </div>
            <div className="muted ell" title={r.rem}>{r.rem} {r.remN}</div>
            <div style={{ display: 'flex', gap: 3 }}>
              <FileBadge kind="XLS" present={r.files.raw} title="Invoice raw Excel" />
              <FileBadge kind="PDF" present={r.files.pdf} title="Invoice PDF copy" />
              <FileBadge kind="VER" present={r.files.ver} title="Verified invoice Excel" />
            </div>
          </div>
        );
      })}
      <div className="reg-grid reg-sub" role="row">
        <div />
        <div style={{ gridColumn: '2/5' }}>Subtotal · {g.n}</div>
        <div className="r">{g.total}</div>
        <div />
        <div>{g.wd}</div>
        <div className="muted" style={{ gridColumn: '8/10', fontWeight: 400, fontSize: 12 }}>{g.extraT}</div>
        <div className="r">{g.tds}</div>
        <div className="r">{g.net}</div>
        <div style={{ gridColumn: '12/15', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontWeight: 500 }}>
          <span>{g.paidT}</span>
          <span style={{ fontWeight: 600 }}>{g.balT}</span>
          {g.part && <span className="box-tag" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>{g.partT}</span>}
        </div>
      </div>
    </>
  );
}
