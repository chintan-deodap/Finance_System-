/**
 * Courier Rates (real data): the rate cards reconciliation actually uses (GET /api/ratecards), read from the backend
 * database. Nothing here invents or edits a price. An admin can confirm a card matches the signed contract
 * (typing VERIFIED) or mark it provisional again; disputes priced with a provisional card stay out of courier emails.
 */
import { useEffect, useMemo, useState } from 'react';
import { api, type RateCardRow } from '../../api/client';
import { Select } from '../../components/form';
import { Modal } from '../../components/Modal';
import { Button, Card, Pill } from '../../components/ui';
import { useLive } from '../../live/LiveProvider';
import { useUi } from '../../store/ui';

type Zone = Record<string, unknown>;
const rs = (v: unknown) => (typeof v === 'number' ? '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '–');
const kg = (v: unknown) => (typeof v === 'number' ? v + ' kg' : '–');

const MODEL: Record<string, string> = {
  weight_slabs: 'Weight slabs', base_add: 'Base + additional', per_500g: 'Per 500 g', surface_min3: 'Surface, 3 kg minimum', per_kg_tiers: 'Per kg tiers',
};

/** One zone of a card in plain words, by price model. */
export function zoneText(model: string, z: Zone): string {
  if (model === 'weight_slabs') {
    const slabs = (z.slabs as { up_to: number; charge: number }[] | undefined) ?? [];
    return slabs.map((s) => 'up to ' + kg(s.up_to) + ' ' + rs(s.charge)).join(' · ') + (z.per_kg_after != null ? ' · then ' + rs(z.per_kg_after) + ' per kg' : '');
  }
  if (model === 'base_add') return rs(z.base_charge) + ' for the first ' + kg(z.base_weight_kg) + ', then ' + rs(z.additional_rate) + ' per ' + kg(z.step_kg);
  if (model === 'per_500g') return rs(z.rate_per_500g) + ' per 500 g';
  if (model === 'surface_min3')
    return 'first ' + kg(z.first_slab_kg) + ' ' + rs(z.first_slab_charge) + ' · minimum ' + rs(z.min_charge) + ' up to ' + kg(z.min_weight_kg) + ' · then ' + rs(z.per_kg_after) + ' per kg';
  return JSON.stringify(z);
}

export function extrasText(e: Record<string, unknown>): string[] {
  const out: string[] = [];
  const cod = e.cod_fee as { flat?: number; pct?: number; mode?: string; min?: number } | undefined;
  if (cod) out.push('COD fee: ' + (cod.mode === 'max' && cod.pct != null ? 'the higher of ' + rs(cod.flat) + ' or ' + cod.pct + '% of the COD amount' : rs(cod.flat ?? cod.min)) + (cod.pct != null && cod.mode !== 'max' ? ' + ' + cod.pct + '%' : ''));
  const rto = e.rto as { mode?: string; value?: number } | undefined;
  if (rto) out.push('RTO: ' + (rto.mode === 'none' ? 'not charged separately' : rto.mode === 'multiplier' ? (rto.value ?? 1) + ' × forward freight' : rto.mode === 'flat' ? rs(rto.value) : rto.mode === 'slabs' ? 'own slabs' : String(rto.mode)));
  if (typeof e.fuel_surcharge_pct === 'number') out.push('Fuel surcharge ' + e.fuel_surcharge_pct + '%');
  if (typeof e.gst_pct === 'number') out.push('GST ' + e.gst_pct + '%');
  return out;
}

export function LiveRates() {
  const live = useLive();
  const { toast } = useUi();
  const [cards, setCards] = useState<RateCardRow[] | null>(null);
  const [err, setErr] = useState('');
  const [courier, setCourier] = useState('');
  const [verify, setVerify] = useState<{ card: RateCardRow; action: 'verify' | 'unverify'; confirm: string; note: string; err: string } | null>(null);
  const admin = live.user?.role === 'admin';

  const load = () => api.rateCards().then((r) => setCards(r.cards), (e) => setErr(live.onApiError(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const couriers = useMemo(() => [...new Map((cards ?? []).map((c) => [c.courier, c.courier_name])).entries()], [cards]);
  const shown = (cards ?? []).filter((c) => !courier || c.courier === courier);
  const prov = (cards ?? []).filter((c) => c.is_active && !c.is_verified).length;

  const save = async () => {
    if (!verify) return;
    if (verify.action === 'verify' && verify.confirm.trim() !== 'VERIFIED') return setVerify({ ...verify, err: 'Type VERIFIED to confirm' });
    try {
      await api.verifyRateCard(verify.card.id, verify.action, verify.confirm.trim(), verify.note);
      toast(verify.card.courier_name + ' · ' + verify.card.name + (verify.action === 'verify' ? ' marked VERIFIED' : ' marked PROVISIONAL'));
      setVerify(null);
      void load();
    } catch (e) {
      setVerify({ ...verify, err: live.onApiError(e) });
    }
  };

  return (
    <main className="page">
      <h1 className="page-title">Courier Rates</h1>
      <div className="page-sub">The rate cards reconciliation uses, from the backend database. Prices are not edited here.</div>
      {prov > 0 && (
        <div className="warn-bar" style={{ background: 'var(--amber-bg)', color: 'var(--amber-fg)' }}>
          {prov} of {(cards ?? []).filter((c) => c.is_active).length} active cards are PROVISIONAL (not yet checked against the signed contract). Disputes priced with them are marked provisional and
          are left out of courier emails until an admin verifies the card.
        </div>
      )}
      {err && <div className="field-error" role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '10px 0' }}>
        <Select value={courier} ariaLabel="Courier" options={[['', 'All couriers'] as const, ...couriers.map(([c, n]) => [c, n] as const)]} onChange={setCourier} />
        <span className="muted small">{shown.length} card{shown.length === 1 ? '' : 's'}</span>
      </div>
      {!cards && !err && <div className="muted">Loading rate cards…</div>}
      <div style={{ display: 'grid', gap: 12 }}>
        {shown.map((c) => (
          <Card key={c.id} pad={14}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600 }}>{c.courier_name}</span>
              <span>· {c.name}</span>
              <span className="muted small">{MODEL[c.price_model] ?? c.price_model}{c.service_pattern ? ' · services matching “' + c.service_pattern + '”' : ' · default card'}</span>
              <span style={{ flex: 1 }} />
              {!c.is_active && <Pill tone="grey">Not active</Pill>}
              <Pill tone={c.is_verified ? 'green' : 'amber'}>{c.is_verified ? 'VERIFIED' : 'PROVISIONAL'}</Pill>
            </div>
            <table className="mini-table" style={{ width: '100%', marginTop: 8, fontSize: 13, borderCollapse: 'collapse' }}>
              <tbody>
                {Object.entries((c.config.zones as Record<string, Zone>) ?? {}).map(([zone, z]) => (
                  <tr key={zone} style={{ borderTop: '1px solid var(--bd2)' }}>
                    <td style={{ padding: '5px 8px 5px 0', width: 130, fontWeight: 500 }} className="mono">{zone}</td>
                    <td style={{ padding: '5px 0' }}>{zoneText(c.price_model, z)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="muted small" style={{ marginTop: 6 }}>{extrasText(c.extras).join(' · ')}</div>
            <div className="small" style={{ marginTop: 6 }}>
              {c.is_verified ? 'Verified by ' + (c.verified_by ?? '–') + (c.verified_at ? ' on ' + c.verified_at : '') + ' · ' : ''}
              <span className="muted">{c.source_note}</span>
              {(c.effective_from || c.effective_to) && <span className="muted"> · valid {c.effective_from ?? '…'} to {c.effective_to ?? '…'}</span>}
            </div>
            {admin && (
              <div style={{ marginTop: 8 }}>
                {c.is_verified ? (
                  <Button size="sm" onClick={() => setVerify({ card: c, action: 'unverify', confirm: '', note: '', err: '' })}>Mark provisional again</Button>
                ) : (
                  <Button size="sm" kind="primary" onClick={() => setVerify({ card: c, action: 'verify', confirm: '', note: '', err: '' })}>Verify against contract…</Button>
                )}
              </div>
            )}
          </Card>
        ))}
      </div>
      {verify && (
        <Modal title={(verify.action === 'verify' ? 'Verify · ' : 'Mark provisional · ') + verify.card.courier_name + ' · ' + verify.card.name} onClose={() => setVerify(null)}
          footer={<><Button kind="primary" size="lg" onClick={() => void save()}>{verify.action === 'verify' ? 'Mark VERIFIED' : 'Mark PROVISIONAL'}</Button><span className="field-error" role={verify.err ? 'alert' : undefined}>{verify.err}</span></>}>
          {verify.action === 'verify' ? (
            <div className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
              Only confirm this after checking every price above against the signed contract with {verify.card.courier_name}. The prices are not changed. Disputes priced with
              this card are no longer marked provisional in the next reconciliation run.
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 13 }}>Disputes priced with this card will be marked provisional again in the next reconciliation run.</div>
          )}
          <div className="form-grid" style={{ marginTop: 12 }}>
            {verify.action === 'verify' && (
              <label>
                <div className="field-label">Type VERIFIED</div>
                <input className="inp mono" value={verify.confirm} onChange={(e) => setVerify({ ...verify, confirm: e.target.value, err: '' })} autoFocus />
              </label>
            )}
            <label style={{ gridColumn: verify.action === 'verify' ? undefined : '1/3' }}>
              <div className="field-label">Note (contract name, date)</div>
              <input className="inp" value={verify.note} onChange={(e) => setVerify({ ...verify, note: e.target.value })} />
            </label>
          </div>
        </Modal>
      )}
    </main>
  );
}
