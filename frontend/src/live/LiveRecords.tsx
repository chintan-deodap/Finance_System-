/**
 * Keeps the app's payments, payment requests, manual disputes, refund claims (with their credit notes and
 * reminders), invoice payment state and settings in the backend database (live/recordsModel.ts).
 *
 * Loads them after sign-in and on every page change; after each change in the app, sends what changed
 * (with the version it started from). If someone else saved the same record in between, or the backend
 * refuses a change (a rule or a permission), nothing is half-saved: the page reloads the saved records and
 * says why. While a save is on its way the next one waits for it. Not used on the demo seed of the checks.
 */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { api, ApiError } from '../api/client';
import { useData } from '../store/data';
import { useUi } from '../store/ui';
import { useLive } from './LiveProvider';
import { applyInvoiceStates, applyRecords, diffRecords, invoiceState, recKey, rememberDefaultSettings, rememberSaved, toRecordMap, type RecMap } from './recordsModel';

/** Shared with LiveData.tsx: the saved records, their versions, and each invoice's state as the backend delivered it. */
export const recordsState = {
  saved: new Map() as RecMap,
  versions: new Map<string, number>(),
  pristine: new Map<string, string>(),
  loaded: false,
  saving: false,
  /** Bumped on every successful save or load (for tests and status displays). */
  seq: 0,
  lastError: '',
};

export function LiveRecords() {
  const live = useLive();
  const { data, update } = useData();
  const { toast } = useUi();
  const { pathname } = useLocation();
  const canWrite = live.user ? live.user.role !== 'viewer' : live.status === 'local';
  const pending = useRef(false);
  const latest = useRef(data);
  latest.current = data;
  const defaultsKept = useRef(false);
  if (!defaultsKept.current && !data.demo) {
    rememberDefaultSettings(data);
    defaultsKept.current = true;
  }

  const load = async (why = '') => {
    try {
      const r = await api.records();
      update((d) => applyRecords(d, r.records));
      rememberSaved(r.records, recordsState.saved, recordsState.versions, true);
      recordsState.loaded = true;
      recordsState.seq++;
      if (why) toast(why);
    } catch (e) {
      recordsState.lastError = live.onApiError(e);
    }
  };

  // Load after sign-in and on every page change (someone else may have saved meanwhile); forget on sign-out.
  useEffect(() => {
    if (data.demo) return;
    if (!live.ready) {
      recordsState.loaded = false;
      recordsState.saved.clear();
      recordsState.versions.clear();
      update((d) => {
        d.pays = [];
        d.reqs = [];
        d.wds = [];
        d.rfs = [];
      });
      return;
    }
    if (recordsState.saving) return;
    // A change made just before the page change (its save waits 250 ms) is saved first, not overwritten by the load.
    const unsavedChanges = recordsState.loaded && canWrite && diffRecords(recordsState.saved, recordsState.versions, toRecordMap(latest.current, recordsState.pristine, recordsState.saved)).length > 0;
    void (unsavedChanges ? save() : load());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.demo, live.ready, live.user?.id, pathname]);

  const save = async () => {
    if (recordsState.saving) {
      pending.current = true;
      return;
    }
    const now = toRecordMap(latest.current, recordsState.pristine, recordsState.saved);
    const changes = diffRecords(recordsState.saved, recordsState.versions, now);
    if (!changes.length) return;
    recordsState.saving = true;
    try {
      const r = await api.saveRecords(changes);
      rememberSaved(r.records, recordsState.saved, recordsState.versions, false);
      recordsState.seq++;
      recordsState.lastError = '';
    } catch (e) {
      const msg = e instanceof ApiError && (e.status === 409 || e.status === 422 || e.status === 403) ? e.message : live.onApiError(e);
      recordsState.lastError = msg;
      recordsState.saving = false;
      pending.current = false;
      await load('Not saved: ' + msg);
      return;
    }
    recordsState.saving = false;
    if (pending.current) {
      pending.current = false;
      void save();
    }
  };

  // Save shortly after every change (a burst of edits goes in one save).
  useEffect(() => {
    if (data.demo || !live.ready || !recordsState.loaded || !canWrite) return;
    const t = window.setTimeout(() => void save(), 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, live.ready, canWrite]);

  return null;
}

type AppDataDraft = Parameters<typeof applyInvoiceStates>[0];

/**
 * Invoice states changed in the app but not saved yet: different from their saved record, or (with no record yet)
 * from the state the backend delivered. The save runs a moment after a change; an invoice reload in between must
 * keep these, or the change (company, payment request, remark…) is silently lost.
 */
export function unsavedInvoiceStates(inv: AppDataDraft['inv']): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!recordsState.loaded) return out;
  inv.forEach((i) => {
    const now = invoiceState(i);
    const saved = recordsState.saved.get(recKey('invoice_state', i.id));
    const base = saved ? JSON.stringify(saved.data) : recordsState.pristine.get(i.id);
    if (base !== undefined && base !== JSON.stringify(now)) out.set(i.id, now);
  });
  return out;
}

/**
 * For LiveData.tsx: remember the invoice states as delivered, lay the saved ones over them, then the edits not
 * saved yet (`unsaved`, taken from the invoices before the reload) so the next save still sends them (recipe helper).
 */
export function withSavedInvoiceState(d: AppDataDraft, unsaved?: Map<string, Record<string, unknown>>) {
  recordsState.pristine.clear();
  d.inv.forEach((i) => recordsState.pristine.set(i.id, JSON.stringify(invoiceState(i))));
  applyInvoiceStates(d, recordsState.saved.values());
  if (unsaved?.size) applyInvoiceStates(d, [...unsaved].map(([key, data]) => ({ kind: 'invoice_state', key, data })));
}
