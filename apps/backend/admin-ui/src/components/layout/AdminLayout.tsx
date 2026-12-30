import * as React from 'react';
import { LogOut, Menu, X } from 'lucide-react';
import {
  AdminBrandLogo,
  useAdminSiteIdentity,
} from '@/components/layout/AdminBrandLogo';
import {
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  ADMIN_NAV_ITEMS,
  SECTION_TITLES,
  type AdminNavItem,
} from '@/config/navigation';
import { useAuth } from '@/context/auth-context';
import { cn } from '@/lib/utils';

const SECTION_ORDER: readonly AdminNavItem['section'][] = [
  'workspace',
  'content',
  'governance',
];

const DEDICATED_ADMISSIONS_SUBROUTES = [
  '/admissions/episodes',
  '/admissions/archives',
  '/admissions/archive-history',
] as const;

function isNavItemActive(item: AdminNavItem, pathname: string): boolean {
  const isPatientFinanceSubroute = /^\/admissions\/[^/]+\/finance(?:\/|$)/.test(
    pathname,
  );
  if (item.id === 'finance') {
    return (
      pathname === '/finance' ||
      pathname.startsWith('/finance/') ||
      isPatientFinanceSubroute
    );
  }
  if (item.id === 'admissions') {
    const isDedicatedSubroute = DEDICATED_ADMISSIONS_SUBROUTES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
    return (
      (pathname === '/admissions' || pathname.startsWith('/admissions/')) &&
      !isPatientFinanceSubroute &&
      !isDedicatedSubroute
    );
  }
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

export function AdminLayout() {
  const { user, isLoading, isAuthenticated, logout, hasAnyPermission } =
    useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [loggingOut, setLoggingOut] = React.useState(false);
  const [logoutError, setLogoutError] = React.useState<string | null>(null);
  const siteIdentity = useAdminSiteIdentity();

  React.useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  React.useEffect(() => {
    if (!mobileMenuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const visibleItems = React.useMemo(
    () =>
      ADMIN_NAV_ITEMS.filter((item) =>
        hasAnyPermission(item.requiredAnyPermissions),
      ),
    [hasAnyPermission],
  );

  const groupedItems = React.useMemo(() => {
    return SECTION_ORDER.map((section) => ({
      section,
      title: SECTION_TITLES[section],
      items: visibleItems.filter((item) => item.section === section),
    })).filter((group) => group.items.length > 0);
  }, [visibleItems]);

  const activeNavItem = React.useMemo(
    () =>
      visibleItems.find((item) => isNavItemActive(item, location.pathname)),
    [visibleItems, location.pathname],
  );

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAF9] text-sm text-[#4A5D5B]">
        Verifying administrator session...
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  async function handleLogout() {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch {
      setLogoutError(
        'Sign out could not be confirmed by the server. Please retry or close all browser windows before leaving this computer.',
      );
    } finally {
      setLoggingOut(false);
    }
  }

  const primaryRole = user.roles[0] ?? 'STAFF';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white">
      <div className="flex min-h-16 items-center gap-3 border-b border-[#D8E3E1] py-2.5 pl-4 pr-10 lg:px-4">
        <AdminBrandLogo
          logoUrl={siteIdentity.logoUrl}
          name={siteIdentity.name}
          sizeClassName="h-10 w-10 rounded-lg"
          iconClassName="h-5 w-5"
        />
        <div className="min-w-0">
          <p className="text-[13px] font-bold leading-snug text-[#1A2423]">
            {siteIdentity.name}, Estd. {siteIdentity.establishedYear}
          </p>
          <p className="truncate text-[11px] font-medium text-[#4A5D5B] uppercase tracking-wider">
            Admin Portal
          </p>
        </div>
      </div>

      <nav
        aria-label="Admin navigation"
        className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
      >
        {groupedItems.map((group) => (
          <div key={group.section} className="space-y-1">
            <p className="px-3 text-[11px] font-semibold tracking-wider text-[#4A5D5B] uppercase">
              {group.title}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const itemActive = isNavItemActive(item, location.pathname);
                return (
                  <li key={item.id}>
                    <NavLink
                      to={item.to}
                      aria-current={itemActive ? 'page' : undefined}
                      className={() =>
                        cn(
                          'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B]',
                          itemActive
                            ? 'bg-[#1E5F5B] text-white'
                            : 'text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]',
                        )
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 leading-snug">{item.label}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-[#D8E3E1] p-4 text-xs text-[#4A5D5B]">
        <p className="font-medium text-[#1A2423]">RBAC Session Protected</p>
        <p className="mt-0.5">Permissions enforced server-side</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAF9] text-[#1A2423]">
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-[280px] lg:flex-col lg:border-r lg:border-[#D8E3E1]">
        {sidebarContent}
      </aside>

      {mobileMenuOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation menu"
        >
          <div
            className="fixed inset-0 bg-[#1A2423]/40 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-[#D8E3E1] bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-3.5 rounded-md p-1.5 text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      <div className="lg:pl-[280px] flex min-h-screen flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-[#D8E3E1] bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D8E3E1] text-[#1A2423] hover:bg-[#F8FAF9] lg:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B]"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="truncate text-base font-semibold text-[#1A2423]">
              {activeNavItem?.label ?? 'Admin Workspace'}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:flex flex-col items-end leading-tight">
              <span className="text-sm font-semibold text-[#1A2423]">
                {user.fullName}
              </span>
              <span className="text-xs text-[#4A5D5B]">{user.email}</span>
            </div>
            <Badge variant="brand">{primaryRole}</Badge>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">
                {loggingOut ? 'Signing out...' : 'Logout'}
              </span>
            </Button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-[1440px]">
            {logoutError ? (
              <div
                role="alert"
                className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
              >
                <span>{logoutError}</span>
                <button
                  type="button"
                  onClick={() => setLogoutError(null)}
                  className="shrink-0 text-xs font-semibold underline"
                >
                  Dismiss
                </button>
              </div>
            ) : null}
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
