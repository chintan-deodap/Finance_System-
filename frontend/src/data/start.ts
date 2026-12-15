/**
 * What the app starts with when it runs on real data (the normal app, see store/source.ts): settings only,
 * no made-up invoices, payments, disputes, mails, users or history. Real rows are filled in from the backend
 * by live/LiveData.tsx. The demo seed (data/seed.ts) is kept for the automated checks.
 *
 * Kept from the seed because they are settings, not records: the courier list with its billing accounts and
 * invoice-number hints, the three companies, mail templates, reminder rules and the role permission matrix.
 * Cleared because they were made up: every courier / internal mail address, bank accounts, the SMTP host.
 */
import type { AppData, CourierMailIds } from '../types';
import { setRealClock } from '../lib/calendar';
import { buildSeed } from './seed';

const noIds = (): CourierMailIds => ({
  pay: { primary: [], add: [], cc: [], internal: [] },
  wd: { primary: [], add: [], cc: [], internal: [] },
  rf: { primary: [], add: [], cc: [], internal: [] },
  edited: '',
});

export function buildStart(): AppData {
  const s = buildSeed();
  setRealClock(); // the seed set the demo clock; real data runs on today's date
  return {
    ...s,
    demo: false,
    inv: [],
    wds: [],
    rfs: [],
    reqs: [],
    pays: [],
    mails: [],
    mailIds: Object.fromEntries(Object.keys(s.couriers).map((k) => [k, noIds()])),
    mailOverrides: {},
    tplO: {},
    uploads: [],
    recon: {},
    audit: [],
    notes: [],
    users: [],
    banks: [],
    tds: {},
    remDef: { ...s.remDef, escIds: [] },
    mailAcc: { host: '', port: '587', from: '', sig: '' },
    mailMode: 'Save only',
  };
}
