import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useLive, useLiveOptional } from '../live/LiveProvider';
import { pill } from '../lib/colors';
import { Link, useNavigate } from 'react-router-dom';
import { initials, ROLES } from '../store/permissions';
import { useGlobalSearch } from '../store/search';
import { useData } from '../store/data';
import { useSession } from '../store/session';
import { useUi } from '../store/ui';
import { PeriodPicker } from './PeriodPicker';
import { useOutsideClose } from './useOutsideClose';

type Menu = null | 'bell' | 'user';

export function TopBar() {
  const ui = useUi();
  const nav = useNavigate();
  const { state } = ui;
  const { data } = useData();
  const session = useSession();
  const live = useLive();
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState<Menu>(null);
  const hits = useGlobalSearch(q.trim().toLowerCase());
  const hasQ = q.trim() !== '';

  const searchRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);
  const clearQ = useCallback(() => setQ(''), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  useOutsideClose(searchRef, hasQ, clearQ);
  useOutsideClose(bellRef, menu === 'bell', closeMenu);
  useOutsideClose(userRef, menu === 'user', closeMenu);

  const me = session.me;

  return (
    <header className="topbar">
      <div className="tb-search" ref={searchRef}>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search invoice no, CN no, UTR, dispute ID, AWB"
          aria-label="Search"
        />
        {hasQ && (
          <div className="menu" style={{ top: 38, left: 0, right: 0, maxHeight: 320, overflow: 'auto' }}>
            {hits.slice(0, 8).map((r, i) => (
              <div
                key={i}
                className="menu-item"
                onClick={() => {
                  setQ('');
                  nav(r.to);
                }}
              >
                <div className="mono" style={{ fontSize: 12.5 }}>
                  {r.t}
                </div>
                <div className="small muted">{r.sub}</div>
              </div>
            ))}
            {!hits.length && <div className="menu-empty">No invoice, CN, UTR, dispute or AWB matches.</div>}
          </div>
        )}
      </div>

      <PeriodPicker />

      {data.demo ? data.mailMode === 'Save only' && (
        <button
          className="tb-saveonly"
          title="Save only mode: nothing is sent"
          onClick={() => nav('/settings/mail-account')}
        >
          Save only
        </button>
      ) : <EmailSwitchBadge />}

      <div className="tb-spacer" />
      <LiveBadge />
      <Link to="/reports" className="tb-link">
        Reports
      </Link>

      <div className="rel" ref={bellRef}>
        <button className="btn" onClick={() => setMenu(menu === 'bell' ? null : 'bell')}>
          Alerts <span style={{ fontWeight: 600, color: 'var(--acc)' }}>{data.notes.length}</span>
        </button>
        {menu === 'bell' && (
          <div className="menu" style={{ right: 0, top: 38, width: 320, maxHeight: 360, overflow: 'auto' }}>
            {data.notes.map((n, i) => (
              <div className="menu-note" key={i}>
                <div>{n.t}</div>
                <div className="small muted">{n.d}</div>
              </div>
            ))}
            {!data.notes.length && <div className="menu-empty">No notifications yet.</div>}
          </div>
        )}
      </div>

      <button className="btn" onClick={ui.toggleTheme}>
        {state.theme === 'dark' ? 'Light' : 'Dark'}
      </button>

      <div className="rel" ref={userRef}>
        <button
          className="tb-avatar"
          title={`${me} · ${session.role}`}
          onClick={() => setMenu(menu === 'user' ? null : 'user')}
          aria-label="User menu"
        >
          <div className="ini">{initials(me)}</div>
          <span className="car">▾</span>
        </button>
        {menu === 'user' && (
          <div className="menu" style={{ right: 0, top: 40, width: 250 }}>
            <div className="menu-note">
              <div style={{ fontWeight: 600 }}>{me}</div>
              <div className="small muted">{session.role}{session.account ? ' · signed in' : ''}</div>
            </div>
            {session.account && <div className="menu-note small muted">Your role is set on Admin › Users.</div>}
            {live.status === 'signed-in' && (
              <div className="menu-item" style={{ padding: '7px 10px', fontWeight: 600 }} onClick={() => { setMenu(null); void live.logout(); }}>
                Sign out
              </div>
            )}
            {!session.account && <div className="menu-label">View as role</div>}
            {!session.account && ROLES.map((r) => (
              <div
                key={r}
                className="menu-item"
                style={{ fontWeight: r === state.role ? 600 : 400, padding: '7px 10px' }}
                onClick={() => {
                  ui.setRole(r);
                  setMenu(null);
                  nav('/');
                }}
              >
                {r}
              </div>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}

/** Backend status: connected (and as whom), signed out, or offline. Links to the live Extract Invoices page. */
function LiveBadge() {
  const live = useLive();
  const t =
    live.status === 'signed-in'
      ? { text: 'Backend · ' + (live.user?.name || live.user?.email), tone: 'green' as const, title: 'Signed in to the backend as ' + live.user?.email + ' (' + live.user?.role + ')' }
      : live.status === 'local'
        ? { text: 'Backend · this PC', tone: 'green' as const, title: 'Connected on this PC: no sign-in needed' }
        : live.status === 'signed-out'
        ? { text: 'Backend · sign in', tone: 'amber' as const, title: 'The backend is running; sign in to see real invoice data' }
        : live.status === 'offline'
          ? { text: 'Backend offline', tone: 'grey' as const, title: 'Start the backend with npm run dev in C:\\Finance\\Finance_System' }
          : { text: 'Backend…', tone: 'grey' as const, title: 'Checking the backend' };
  const p = pill(t.tone);
  return (
    <Link to="/upload" className="tb-live" style={{ background: p.bg, color: p.fg }} title={t.title}>
      {t.text}
    </Link>
  );
}

/** Real data: shows "Email OFF" while the backend's sending switch (EMAIL_SENDING_ENABLED) is off. */
function EmailSwitchBadge() {
  const nav = useNavigate();
  const live = useLiveOptional();
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (!live?.ready) return;
    let alive = true;
    api.emailStatus().then((s) => alive && setOff(!s.sending_enabled), () => undefined);
    return () => { alive = false; };
  }, [live?.ready]);
  if (!off) return null;
  return (
    <button className="tb-saveonly" title="Email sending is switched off in the backend: nothing is sent" onClick={() => nav('/settings/mail-account')}>
      Email OFF
    </button>
  );
}
