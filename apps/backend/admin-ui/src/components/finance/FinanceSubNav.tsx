import { NavLink, useLocation } from 'react-router-dom';
import {
  FileCheck2,
  IndianRupee,
  Layers,
  Mail,
  ScrollText,
  Settings2,
  Wallet,
} from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { cn } from '@/lib/utils';

const FINANCE_TABS = [
  {
    id: 'records',
    label: 'Financial Records',
    to: '/finance',
    icon: IndianRupee,
    permission: 'finance:read',
    exact: true,
  },
  {
    id: 'overview',
    label: 'Outstanding Dues & Balances',
    to: '/finance/overview',
    icon: Wallet,
    permission: 'finance:read',
    exact: false,
  },
  {
    id: 'statements',
    label: 'Monthly Statements',
    to: '/finance/statements',
    icon: FileCheck2,
    permission: 'finance:statements:read',
    exact: false,
  },
  {
    id: 'batches',
    label: 'Invoice Batches',
    to: '/finance/batches',
    icon: Layers,
    permission: 'finance:statements:read',
    exact: false,
  },
  {
    id: 'campaigns',
    label: 'Email Campaigns',
    to: '/finance/campaigns',
    icon: Mail,
    permission: 'finance:email:read',
    exact: false,
  },
  {
    id: 'delivery-logs',
    label: 'Delivery Logs',
    to: '/finance/delivery-logs',
    icon: ScrollText,
    permission: 'finance:email:read',
    exact: false,
  },
  {
    id: 'settings',
    label: 'Statement Settings',
    to: '/finance/settings',
    icon: Settings2,
    permission: 'finance:settings:manage',
    exact: false,
  },
] as const;

export function FinanceSubNav() {
  const { hasPermission } = useAuth();
  const { pathname } = useLocation();
  const visibleTabs = FINANCE_TABS.filter((t) => hasPermission(t.permission));

  if (visibleTabs.length <= 1) return null;

  return (
    <nav
      aria-label="Patient Finance Sections"
      className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#D8E3E1] bg-white p-1.5"
    >
      {visibleTabs.map((tab) => {
        const Icon = tab.icon;
        const isRecordsAlias =
          tab.id === 'records' &&
          (pathname === '/finance' ||
            pathname === '/finance/search' ||
            pathname === '/finance/new' ||
            /^\/admissions\/[^/]+\/finance/.test(pathname));
        const active = tab.exact
          ? isRecordsAlias
          : pathname === tab.to || pathname.startsWith(`${tab.to}/`);

        return (
          <NavLink
            key={tab.id}
            to={tab.to}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
              active
                ? 'bg-[#1E5F5B] text-white'
                : 'text-[#4A5D5B] hover:bg-[#F1F5F4] hover:text-[#1A2423]',
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{tab.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
