import {
  Bug,
  ChevronsUpDown,
  LayoutDashboard,
  LogOut,
  Package,
  Palette,
  Settings as SettingsIcon,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { version } from '../../package.json';
import { useAuthActions, useDashboard, useDeveloperMode, useMe, useRuns } from '../api/hooks';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import { needsYou } from '../lib/run';
import { ThemeRadioItems } from '../ui';
import { LogoMark } from '../ui/Logo';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  count: number | null;
}

function UserMenu() {
  const me = useMe();
  const { logout } = useAuthActions();
  const { isMobile } = useSidebar();
  const email = me.data?.email ?? '';
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" aria-label="Account menu">
              <Avatar className="size-8 rounded-md">
                <AvatarFallback className="rounded-md bg-primary text-sm font-semibold text-white uppercase">
                  {email.charAt(0) || '?'}
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1 truncate text-sm" title={email}>
                {email}
              </span>
              <ChevronsUpDown className="ml-auto size-4 text-sidebar-foreground/60" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side={isMobile ? 'bottom' : 'right'} align="end" className="w-56">
            <DropdownMenuLabel className="truncate font-normal text-muted-foreground">
              {email}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Palette /> Theme
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <ThemeRadioItems />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function Shell() {
  const dashboard = useDashboard();
  const runs = useRuns();
  const developer = useDeveloperMode();
  const location = useLocation();
  const fullBleed = /^\/runs\/[^/]+$/.test(location.pathname);

  const openFindings = Object.values(dashboard.data?.openBySeverity ?? {}).reduce(
    (sum, value) => sum + value,
    0,
  );
  const waitingRuns = (runs.data ?? []).filter(needsYou).length;

  const nav: NavItem[] = [
    { to: '/overview', label: 'Overview', icon: LayoutDashboard, count: null },
    { to: '/findings', label: 'Findings', icon: Bug, count: openFindings || null },
    { to: '/applications', label: 'Applications', icon: Package, count: null },
    { to: '/runs', label: 'Runs', icon: Wrench, count: waitingRuns || null },
    { to: '/settings', label: 'Settings', icon: SettingsIcon, count: null },
  ];

  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader className="px-4 pt-5 pb-3">
          <div className="flex items-center gap-2.5">
            <LogoMark />
            <span className="text-lg font-semibold tracking-tight">OpenFix</span>
            <span className="font-mono text-[11px] text-sidebar-foreground/60">v{version}</span>
            {developer ? (
              <NavLink
                to="/settings/developer"
                title="Developer mode is on"
                className="rounded-sm border border-brand/50 px-1 font-mono text-[10px] text-brand uppercase outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                dev
              </NavLink>
            ) : null}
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
                      className="data-[active=true]:shadow-[inset_2px_0_0_var(--brand)]"
                    >
                      <NavLink to={item.to}>
                        <item.icon />
                        <span>{item.label}</span>
                      </NavLink>
                    </SidebarMenuButton>
                    {item.count ? (
                      <SidebarMenuBadge
                        aria-label={
                          item.to === '/runs' ? `${item.count} waiting for you` : undefined
                        }
                      >
                        {item.count}
                      </SidebarMenuBadge>
                    ) : null}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="border-t p-3">
          <UserMenu />
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <div className="flex h-12 items-center gap-2 border-b px-4 md:hidden">
          <SidebarTrigger aria-label="Open menu" />
          <LogoMark className="size-6" />
          <span className="text-base font-semibold tracking-tight">OpenFix</span>
        </div>
        {fullBleed ? (
          // The run page is a workspace: it fills the height and scrolls inside its own panels.
          <div className="flex h-[calc(100svh-3rem)] min-w-0 flex-col md:h-svh">
            <Outlet />
          </div>
        ) : (
          <main className="mx-auto w-full max-w-6xl px-4 py-8 md:px-8">
            <div
              key={location.pathname.split('/')[1] ?? ''}
              className="grid animate-rise grid-cols-1 gap-6"
            >
              <Outlet />
            </div>
          </main>
        )}
      </SidebarInset>
    </SidebarProvider>
  );
}
