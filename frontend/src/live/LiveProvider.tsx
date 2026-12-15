/**
 * Connection to the Finance_System backend: is it reachable, and who is signed in there.
 * Backend sign-in is separate from the demo role switcher: live pages use the backend account's own
 * permissions (admin / finance / viewer). All real data comes from the backend.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, type ApiUser } from '../api/client';
import { Button, Card } from '../components/ui';

/** local = on the backend's own PC without signing in: the app's pages work there with no sign-in. */
export type LiveStatus = 'checking' | 'offline' | 'signed-out' | 'signed-in' | 'local';

interface LiveApi {
  status: LiveStatus;
  /** The backend's data can be used: signed in, or on this PC. */
  ready: boolean;
  user: ApiUser | null;
  /** Re-check the backend (after starting it, or after a 401). */
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<string | null>;
  logout: () => Promise<void>;
  /** Call when a request answered 401 or failed to connect, so the UI follows. */
  onApiError: (e: unknown) => string;
}

const Ctx = createContext<LiveApi | null>(null);

/** Like useLive, but null outside <LiveProvider> (for hooks also used there, e.g. useSession). */
export function useLiveOptional(): LiveApi | null {
  return useContext(Ctx);
}

export function useLive(): LiveApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('useLive must be used inside <LiveProvider>');
  return c;
}

/** For the page checks only (scripts/check-*.mjs render without a backend): the status to start from. */
export const liveTestHooks: { initialStatus: LiveStatus } = { initialStatus: 'checking' };

export function LiveProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LiveStatus>(liveTestHooks.initialStatus);
  const [user, setUser] = useState<ApiUser | null>(null);

  const refresh = useCallback(async () => {
    try {
      await api.health();
    } catch {
      setUser(null);
      setStatus('offline');
      return;
    }
    try {
      const r = await api.access();
      setUser(r.user);
      setStatus(r.user ? 'signed-in' : r.local ? 'local' : 'signed-out');
    } catch {
      setUser(null);
      setStatus('signed-out');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // While offline, look again every 15 s so starting the backend is picked up without a reload.
  useEffect(() => {
    if (status !== 'offline') return;
    const id = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(id);
  }, [status, refresh]);

  const login = useCallback(async (email: string, password: string) => {
    try {
      const r = await api.login(email, password);
      setUser(r.user);
      setStatus('signed-in');
      return null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) setStatus('offline');
      return e instanceof Error ? e.message : 'Sign-in failed';
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
      setStatus('signed-out');
      void refresh(); // on this PC: back to 'local'
    }
  }, [refresh]);

  const onApiError = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) {
      setUser(null);
      setStatus('signed-out');
    } else if (e instanceof ApiError && e.status === 0) setStatus('offline');
    return e instanceof Error ? e.message : 'Request failed';
  }, []);

  const value = useMemo(() => ({ status, ready: status === 'signed-in' || status === 'local', user, refresh, login, logout, onApiError }), [status, user, refresh, login, logout, onApiError]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Shows its children once signed in to the backend; otherwise the connecting / offline / sign-in state. */
export function LiveGate({ children }: { children: ReactNode }) {
  const live = useLive();
  if (live.ready) return <>{children}</>;
  if (live.status === 'checking') return <Card style={{ marginTop: 14 }}><div className="muted">Connecting to the backend…</div></Card>;
  if (live.status === 'offline')
    return (
      <Card style={{ marginTop: 14, maxWidth: 640 }}>
        <div style={{ fontWeight: 600 }}>The backend is not running</div>
        <div className="muted" style={{ marginTop: 6, fontSize: 13, lineHeight: 1.5 }}>
          Live pages need the Python backend. Start everything with <span className="mono">npm run dev</span> in <span className="mono">C:\Finance\Finance_System</span>; this page
          checks again every 15 seconds. Nothing can be loaded or saved until it is running.
        </div>
        <Button style={{ marginTop: 12 }} onClick={() => void live.refresh()}>Check again</Button>
      </Card>
    );
  return <SignIn />;
}

function SignIn() {
  const live = useLive();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return setErr('Enter your email and password.');
    setBusy(true);
    const m = await live.login(email, password);
    setBusy(false);
    setErr(m ?? '');
    if (!m) setPassword('');
  };
  return (
    <Card style={{ marginTop: 14, maxWidth: 420 }}>
      <div style={{ fontWeight: 600 }}>Sign in to the backend</div>
      <div className="muted" style={{ marginTop: 4, fontSize: 13 }}>Use your Courier Reconciliation & Finance account. Real invoice data is shown only after sign-in.</div>
      <form onSubmit={submit} style={{ display: 'grid', gap: 10, marginTop: 12 }}>
        <label>
          <div className="field-label">Email</div>
          <input className="inp" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          <div className="field-label">Password</div>
          <input className="inp" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {err && <div className="field-error" role="alert" style={{ fontSize: 13 }}>{err}</div>}
        <div><Button kind="primary" size="lg" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button></div>
      </form>
    </Card>
  );
}
