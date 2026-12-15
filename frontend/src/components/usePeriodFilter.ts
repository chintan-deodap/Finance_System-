/** A page's date filter that follows the top bar's period until the page changes it; a new top-bar choice resets it. */
import { useState } from 'react';
import { useUi } from '../store/ui';
import type { DateRange } from './listFilter';

export function usePeriodFilter(): [DateRange, (r: DateRange) => void] {
  const g = useUi().state.range;
  const key = g.p + '|' + g.from + '|' + g.to;
  const [own, setOwn] = useState<{ key: string; r: DateRange } | null>(null);
  return [own && own.key === key ? own.r : g, (r) => setOwn({ key, r })];
}
