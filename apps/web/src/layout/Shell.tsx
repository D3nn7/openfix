import {
  Activity,
  Bell,
  Bug,
  LayoutDashboard,
  LogOut,
  Package,
  Settings as SettingsIcon,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { version } from '../../package.json';
import { useAuthActions, useDashboard, useHealth, useMe } from '../api/hooks';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import { StatusDot, ThemeToggle, type DotTone } from '../ui';
import { LogoMark } from '../ui/Logo';
import { useGoToShortcuts } from './shortcuts';

const STATUS_TONE: Record<string, DotTone> = {
  ok: 'ok',
  warn: 'warn',
  error: 'error',
  unconfigured: 'unconfigured',
};

interface NavItem {
  to: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  count: number | null;
}

export function Shell() {
  useGoToShortcuts();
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
  const attention = (health.data ?? []).filter((component) => component.status !== 'ok');

  const nav: NavItem[] = [
    { to: '/dashboard', label: 'Dashboard', hint: 'd', icon: LayoutDashboard, count: null },
    { to: '/findings', label: 'Findings', hint: 'f', icon: Bug, count: openFindings || null },
    { to: '/applications', label: 'Applications', hint: 'a', icon: Package, count: null },
    { to: '/runs', label: 'Fix runs', hint: 'r', icon: Wrench, count: activeRuns || null },
    { to: '/notifications', label: 'Notifications', hint: 'n', icon: Bell, count: null },
    { to: '/settings', label: 'Settings', hint: 's', icon: SettingsIcon, count: null },
  ];

  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader className="px-4 pt-5 pb-3">
          <div className="flex items-center gap-2.5">
            <LogoMark />
            <span className="text-lg font-semibold tracking-tight">OpenFix</span>
            <span className="font-mono text-[11px] text-sidebar-foreground/60">v{version}</span>
          </div>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu aria-label="Main">
                {nav.map((item) => (
                  <SidebarMenuItem key={item.to}>
                    <SidebarMenuButton
                      asChild
                      isActive={location.pathname.startsWith(item.to)}
                      className="group/nav data-[active=true]:shadow-[inset_2px_0_0_var(--brand)]"
                    >
                      <NavLink to={item.to}>
                        <item.icon />
                        <span>{item.label}</span>
                        <span
                          aria-hidden="true"
                          className="ml-auto hidden items-center gap-0.5 group-hover/nav:flex md:group-hover/nav:flex"
                        >
                          <Kbd className="bg-sidebar-foreground/10 text-sidebar-foreground/80">
                            g
                          </Kbd>
                          <Kbd className="bg-sidebar-foreground/10 text-sidebar-foreground/80">
                            {item.hint}
                          </Kbd>
                        </span>
                      </NavLink>
                    </SidebarMenuButton>
                    {item.count ? <SidebarMenuBadge>{item.count}</SidebarMenuBadge> : null}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarSeparator />
          <SidebarGroup>
            <SidebarGroupLabel className="gap-1.5">
              <Activity className="size-3.5" /> System
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <ul aria-label="System status" className="grid gap-1 px-2 text-sm">
                {health.data && attention.length === 0 ? (
                  <li className="flex items-center gap-2 text-sidebar-foreground/75">
                    <StatusDot tone="ok" label="ok" />
                    <span>All systems ok</span>
                  </li>
                ) : null}
                {attention.map((component) => (
                  <li
                    key={component.id}
                    title={component.detail}
                    className="flex items-center gap-2 truncate text-sidebar-foreground/75"
                  >
                    <StatusDot
                      tone={STATUS_TONE[component.status] ?? 'idle'}
                      label={component.status}
                    />
                    <span className="truncate">{component.label}</span>
                  </li>
                ))}
              </ul>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="gap-2 border-t p-3">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="grid size-8 shrink-0 place-items-center rounded-md bg-primary text-sm font-semibold text-white uppercase"
            >
              {me.data?.email.charAt(0) ?? '?'}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm" title={me.data?.email}>
              {me.data?.email}
            </span>
            <ThemeToggle className="text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" />
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              aria-label="Log out"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <div className="flex h-12 items-center gap-2 border-b px-4 md:hidden">
          <SidebarTrigger aria-label="Open menu" />
          <LogoMark className="size-6" />
          <span className="text-base font-semibold tracking-tight">OpenFix</span>
        </div>
        <main className="mx-auto w-full max-w-6xl px-4 py-8 md:px-8">
          <div
            key={location.pathname.split('/')[1] ?? ''}
            className="grid animate-rise grid-cols-1 gap-6"
          >
            <Outlet />
          </div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
