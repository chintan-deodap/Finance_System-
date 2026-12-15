/** Courier Rates view model, ported from the prototype's vRates(). Origin is fixed: Rajkot 360003. */
import { RATE_DATA } from '../../data/rateData';
import { inr, num, r2 } from '../../lib/money';
import { courierTotal, ZONES, type RateCourier, type RateData, type Zone } from '../../lib/rates';

export const RATE_TABS = ['Rate config', 'PIN lists', 'Compare', 'Calculator', 'Cheapest map', 'COD & terms'] as const;
export type RateTab = (typeof RATE_TABS)[number];

export const ZL: Record<Zone, string> = { INTRA_CITY: 'Local', INTRA_REGION: 'Regional', METRO: 'Metro', ROI: 'Rest of India', SPECIAL: 'Special' };
export const CZL: Record<Zone, string> = { INTRA_CITY: 'Within city', INTRA_REGION: 'Regional', METRO: 'Metro', ROI: 'Rest of India', SPECIAL: 'Special' };
export const OVERRIDE_OPTS: [Zone, string][] = [['INTRA_CITY', 'Local'], ['INTRA_REGION', 'Regional'], ['METRO', 'Metro'], ['ROI', 'ROI'], ['SPECIAL', 'Special']];
export const COMPARE_ZONES: [Zone, string][] = [['INTRA_CITY', 'Within city'], ['INTRA_REGION', 'Regional'], ['METRO', 'Metro'], ['ROI', 'Rest of India'], ['SPECIAL', 'Special (NE/J&K)']];

export const PINS: [string, string][] = [
  ['Rajkot city', '360001'], ['Gondal', '360311'], ['Surat', '395007'], ['Ahmedabad', '380001'], ['Delhi', '110001'], ['Mumbai', '400001'],
  ['Bengaluru', '560001'], ['Jaipur', '302001'], ['Kochi', '682001'], ['Guwahati', '781001'], ['Leh', '194101'],
];

export const ZONE_CARDS: [string, string, string, Zone][] = [
  ['Local', 'Rajkot city', 'PINs 360001–360007 and 360020–360026 (municipal Rajkot, including origin 360003).', 'INTRA_CITY'],
  ['Regional', 'Rest of Gujarat', 'Any Gujarat PIN (36xxxx–39xxxx) that is not Ahmedabad metro → Surat, Vadodara, Jamnagar, Gondal, Kutch, Veraval…', 'INTRA_REGION'],
  ['Metro', 'Destination metros', 'Delhi NCR, Mumbai MMR, Pune, Chennai, Kolkata, Bengaluru, Hyderabad, and Ahmedabad (even though Ahmedabad is in Gujarat).', 'METRO'],
  ['ROI', 'Rest of India', 'Every other state that is not metro and not special — Jaipur, Lucknow, Indore, Kochi, Patna…', 'ROI'],
  ['Special', 'NE / hills / islands', 'North-East, Assam, J&K, Ladakh, Himachal Pradesh, Sikkim, Andaman, Lakshadweep.', 'SPECIAL'],
];

/** The 19 assumption notes on the original rate cards, verbatim. */
export const ASSUMPTIONS: string[] = [
  'All freight numbers are INR, exclusive of GST unless a card says fuel inclusive (Trackon rates include FSC; GST still extra).',
  'Delhivery has two live addendums from the same date: 500g slab and 3kg slab. Both are compared. Pick the cheaper account for that weight.',
  'DTDC 7D 3 kg = ₹67 and +₹14/kg after 3 kg come from the Dec 2024 freeze addendum. The May 2025 addendum added 500g & 2kg slabs and changed COD to ₹11 and RTO to 70%. It says remaining 7D rates stay the same.',
  'BlueDart has no 2 kg row. 1.51–3.00 kg is billed at the 3 kg slab.',
  'Shiprocket has no 1.5 kg row. 1.01–3.00 kg is billed at ₹65 (the 2 kg / 3 kg printed rate).',
  'Trackon Air: Within State mapped to Local + Regional; Rest of India mapped to Metro + ROI; North East / J&K mapped to Special.',
  'Trackon Surface minimum chargeable weight is 3 kg. Weights below 3 kg show the 3 kg freight (actual billed amount).',
  'ATS COD is taken as ₹16 + 1% because the sheet prints Fixed=16 and Variable=0.01. If your contract is ₹16 or 1% (whichever higher), say so and the sheet can be corrected.',
  'Shiprocket COD is taken as flat ₹18 from the screenshot. RTO was not printed.',
  'Trackon COD / RTO were not printed on the contract. Those cells are blank in COD and RTO sheets.',
  'Ekart 0–2 kg includes 2.00 kg at ₹32; 2.01–3.00 kg is the ₹52 fixed slab.',
  'RTO for Delhivery = 100% of forward. BlueDart = 65% of forward. DTDC 7D = 70%. DTDC 7X = 65%. ATS uses the reverse rate card. Ekart uses its own RTO table.',
  'Cheapest highlight ignores blank/unavailable rates. Trackon Prime is a priority air product and will almost never win a value comparison — it is included so you can see the gap.',
  "Volumetric vs dead weight is NOT applied in the comparison tables. Enter chargeable weight (the higher of actual and volumetric after each courier's divisor / waiver).",
  'Origin is Rajkot 360003. Calculator destination PINs: Local = Rajkot city; Regional = rest of Gujarat; Metro = dest metros including Ahmedabad; Special = NE / J&K / HP / islands; ROI = everywhere else.',
  'Maruti Courier is ₹/kg from the Shree Maruti customer profile: Upto 1 kg 20/25/50/60/80, 1–5 19/24/49/59/79, 5–10 18/22/47/57/77, Above 25 17/20/45/55/75 (Within State / Within Zone / Metro / ROI / Special). Chargeable weight is ceil(kg), minimum 1 kg.',
  'Maruti 10.01–25 kg was not printed. Those weights use the 5–10 kg ₹/kg rates until the missing row is supplied.',
  'Maruti zones are PIN aware on Calculator: Gujarat including Ahmedabad = Within State; MH/GA/MP/CT including Mumbai and Pune = Within Zone; Metro = DEL/MAA/BLR/CCU/HYD only; Special includes Kerala (and NE / J&K / HP); Compare / Cheapest map use the unified columns (Local → Within State, Metro → Metro).',
  'Maruti COD and RTO were not printed. FSC is NIL. GST 18% is extra — turn on GST in Rate config if you want it on totals. Sunday/holiday, messenger, special vehicle and packing are mutually agreed extras, not in freight.',
];

export const MODEL: Record<string, string> = {
  weight_table: 'Weight × zone', weight_slabs: 'Weight slabs', zone_slabs: 'Zone slabs', per_500g: 'Per 500g',
  surface_min3: 'Surface (min 3kg)', base_add: 'Base + add', per_kg_tiers: 'Per-kg tiers',
};

/** Zone of a destination pincode from origin Rajkot 360003; '' when not a 6-digit PIN. */
export function zoneOfPin(pin: string): Zone | '' {
  if (!/^\d{6}$/.test(pin)) return '';
  const n = parseInt(pin, 10);
  const p3 = pin.slice(0, 3);
  const p2 = pin.slice(0, 2);
  if ((n >= 360001 && n <= 360007) || (n >= 360020 && n <= 360026)) return 'INTRA_CITY';
  if (['17', '18', '19', '78', '79'].includes(p2) || ['737', '744'].includes(p3)) return 'SPECIAL';
  if (['380', '382', '110', '120', '121', '122', '201', '400', '401', '410', '411', '412', '600', '700', '560', '500'].includes(p3)) return 'METRO';
  if (['36', '37', '38', '39'].includes(p2)) return 'INTRA_REGION';
  return 'ROI';
}

/** Badge colour from the service id (stable hue). */
export function badge(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return 'oklch(0.55 0.13 ' + h + ')';
}
export const initials = (nm: string) => nm.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();

export function codDesc(c: RateCourier) {
  const t = c.codType;
  if (t === 'flat') return '₹' + (c.codFlat || 0) + ' flat';
  if (t === 'none') return 'Not printed';
  if (t === 'max_flat_pct') return 'max(₹' + (c.codFlat || 0) + ', ' + (c.codPercentage || 0) + '%)';
  if (t === 'flat_plus_pct') return '₹' + (c.codFlat || 0) + ' + ' + (c.codPercentage || 0) + '%';
  return (c.codPercentage || 0) + '%';
}

export interface PricedRow {
  id: string;
  name: string;
  model: string;
  freight: number;
  fuel: number;
  cod: number;
  extra: number;
  gst: number;
  total: number;
}

/**
 * Active services priced for a zone and weight, cheapest first. Services that do not price the
 * weight are left out; DTDC 7X and Trackon Prime only with inclExtra.
 */
export function price(zone: Zone, wt: number, cod: number | string, inclExtra: boolean, RD: RateData = RATE_DATA): PricedRow[] {
  const isCOD = num(cod) > 0;
  const rows = RD.couriers
    .filter((c) => c.active !== false)
    .filter((c) => inclExtra || (c.id !== 'dtdc_7x' && c.id !== 'trackon_prime'))
    .map((c) => ({ id: c.id, name: c.name, model: String(c.priceModel), ...courierTotal(c, zone, wt, num(cod), isCOD) }))
    .filter((r) => r.freight > 0);
  rows.sort((a, b) => a.total - b.total);
  return rows;
}

export function viewRows(rows: PricedRow[], showCod: boolean) {
  const min = rows.length ? rows[0].total : 0;
  return rows.map((r, i) => ({
    id: r.id, name: r.name, model: MODEL[r.model] || r.model, badge: badge(r.id), init: initials(r.name),
    freight: inr(r.freight), fuel: r.fuel ? inr(r.fuel) : '–', cod: showCod && r.cod ? inr(r.cod) : '–', gst: inr(r.gst), total: inr(r.total),
    delta: i === 0 ? 'Cheapest' : '+ ' + inr(r2(r.total - min)), best: i === 0,
  }));
}

export interface RateCalc {
  tab: RateTab;
  dest: string;
  wt: string;
  cod: string;
  override: Zone | '';
  result: { zone: Zone; wt: string; cod: string } | null;
  showExtra: boolean;
  czone: Zone;
  cwt: string;
  cov: string;
  cmode: 'Prepaid' | 'COD';
}

export const newRateCalc = (): RateCalc => ({
  tab: 'Calculator', dest: '', wt: '1', cod: '0', override: '', result: null, showExtra: false, czone: 'INTRA_REGION', cwt: '0.5', cov: '1200', cmode: 'Prepaid',
});

export function ratesView(rc: RateCalc, RD: RateData = RATE_DATA) {
  const pin = (rc.dest || '').trim();
  const mapped = zoneOfPin(pin);
  const ovr = rc.override || '';
  const curZone = ovr || mapped;
  const res = rc.result;
  const resRows = res ? price(res.zone, num(res.wt) || 1, res.cod, rc.showExtra, RD) : [];
  const cCod = rc.cmode === 'COD' ? num(rc.cov) : 0;
  const cRows = price(rc.czone, num(rc.cwt), cCod, true, RD);
  const active = RD.couriers.filter((c) => c.active !== false);
  return {
    zoneLabel: curZone ? ZL[curZone] : '—',
    zoneHint: pin.length !== 6 ? 'Enter a 6-digit destination pincode.' : ovr ? 'Override active' : 'Mapped from ' + pin,
    overrideValue: (ovr || mapped || 'INTRA_CITY') as Zone,
    curZone,
    resRows: viewRows(resRows, num(res?.cod) > 0),
    resZone: res ? ZL[res.zone] : '',
    resMeta: res ? res.wt + ' kg · ' + (num(res.cod) > 0 ? 'COD ₹' + res.cod : 'Prepaid') : '',
    cRows: viewRows(cRows, rc.cmode === 'COD'),
    cCheapest: cRows[0] ? cRows[0].name : '–',
    cCheapestT: cRows[0] ? inr(cRows[0].total) : '–',
    cZl: CZL[rc.czone],
    mapRows: ZONES.map((z) => {
      const rr = price(z, 0.5, 0, true, RD);
      return { zone: ZL[z], courier: rr[0] ? rr[0].name : '–', total: rr[0] ? inr(rr[0].total) : '–' };
    }),
    codRows: active.map((c) => ({
      id: c.id, name: c.name, badge: badge(c.id), init: initials(c.id), cod: codDesc(c), fuel: (c.fuelSurcharge || 0) + '%',
      gst: (c.gstRate == null ? 18 : c.gstRate) + '%', rto: c.rtoPercent != null ? c.rtoPercent + '% of fwd' : c.rtoCharge ? inr(c.rtoCharge) : '–',
    })),
    cfgRows: active.map((c) => ({
      id: c.id, name: c.name, badge: badge(c.id), init: initials(c.id), model: MODEL[String(c.priceModel)] || String(c.priceModel),
      gst: (c.gstRate == null ? 18 : c.gstRate) + '%', fuel: (c.fuelSurcharge || 0) + '%', cod: codDesc(c),
    })),
  };
}

/** Submit on the calculator: the zone (override, else mapped) or '' when the PIN is not valid. */
export const submitZone = (rc: RateCalc): Zone | '' => rc.override || zoneOfPin((rc.dest || '').trim());
