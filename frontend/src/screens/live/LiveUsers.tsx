/**
 * Users (live): the real backend accounts (backend/app/routers/api.py → /api/users).
 * No sign-in on this PC: the backend accepts these requests only from this computer (app/deps.py users_admin);
 * from anywhere else it asks for an admin sign-in, which this page then shows.
 * Same layout as the demo page it replaced: add a user (with a password); Edit opens name, email, role, a new password
 * and active / switched off; Switch off / on per row.
 * Nothing is deleted. Every change is checked by the backend (app/services/users.py) and written to its audit log.
 * Roles are the app's five (Super Admin ... Viewer / Management). The backend gives each one an access level:
 * Super Admin = admin; Finance Manager, Logistics Accounts Executive, Logistics Manager = finance; Viewer / Management = viewer.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, type AccountChange, type AccountRow } from '../../api/client';
import type { Column } from '../../components/DataTable';
import { CheckRow, Select } from '../../components/form';
import { ListScreen } from '../../components/ListScreen';
import { Modal } from '../../components/Modal';
import { Button, Card, PageHeader, Pill } from '../../components/ui';
import { LiveGate, useLive } from '../../live/LiveProvider';
import { fmtUtc } from '../../live/liveModel';
import { ROLES } from '../../store/permissions';
import { useUi } from '../../store/ui';

/** The five app roles, in the same order as the demo Invite form (Viewer / Management first = the default). */
export const ACCOUNT_ROLES: string[] = [...ROLES].reverse();
/** Backend access level of each role (the same table as backend/app/services/users.py APP_ROLES). */
export const ROLE_ACCESS: Record<string, string> = {
  'Super Admin': 'admin',
  'Finance Manager': 'finance',
  'Logistics Accounts Executive': 'finance',
  'Logistics Manager': 'finance',
  'Viewer / Management': 'viewer',
};
const LEVEL_LABEL: Record<string, string> = { admin: 'Super Admin', finance: 'Finance', viewer: 'Viewer / Management' };
const ACCESS_TEXT: Record<string, string> = {
  admin: 'everything, including users and rate verification',
  finance: 'upload, reconcile, disputes and payments (no user management)',
  viewer: 'read only: can see and download, cannot change anything',
};
const MIN_PASSWORD = 8;
const isEmail = (a: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.trim());

/** The checks the backend also makes, so most mistakes are shown before anything is sent. */
export function newUserError(rows: AccountRow[], email: string, password: string): string {
  if (!isEmail(email)) return 'Enter a valid email address.';
  if (rows.some((u) => u.email === email.trim().toLowerCase())) return email.trim().toLowerCase() + ' already has an account.';
  if (password.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
  return '';
}

export interface EditValues {
  name: string;
  email: string;
  role: string;
  password: string;
  again: string;
  active: boolean;
}

/** Edit dialog: the check before saving, then only the fields that really changed (an empty password = keep). */
export function editChange(rows: AccountRow[], u: AccountRow, v: EditValues): { error: string; change: AccountChange } {
  const email = v.email.trim().toLowerCase();
  if (!isEmail(email)) return { error: 'Enter a valid email address.', change: {} };
  if (email !== u.email && rows.some((x) => x.id !== u.id && x.email === email)) return { error: email + ' already has an account.', change: {} };
  if (v.password && v.password.length < MIN_PASSWORD) return { error: `Password must be at least ${MIN_PASSWORD} characters.`, change: {} };
  if (v.password !== v.again) return { error: 'The two passwords are not the same.', change: {} };
  const change: AccountChange = {};
  if (v.name.trim() !== u.name) change.name = v.name.trim();
  if (email !== u.email) change.email = email;
  if (v.role !== u.app_role) change.app_role = v.role;
  if (v.active !== u.is_active) change.is_active = v.active;
  if (v.password) change.password = v.password;
  return { error: '', change };
}

const SUB = 'Click a user to edit them. Real sign-in accounts from the backend: switched-off accounts cannot sign in, nothing is deleted, and every change is written to the audit log. After 5 wrong passwords an account is locked for 15 minutes; setting a new password unlocks it.';
/** Locked after too many wrong passwords (backend app/services/login_guard.py). */
export const isLocked = (u: AccountRow, now = Date.now()) => !!u.locked_until && new Date(u.locked_until).getTime() > now;
/** The backend refused because this is not this PC and nobody (or no admin) is signed in. */
const needsAdmin = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 403);

export function LiveUsers() {
  const live = useLive();
  // Only waits for the backend to answer; no sign-in box on this PC.
  if (live.status === 'checking' || live.status === 'offline')
    return (
      <main className="page">
        <PageHeader title="Users" sub={SUB} />
        <LiveGate>{null}</LiveGate>
      </main>
    );
  return <UsersBody />;
}

/** Shown only when the page is opened from another computer: there an admin must sign in. */
function AdminOnly() {
  const live = useLive();
  return (
    <main className="page">
      <PageHeader title="Users" sub={SUB} />
      {live.status === 'signed-in' ? (
        <Card style={{ marginTop: 14, maxWidth: 640 }}>
          <div style={{ fontWeight: 600 }}>Only an admin can manage users from another computer</div>
          <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>
            On this PC the Users page needs no sign-in. Elsewhere, sign in as an admin. You are signed in as {live.user?.email} ({LEVEL_LABEL[live.user?.role ?? ''] ?? live.user?.role}).
          </div>
        </Card>
      ) : (
        <LiveGate>{null}</LiveGate>
      )}
    </main>
  );
}

function UsersBody() {
  const live = useLive();
  const { toast } = useUi();
  const [rows, setRows] = useState<AccountRow[] | null>(null);
  const [err, setErr] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [locked, setLocked] = useState(false);
  const [meId, setMeId] = useState<number | null>(null);
  const { onApiError, status } = live;

  // 401 / 403 are handled here (show the admin sign-in), not by onApiError, which would sign the top bar out.
  // Runs again when the sign-in state changes, so signing in as an admin elsewhere opens the list.
  const reload = useCallback(async () => {
    try {
      const r = await api.users();
      setRows(r.users);
      setMeId(r.me);
      setLocked(false);
      setErr('');
    } catch (e) {
      if (needsAdmin(e)) setLocked(true);
      else setErr(onApiError(e));
    }
  }, [onApiError]);
  useEffect(() => void reload(), [reload, status]);

  const change = useCallback(
    async (u: AccountRow, c: AccountChange, done: string) => {
      setBusyId(u.id);
      try {
        const r = await api.updateUser(u.id, c);
        setRows((rs) => (rs ?? []).map((x) => (x.id === u.id ? r.user : x)));
        // Your own email or name changed: the top bar follows after a re-check.
        if (u.id === meId) void live.refresh();
        toast(done);
        return '';
      } catch (e) {
        if (needsAdmin(e)) setLocked(true);
        const m = needsAdmin(e) ? 'Sign in as an admin to change users from this computer.' : onApiError(e);
        toast(m);
        return m;
      } finally {
        setBusyId(null);
      }
    },
    [live, toast, meId, onApiError],
  );

  const columns = useMemo<Column<AccountRow>[]>(
    () => [
      { key: 'n', head: 'Name', width: '170px', bold: true, text: (u) => (u.name || '–') + (u.id === meId ? ' (you)' : '') },
      { key: 'e', head: 'Email', width: 'minmax(220px,1fr)', text: (u) => u.email },
      { key: 'r', head: 'Role', width: '240px', text: (u) => u.app_role || LEVEL_LABEL[u.role] || u.role },
      {
        key: 's', head: 'Status', width: '150px', text: (u) => (!u.is_active ? 'Switched off' : isLocked(u) ? 'Locked' : 'Active'),
        render: (u) =>
          !u.is_active ? <Pill tone="grey">Switched off</Pill>
          : isLocked(u) ? <span title={'Too many wrong passwords. Unlocks by itself at ' + fmtUtc(u.locked_until!) + ', or set a new password with Edit.'}><Pill tone="red">Locked</Pill></span>
          : <span>Active</span>,
      },
      { key: 'l', head: 'Last active', width: '190px', text: (u) => (u.last_login ? fmtUtc(u.last_login) : 'Never signed in') },
      {
        key: 'ed', head: '', width: '80px', interactive: true, noExport: true, text: () => 'Edit',
        render: (u) => <Button size="sm" disabled={busyId === u.id} onClick={() => setEditing(u)}>Edit</Button>,
      },
      {
        key: 'on', head: '', width: '110px', interactive: true, noExport: true, text: (u) => (u.is_active ? 'Switch off' : 'Switch on'),
        render: (u) =>
          u.id === meId ? null : (
            <Button
              size="sm"
              disabled={busyId === u.id}
              title={u.is_active ? 'The account can no longer sign in. Nothing is deleted.' : 'The account can sign in again.'}
              onClick={() => void change(u, { is_active: !u.is_active }, u.email + (u.is_active ? ' switched off: cannot sign in' : ' switched on'))}
            >
              {u.is_active ? 'Switch off' : 'Switch on'}
            </Button>
          ),
      },
    ],
    [meId, busyId, change],
  );

  if (locked) return <AdminOnly />;
  if (!rows)
    return (
      <main className="page">
        <PageHeader title="Users" sub={SUB} />
        {err ? (
          <div className="warn-bar" role="alert" style={{ background: 'var(--red-bg)', color: 'var(--red-fg)' }}>{err}</div>
        ) : (
          <Card style={{ marginTop: 14 }}><div className="muted">Loading from the backend…</div></Card>
        )}
      </main>
    );

  return (
    <>
      <ListScreen
        title="Users"
        sub={SUB}
        columns={columns}
        rows={rows}
        rowKey={(u) => String(u.id)}
        onRowClick={(u) => setEditing(u)}
        searchPlaceholder="Search"
        rowStyle={(u) => (u.is_active ? undefined : { opacity: 0.6 })}
        form={{
          title: 'Add user',
          submitLabel: 'Add user',
          fields: [
            { key: 'a', label: 'Name', placeholder: 'Full name', flex: '1 1 170px' },
            { key: 'b', label: 'Email', placeholder: 'name@deodap.com', flex: '1 1 210px', type: 'email' },
            { key: 'c', label: 'Password', placeholder: `At least ${MIN_PASSWORD} characters`, flex: '1 1 190px', type: 'password' },
            { key: 'd', label: 'Role', options: ACCOUNT_ROLES, flex: '1 1 220px' },
          ],
          onSubmit: async (g) => {
            const e = newUserError(rows, g.b, g.c);
            if (e) return e;
            try {
              const r = await api.createUser({ email: g.b, name: g.a, password: g.c, app_role: g.d });
              setRows((rs) => [...(rs ?? []), r.user]);
              toast('Added ' + r.user.email + '. Give them the password privately.');
            } catch (x) {
              if (needsAdmin(x)) setLocked(true);
              return needsAdmin(x) ? 'Sign in as an admin to add users from this computer.' : onApiError(x);
            }
          },
        }}
      />
      {editing && (
        <EditUser
          user={editing}
          isMe={editing.id === meId}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            const { error, change: c } = editChange(rows, editing, v);
            if (error) return error;
            if (!Object.keys(c).length) {
              setEditing(null);
              return '';
            }
            const m = await change(editing, c, 'Saved ' + (c.email ?? editing.email) + (c.password ? ' · new password set' : ''));
            if (!m) setEditing(null);
            return m;
          }}
        />
      )}
    </>
  );
}

function EditUser({ user, isMe, onClose, onSave }: { user: AccountRow; isMe: boolean; onClose: () => void; onSave: (v: EditValues) => Promise<string> }) {
  const [v, setV] = useState<EditValues>({ name: user.name, email: user.email, role: user.app_role, password: '', again: '', active: user.is_active });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<EditValues>) => (setV({ ...v, ...p }), setErr(''));
  const save = async () => {
    setBusy(true);
    const m = await onSave(v);
    setBusy(false);
    if (m) setErr(m);
  };
  return (
    <Modal
      title={'Edit user · ' + (user.name || user.email)}
      onClose={onClose}
      width={480}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 10 }}>
        <label>
          <div className="field-label">Name</div>
          <input className="inp" value={v.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label>
          <div className="field-label">Email (sign-in name)</div>
          <input className="inp" type="email" autoComplete="off" value={v.email} onChange={(e) => set({ email: e.target.value })} />
        </label>
        <div>
          <div className="field-label">Role{isMe ? ' · you cannot change your own role' : ''}</div>
          <Select value={v.role} options={ACCOUNT_ROLES} onChange={(role) => set({ role })} width="100%" ariaLabel="Role" disabled={isMe} />
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Backend access: {ACCESS_TEXT[ROLE_ACCESS[v.role]] ?? '–'}</div>
        </div>
        <label>
          <div className="field-label">New password · leave empty to keep the current one</div>
          <input className="inp" type="password" autoComplete="new-password" placeholder={`At least ${MIN_PASSWORD} characters`} value={v.password} onChange={(e) => set({ password: e.target.value })} />
        </label>
        {v.password && (
          <label>
            <div className="field-label">Type the new password again</div>
            <input className="inp" type="password" autoComplete="new-password" value={v.again} onChange={(e) => set({ again: e.target.value })} />
          </label>
        )}
        {!isMe && <CheckRow on={v.active} onToggle={() => set({ active: !v.active })}>Active: can sign in (untick to switch the account off)</CheckRow>}
        <div className="muted" style={{ fontSize: 12 }}>
          Added {user.created_at ? fmtUtc(user.created_at) : '–'} · last active {user.last_login ? fmtUtc(user.last_login) : 'never'}
        </div>
      </div>
      {err && <div className="field-error" role="alert" style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}
