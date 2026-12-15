import { Link, useLocation } from 'react-router-dom';
import { useData } from '../store/data';
import { pendingRequestCount, remindersDueCount } from '../store/selectors';
import { useSession } from '../store/session';
import { activeKey, isAllowed, NAV } from './nav';

export function Sidebar() {
  const session = useSession();
  const { data } = useData();
  const { pathname } = useLocation();
  const act = activeKey(pathname);
  const ctx = { role: session.role, can: session.can };
  const badges: Record<string, number> = { payReq: pendingRequestCount(data), reminders: remindersDueCount(data) };

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => isAllowed(i, ctx)) })).filter(
    (g) => g.items.length,
  );

  return (
    <nav className="sidebar" data-sb="1" aria-label="Main">
      <div className="sb-brand">
        <div className="sb-logo">D</div>
        <div>
          <div className="sb-name">DeoDap</div>
          <div className="sb-sub">Logistics Finance</div>
        </div>
      </div>
      {groups.map((g, gi) => (
        <div className="sb-group" key={gi}>
          {g.title && <div className="sb-group-title">{g.title}</div>}
          {g.items.map((it) => {
            const n = it.badge ? badges[it.badge] : 0;
            const on = it.key === act;
            return (
              <Link
                key={it.key}
                to={it.to}
                className={on ? 'sb-item active' : 'sb-item'}
                aria-current={on ? 'page' : undefined}
              >
                <span>{it.label}</span>
                {n > 0 && <span className="sb-badge">{n}</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
