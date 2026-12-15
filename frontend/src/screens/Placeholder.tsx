import { Link } from 'react-router-dom';
import { useSession } from '../store/session';
import { useUi } from '../store/ui';

/** Stand-in for a screen until its build step lands. Shows no figures. */
export function Placeholder({ title, step }: { title: string; step: number }) {
  const ui = useUi();
  return (
    <main className="page">
      <h1 className="page-title">{title}</h1>
      <div className="placeholder">
        <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)' }}>Built in step {step}</div>
        <div style={{ marginTop: 4 }}>The layout shell, routing, theme, role switcher and toasts are ready.</div>
        <button className="btn" style={{ marginTop: 14 }} onClick={() => ui.toast(`${title} · test toast`)}>
          Show a test toast
        </button>
        <div style={{ marginTop: 10, fontSize: 13 }}>
          Shared components: <Link to="/ui-kit">open the UI kit</Link>
        </div>
      </div>
    </main>
  );
}

export function NotAllowed({ title }: { title: string }) {
  const session = useSession();
  return (
    <main className="page">
      <h1 className="page-title">{title}</h1>
      <div className="placeholder">
        The {session.role} role cannot open this page.{' '}
        {session.account ? 'An admin can change your role on Admin › Users.' : 'Switch role from the avatar menu at the top right.'}
      </div>
    </main>
  );
}

export function NotFound() {
  return (
    <main className="page">
      <h1 className="page-title">Page not found</h1>
      <div className="placeholder">This address does not match any screen.</div>
    </main>
  );
}
