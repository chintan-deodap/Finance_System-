/**
 * The sign-in page: everyone signs in, also on this PC. 70% about the project (with a few live counts the backend
 * shares before sign-in: no money, no customer or account data), 30% the sign-in form.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { api, type PublicSummary } from '../api/client';
import { Button } from '../components/ui';
import { fmtUtc } from './liveModel';
import { useLive } from './LiveProvider';

const FEATURES: [string, string][] = [
  ['Extract courier invoices', 'Amazon, Delhivery, DTDC, Ekart, Shiprocket, Shree Maruti and Trackon files read line by line, totals checked against the invoice.'],
  ['Sync real bookings', 'Orders from the Ship Portal by month: AWB, courier, weight, pincode, payment type. Read only.'],
  ['Reconcile every AWB', 'Booked against billed weight and rate, zone by zone, for each courier invoice you upload.'],
  ['Raise disputes', 'Weight and rate overcharges collected per courier, provisional until rate cards are verified. Nothing is emailed by itself.'],
];

const n = (v: number) => v.toLocaleString('en-IN');

export function LoginPage() {
  const live = useLive();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sum, setSum] = useState<PublicSummary | null>(null);
  const offline = live.status === 'offline';

  useEffect(() => {
    if (offline) return;
    api.publicSummary().then(setSum, () => setSum(null));
  }, [offline]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return setErr('Enter your email and password.');
    setBusy(true);
    const msg = await live.login(email.trim(), password);
    setBusy(false);
    if (msg) setErr(msg === 'Invalid email or password' ? 'That email and password do not match an active account.' : msg);
  };

  const tiles: [string, string, string][] = sum
    ? [
        ['Couriers', String(sum.couriers.length), sum.couriers.join(', ') || 'No invoices extracted yet'],
        ['Courier invoices', n(sum.invoices), `${n(sum.invoice_lines)} lines` + (sum.latest_month ? ` · latest ${sum.latest_month}` : '')],
        ['Ship Portal bookings', n(sum.bookings), sum.last_sync ? `last sync ${fmtUtc(sum.last_sync)}` : 'not synced yet'],
        ['Reconciliation', sum.last_reconciliation ? 'Done' : 'Not run', sum.last_reconciliation ? `last run ${fmtUtc(sum.last_reconciliation)}` : 'runs when an invoice is uploaded'],
      ]
    : [];

  return (
    <div className="login">
      <section className="login-hero" data-hero="">
        <div className="login-brand">
          <div className="login-logo" aria-hidden="true">D</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 17 }}>DeoDap</div>
            <div className="login-mut" style={{ fontSize: 13 }}>Logistics Finance</div>
          </div>
        </div>
        <div className="login-body">
          <h1 className="login-title">Every courier invoice, checked against every shipment.</h1>
          <p className="login-mut login-lead">
            Extract courier invoices, match each AWB to the real Ship Portal booking, and find weight and rate overcharges before you pay.
          </p>
          {tiles.length > 0 && (
            <div className="login-tiles">
              {tiles.map(([label, value, sub]) => (
                <div className="login-tile" key={label}>
                  <div className="login-mut" style={{ fontSize: 12 }}>{label}</div>
                  <div style={{ fontSize: 24, fontWeight: 700, marginTop: 2 }}>{value}</div>
                  <div className="login-mut" style={{ fontSize: 12, marginTop: 2 }}>{sub}</div>
                </div>
              ))}
            </div>
          )}
          <ol className="login-steps">
            {FEATURES.map(([t, d], i) => (
              <li key={t}>
                <span className="login-step-n">{i + 1}</span>
                <div>
                  <div style={{ fontWeight: 600 }}>{t}</div>
                  <div className="login-mut" style={{ fontSize: 13, marginTop: 2 }}>{d}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div className="login-mut" style={{ fontSize: 12 }}>Runs on this PC. Invoices, bookings and disputes stay in the local database.</div>
      </section>

      <section className="login-side">
        <form className="login-form" onSubmit={(e) => void submit(e)} noValidate>
          <h2 style={{ margin: 0, fontSize: 22 }}>Sign in</h2>
          <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>Use your Finance account.</div>
          {offline ? (
            <div className="login-alert" role="alert">
              <div style={{ fontWeight: 600 }}>The backend is not running</div>
              <div style={{ marginTop: 4 }}>Start it with <span className="mono">npm run dev</span> in C:\Finance\Finance_System. This page checks again every 15 seconds.</div>
              <Button type="button" size="sm" style={{ marginTop: 8 }} onClick={() => void live.refresh()}>Check again</Button>
            </div>
          ) : null}
          <label className="login-label" htmlFor="login-email">Email</label>
          <input id="login-email" className="inp" type="email" autoComplete="username" value={email} onChange={(e) => { setEmail(e.target.value); setErr(''); }} autoFocus />
          <label className="login-label" htmlFor="login-password">Password</label>
          <input id="login-password" className="inp" type="password" autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setErr(''); }} />
          {err && <div className="login-err" role="alert">{err}</div>}
          <Button kind="primary" size="block" type="submit" disabled={busy || offline} style={{ marginTop: 16 }}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
          <div className="muted" style={{ fontSize: 12, marginTop: 14, lineHeight: 1.5 }}>
            Forgot your password? An admin can set a new one on Admin › Users.
          </div>
        </form>
      </section>
    </div>
  );
}

/** Checking the backend: a quiet full-page placeholder instead of a flash of the app or the login form. */
export function LoginSplash() {
  return (
    <div className="login-splash" role="status">
      <div className="login-logo" aria-hidden="true">D</div>
      <div className="muted" style={{ marginTop: 10 }}>Connecting…</div>
    </div>
  );
}
