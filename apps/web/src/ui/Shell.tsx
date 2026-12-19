import * as Dropdown from '@radix-ui/react-dropdown-menu';
import clsx from 'clsx';
import { Bell, Home, LogOut, Settings, Shield, Trophy, User } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { backendConfigured } from '@/lib/supabase.ts';
import { Avatar, Level } from './people.tsx';
import { Button } from './primitives.tsx';

/** Workspace pages manage their own bottom bar on mobile. */
/** Full-height layout for the string browser, including `/g/:game` and `/g/:game/s/:key`. Settings and the language list keep the normal page layout. */
const WORKSPACE = /^\/g\/[^/]+(\/(s\/[^/]+|(?!new$|languages$)[^/]+(\/s\/[^/]+)?))?$/;

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight">
      <span className="grid size-7 place-items-center rounded-lg bg-brand text-brand-fg" aria-hidden>
        <span className="block h-3 w-3.5 border-y-2 border-current" />
      </span>
      <span>Gaia Translate</span>
    </Link>
  );
}

function UserMenu() {
  const { status, profile, signOut, openSignIn } = useAuth();
  if (status === 'loading') return <div className="size-9" aria-hidden />;
  if (status === 'out' || !profile) {
    return (
      <Button variant="primary" size="sm" onClick={() => openSignIn()}>
        Sign in
      </Button>
    );
  }
  return (
    <Dropdown.Root>
      <Dropdown.Trigger className="flex items-center gap-2 rounded-lg p-1 hover:bg-surface-2" aria-label="Account menu">
        <Avatar person={profile} size={30} />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align="end" sideOffset={6} className="gt-pop z-50 w-56 rounded-xl border border-line bg-surface p-1 shadow-xl">
          <div className="flex items-center gap-2 px-2.5 py-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{profile.display_name}</div>
              <div className="truncate text-xs text-muted">@{profile.handle}</div>
            </div>
            <Level xp={profile.xp} className="ml-auto" />
          </div>
          <Dropdown.Separator className="my-1 h-px bg-line" />
          <MenuLink to={`/u/${profile.handle}`} icon={<User className="size-4" />}>Profile</MenuLink>
          <MenuLink to="/me" icon={<Settings className="size-4" />}>Settings</MenuLink>
          {profile.role === 'admin' && <MenuLink to="/admin" icon={<Shield className="size-4" />}>Admin</MenuLink>}
          <Dropdown.Separator className="my-1 h-px bg-line" />
          <Dropdown.Item onSelect={() => void signOut()} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
            <LogOut className="size-4" /> Sign out
          </Dropdown.Item>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

function MenuLink({ to, icon, children }: { to: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Dropdown.Item asChild>
      <Link to={to} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
        {icon} {children}
      </Link>
    </Dropdown.Item>
  );
}

function Bell_() {
  const { profile } = useAuth();
  const unread = profile?.unread ?? 0;
  if (!profile) return null;
  return (
    <Link to="/notifications" className="relative grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
      <Bell className="size-5" />
      {unread > 0 && <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-bad px-1 text-[10px] font-semibold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>}
    </Link>
  );
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  clsx('rounded-lg px-3 py-1.5 text-sm font-medium', isActive ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-surface-2 hover:text-fg');

export function Shell() {
  const { pathname } = useLocation();
  const { profile } = useAuth();
  const workspace = WORKSPACE.test(pathname);
  return (
    <div className={clsx('flex flex-col bg-bg text-fg', workspace ? 'h-dvh' : 'min-h-dvh')}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[200] focus:rounded-lg focus:bg-brand focus:px-3 focus:py-2 focus:text-brand-fg">
        Skip to content
      </a>
      <header className="z-30 flex h-14 shrink-0 items-center gap-4 border-b border-line bg-surface px-3 sm:px-5">
        <Logo />
        <nav className="ml-2 hidden items-center gap-1 sm:flex" aria-label="Main">
          <NavLink to="/" end className={navClass}>Games</NavLink>
          <NavLink to="/leaderboard" className={navClass}>Leaderboard</NavLink>
          <NavLink to="/about" className={navClass}>About</NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <Bell_ />
          <UserMenu />
        </div>
      </header>
      {!backendConfigured && (
        <div role="status" className="shrink-0 bg-warn-soft px-4 py-2 text-center text-sm text-warn">
          This build has no backend configured (<code>VITE_SUPABASE_URL</code>). See docs/infra-setup.md.
        </div>
      )}
      <main id="main" className={clsx('min-h-0 flex-1', workspace ? 'flex flex-col' : 'pb-20 sm:pb-0')}>
        <Outlet />
      </main>
      {!workspace && (
        <footer className="hidden shrink-0 border-t border-line px-5 py-4 text-xs text-muted sm:flex sm:gap-4">
          <span>Gaia Translate</span>
          <Link to="/about" className="hover:text-fg">About</Link>
          <Link to="/privacy" className="hover:text-fg">Privacy</Link>
          <Link to="/terms" className="hover:text-fg">Terms</Link>
        </footer>
      )}
      {!workspace && (
        <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] sm:hidden" aria-label="Main">
          <TabLink to="/" icon={<Home className="size-5" />} label="Games" end />
          <TabLink to="/leaderboard" icon={<Trophy className="size-5" />} label="Ranks" />
          <TabLink to="/notifications" icon={<Bell className="size-5" />} label="Alerts" badge={profile?.unread} />
          <TabLink to={profile ? `/u/${profile.handle}` : '/me'} icon={<User className="size-5" />} label="Me" />
        </nav>
      )}
    </div>
  );
}

function TabLink({ to, icon, label, end, badge }: { to: string; icon: ReactNode; label: string; end?: boolean; badge?: number }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => clsx('relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium', isActive ? 'text-brand' : 'text-muted')}>
      {icon}
      {label}
      {badge ? <span className="absolute right-[30%] top-1 size-2 rounded-full bg-bad" /> : null}
    </NavLink>
  );
}

export function NotFound() {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="max-w-md text-sm text-muted">That page doesn't exist or you don't have access to it.</p>
      <Link to="/" className="mt-3 inline-block text-brand hover:underline">Back to the games</Link>
    </div>
  );
}
