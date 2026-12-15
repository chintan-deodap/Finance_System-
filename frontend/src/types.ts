import type { PermMatrix } from './store/permissions';

/** Domain types. Field names follow the prototype so its rules port one-to-one. */

export type CourierCode = string; // 'BD', 'DT', 'AM', 'EK', 'SR', 'DL', 'TR', 'SM', 'SA', 'MX', 'FW', 'WY', 'GN', …
export type CompanyCode = string; // 'DIPL', 'DEODAP', 'GPPL', …

export interface Courier {
  /** Short name, e.g. "BlueDart". */
  n: string;
  /** Legal party name as printed on invoices. */
  p: string;
  /** Hue for the generated badge colour (used when `c` is not set). */
  h?: number | null;
  /** Fixed badge colour. */
  c?: string;
  /** Slug used for mail IDs. */
  sl: string;
  /** Billing accounts: [account code, company code]. */
  accts: [string, CompanyCode][];
  /** Invoice-number pattern hint. */
  pat: string;
  /** 1 when this is a vendor, not a courier. */
  v?: 0 | 1;
}

/** A file uploaded to the backend (GET /api/files/<uid> downloads it). Real data only. */
export interface FileRef {
  uid: string;
  name: string;
  size: number;
}

/** Files of a dispute or refund claim (real data). */
export interface DisputeFiles {
  /** The final weight dispute / refund claim Excel. */
  file?: FileRef;
  proofs?: FileRef[];
  /** The courier's final reply. */
  reply?: FileRef;
  cnPdf?: FileRef;
  cnXls?: FileRef;
}

export interface Remark {
  d: string;
  by: string;
  t: string;
}
export type Activity = Remark;

export type InvoiceType = 'Tax invoice' | 'Debit note';
/** Stored invoice status. "Payment Requested" and "Part paid" are derived (see selectors). */
export type InvoiceSt = 'New' | 'Payment Done';
export type InvoiceStatus = 'New' | 'Payment Requested' | 'Part paid' | 'Payment Done';

export interface InvoiceFiles {
  /** Version numbers; 0 = not uploaded. */
  raw: number;
  pdf: number;
  ver: number;
}

export interface Invoice {
  id: string;
  cr: CourierCode;
  acct: string;
  co: CompanyCode;
  /** Billing month, e.g. "Nov 2026". */
  m: string;
  /** Invoice date, e.g. "01 Dec 2026". */
  d: string;
  amt: number;
  type: InvoiceType;
  /** For a debit note: the original invoice number. */
  against: string;
  paid: number;
  /** Deductions applied by payments (TDS, held dispute amounts …). */
  ded: number;
  st: InvoiceSt;
  wdMail: string;
  payMail: string;
  f: InvoiceFiles;
  rem: Remark[];
  act: Activity[];
  by: string;
  /** No TDS (debit notes). */
  notds?: boolean;
  /** Extra charges disputed and held. */
  extra?: number;
  /** Payment request id, when one was raised. */
  req?: string;
  verBy?: string;
}

export type DisputeStatus = 'New' | 'Dispute Raised' | 'Dispute Final' | 'CN Received';
export type RefundType = 'Lost' | 'Damage' | 'RTO Shipping Charge';
export type DisputeModule = 'wd' | 'rf';
export type MailStatus = 'Saved' | 'Sent' | 'Delivered' | 'Bounced' | 'Failed';

export interface CreditNote {
  no: string;
  d: string;
  amt: number;
  xls: number;
  rem?: string;
}

export interface ReminderLog {
  n: number;
  d: string;
  st: MailStatus;
}

export interface ReminderSchedule {
  freq: number;
  time: string;
  skip: boolean;
  paused: boolean;
  log: ReminderLog[];
  /** Next send date ("10 Dec 2026"), empty when none. */
  next: string;
  stopped?: string;
  failed?: boolean;
  to?: string[];
  start?: string;
}

export interface DisputeDates {
  New?: string;
  Raised?: string;
  Final?: string;
  CN?: string;
}

/** A weight dispute (mod 'wd') or a refund claim (mod 'rf'); they share one shape. */
export interface Dispute {
  id: string;
  mod: DisputeModule;
  rtype?: RefundType;
  cr: CourierCode;
  co: CompanyCode;
  m: string;
  inv: string[];
  awb: number;
  amt: number;
  st: DisputeStatus;
  acc: number | null;
  rej: number | null;
  recv: number | null;
  cn: CreditNote | null;
  /** The disputed amount was held back from a payment. */
  held: boolean;
  /** The rejected part has since been paid to the courier. */
  rejPaid: boolean;
  dates: DisputeDates;
  rem: ReminderSchedule | null;
  file: string;
  ref: string;
  awbs: string[];
  subj?: string;
  proofs?: number;
  finRem?: string;
  by?: string;
  /** Uploaded files (real data); the demo seed only has the counters above. */
  files?: DisputeFiles;
  /** Raised outside the app (email sending is off): who recorded it. */
  raisedBy?: string;
  /** Remarks typed when the dispute was created. */
  note?: string;
}

export interface Payment {
  id: string;
  cr: CourierCode;
  co: CompanyCode;
  d: string;
  inv: string[];
  gross: number;
  wd: number;
  extra: number;
  tds: number;
  other: number;
  paid: number;
  utr: string;
  bank: string;
  shot: number;
  adv: number;
  mail: string;
  mailInt: string;
  by: string;
  /** Amount allocated per invoice id (or "REJ:<dispute id>"). */
  alloc: Record<string, number>;
  dedBy?: Record<string, number>;
  part?: boolean;
  credit?: number;
  /** Uploaded payment screenshot and advice (real data). */
  files?: { shot?: FileRef; adv?: FileRef };
}

export interface PaymentRequest {
  id: string;
  cr: CourierCode;
  co: CompanyCode;
  d: string;
  by: string;
  inv: string[];
  note: string;
  st: 'Pending' | 'Paid';
  pay: string;
}

export interface MailIdSet {
  primary: string[];
  add: string[];
  cc: string[];
  internal: string[];
}
export type MailIdTab = 'pay' | 'wd' | 'rf';
export interface CourierMailIds {
  pay: MailIdSet;
  wd: MailIdSet;
  rf: MailIdSet;
  edited: string;
}
export interface MailOverride {
  acct: string;
  email: string;
}

export type MailModule = 'Invoice' | 'Weight Dispute' | 'Refund';
export interface Mail {
  id: string;
  dt: string;
  mod: MailModule;
  type: string;
  cr: CourierCode;
  co: CompanyCode;
  ref: string;
  inv: string[];
  pay?: string | null;
  wd?: string | null;
  to: string[];
  cc: string[];
  subj: string;
  body: string;
  att: string[];
  by: string;
  st: MailStatus;
  reason: string;
}

export type TemplateKind = 'payc' | 'payi' | 'wdr' | 'wdrem' | 'rfr' | 'cnreq';
export interface Template {
  n: string;
  subj: string;
  body: string;
  att: string;
}

export interface UploadLogEntry {
  d: string;
  cr: CourierCode;
  type: string;
  file: string;
  rows: number;
  flag: number;
  by: string;
}

export interface AuditEntry {
  /** The backend audit row id (real data only): two actions in the same minute can look alike. */
  id?: number;
  d: string;
  by: string;
  act: string;
  rec: string;
  chg: string;
}

export interface Note {
  t: string;
  d: string;
}

export interface User {
  name: string;
  role: string;
  scope: string;
  last: string;
  email: string;
}

export interface Company {
  code: CompanyCode;
  name: string;
}

export interface Bank {
  n: string;
  co: CompanyCode;
  b: string;
}

export interface ReminderDefaults {
  freq: number;
  time: string;
  skip: boolean;
  skipSat: boolean;
  skipHol: boolean;
  /** First reminder after N days; '' = same as frequency. */
  first: string;
  /** Stop after N reminders; '' = no limit. */
  max: string;
  /** Escalate after N reminders with no reply; '' = off. */
  escAfter: string;
  escIds: string[];
  sameTo: boolean;
  incInt: boolean;
  thread: boolean;
  alertFail: boolean;
  /** Courier-wise frequency overrides (days). */
  over: Record<CourierCode, number>;
}

export interface MailAccount {
  host: string;
  port: string;
  from: string;
  sig: string;
}

export type MailMode = 'Save only' | 'Test' | 'Live';

/** One reconciled courier invoice upload (step 9). */
export interface ReconRow {
  awb: string;
  pw: number;
  cw: number;
  dw: number;
  exp: number;
  chg: number;
  dc: number;
}
export interface ReconResult {
  n: number;
  rows: ReconRow[];
  file: string;
  when: string;
}


/** Everything the app stores. The store in src/store/ owns one of these. */
export interface AppData {
  /** true = the built-in demo seed (data/seed.ts): the prototype's monthly volumes, simulated PDF read and
   *  simulated reconciliation are shown. false / missing = real data (data/start.ts + the backend). */
  demo?: boolean;
  couriers: Record<CourierCode, Courier>;
  inv: Invoice[];
  wds: Dispute[];
  rfs: Dispute[];
  reqs: PaymentRequest[];
  pays: Payment[];
  mails: Mail[];
  mailIds: Record<CourierCode, CourierMailIds>;
  mailOverrides: Record<CourierCode, MailOverride[]>;
  tpl: Record<TemplateKind, Template>;
  /** Courier-specific template overrides. */
  tplO: Record<CourierCode, Partial<Record<TemplateKind, Template>>>;
  uploads: UploadLogEntry[];
  recon: Record<CourierCode, ReconResult | null>;
  audit: AuditEntry[];
  notes: Note[];
  users: User[];
  companies: Company[];
  banks: Bank[];
  /** Courier TDS % overrides; default 2. */
  tds: Record<CourierCode, number>;
  remDef: ReminderDefaults;
  mailAcc: MailAccount;
  mailMode: MailMode;
  perm: PermMatrix;
}
