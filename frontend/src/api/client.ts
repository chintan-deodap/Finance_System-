/**
 * Client for the Finance_System backend's JSON API (backend/app/routers/api.py).
 * In the browser it calls /api/... on the same origin; the Vite dev server proxies that to FastAPI,
 * so the backend's HttpOnly session cookie stays same-origin. Scripts can point it elsewhere with setApiBase().
 */

export interface ApiUser {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'finance' | 'viewer' | string;
  /** Super Admin, Finance Manager, ... (sets the app's permissions in real-data mode). */
  app_role?: string;
}

export interface Health {
  ok: boolean;
  api_version: number;
  app: string;
  email_sending_enabled: boolean;
}

/** One courier inside an extraction run (fields as stored in the run's summary.json). */
export interface JobCourier {
  code: string;
  name: string;
  file: string;
  records: number;
  failed: number;
  ignored: number;
  source_lines: number;
  unique_awbs: number;
  billed_total: number;
  gst_total: number;
  freight_total: number;
  control_ok: boolean;
  control_original_total: number;
  invoice_nos: string[];
  source_files: string[];
  duplicates_removed: number;
  duplicate_lines_removed?: number;
  in_file_duplicates?: number;
  manual_review?: number;
  [k: string]: unknown;
}

export interface JobFile {
  file: string;
  sheet: string;
  courier: string;
  courier_name: string;
  rows_in_sheet: number;
  records: number;
  successful: number;
  ignored: number;
  failed: number;
  duplicates: number;
  status: string;
  note: string;
  [k: string]: unknown;
}

export interface Job {
  job_id: string;
  status: 'queued' | 'running' | 'done' | 'failed' | string;
  created: string;
  created_ts: number;
  finished?: string;
  inputs: string[];
  couriers?: JobCourier[];
  files?: JobFile[];
  totals?: Record<string, number>;
  unrecognised?: unknown[];
  combined_file?: string;
  zip_file?: string;
  files_available?: string[];
  inputs_unchanged?: boolean;
  reextraction_of?: string[];
  skipped_already_extracted?: { file: string; job_id: string; previous_file?: string }[];
  skipped_same_upload?: string[];
  error?: string;
  progress: { pct: number; msg: string; done?: boolean };
  [k: string]: unknown;
}

export interface UploadResult {
  job_id: string | null;
  notes: string[];
  rejected: string[];
  already_extracted: { file: string; job_id: string; previous_file?: string }[];
  same_upload_duplicates: string[];
  reextraction_of: string[];
}

export interface HistoryRow {
  job_id: string;
  created: string;
  created_ts: number;
  job_status: string;
  inputs_unchanged: boolean;
  reextraction: boolean;
  file: string;
  sheet: string;
  courier: string;
  courier_name: string;
  rows: number;
  successful: number;
  ignored: number;
  failed: number;
  duplicates: number;
  status: 'ok' | 'failed rows' | 'unrecognised' | 'skipped' | 'processing' | 'failed' | string;
  note: string;
  download: string | null;
  skipped_job?: string;
}

export interface CourierInvoiceRow {
  job_id: string;
  created: string;
  created_ts: number;
  courier: string;
  courier_name: string;
  source_files: string[];
  invoice_nos: string[];
  records: number;
  failed: number;
  ignored: number;
  billed_total: number;
  gst_total: number;
  control_ok: boolean;
  control_original_total: number;
  file: string | null;
  superseded: boolean;
}

/** An error the backend answered with (status 401 = not signed in, 0 = backend not reachable). */
/** One invoice inside the latest extraction of a courier (backend app/services/invoice_index.py). */
export interface InvoiceRow {
  invoice_no: string;
  lines: number;
  billed: number;
  gst: number;
  /** "Sep 2026": the month most of its shipments fall in ('' when no dates). */
  month: string;
  first_date: string | null;
  last_date: string | null;
  courier: string;
  courier_name: string;
  job_id: string;
  extracted: string;
  file: string;
  source_files: string[];
  control_ok: boolean;
}

export interface AuditRow {
  id: number;
  at: string | null;
  by: string;
  action: string;
  entity_type: string;
  entity_id: string;
  detail: Record<string, unknown>;
}

/** A backend account as the admin-only Users page sees it (never the password). */
export interface AccountRow {
  id: number;
  email: string;
  name: string;
  /** Backend access level, set from app_role. */
  role: 'admin' | 'finance' | 'viewer' | string;
  /** One of the five app roles (Super Admin, Finance Manager, ...). */
  app_role: string;
  is_active: boolean;
  created_at: string | null;
  updated_at: string | null;
  last_login: string | null;
  /** Set while the account is locked after too many wrong passwords. */
  locked_until?: string | null;
}

export interface AccountChange {
  email?: string;
  name?: string;
  /** One of the five app roles; the backend sets the access level from it. */
  app_role?: string;
  /** A new password (reset). */
  password?: string;
  is_active?: boolean;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let base = '/api';
/** For scripts and tests: e.g. setApiBase('http://127.0.0.1:5180/api'). */
export const setApiBase = (b: string) => void (base = b.replace(/\/$/, ''));
/** "?a=1&b=x" from the set values (undefined, null and '' left out). */
export function qs(p: Record<string, string | number | boolean | undefined | null>): string {
  const e = Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return e.length ? '?' + e.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v))).join('&') : '';
}

/** A reconciliation run (GET /api/recon/runs). is_test_data: matched against synthetic bookings, kept apart. */
export interface ReconRunInfo {
  id: number; label: string; period: string; created: string | null; status: string; is_test_data: boolean; failed: boolean;
  rows: number; billed: number; expected: number; overbilled: number; weight_disputes: number; rate_disputes: number;
  provisional_rows: number; unmatched_rows: number; duplicate_rows: number;
}
/** Per-courier counts of one run (GET /api/recon/summary). */
export interface ReconCounts {
  rows: number; matched: number; unmatched: number; awbs: number; weight_disputes: number; rate_disputes: number; disputed_rows: number;
  provisional_rows: number; duplicate_rows: number; rto_rows: number; heavier_billed: number; weight_over_kg: number; billed: number;
  expected: number; overbilled: number; no_booked_weight: number; disputes: number; disputed_amount: number; provisional_disputes: number; provisional_amount: number;
}
export interface ReconSummary { run: ReconRunInfo | null; couriers: Record<string, ReconCounts>; total: Partial<ReconCounts> }
/** An invoice file uploaded for reconciliation (GET /api/recon/uploads). */
export interface ReconUpload {
  id: number; uploaded: string | null; file: string; rows: number; size: number; by: string; status: string; couriers: Record<string, number>;
  run_id: number | null; run_test_data: boolean | null; duplicate_of: number | null; error: string | null; has_file: boolean;
}
/** One reconciled invoice line (GET /api/recon/rows). */
export interface ReconLine {
  id: number; courier: string; awb: string; invoice_no: string | null; leg: string; service: string | null; matched: boolean;
  booked_kg: number | null; volumetric_kg: number | null; billed_kg: number | null; billed_slab_kg: number | null; expected_slab_kg: number | null;
  weight_over_kg: number; billed_zone: string | null; expected_zone: string | null; pincode: string | null;
  billed: number; expected: number; overbilled: number; dispute_type: string; severity: string; provisional: boolean; flags: string[];
}
/** The disputes register (GET /api/disputes): real runs only unless a run is named. */
export interface DisputeRegister {
  total: number; amount: number; offset: number;
  by_courier: { courier: string; disputes: number; amount: number; provisional: number }[];
  rows: { id: number; run_id: number; courier: string; awb: string; leg: string; type: string; amount: number; status: string; provisional: boolean;
    invoice_no: string | null; billed: number; expected: number; billed_kg: number | null; booked_kg: number | null; weight_over_kg: number;
    emailed: string | null; created: string | null }[];
}

/** Login page numbers (GET /api/public/summary): counts only, shown before sign-in. */
export interface PublicSummary {
  couriers: string[]; invoices: number; invoice_lines: number; latest_month: string | null; bookings: number;
  last_sync: string | null; last_reconciliation: string | null;
}

/** One manual pull from an outside system (GET /api/sync). */
export interface SyncRun {
  id: number;
  source: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  from: string | null;
  to: string | null;
  started: string | null;
  finished: string | null;
  by: string;
  pages: number;
  total_pages: number | null;
  total_records: number | null;
  fetched: number;
  inserted: number;
  updated: number;
  skipped: number;
  error: string | null;
  meta: { couriers?: Record<string, number>; statuses?: Record<string, number>; skipped?: Record<string, number>; replaced_test?: number;
    mode?: 'update' | 'new_only'; start_page?: number; resumed_from?: number };
}
export interface SyncSource { key: string; name: string; gives: string; note?: string; configured: boolean; can_sync: boolean }
export interface SyncStatus {
  sources: SyncSource[];
  runs: SyncRun[];
  bookings: { by_source: Record<string, number>; ship_portal: { month: string; courier: string; bookings: number; rto: number; cod: number }[] };
}

export const apiBase = () => base;

/** Extra headers for scripts running outside a browser (a cookie jar); the browser handles cookies itself. */
let extraHeaders: () => Record<string, string> = () => ({});
let onResponse: (r: Response) => void = () => {};
export function setCookieJar(jar: { header: () => Record<string, string>; store: (r: Response) => void }) {
  extraHeaders = jar.header;
  onResponse = jar.store;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(base + path, { credentials: 'same-origin', ...init, headers: { Accept: 'application/json', ...extraHeaders(), ...(init.headers || {}) } });
  } catch {
    throw new ApiError(0, 'The backend is not reachable. Start it with "npm run dev" in C:\\Finance\\Finance_System.');
  }
  onResponse(r);
  const text = await r.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!r.ok) {
    const detail = body && typeof body === 'object' && 'detail' in body ? String((body as { detail: unknown }).detail) : r.status === 502 || r.status === 504 ? 'The backend is not reachable.' : 'Request failed (' + r.status + ')';
    throw new ApiError(r.status === 502 || r.status === 504 ? 0 : r.status, detail);
  }
  return body as T;
}

const json = (method: string, data: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });


// ---------- courier dispute emails (backend/app/routers/api_email.py) ----------
/** SMTP settings as the backend reports them: never the password, only whether one is set. */
export interface EmailStatus {
  host: string; port: number; tls: boolean; user: string; password_set: boolean; from: string; from_name: string;
  configured: boolean; sending_enabled: boolean; can_send: boolean; signed_in: boolean; confirm_word: string;
}
export interface CourierEmailConfig {
  courier: string; courier_name: string; contact_name: string; to: string[]; cc: string[]; reply_to: string; enabled: boolean;
  subject_template: string; body_template: string; top_n: number; problems: string[];
}
export interface EmailRun { id: number; period: string; label: string; status: string; is_test_data: boolean; created: string | null; sendable: boolean }
export interface EmailDraftInfo {
  courier: string; courier_name: string; to: string[]; cc: string[]; reply_to: string | null; subject: string; body_html: string;
  attachment: string; attachment_kb: number; disputes: number; amount: number; problems: string[]; sendable: boolean; sent_before: boolean;
}
export interface EmailDrafts {
  run: EmailRun; drafts: EmailDraftInfo[]; excluded: Record<string, Record<string, number>>; can_send: boolean; sending_enabled: boolean; confirm_word: string;
}
export interface EmailLogRow {
  id: number; at: string | null; courier: string; run_id: number | null; trigger: string; dry_run: boolean; to: string[]; cc: string[]; subject: string;
  attachment: string | null; disputes: number; amount: number; status: 'sent' | 'failed' | 'skipped' | 'dry_run' | string; error: string | null; has_attachment: boolean; body_html?: string;
}
export interface EmailHistory {
  rows: EmailLogRow[]; total: number; counts: Record<string, number>; can_retry: boolean;
  pending: { run_id: number; period: string; courier: string; disputes: number; amount: number }[];
}
export interface SendResult { results: { courier: string; status: string; error: string | null; log_id: number }[]; run: EmailRun }

// ---------- finance records, files, rate cards, run status, backups (backend/app/routers/api_finance.py) ----------
export type RecordKind = 'payment' | 'payment_request' | 'invoice_state' | 'weight_dispute' | 'refund' | 'setting';
export interface FinanceRecordRow { kind: RecordKind; key: string; version: number; data: Record<string, unknown>; deleted: boolean; updated_by: string | null; updated_at: string | null }
/** One change: base = the version it started from (0 = new); data null = remove. */
export interface RecordChange { kind: RecordKind; key: string; base: number; data: Record<string, unknown> | null }
export interface FileRef { uid: string; name: string; size: number; purpose?: string; by?: string | null; at?: string | null }
export type FilePurpose = 'dispute_file' | 'proof' | 'reply' | 'cn_pdf' | 'cn_xls' | 'pay_shot' | 'pay_advice';
export interface DisputeSheet { name: string; awb: number; duplicates?: number; awbs: string[]; awb_column?: string; columns: { name: string; total: number; filled: number }[]; note?: string }
export interface RateCardRow {
  id: number; courier: string; courier_name: string; name: string; price_model: string; service_pattern: string | null; is_active: boolean; is_verified: boolean;
  verified_by: string | null; verified_at: string | null; source_note: string | null; effective_from: string | null; effective_to: string | null;
  config: Record<string, unknown>; extras: Record<string, unknown>; updated_at: string | null;
}
export interface RunReadiness { run: { id: number; status: string; period: string; label: string; is_test_data: boolean }; counts: Record<string, number>; amounts: Record<string, number>; email_sending_enabled: boolean }
export interface BackupRow {
  name: string; kind: 'daily' | 'manual' | 'pre-restore' | string; created_at: string; by: string; reason: string; size: number; sha256: string; ok: boolean; integrity: string;
  alembic: string | null; rows: number; restore_test?: { ok: boolean; integrity: string; same_counts: boolean; rows: number; tested_at: string } | null;
}

export const api = {
  health: () => call<Health>('/health'),
  login: (email: string, password: string) => call<{ user: ApiUser }>('/auth/login', json('POST', { email, password })),
  logout: () => call<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  me: () => call<{ user: ApiUser }>('/auth/me'),
  /** Public: local = this browser is on the backend's PC (no sign-in needed); user = who is signed in. */
  access: () => call<{ local: boolean; user: ApiUser | null }>('/access'),
  jobs: (limit = 20) => call<{ jobs: Job[] }>('/extract/jobs?limit=' + limit),
  job: (id: string) => call<{ job: Job }>('/extract/jobs/' + encodeURIComponent(id)),
  extract: (files: File[] | Blob[], names: string[], force: boolean) => {
    const fd = new FormData();
    files.forEach((f, i) => fd.append('files', f, names[i]));
    if (force) fd.append('force', 'true');
    return call<UploadResult>('/extract', { method: 'POST', body: fd });
  },
  history: () => call<{ rows: HistoryRow[] }>('/extract/history'),
  courierInvoices: (allRuns = false) => call<{ rows: CourierInvoiceRow[] }>('/courier-invoices' + (allRuns ? '?all_runs=true' : '')),
  invoices: () => call<{ rows: InvoiceRow[] }>('/invoices'),
  /** Same access as users: this PC, or a signed-in admin. */
  audit: (limit = 500) => call<{ rows: AuditRow[] }>('/audit?limit=' + limit),
  /** No sign-in needed on this PC; elsewhere a signed-in admin. me = the signed-in admin's id, or null. */
  reconRuns: () => call<{ runs: ReconRunInfo[]; latest_real: number | null }>('/recon/runs'),
  reconSummary: (p: { runId?: number; courier?: string } = {}) => call<ReconSummary>('/recon/summary' + qs({ run_id: p.runId, courier: p.courier })),
  reconUpload: (files: File[], courier: string, period: string) => {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f, f.name));
    fd.append('courier', courier);
    fd.append('period', period);
    return call<{ run: ReconRunInfo; rejected: string[] }>('/recon/upload', { method: 'POST', body: fd });
  },
  reconProgress: (runId: number) => call<{ progress: { pct: number; msg: string; done?: boolean; error?: boolean }; run: ReconRunInfo }>('/recon/runs/' + runId + '/progress'),
  reconUploads: (courier?: string) => call<{ rows: ReconUpload[] }>('/recon/uploads' + qs({ courier })),
  /** dateFrom / dateTo ("YYYY-MM-DD", both included) filter by the booking's shipped date; lines with no booking are then left out. */
  reconRows: (p: { runId?: number; courier?: string; view?: string; q?: string; offset?: number; limit?: number; dateFrom?: string; dateTo?: string }) =>
    call<{ total: number; offset: number; rows: ReconLine[] }>('/recon/rows' + qs({ run_id: p.runId, courier: p.courier, view: p.view, q: p.q, offset: p.offset, limit: p.limit, date_from: p.dateFrom || undefined, date_to: p.dateTo || undefined })),
  disputes: (p: { runId?: number; courier?: string; type?: string; provisional?: boolean; q?: string; offset?: number; limit?: number; dateFrom?: string; dateTo?: string }) =>
    call<DisputeRegister>('/disputes' + qs({ run_id: p.runId, courier: p.courier, type: p.type, provisional: p.provisional, q: p.q, offset: p.offset, limit: p.limit, date_from: p.dateFrom || undefined, date_to: p.dateTo || undefined })),
  publicSummary: () => call<PublicSummary>('/public/summary'),
  sync: () => call<SyncStatus>('/sync'),
  /** A month ('2026-09') or a day range ({ from, to } as 'YYYY-MM-DD', at most 62 days). */
  /** mode new_only: add bookings not saved yet, leave saved ones exactly as they are. */
  syncShipPortal: (p: string | { from: string; to: string }, mode: 'update' | 'new_only' = 'update') =>
    call<{ run: SyncRun }>('/sync/ship-portal', json('POST', { ...(typeof p === 'string' ? { month: p } : { date_from: p.from, date_to: p.to }), mode })),
  syncStop: (id: number) => call<{ ok: boolean }>('/sync/' + id + '/stop', json('POST', {})),
  users: () => call<{ users: AccountRow[]; roles: string[]; app_roles: Record<string, string>; min_password: number; me: number | null }>('/users'),
  createUser: (u: { email: string; name: string; password: string; app_role: string }) => call<{ user: AccountRow }>('/users', json('POST', u)),
  updateUser: (id: number, change: AccountChange) => call<{ user: AccountRow }>('/users/' + id, json('PATCH', change)),
  emailStatus: () => call<EmailStatus>('/email/status'),
  /** Connects and signs in to the SMTP server, then disconnects. Sends no email. Admin or Finance only. */
  smtpTest: () => call<{ ok: boolean; message: string }>('/email/smtp-test', json('POST', {})),
  emailConfigs: () => call<{ rows: CourierEmailConfig[]; can_edit: boolean }>('/email/configs'),
  /** Live preview of a courier dispute email template (unsaved text allowed). Read only. */
  emailTemplatePreview: (courier: string, p: { subject: string; body: string; contact_name?: string; top_n?: number }) =>
    call<{ ok: boolean; subject: string; body_html: string; sample: string; error: string; fields: string[] }>('/email/configs/' + encodeURIComponent(courier) + '/preview?' +
      new URLSearchParams({ subject: p.subject, body: p.body, contact_name: p.contact_name ?? '', top_n: String(p.top_n ?? 25) }).toString()),
  saveEmailConfig: (courier: string, c: { contact_name: string; to: string[]; cc: string[]; reply_to: string; enabled: boolean; subject_template?: string; body_template?: string; top_n?: number }) =>
    call<{ row: CourierEmailConfig }>('/email/configs/' + encodeURIComponent(courier), json('PUT', c)),
  emailRuns: () => call<{ runs: EmailRun[] }>('/email/runs'),
  emailDrafts: (runId: number) => call<EmailDrafts>('/email/drafts' + qs({ run_id: runId })),
  /** mode 'send' needs confirm = the confirm word (SEND); nothing goes out while the backend's sending switch is off. */
  sendEmails: (p: { runId: number; courier?: string; mode: 'dry_run' | 'send'; confirm?: string }) =>
    call<SendResult>('/email/send', json('POST', { run_id: p.runId, courier: p.courier ?? '', mode: p.mode, confirm: p.confirm ?? '' })),
  emailHistory: (p: { status?: string; courier?: string; runId?: number; offset?: number; limit?: number } = {}) =>
    call<EmailHistory>('/email/history' + qs({ status: p.status || undefined, courier: p.courier || undefined, run_id: p.runId, offset: p.offset, limit: p.limit })),
  emailLog: (id: number) => call<{ row: EmailLogRow }>('/email/history/' + id),
  retryEmail: (id: number, confirm: string) => call<{ row: EmailLogRow; retried: number }>('/email/history/' + id + '/retry', json('POST', { confirm })),
  syncResume: (id: number) => call<{ run: SyncRun }>('/sync/' + id + '/resume', json('POST', {})),
  records: () => call<{ records: FinanceRecordRow[]; default_perm: Record<string, unknown> }>('/records'),
  saveRecords: (changes: RecordChange[]) => call<{ records: FinanceRecordRow[] }>('/records', json('PUT', { changes })),
  uploadFile: (file: File | Blob, name: string, purpose: FilePurpose) => {
    const fd = new FormData();
    fd.append('file', file, name);
    fd.append('purpose', purpose);
    return call<{ file: FileRef }>('/files', { method: 'POST', body: fd });
  },
  readDisputeFile: (uid: string) => call<{ sheets: DisputeSheet[] }>('/files/' + encodeURIComponent(uid) + '/read-dispute', json('POST', {})),
  rateCards: () => call<{ cards: RateCardRow[]; couriers: { code: string; name: string; is_active: boolean }[] }>('/ratecards'),
  verifyRateCard: (id: number, action: 'verify' | 'unverify', confirm: string, note: string) => call<{ card: RateCardRow }>('/ratecards/' + id + '/verify', json('POST', { action, confirm, note })),
  runReadiness: (id: number) => call<RunReadiness>('/recon/runs/' + id + '/readiness'),
  setRunStatus: (id: number, status: 'ready_to_dispute' | 'draft', confirm = '') => call<{ run: { id: number; status: string } }>('/recon/runs/' + id + '/status', json('POST', { status, confirm })),
  backups: () => call<{ backups: BackupRow[]; settings: { enabled: boolean; keep_daily: number; keep_manual: number; hour: number; folder: string }; next_daily_due: boolean }>('/backups'),
  backupNow: (reason: string) => call<{ backup: BackupRow }>('/backups', json('POST', { reason })),
  testBackup: (name: string) => call<{ result: NonNullable<BackupRow['restore_test']> }>('/backups/' + encodeURIComponent(name) + '/test', json('POST', {})),
};

/** Link to an uploaded file of a payment, dispute, refund or credit note. */
export const fileUrl = (uid: string) => base + '/files/' + encodeURIComponent(uid);

/** Download links for the email pages (the browser sends the session cookie). */
export const emailDraftAttachmentUrl = (runId: number, courier: string) => base + '/email/drafts/' + runId + '/' + encodeURIComponent(courier) + '/attachment';
export const emailLogAttachmentUrl = (id: number) => base + '/email/history/' + id + '/attachment';
/** Link to download an uploaded reconciliation invoice file again. */
export const reconUploadUrl = (id: number) => base + '/recon/uploads/' + id + '/download';
/** Link for a download button (the browser sends the session cookie). */
export const downloadUrl = (jobId: string, file: string) => base + '/extract/jobs/' + encodeURIComponent(jobId) + '/download/' + encodeURIComponent(file);
