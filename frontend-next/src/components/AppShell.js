'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { ChevronRight, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { useAuth, clientProfile } from '@/context/AuthContext';
import { cx } from '@/lib/cx';
import {
  ADMIN_ONLY_ROUTES, findNavItem, homePathForRole, isDashboardRoute, navForRole,
} from '@/lib/navigation';
import {
  Avatar, BrandMark, ButtonLink, EmptyState, IconButton, Panel, Progress, SPRING, EASE_OUT,
} from '@/components/ui';
import CommandPalette from './CommandPalette';

const COLLAPSE_KEY = 'cc.sidebar.collapsed';

/**
 * Root-level chrome. Public routes (landing, login, 404) render bare;
 * dashboard routes get the persistent sidebar + topbar, which no longer
 * remount on every navigation, plus the auth and role guard.
 */
export default function AppShell({ children }) {
  const pathname = usePathname() || '/';
  if (!isDashboardRoute(pathname)) return children;
  return <DashboardGate pathname={pathname}>{children}</DashboardGate>;
}

function DashboardGate({ pathname, children }) {
  const { currentRole, user, loading, logout, activeClient, setActiveClient } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !currentRole) {
      const next = `${window.location.pathname}${window.location.search}`;
      router.replace(`/login?next=${encodeURIComponent(next)}`);
    }
  }, [loading, currentRole, router]);

  if (loading || !currentRole || !user) return <ShellLoading />;

  return (
    <ShellFrame
      pathname={pathname}
      role={currentRole}
      user={user}
      onLogout={logout}
      activeClient={activeClient}
      setActiveClient={setActiveClient}
    >
      {children}
    </ShellFrame>
  );
}

function ShellLoading() {
  return (
    <div className="d-flex flex-column align-items-center justify-content-center gap-3 pattern-dots" style={{ minHeight: '100dvh' }}>
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5, ease: EASE_OUT }}
        className="cc-float"
      >
        <BrandMark size={56} spin={false} />
      </motion.div>
      <span className="cc-label">Preparing your workspace</span>
      <div style={{ width: 160 }}>
        <Progress indeterminate label="Loading" />
      </div>
    </div>
  );
}

function ShellFrame({ pathname, role, user, onLogout, activeClient, setActiveClient, children }) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const nav = navForRole(role);
  const current = findNavItem(pathname);
  const restricted = role !== 'admin' && ADMIN_ONLY_ROUTES.includes(pathname);

  useEffect(() => {
    document.title = current ? `${current.item.label} · Cosmic Chameleon` : 'Cosmic Chameleon';
  }, [current]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
    } catch {
      // storage unavailable (private mode) — the toggle still works for this visit
    }
  };

  return (
    <div className="cc-shell">
      <a href="#main-content" className="visually-hidden-focusable cc-btn cc-btn--primary" style={{ position: 'fixed', top: 12, left: 12, zIndex: 2000 }}>
        Skip to content
      </a>

      <aside className={cx('cc-sidebar cc-sidebar--desktop', collapsed && 'is-collapsed')} aria-label="Primary">
        <SidebarContent nav={nav} pathname={pathname} collapsed={collapsed} user={user} role={role} onLogout={onLogout} groupId="desktop" />
      </aside>

      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              className="cc-backdrop"
              style={{ position: 'fixed', zIndex: 1055 }}
              onClick={() => setMobileOpen(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            />
            <motion.aside
              className="cc-drawer-nav"
              aria-label="Primary"
              initial={{ x: '-100%' }}
              animate={{ x: 0, transition: { duration: 0.4, ease: EASE_OUT } }}
              exit={{ x: '-100%', transition: { duration: 0.22, ease: 'easeIn' } }}
            >
              <SidebarContent
                nav={nav}
                pathname={pathname}
                collapsed={false}
                user={user}
                role={role}
                onLogout={onLogout}
                groupId="mobile"
                onNavigate={() => setMobileOpen(false)}
                onClose={() => setMobileOpen(false)}
              />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="cc-main">
        <header className="cc-topbar">
          <IconButton className="cc-mobile-only" label="Open navigation" onClick={() => setMobileOpen(true)}>
            <Menu size={18} />
          </IconButton>
          <IconButton className="cc-desktop-only" ghost label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggleCollapsed}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </IconButton>

          <nav className="cc-topbar__crumbs" aria-label="Breadcrumb">
            <span className="cc-desktop-only">{current?.group || 'Workspace'}</span>
            <ChevronRight size={14} className="cc-desktop-only cc-faint" aria-hidden="true" />
            <strong>{current?.item.label || 'Dashboard'}</strong>
          </nav>

          <div className="cc-topbar__spacer" />

          <button type="button" className="cc-search-trigger cc-desktop-only" onClick={() => setPaletteOpen(true)}>
            <Search size={15} aria-hidden="true" />
            <span className="cc-search-trigger__text">Jump to…</span>
            <span className="cc-kbd">Ctrl K</span>
          </button>
          <IconButton className="cc-mobile-only" label="Search pages" onClick={() => setPaletteOpen(true)}>
            <Search size={17} />
          </IconButton>

          {role === 'admin' && (
            // Same controlled <select> as the original header: with no client chosen
            // it shows the first profile while activeClient stays '' — demo calls and
            // page data depend on that exact behaviour, so it is kept as-is.
            <select
              className="cc-select cc-select--sm cc-client-switcher"
              aria-label="Client workspace"
              value={activeClient}
              onChange={(e) => setActiveClient(e.target.value)}
            >
              {Object.keys(clientProfile).map((key) => (
                <option key={key} value={key}>Viewing: {clientProfile[key].name}</option>
              ))}
            </select>
          )}
        </header>

        <main id="main-content" className="cc-content" tabIndex={-1} data-route={pathname}>
          {restricted ? <RestrictedArea role={role} /> : children}
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} nav={nav} />
    </div>
  );
}

function SidebarContent({ nav, pathname, collapsed, user, role, onLogout, groupId, onNavigate, onClose }) {
  // Running plate numbers (01, 02 …) across groups.
  const groupStarts = nav.map((_, groupIndex) => nav.slice(0, groupIndex).reduce((sum, group) => sum + group.items.length, 0));
  return (
    <>
      <div className="cc-sidebar__brand">
        <Link href={homePathForRole(role)} className="d-flex align-items-center gap-3 text-decoration-none" onClick={onNavigate} aria-label="Cosmic Chameleon home">
          <BrandMark size={34} />
          {!collapsed && (
            <span>
              <span className="cc-brand-word d-block">Cosmic <span>Chameleon</span></span>
              <span className="cc-brand-tag">v2.0 Beta</span>
            </span>
          )}
        </Link>
        {onClose && (
          <IconButton ghost size="sm" className="ms-auto" label="Close navigation" onClick={onClose}>
            <X size={16} />
          </IconButton>
        )}
      </div>

      <nav className="cc-sidebar__nav" aria-label="Main navigation">
        <LayoutGroup id={`nav-${groupId}`}>
          {nav.map((group, groupIndex) => (
            <div key={group.group} className="cc-nav-group">
              <div className="cc-nav-group__label">{group.group}</div>
              {group.items.map((item, itemIndex) => {
                const index = groupStarts[groupIndex] + itemIndex + 1;
                const active = pathname === item.path;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.path}
                    href={item.path}
                    className={cx('cc-nav-item', active && 'is-active')}
                    aria-current={active ? 'page' : undefined}
                    title={collapsed ? item.label : undefined}
                    onClick={onNavigate}
                  >
                    {active && <motion.span layoutId={`nav-pill-${groupId}`} className="cc-nav-item__pill" transition={SPRING} />}
                    <span className="cc-nav-item__icon" aria-hidden="true">
                      <Icon size={18} strokeWidth={1.6} />
                    </span>
                    <span className="cc-nav-item__label">{item.label}</span>
                    <span className="cc-nav-item__index" aria-hidden="true">{String(index).padStart(2, '0')}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </LayoutGroup>
      </nav>

      <div className="cc-sidebar__footer">
        <div className="cc-usercard">
          <Avatar name={user.name} src={user.photoURL} initials={user.initials} tone="light" size="sm" />
          <div className="cc-usercard__meta">
            <div className="cc-usercard__name" title={user.email || user.name}>{user.name}</div>
            <div className="cc-usercard__role">{role} access</div>
          </div>
          <button type="button" className="cc-usercard__action" onClick={onLogout} aria-label="Sign out" title="Sign out">
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </>
  );
}

function RestrictedArea({ role }) {
  return (
    <Panel>
      <EmptyState
        art="lock"
        title="This area is for platform admins"
        description="Your account has client access, so cross-tenant tools like monitoring, telephony and client management stay hidden. Everything for your workspace is on your dashboard."
        actions={<ButtonLink href={homePathForRole(role)}>Go to my dashboard</ButtonLink>}
      />
    </Panel>
  );
}
