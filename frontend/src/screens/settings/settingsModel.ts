/**
 * Settings and admin changes, ported from the prototype's vSet()/rdVals() and the vGen settings lists.
 * Each recipe writes the Audit Log exactly where the prototype does. Validation functions return the
 * prototype's error text, or '' when the change can be made.
 */
import { NOW } from '../../lib/calendar';
import { log } from '../../store/audit';
import { isEmail } from '../../components/form';
import { fill, rate, tplFor } from '../../store/selectors';
import type { Perm, Module, Role } from '../../store/permissions';
import type { AppData, MailIdSet, MailIdTab, MailMode, ReminderDefaults, Template, TemplateKind } from '../../types';
import { modeStatus, wdCtx } from '../disputes/disputeModel';
import { payCtx } from '../../mail/mailModel';

// ---------- Courier Mail IDs ----------

export type MailField = keyof Pick<MailIdSet, 'primary' | 'add' | 'cc' | 'internal'>;
export const MAIL_TABS: [MailIdTab, string][] = [['pay', 'Payment'], ['wd', 'Weight Dispute'], ['rf', 'Refund']];
const TAB_LABEL: Record<MailIdTab, string> = { pay: 'Payment ', wd: 'Weight Dispute ', rf: 'Refund ' };
export function mailFields(tab: MailIdTab): [MailField, string][] {
  return [
    ['primary', 'Primary email ID(s) · To'],
    ['add', 'Additional email IDs · To'],
    ['cc', 'CC email IDs'],
    ['internal', 'Internal team IDs · ' + { pay: 'Finance team', wd: 'Dispute team', rf: 'Refund team' }[tab]],
  ];
}
const fieldLabel = (tab: MailIdTab, f: MailField) => TAB_LABEL[tab] + mailFields(tab).find((x) => x[0] === f)![1].split(' ·')[0];

function stamp(d: AppData, me: string, cr: string, chg: string) {
  d.mailIds[cr].edited = 'Last edited by ' + me + ' · ' + NOW;
  log(d, me, 'Settings changed', 'Courier Mail IDs · ' + d.couriers[cr].n, chg);
}

export const mailIdError = (v: string) => (isEmail(v.trim()) ? '' : 'Not a valid email address');

export function addMailId(d: AppData, me: string, cr: string, tab: MailIdTab, f: MailField, v: string) {
  d.mailIds[cr][tab][f].push(v.trim());
  stamp(d, me, cr, fieldLabel(tab, f) + ': + ' + v.trim());
}
export function removeMailId(d: AppData, me: string, cr: string, tab: MailIdTab, f: MailField, j: number) {
  const [t] = d.mailIds[cr][tab][f].splice(j, 1);
  stamp(d, me, cr, fieldLabel(tab, f) + ': − ' + t);
}
/** Clicking an address takes it out of the list into the edit box (no log until it is saved again). */
export const takeMailId = (d: AppData, cr: string, tab: MailIdTab, f: MailField, j: number) => void d.mailIds[cr][tab][f].splice(j, 1);
/** Cancelling an edit puts the address back where it was. */
export const putBackMailId = (d: AppData, cr: string, tab: MailIdTab, f: MailField, j: number, v: string) => void d.mailIds[cr][tab][f].splice(j, 0, v);

export function addOverride(d: AppData, me: string, cr: string, acct: string, email: string) {
  (d.mailOverrides[cr] ??= []).push({ acct, email: email.trim() });
  stamp(d, me, cr, 'Billing account override + ' + acct + ' → ' + email.trim());
}
export function removeOverride(d: AppData, me: string, cr: string, j: number) {
  const [o] = (d.mailOverrides[cr] ?? []).splice(j, 1);
  if (o) stamp(d, me, cr, 'Billing account override − ' + o.acct);
}

/** "Send test mail" for one contact tab; refused without a primary address. */
export function sendTestMail(d: AppData, me: string, cr: string, tab: MailIdTab) {
  const m = d.mailIds[cr][tab];
  if (!m.primary.length) return;
  const tl = TAB_LABEL[tab].trim();
  d.mails.unshift({
    id: 'M' + (d.mails.length + 1), dt: NOW, mod: tab === 'pay' ? 'Invoice' : tab === 'rf' ? 'Refund' : 'Weight Dispute', type: 'Test mail', cr, co: '–', ref: 'Courier Mail IDs',
    inv: [], pay: null, wd: null, to: m.primary.concat(m.add), cc: m.cc.concat(m.internal), subj: 'Test mail · ' + d.couriers[cr].n + ' · ' + tl + ' contacts',
    body: 'This is a test mail from DeoDap Logistics Finance to confirm the ' + tl.toLowerCase() + ' mail IDs.\n\n' + d.mailAcc.sig, att: [], by: me, st: modeStatus(d), reason: '',
  });
}
export function testMailToast(d: AppData, cr: string, tab: MailIdTab) {
  const m = d.mailIds[cr][tab];
  if (!m.primary.length) return 'Add a Primary email ID first';
  return modeStatus(d) === 'Saved' ? 'Save only mode: test mail saved to Mail History, not sent' : 'Test mail sent to ' + m.primary.join(', ');
}

// ---------- Mail Templates ----------

export const TEMPLATE_FIELDS = {
  pay: ['courier', 'party_name', 'company', 'month', 'invoice_table', 'payment_amount', 'payment_date', 'utr', 'tds', 'wd_held'],
  wd: ['courier', 'party_name', 'company', 'month', 'invoice_no', 'awb_count', 'dispute_amount', 'dispute_id', 'accepted_amount', 'n', 'days_open', 'refund_type'],
};

export function templateView(d: AppData, kind: TemplateKind, cr: string) {
  const C = d.couriers;
  const t = tplFor(d, kind, cr);
  const isPay = kind === 'payc' || kind === 'payi';
  const over = !!(cr && d.tplO[cr]?.[kind]);
  const smp = isPay
    ? d.pays.find((p) => (!cr || p.cr === cr) && !p.part) || d.pays.find((p) => !p.part)
    : kind === 'rfr'
      ? d.rfs.find((w) => !cr || w.cr === cr) || d.rfs[0] || d.wds[0]
      : d.wds.find((w) => (!cr || w.cr === cr) && w.inv.length) || d.wds.find((w) => w.inv.length);
  const scopeT = !cr ? 'Used by every courier without its own template.' : over ? C[cr].n + ' has its own template.' : C[cr].n + ' uses the global default. Editing creates a courier template.';
  const fields = (isPay ? TEMPLATE_FIELDS.pay : TEMPLATE_FIELDS.wd).map((f) => '{' + f + '}');
  // No payment or dispute yet (real data): the preview shows the template with its merge fields unfilled.
  if (!smp) return { t, over, scopeT, fields, sampleT: 'no ' + (isPay ? 'payment' : 'dispute') + ' yet, so merge fields are shown unfilled', pSubj: t.subj, pBody: t.body };
  const ctx = isPay ? payCtx(d, smp as Parameters<typeof payCtx>[1]) : wdCtx(d, smp as Parameters<typeof wdCtx>[1]);
  return {
    t,
    over,
    scopeT: !cr ? 'Used by every courier without its own template.' : over ? C[cr].n + ' has its own template.' : C[cr].n + ' uses the global default. Editing creates a courier template.',
    fields: (isPay ? TEMPLATE_FIELDS.pay : TEMPLATE_FIELDS.wd).map((f) => '{' + f + '}'),
    sampleT: 'sample ' + (isPay ? 'payment ' : 'dispute ') + smp.id,
    pSubj: fill(t.subj, ctx),
    pBody: fill(t.body, ctx),
  };
}

/** Edit the global template, or (with a courier) that courier's own copy. No audit entry, as in the prototype. */
export function setTemplate(d: AppData, kind: TemplateKind, cr: string, patch: Partial<Template>) {
  const t = tplFor(d, kind, cr);
  if (cr) (d.tplO[cr] ??= {})[kind] = { ...t, ...patch };
  else d.tpl[kind] = { ...t, ...patch };
}
export const resetTemplate = (d: AppData, kind: TemplateKind, cr: string) => {
  if (d.tplO[cr]) delete d.tplO[cr][kind];
};

// ---------- Mail Account ----------

export const MAIL_MODES: [MailMode, string][] = [
  ['Save only', 'Mails are saved, never sent.'],
  ['Test', 'Mails go to the From address only.'],
  ['Live', 'Mails go to the courier.'],
];
export function setMailMode(d: AppData, me: string, m: MailMode) {
  log(d, me, 'Settings changed', 'Mail Account', 'Mail mode: ' + d.mailMode + ' → ' + m);
  d.mailMode = m;
}

// ---------- Reminder Defaults ----------

export type RemToggle = 'skipSat' | 'skipHol' | 'thread' | 'sameTo' | 'incInt' | 'alertFail';
export const REM_SKIPS: [RemToggle, string][] = [['skipSat', 'Skip Saturdays'], ['skipHol', 'Skip public holidays']];
export const REM_OPTS: [RemToggle | 'stop', string][] = [
  ['thread', 'Send on the same mail thread ("Re: …"), numbered Reminder 1, 2, 3'],
  ['sameTo', "Recipients default to the raise mail's To and CC"],
  ['incInt', 'Keep the internal dispute team in CC'],
  ['alertFail', 'Alert in notifications when a reminder bounces or fails'],
  ['stop', 'Stop automatically when the dispute becomes Dispute Final or CN Received'],
];
/** Plain field edits (frequency, time, first, max, escalation, Skip Sundays): no audit entry, as in the prototype. */
export const setRemDef = (d: AppData, p: Partial<ReminderDefaults>) => void Object.assign(d.remDef, p);
export function toggleRemDef(d: AppData, me: string, k: RemToggle, label: string) {
  log(d, me, 'Settings changed', 'Reminder Defaults', label + ': ' + (d.remDef[k] ? 'on → off' : 'off → on'));
  d.remDef[k] = !d.remDef[k];
}
export function addRemOverride(d: AppData, me: string, cr: string, days: number) {
  log(d, me, 'Settings changed', 'Reminder Defaults', d.couriers[cr].n + ': every ' + days + ' days');
  d.remDef.over = { ...d.remDef.over, [cr]: days };
}
export const removeRemOverride = (d: AppData, cr: string) => {
  const o = { ...d.remDef.over };
  delete o[cr];
  d.remDef.over = o;
};

// ---------- Couriers & Accounts, Companies, Bank Accounts ----------

export function courierError(d: AppData, n: string, p: string) {
  const C = d.couriers;
  if (!n.trim() || !p.trim()) return 'Enter the short name and the legal party name.';
  if (Object.keys(C).some((k) => C[k].n.toLowerCase() === n.trim().toLowerCase())) return n.trim() + ' already exists.';
  return '';
}
/** Courier code from the short name: two letters, de-duplicated like the prototype. */
export function courierKey(d: AppData, n: string) {
  let key = (n.replace(/[^A-Za-z]/g, '').slice(0, 2) || 'NC').toUpperCase();
  let j = 1;
  while (d.couriers[key]) key = key[0] + String(j++);
  return key;
}
export function addCourier(d: AppData, me: string, g: { name: string; party: string; type: string; co: string }) {
  const C = d.couriers;
  const n = g.name.trim();
  const p = g.party.trim();
  const key = courierKey(d, n);
  const co = g.co || d.companies[0].code;
  const sl = n.toLowerCase().replace(/[^a-z0-9]/g, '') || 'courier';
  const vd = g.type === 'Vendor';
  C[key] = { n, p, h: vd ? null : (Object.keys(C).length * 47) % 360, v: vd ? 1 : 0, sl, accts: [[co, co]], pat: '' };
  d.mailIds[key] = {
    pay: { primary: [sl + '.billing@courier.example'], add: [], cc: [], internal: ['finance.team@deodap.com'] },
    wd: { primary: [sl + '.wd.desk@courier.example'], add: [], cc: [], internal: ['logistics.wd@deodap.com'] },
    // The prototype creates refund contacts the first time they are needed; same values.
    rf: { primary: [sl + '.refunds@courier.example'], add: [sl + '.claims@courier.example'], cc: [sl + '.kam@courier.example'], internal: ['logistics.refunds@deodap.com'] },
    edited: 'Created by ' + me + ' · ' + NOW,
  };
  log(d, me, 'Settings changed', 'Couriers', '+ ' + n + ' · ' + p);
}

export const accountCode = (d: AppData, code: string, co: string) => (code.trim() || co || d.companies[0].code).toUpperCase();
export function accountError(d: AppData, cr: string, code: string, co: string) {
  const c = accountCode(d, code, co);
  return d.couriers[cr].accts.find((a) => a[0] === c) ? d.couriers[cr].n + ' already has billing account ' + c + '.' : '';
}
export function addAccount(d: AppData, me: string, cr: string, code: string, co: string) {
  const c = accountCode(d, code, co);
  const company = co || d.companies[0].code;
  d.couriers[cr].accts.push([c, company]);
  log(d, me, 'Settings changed', 'Couriers · ' + d.couriers[cr].n, 'Billing account + ' + c + ' → ' + company);
}

/** TDS cycles 2% → 1% → 0.1% → 2%. */
export const nextTds = (d: AppData, cr: string) => {
  const o = [2, 1, 0.1];
  return o[(o.indexOf(rate(d, cr)) + 1) % 3];
};
export function cycleTds(d: AppData, me: string, cr: string) {
  const n = nextTds(d, cr);
  log(d, me, 'Settings changed', 'Couriers · ' + d.couriers[cr].n, 'TDS ' + rate(d, cr) + '% → ' + n + '%');
  d.tds = { ...d.tds, [cr]: n };
}

/** The sample GSTIN shown on Couriers & Accounts. */
export const sampleGstin = (sl: string, j: number) => '24' + sl.slice(0, 5).toUpperCase().padEnd(5, 'X') + '0000A1Z' + (j % 10);

export function companyError(d: AppData, code: string, name: string) {
  const c = code.trim().toUpperCase();
  if (!c || !name.trim()) return 'Enter the company code and legal name.';
  if (d.companies.find((x) => x.code === c)) return 'Company code ' + c + ' already exists.';
  return '';
}
export function addCompany(d: AppData, me: string, code: string, name: string) {
  const c = code.trim().toUpperCase();
  log(d, me, 'Settings changed', 'Companies', '+ ' + c + ' · ' + name.trim());
  d.companies.push({ code: c, name: name.trim() });
}
export const companyInUse = (d: AppData, code: string) =>
  d.inv.some((i) => i.co === code) || Object.keys(d.couriers).some((k) => d.couriers[k].accts.some((a) => a[1] === code));
export function removeCompany(d: AppData, me: string, code: string) {
  log(d, me, 'Settings changed', 'Companies', '− ' + code);
  d.companies = d.companies.filter((x) => x.code !== code);
}

export function bankError(d: AppData, n: string, b: string) {
  if (!n.trim() || !b.trim()) return 'Enter the account label and the bank.';
  if (d.banks.find((x) => x.n === n.trim())) return n.trim() + ' already exists.';
  return '';
}
export function addBank(d: AppData, me: string, n: string, b: string, co: string) {
  log(d, me, 'Settings changed', 'Bank Accounts', '+ ' + n.trim());
  d.banks.push({ n: n.trim(), b: b.trim(), co: co || d.companies[0].code });
}
export function removeBank(d: AppData, me: string, j: number) {
  log(d, me, 'Settings changed', 'Bank Accounts', '− ' + d.banks[j].n);
  d.banks.splice(j, 1);
}

// ---------- Users and Roles ----------

export function inviteError(d: AppData, name: string, email: string) {
  if (!name.trim() || !isEmail(email.trim())) return 'Enter a name and a valid email address.';
  if (d.users.find((u) => u.email === email.trim())) return email.trim() + ' is already a user.';
  return '';
}
export function inviteUser(d: AppData, me: string, name: string, email: string, role: string, scope: string) {
  const rl = role || 'Viewer / Management';
  const sc = scope || 'All companies';
  d.users.push({ name: name.trim(), role: rl, scope: sc, last: 'Invited · not signed in yet', email: email.trim() });
  log(d, me, 'User invited', name.trim(), rl + ' · ' + sc);
}
export function removeUser(d: AppData, me: string, j: number) {
  const [u] = d.users.splice(j, 1);
  log(d, me, 'User removed', u.name, u.role);
}

/** Switch one permission (Super Admin always keeps every permission). */
export function togglePerm(d: AppData, me: string, r: Role, m: Module, p: Perm) {
  const was = d.perm[r][m][p];
  log(d, me, 'Role changed', r + ' · ' + m, p + ': ' + (was ? 'Yes → No' : 'No → Yes'));
  d.perm[r][m][p] = !was;
}
