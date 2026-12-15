import { createContext, useCallback, useContext, useMemo, useReducer, type ReactNode } from 'react';
import type { AppData } from '../types';
import { loadInitialData } from './source';

/**
 * Business data store. State changes go through `update(recipe)`: the reducer
 * deep-copies the state and runs the recipe on the copy, so recipes may write
 * to it directly (as the prototype did) while React still sees immutable state.
 * Recipes must only touch the draft — no toasts, timers or navigation inside —
 * because React may run a reducer twice in development.
 */
export type Recipe = (draft: AppData) => void;

type Action = { type: 'apply'; recipe: Recipe } | { type: 'reset'; data: AppData };

export function dataReducer(s: AppData, a: Action): AppData {
  if (a.type === 'reset') return a.data;
  const draft = structuredClone(s);
  a.recipe(draft);
  return draft;
}

interface DataApi {
  data: AppData;
  update: (recipe: Recipe) => void;
  /** Back to the seed data. */
  reset: () => void;
}

const Ctx = createContext<DataApi | null>(null);

export function DataProvider({ children, initial }: { children: ReactNode; initial?: AppData }) {
  const [data, dispatch] = useReducer(dataReducer, undefined, () => initial ?? loadInitialData());
  const update = useCallback((recipe: Recipe) => dispatch({ type: 'apply', recipe }), []);
  const reset = useCallback(() => dispatch({ type: 'reset', data: loadInitialData() }), []);
  const api = useMemo(() => ({ data, update, reset }), [data, update, reset]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useData(): DataApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useData must be used inside <DataProvider>');
  return v;
}
