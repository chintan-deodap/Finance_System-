/**
 * List screens on the shared ListScreen (prototype vGen): Couriers & Accounts, Companies, Bank Accounts,
 * Roles, Audit Log, Mail History, Upload Log. (Users is the live page screens/live/LiveUsers.tsx.)
 */
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { Column } from '../../components/DataTable';
import { ListScreen } from '../../components/ListScreen';
import { companyFilter, courierFilter, type ListFilter } from '../../components/listFilter';
import { Button, CourierChip, Pill } from '../../components/ui';
import type { Tone } from '../../lib/colors';
import { useMail } from '../../mail/MailProvider';
import { useData } from '../../store/data';
import { MODULES, PERMS, ROLES, type Module, type Perm, type Role } from '../../store/permissions';
import { mailTone, rate } from '../../store/selectors';
import { useSession } from '../../store/session';
import { useUi } from '../../store/ui';
import type { AuditEntry, Bank, Company, Mail, UploadLogEntry } from '../../types';
import {
  accountCode, accountError, addAccount, addBank, addCompany, addCourier, bankError, companyError, companyInUse, courierError,
  cycleTds, removeBank, removeCompany, sampleGstin, togglePerm,
} from './settingsModel';

const btnCell = (label: string, on: () => void) => (
  <Button size="sm" onClick={on}>{label}</Button>
);

// ---------- Couriers & Accounts ----------

interface CourierRow {
  k: string;
  j: number;
}

export function CouriersAccounts() {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const [kind, setKind] = useState<'' | 'courier'>('');
  const C = data.couriers;
  const rows = useMemo(() => Object.keys(C).map((k, j) => ({ k, j })), [C]);
  const columns = useMemo<Column<CourierRow>[]>(
    () => [
      { key: 'n', head: 'Short name', width: '200px', text: (r) => C[r.k].n, render: (r) => <CourierChip cr={r.k} /> },
      { key: 'p', head: 'Legal party name', width: 'minmax(220px,1.2fr)', text: (r) => C[r.k].p },
      { key: 'g', head: 'GSTIN', width: '150px', mono: true, text: (r) => sampleGstin(C[r.k].sl, r.j) },
      { key: 't', head: 'Type', width: '80px', text: (r) => (C[r.k].v ? 'Vendor' : 'Courier') },
      { key: 'a', head: 'Billing accounts → company', width: 'minmax(260px,1.4fr)', text: (r) => C[r.k].accts.map((a) => (a[0] === a[1] ? a[0] : a[0] + ' → ' + a[1])).join(' · ') },
      { key: 'pat', head: 'Invoice no pattern', width: '170px', mono: true, text: (r) => C[r.k].pat || '–' },
      {
        key: 'tds', head: 'TDS %', width: '110px', interactive: true, text: (r) => rate(data, r.k) + '% · change',
        // The prototype changes TDS without a toast; the new rate shows on the button and in the Audit Log.
        render: (r) => btnCell(rate(data, r.k) + '% · change', () => update((d) => cycleTds(d, me, r.k))),
      },
    ],
    [C, data, update, me, toast],
  );
  const companyOpts = data.companies.map((c) => [c.code, c.code + ' · ' + c.name] as const);
  const form =
    kind === 'courier'
      ? {
          title: 'Add courier or vendor', submitLabel: 'Add courier',
          fields: [
            { key: 'a', label: 'Short name', placeholder: 'e.g. XpressBees', flex: '1 1 160px' },
            { key: 'b', label: 'Legal party name (as printed on invoices)', placeholder: 'e.g. Busybees Logistics Solutions Pvt Ltd', flex: '2 1 260px' },
            { key: 'c', label: 'Type', options: ['Courier', 'Vendor'], flex: '0 1 130px' },
            { key: 'd', label: 'First billing account → company', options: data.companies.map((c) => c.code), flex: '1 1 170px' },
          ],
          onSubmit: (g: Record<string, string>) => {
            const err = courierError(data, g.a, g.b);
            if (err) return err;
            update((d) => addCourier(d, me, { name: g.a, party: g.b, type: g.c, co: g.d }));
            toast(g.a.trim() + ' added. Set its mail IDs in Courier Mail IDs.');
          },
        }
      : {
          title: 'Add billing account', submitLabel: 'Add billing account',
          fields: [
            { key: 'a', label: 'Courier / vendor', options: Object.keys(C).map((k) => [k, C[k].n] as const), flex: '1 1 200px' },
            { key: 'b', label: 'Billing account code', placeholder: 'e.g. GL20417', flex: '1 1 180px' },
            { key: 'c', label: 'Company', options: companyOpts, flex: '1 1 240px' },
          ],
          onSubmit: (g: Record<string, string>) => {
            const err = accountError(data, g.a, g.b, g.c);
            if (err) return err;
            const code = accountCode(data, g.b, g.c);
            update((d) => addAccount(d, me, g.a, g.b, g.c));
            toast('Billing account ' + code + ' → ' + g.c + ' added to ' + C[g.a].n);
          },
        };
  return (
    <ListScreen
      title="Couriers & Accounts"
      sub="Billing accounts map each invoice to a company. GSTINs here are sample values."
      columns={columns}
      rows={rows}
      rowKey={(r) => r.k}
      actions={[{ label: kind === 'courier' ? 'Add billing account instead' : 'Add courier or vendor', onClick: () => setKind(kind === 'courier' ? '' : 'courier') }]}
      form={form}
    />
  );
}

// ---------- Companies ----------

export function Companies() {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const C = data.couriers;
  const columns = useMemo<Column<Company>[]>(
    () => [
      { key: 'code', head: 'Code', width: '140px', bold: true, text: (c) => c.code },
      { key: 'name', head: 'Legal name', width: 'minmax(260px,1fr)', text: (c) => c.name },
      { key: 'acc', head: 'Billing accounts', width: '140px', align: 'right', text: (c) => Object.keys(C).reduce((n, k) => n + C[k].accts.filter((a) => a[1] === c.code).length, 0) },
      { key: 'inv', head: 'Invoices', width: '120px', align: 'right', text: (c) => data.inv.filter((i) => i.co === c.code).length },
      {
        key: 'rm', head: '', width: '100px', interactive: true, noExport: true, text: () => 'Remove',
        render: (c) => btnCell('Remove', () => {
          if (companyInUse(data, c.code)) return toast(c.code + ' has invoices or billing accounts, so it cannot be removed');
          update((d) => removeCompany(d, me, c.code));
          toast('Company ' + c.code + ' removed');
        }),
      },
    ],
    [C, data, update, me, toast],
  );
  return (
    <ListScreen
      title="Companies"
      sub="Group companies that couriers bill to"
      columns={columns}
      rows={data.companies}
      rowKey={(c) => c.code}
      form={{
        title: 'Add company', submitLabel: 'Add company',
        fields: [
          { key: 'a', label: 'Company code', placeholder: 'e.g. DRPL', flex: '0 1 180px' },
          { key: 'b', label: 'Legal name', placeholder: 'e.g. Dabster Retail Pvt Ltd', flex: '1 1 280px' },
        ],
        onSubmit: (g) => {
          const err = companyError(data, g.a, g.b);
          if (err) return err;
          update((d) => addCompany(d, me, g.a, g.b));
          toast('Company ' + g.a.trim().toUpperCase() + ' added. Map billing accounts to it in Couriers & Accounts.');
        },
      }}
    />
  );
}

// ---------- Bank Accounts ----------

export function BankAccounts() {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const rows = useMemo(() => data.banks.map((b, j) => ({ b, j })), [data.banks]);
  const columns = useMemo<Column<{ b: Bank; j: number }>[]>(
    () => [
      { key: 'n', head: 'Account', width: '220px', bold: true, text: (r) => r.b.n },
      { key: 'b', head: 'Bank', width: 'minmax(200px,1fr)', text: (r) => r.b.b },
      { key: 'co', head: 'Company', width: '120px', text: (r) => r.b.co },
      {
        key: 'rm', head: '', width: '100px', interactive: true, noExport: true, text: () => 'Remove',
        render: (r) => btnCell('Remove', () => {
          if (data.banks.length < 2) return toast('Keep at least one bank account');
          update((d) => removeBank(d, me, r.j));
          toast(r.b.n + ' removed');
        }),
      },
    ],
    [data.banks, update, me, toast],
  );
  return (
    <ListScreen
      title="Bank Accounts"
      sub={'The "Paid from" list in Make Payment'}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.b.n}
      form={{
        title: 'Add bank account', submitLabel: 'Add bank account',
        fields: [
          { key: 'a', label: 'Account label', placeholder: 'e.g. Axis Bank ·· 7712', flex: '1 1 200px' },
          { key: 'b', label: 'Bank and branch', placeholder: 'e.g. Axis Bank, Rajkot', flex: '1 1 220px' },
          { key: 'c', label: 'Company', options: data.companies.map((c) => [c.code, c.code + ' · ' + c.name] as const), flex: '1 1 220px' },
        ],
        onSubmit: (g) => {
          const err = bankError(data, g.a, g.b);
          if (err) return err;
          update((d) => addBank(d, me, g.a, g.b, g.c));
          toast('Bank account ' + g.a.trim() + ' added to "Paid from"');
        },
      }}
    />
  );
}

// ---------- Roles (editable permission matrix) ----------

const ROLE_TONE: Record<Role, Tone> = {
  'Super Admin': 'blue', 'Finance Manager': 'green', 'Logistics Accounts Executive': 'amber', 'Logistics Manager': 'purple', 'Viewer / Management': 'grey',
};

export function Roles() {
  const { data, update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const rows = useMemo(() => ROLES.flatMap((r) => MODULES.map((m) => ({ r, m }))), []);
  const columns = useMemo<Column<{ r: Role; m: Module }>[]>(
    () => [
      { key: 'r', head: 'Role', width: '230px', bold: true, text: (x) => x.r },
      { key: 'm', head: 'Module', width: '200px', text: (x) => (x.m === 'Weight disputes' ? 'Weight disputes & refunds' : x.m) },
      ...PERMS.map((p: Perm): Column<{ r: Role; m: Module }> => ({
        key: p, head: p, width: 'minmax(100px,1fr)', interactive: true,
        text: (x) => (data.perm[x.r][x.m][p] ? '✓ Yes' : '– No'),
        render: (x) => {
          const on = data.perm[x.r][x.m][p];
          return (
            <Button size="sm" aria-pressed={on} onClick={() => {
              if (x.r === 'Super Admin') return toast('Super Admin always has every permission');
              update((d) => togglePerm(d, me, x.r, x.m, p));
              toast(x.r + ' · ' + x.m + ' · ' + p + ': ' + (!on ? 'on' : 'off'));
            }}>{on ? '✓ Yes' : '– No'}</Button>
          );
        },
      })),
    ],
    [data.perm, update, me, toast],
  );
  const tabs = useMemo(() => ({ value: (x: { r: Role }) => x.r, options: [...ROLES] as string[], tones: ROLE_TONE as Record<string, Tone> }), []);
  return (
    <ListScreen
      title="Roles"
      sub="Click a permission to switch it on or off. The change applies at once. Company scope is set per user."
      columns={columns}
      rows={rows}
      rowKey={(x) => x.r + '|' + x.m}
      tabs={tabs}
    />
  );
}

// ---------- Audit Log ----------

export function AuditLog() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  // A link from Users opens the log searched for that user.
  return <AuditList key={q} q={q} />;
}

function AuditList({ q }: { q: string }) {
  const { data } = useData();
  const columns = useMemo<Column<AuditEntry>[]>(
    () => [
      { key: 'd', head: 'Time', width: '170px', text: (a) => a.d },
      { key: 'by', head: 'User', width: '150px', text: (a) => a.by },
      { key: 'act', head: 'Action', width: '190px', text: (a) => a.act },
      { key: 'rec', head: 'Record', width: '240px', mono: true, text: (a) => a.rec },
      { key: 'chg', head: 'Change (old → new)', width: 'minmax(280px,1fr)', text: (a) => a.chg },
    ],
    [],
  );
  const filters = useMemo<ListFilter<AuditEntry>[]>(() => [{ key: 'by', allLabel: 'All users', options: [...new Set(data.audit.map((a) => a.by))], value: (a) => a.by }], [data.audit]);
  return (
    <ListScreen
      title="Audit Log"
      sub="Every create, edit, status change, file action, payment, mail, reminder and settings change"
      columns={columns}
      rows={data.audit}
      rowKey={(a) => (a.id != null ? 'id' + a.id : a.d + a.act + a.rec + a.chg)}
      filters={filters}
      date={(a) => a.d}
      dateLabel="Time"
      exportName="Audit log"
      initial={{ q }}
    />
  );
}

// ---------- Mail History ----------

export function MailHistory() {
  const { data } = useData();
  const mail = useMail();
  const columns = useMemo<Column<Mail>[]>(
    () => [
      { key: 'dt', head: 'Date-time', width: '156px', text: (m) => m.dt },
      { key: 'mod', head: 'Module', width: '116px', text: (m) => m.mod },
      { key: 'type', head: 'Type', width: '156px', text: (m) => m.type },
      { key: 'cr', head: 'Courier', width: '200px', text: (m) => data.couriers[m.cr]?.n ?? m.cr, render: (m) => <CourierChip cr={m.cr} /> },
      { key: 'co', head: 'Company', width: '70px', text: (m) => m.co },
      { key: 'ref', head: 'Linked', width: '190px', mono: true, text: (m) => m.ref },
      { key: 'to', head: 'To', width: 'minmax(190px,1fr)', text: (m) => m.to.join(', ') },
      { key: 'subj', head: 'Subject', width: 'minmax(240px,1.6fr)', text: (m) => m.subj },
      { key: 'att', head: 'Att.', width: '50px', align: 'right', text: (m) => m.att.length },
      { key: 'by', head: 'Sent by', width: '120px', text: (m) => m.by },
      { key: 'st', head: 'Delivery', width: '96px', text: (m) => m.st, render: (m) => <Pill tone={mailTone(m.st)}>{m.st}</Pill> },
    ],
    [data.couriers],
  );
  const filters = useMemo<ListFilter<Mail>[]>(
    () => [
      courierFilter(data, (m: Mail) => m.cr),
      companyFilter(data, (m: Mail) => m.co),
      { key: 'mod', allLabel: 'All modules', options: ['Invoice', 'Weight Dispute', 'Refund'], value: (m) => m.mod },
      { key: 'st', allLabel: 'All delivery statuses', options: ['Saved', 'Sent', 'Delivered', 'Bounced', 'Failed'], value: (m) => m.st },
    ],
    [data],
  );
  return (
    <ListScreen
      title="Mail History"
      sub="Every outgoing mail from both modules. Click a row to open the mail as sent."
      columns={columns}
      rows={data.mails}
      rowKey={(m) => m.id}
      onRowClick={(m) => mail.view(m.id)}
      filters={filters}
      date={(m) => m.dt}
      dateLabel="Sent"
      exportName="Mail history"
    />
  );
}

// ---------- Upload Log ----------

export function UploadLog() {
  const { data } = useData();
  const nav = useNavigate();
  const columns = useMemo<Column<UploadLogEntry>[]>(
    () => [
      { key: 'd', head: 'Uploaded', width: '180px', text: (u) => u.d },
      { key: 'cr', head: 'Courier', width: '200px', text: (u) => data.couriers[u.cr]?.n ?? u.cr, render: (u) => <CourierChip cr={u.cr} /> },
      { key: 'type', head: 'Type', width: '160px', text: (u) => u.type },
      { key: 'file', head: 'File', width: 'minmax(200px,1.3fr)', mono: true, text: (u) => u.file },
      { key: 'rows', head: 'Rows', width: '90px', align: 'right', text: (u) => u.rows.toLocaleString('en-IN') },
      { key: 'flag', head: 'Flagged', width: '90px', align: 'right', text: (u) => u.flag },
      { key: 'by', head: 'By', width: '150px', text: (u) => u.by },
    ],
    [data.couriers],
  );
  const filters = useMemo(() => [courierFilter(data, (u: UploadLogEntry) => u.cr)], [data]);
  return (
    <ListScreen
      title="Upload Log"
      sub="Courier invoice files uploaded for reconciliation. Click a row to open that courier."
      columns={columns}
      rows={data.uploads}
      rowKey={(u) => u.d + u.file}
      onRowClick={(u) => nav('/recon/' + u.cr)}
      filters={filters}
      date={(u) => u.d}
      dateLabel="Uploaded"
      exportName="Upload log"
      emptyText="No files uploaded yet. Open a courier under Courier Invoices and upload its invoice."
    />
  );
}

