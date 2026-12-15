import type { Courier, CourierCode } from '../types';

export type Tone = 'blue' | 'green' | 'amber' | 'purple' | 'grey' | 'red';

/** Pill colours from the theme tokens. */
export const pill = (t: Tone) => ({ bg: `var(--${t}-bg)`, fg: `var(--${t}-fg)` });

/** Courier badge colour: fixed colour, else hue-based oklch, else neutral. */
export function courierColor(c: Courier | undefined): string {
  if (c && c.c) return c.c;
  if (c && c.h != null) return `oklch(0.5 0.15 ${c.h})`;
  return 'oklch(0.5 0.02 250)';
}

/** A light tint of the courier colour over the surface colour. */
export const courierTint = (couriers: Record<CourierCode, Courier>, cr: CourierCode, pct: number) =>
  `color-mix(in oklab, ${courierColor(couriers[cr])} ${pct}%, var(--sf))`;
