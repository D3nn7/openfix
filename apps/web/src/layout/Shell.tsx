import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { version } from '../../package.json';
import { useAuthActions, useDashboard, useHealth, useMe } from '../api/hooks';
import { Button, StatusDot, Typewriter, type DotTone } from '../ui';
import { useGoToShortcuts } from './shortcuts';

const STATUS_TONE: Record<string, DotTone> = {
  ok: 'ok',
  warn: 'warn',
  error: 'error',
  unconfigured: 'unconfigured',
};

export function Shell() {
  useGoToShortcuts();
  const [open, setOpen] = useState(false);
  const me = useMe();
  const dashboard = useDashboard();
  const health = useHealth();
  const { logout } = useAuthActions();
  const location = useLocation();

  const openFindings = Object.values(dashboard.data?.openBySeverity ?? {}).reduce(
    (sum, value) => sum + value,
    0,
  );
  const activeRuns = dashboard.data?.runs.active ?? 0;

  const nav = [
    { to: '/dashboard', label: 'Dashboard', hint: 'g d', count: null },
    { to: '/findings', label: 'Findings', hint: 'g f', count: openFindings || null },
    { to: '/applications', label: 'Applications', hint: 'g a', count: null },
    { to: '/runs', label: 'Fix runs', hint: 'g r', count: activeRuns || null },
    { to: '/notifications', label: 'Notifications', hint: 'g n', count: null },
    { to: '/settings', label: 'Settings', hint: 'g s', count: null },
  ];

  return (
    <div className="shell">
      <aside className={`sidebar${open ? ' open' : ''}`}>
        <div className="brand">
          <span className="brand-name">
            <span className="brand-mark">✻</span> <Typewriter text="OpenFix" speedMs={70} />
          </span>
          <span className="faint">v{version}</span>
        </div>
        <Button className="menu-toggle" small onClick={() => setOpen((value) => !value)}>
          {open ? 'Close' : 'Menu'}
        </Button>
        <nav className="nav" aria-label="Main" onClick={() => setOpen(false)} key={location.key}>
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => (isActive ? 'active' : '')}
            >
              <span className="caret" aria-hidden="true">
                ▸
              </span>
              <span>{item.label}</span>
              {item.count ? <span className="badge-count">{item.count}</span> : null}
              <span className="hint" aria-hidden="true">
                [{item.hint}]
              </span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div aria-label="System status">
            {(health.data ?? []).map((component) => (
              <div key={component.id} className="truncate" title={component.detail}>
                <StatusDot
                  tone={STATUS_TONE[component.status] ?? 'idle'}
                  label={component.status}
                />
                <span className="dim">{component.label}</span>
              </div>
            ))}
          </div>
          <div className="faint truncate" title={me.data?.email}>
            {me.data?.email}
          </div>
          <div>
            <Button small loading={logout.isPending} onClick={() => logout.mutate()}>
              Log out
            </Button>
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="main-inner" key={location.pathname}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
