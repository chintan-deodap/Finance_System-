/**
 * Courier rate engine, ported as-is from the prototype: courierFreight, courierCOD, courierTotal.
 * All amounts are INR; GST is added on freight + fuel + extras, and on COD when COD applies.
 */

export type Zone = 'INTRA_CITY' | 'INTRA_REGION' | 'METRO' | 'ROI' | 'SPECIAL';
export const ZONES: Zone[] = ['INTRA_CITY', 'INTRA_REGION', 'METRO', 'ROI', 'SPECIAL'];

export type PriceModel = 'weight_table' | 'weight_slabs' | 'zone_slabs' | 'per_500g' | 'surface_min3' | 'per_kg_tiers' | 'base_add';
export type CodType = 'flat' | 'none' | 'max_flat_pct' | 'flat_plus_pct' | 'pct';

export interface Slab {
  upTo: number;
  charge: number;
}
export interface ZoneRate {
  baseWeight: number;
  baseCharge: number;
  additionalRate: number;
}
export interface ExtraCharge {
  type: 'flat' | 'percent';
  amount: number;
}
export interface RateCourier {
  id: string;
  name: string;
  aliases?: string[];
  active?: boolean;
  priceModel?: PriceModel | string;
  codType?: CodType | string;
  codFlat?: number;
  codPercentage?: number;
  codMinimum?: number;
  fuelSurcharge?: number;
  gstRate?: number | null;
  rtoCharge?: number;
  rtoPercent?: number;
  extraCharges?: ExtraCharge[];
  /** weight_table: one row per weight, a column per zone. */
  weightTable?: ({ w: number } & Partial<Record<Zone, number>>)[];
  weightSlabs?: Slab[];
  addPerKg?: number;
  addStep?: number;
  zoneSlabs?: Partial<Record<Zone, Slab[]>>;
  addPerKgZone?: Partial<Record<Zone, number>>;
  per500Zone?: Partial<Record<Zone, number>>;
  first3Zone?: Partial<Record<Zone, number>>;
  addKgZone?: Partial<Record<Zone, number>>;
  zoneColMap?: Partial<Record<Zone, string>>;
  perKgTiers?: { upTo: number; rates: Record<string, number> }[];
  rates?: Partial<Record<Zone, ZoneRate>>;
  rateSource?: string;
}
export interface RateData {
  couriers: RateCourier[];
  lastUpdated: string;
}

const pf = (v: unknown) => parseFloat(String(v)) || 0;

/** ceil(w / step) without floating-point noise (0.3 / 0.1 → 3, not 4). */
export const ceilSlabs = (w: number, step: number) => Math.ceil(Math.round((w / step) * 1e9) / 1e9);

/** Freight before fuel, COD, extras and GST. */
export function courierFreight(c: RateCourier, zone: Zone, weight: number | string): number {
  const w = Math.max(pf(weight), 0);
  const model = c.priceModel || 'base_add';
  if (model === 'weight_slabs') {
    const slabs = c.weightSlabs || [];
    const bw = Math.max(w, (slabs[0] && slabs[0].upTo) || 0.5);
    for (const s of slabs) if (bw <= s.upTo + 1e-9) return s.charge;
    const last = slabs[slabs.length - 1];
    if (!last) return 0;
    const step = c.addStep || 1;
    const addRate = c.addPerKg || 0;
    const extra = Math.ceil((bw - last.upTo) / step);
    return last.charge + extra * addRate;
  }
  if (model === 'zone_slabs') {
    const slabs = (c.zoneSlabs || {})[zone] || (c.zoneSlabs || {}).ROI || [];
    const bw = Math.max(w, 0.5);
    for (const s of slabs) if (bw <= s.upTo + 1e-9) return s.charge;
    const last = slabs[slabs.length - 1];
    if (!last) return 0;
    const addRate = (c.addPerKgZone || {})[zone] || c.addPerKg || 0;
    const extra = Math.ceil(bw - last.upTo);
    return last.charge + extra * addRate;
  }
  if (model === 'weight_table') {
    const rows = c.weightTable || [];
    const at = (row: { w: number } & Partial<Record<Zone, number>>) => (row[zone] != null ? row[zone]! : row.ROI != null ? row.ROI : 0);
    for (const row of rows) if (w <= row.w + 1e-9) return at(row);
    const last = rows[rows.length - 1];
    const prev = rows[rows.length - 2];
    if (!last) return 0;
    if (!prev) return at(last);
    const step = last.w - prev.w || 1;
    return at(last) + Math.ceil((w - last.w) / step) * (at(last) - at(prev));
  }
  if (model === 'per_500g') {
    const zr = c.per500Zone || {};
    const rate = zr[zone] != null ? zr[zone]! : zr.ROI != null ? zr.ROI : 0;
    const n = Math.max(1, ceilSlabs(Math.max(w, 0.5), 0.5));
    return n * rate;
  }
  if (model === 'surface_min3') {
    const f3 = c.first3Zone || {};
    const ak = c.addKgZone || {};
    const first = f3[zone] != null ? f3[zone]! : f3.ROI != null ? f3.ROI : 0;
    const add = ak[zone] != null ? ak[zone]! : ak.ROI != null ? ak.ROI : 0;
    const bw = Math.max(w, 3);
    const extra = bw > 3 ? Math.ceil(bw - 3) : 0;
    return first + extra * add;
  }
  if (model === 'per_kg_tiers') {
    const col = (c.zoneColMap || {})[zone] || 'roi';
    const tiers = c.perKgTiers || [];
    const kg = Math.max(1, Math.ceil(Math.round(w * 1000) / 1000));
    let perKg = 0;
    for (const t of tiers)
      if (kg <= t.upTo) {
        perKg = t.rates[col] || 0;
        break;
      }
    if (!perKg) {
      const last = tiers[tiers.length - 1];
      perKg = last ? last.rates[col] || 0 : 0;
    }
    return kg * perKg;
  }
  const zr = (c.rates || {})[zone] || (c.rates || {}).ROI;
  if (!zr) return 0;
  if (w <= zr.baseWeight) return zr.baseCharge;
  const extraSlabs = Math.ceil((w - zr.baseWeight) / 0.5);
  return zr.baseCharge + extraSlabs * zr.additionalRate;
}

/** COD fee for an order value. */
export function courierCOD(c: RateCourier | undefined, ov: number | string): number {
  if (!c) return 0;
  const v = pf(ov);
  const cod = c.codType;
  if (cod === 'flat') return c.codFlat || 0;
  if (cod === 'none') return 0;
  const pct = (c.codPercentage || 0) / 100;
  const min = c.codMinimum || 0;
  const flat = c.codFlat || 0;
  if (cod === 'max_flat_pct') return Math.max(flat, v * pct);
  if (cod === 'flat_plus_pct') return flat + v * pct;
  return Math.max(v * pct, min);
}

export interface RateTotal {
  freight: number;
  fuel: number;
  cod: number;
  extra: number;
  gst: number;
  total: number;
}

export function courierTotal(c: RateCourier, zone: Zone, weight: number | string, ov: number | string, isCOD: boolean): RateTotal {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const freight = courierFreight(c, zone, weight);
  const fuel = freight * ((c.fuelSurcharge || 0) / 100);
  const cod = isCOD ? courierCOD(c, ov) : 0;
  const extra = (c.extraCharges || []).reduce((s, ec) => (ec.type === 'flat' ? s + ec.amount : ec.type === 'percent' ? s + (pf(ov) * ec.amount) / 100 : s), 0);
  const g = c.gstRate == null ? 18 : c.gstRate;
  const gst = Math.round((((freight + fuel + extra) * g) / 100) * 100) / 100;
  const codGst = isCOD ? Math.round(((cod * g) / 100) * 100) / 100 : 0;
  return { freight: r2(freight), fuel: r2(fuel), cod: r2(cod), extra: r2(extra), gst: r2(gst + codGst), total: r2(freight + fuel + cod + extra + gst + codGst) };
}
