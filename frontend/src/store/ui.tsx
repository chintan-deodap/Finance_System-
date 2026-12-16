import { createContext, useContext, useEffect, useMemo, useReducer, type ReactNode } from 'react';
import { DEFAULT_MONTH, MS } from '../lib/calendar';
import type { Role } from './permissions';
import { newDashFilter, type DashFilter } from '../screens/dashboard/dashModel';
import { allDates, monthOfRange, monthRange, type DateRange } from '../components/listFilter';

/**
 * View state only: theme, who is viewing (role), the selected month and the toast.
 * Business data — including notifications, mail mode and the permission matrix —
 * lives in the data store (store/data.tsx).
 */
export type Theme = 'light' | 'dark';

export interface UiState {
  theme: Theme;
  role: Role;
  month: string;
  /**
   * The period chosen in the top bar: All dates, Today, Yesterday, Last 7 / 15 / 30 days, a month or a custom range.
   * Every dated list follows it (a page can still change its own date filter). Monthly pages use `month`:
   * the month picked, or the month the range ends in.
   */
  range: DateRange;
  /** Dashboard filters; the Reports page exports with them too. */
  dash: DashFilter;
  toast: string;
  toastSeq: number;
}

type Action =
  | { type: 'toggleTheme' }
  | { type: 'setRole'; role: Role }
  | { type: 'setMonth'; month: string }
  | { type: 'setRange'; range: DateRange }
  | { type: 'setDash'; patch: Partial<DashFilter> }
  | { type: 'toast'; text: string }
  | { type: 'clearToast'; seq: number };

function reducer(s: UiState, a: Action): UiState {
  switch (a.type) {
    case 'toggleTheme':
      return { ...s, theme: s.theme === 'dark' ? 'light' : 'dark' };
    case 'setRole':
      return { ...s, role: a.role };
    case 'setMonth':
      // A month chosen elsewhere (the dashboard's month filter) also moves a whole-month period.
      return MS.includes(a.month) ? { ...s, month: a.month, range: s.range.p === 'month' ? monthRange(a.month) : s.range } : s;
    case 'setRange': {
      const m = monthOfRange(a.range);
      // The dashboard's month follows too, so the dashboard and reports show the same month as the other monthly pages.
      return MS.includes(m) ? { ...s, range: a.range, month: m, dash: { ...s.dash, m } } : { ...s, range: a.range };
    }
    case 'setDash':
      return { ...s, dash: { ...s.dash, ...a.patch } };
    case 'toast':
      return { ...s, toast: a.text, toastSeq: s.toastSeq + 1 };
    case 'clearToast':
      return a.seq === s.toastSeq ? { ...s, toast: '' } : s;
  }
}

/** Built when the app starts, so it opens on last month by the clock in use (real, or the demo seed's). */
const initialState = (): UiState => ({ theme: 'light', role: 'Super Admin', month: DEFAULT_MONTH, range: allDates(), dash: newDashFilter(DEFAULT_MONTH), toast: '', toastSeq: 0 });

interface UiApi {
  state: UiState;
  toggleTheme: () => void;
  setRole: (r: Role) => void;
  setMonth: (m: string) => void;
  /** The top bar's period; also moves `month` to the month the range ends in. */
  setRange: (r: DateRange) => void;
  setDash: (p: Partial<DashFilter>) => void;
  toast: (t: string) => void;
}

const Ctx = createContext<UiApi | null>(null);

/** `start` overrides the opening view state (used by the checks to render as another role). */
export function UiProvider({ children, start }: { children: ReactNode; start?: Partial<UiState> }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => ({ ...initialState(), ...start }));

  // Theme lives on <html data-theme>, as in the prototype.
  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  // Toasts disappear after 3.4 s; a newer toast restarts the timer.
  useEffect(() => {
    if (!state.toast) return;
    const seq = state.toastSeq;
    const id = window.setTimeout(() => dispatch({ type: 'clearToast', seq }), 3400);
    return () => window.clearTimeout(id);
  }, [state.toast, state.toastSeq]);

  // The actions never change (dispatch is stable): a component that lists one in an effect's dependencies must not
  // rerun that effect on every toast or month change (that reloaded the invoices and dropped an unsaved edit).
  const actions = useMemo(
    () => ({
      toggleTheme: () => dispatch({ type: 'toggleTheme' }),
      setRole: (role: Role) => dispatch({ type: 'setRole', role }),
      setDash: (patch: Partial<DashFilter>) => dispatch({ type: 'setDash', patch }),
      setMonth: (month: string) => dispatch({ type: 'setMonth', month }),
      setRange: (range: DateRange) => dispatch({ type: 'setRange', range }),
      toast: (text: string) => dispatch({ type: 'toast', text }),
    }),
    [],
  );
  const api = useMemo<UiApi>(() => ({ state, ...actions }), [state, actions]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useUi(): UiApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useUi must be used inside <UiProvider>');
  return v;
}
