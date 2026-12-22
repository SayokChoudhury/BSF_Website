import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  BriefcaseMedical,
  ClipboardCheck,
  ClipboardList,
  FileText,
  HelpCircle,
  Images,
  IndianRupee,
  LayoutDashboard,
  Megaphone,
  MessageSquareQuote,
  Newspaper,
  ScrollText,
  Settings,
  ShieldCheck,
  UploadCloud,
  Users,
} from 'lucide-react';

export interface AdminNavItem {
  id: string;
  label: string;
  to: string;
  icon: LucideIcon;
  section: 'workspace' | 'content' | 'governance';
  requiredAnyPermissions: readonly string[];
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    to: '/dashboard',
    icon: LayoutDashboard,
    section: 'workspace',
    requiredAnyPermissions: ['dashboard:read'],
  },
  {
    id: 'enquiries',
    label: 'Enquiries',
    to: '/enquiries',
    icon: ClipboardList,
    section: 'workspace',
    requiredAnyPermissions: ['enquiry:read'],
  },
  {
    id: 'admissions',
    label: 'Admission Details',
    to: '/admissions',
    icon: ClipboardCheck,
    section: 'workspace',
    requiredAnyPermissions: ['admission:read'],
  },
  {
    id: 'admission-archives',
    label: 'Admission Archive',
    to: '/admissions/archives',
    icon: Archive,
    section: 'workspace',
    requiredAnyPermissions: ['admission:archive:read'],
  },
  {
    id: 'finance',
    label: 'Patient Finance',
    to: '/finance',
    icon: IndianRupee,
    section: 'workspace',
    requiredAnyPermissions: [
      'finance:read',
      'finance:statements:read',
      'finance:email:read',
      'finance:settings:manage',
    ],
  },
  {
    id: 'pages',
    label: 'Pages',
    to: '/pages',
    icon: FileText,
    section: 'content',
    requiredAnyPermissions: ['content:read_draft'],
  },
  {
    id: 'services',
    label: 'Services',
    to: '/services',
    icon: BriefcaseMedical,
    section: 'content',
    requiredAnyPermissions: ['content:read_draft'],
  },
  {
    id: 'staff',
    label: 'Staff & Team',
    to: '/staff',
    icon: Users,
    section: 'content',
    requiredAnyPermissions: ['staff:manage'],
  },
  {
    id: 'gallery',
    label: 'Gallery',
    to: '/gallery',
    icon: Images,
    section: 'content',
    requiredAnyPermissions: ['content:read_draft'],
  },
  {
    id: 'testimonials',
    label: 'Testimonials',
    to: '/testimonials',
    icon: MessageSquareQuote,
    section: 'content',
    requiredAnyPermissions: ['content:read_draft'],
  },
  {
    id: 'announcements',
    label: 'Announcements',
    to: '/announcements',
    icon: Megaphone,
    section: 'content',
    requiredAnyPermissions: ['content:read_draft'],
  },
  {
    id: 'blog',
    label: 'Blog Articles',
    to: '/blog',
    icon: Newspaper,
    section: 'content',
    requiredAnyPermissions: ['content:read_draft'],
  },
  {
    id: 'faqs',
    label: 'FAQs',
    to: '/faqs',
    icon: HelpCircle,
    section: 'content',
    requiredAnyPermissions: ['content:read_draft'],
  },
  {
    id: 'media',
    label: 'Media Library',
    to: '/media',
    icon: UploadCloud,
    section: 'content',
    requiredAnyPermissions: ['content:read_draft', 'media:upload'],
  },
  {
    id: 'settings',
    label: 'Website Settings',
    to: '/settings',
    icon: Settings,
    section: 'governance',
    requiredAnyPermissions: ['settings:manage'],
  },
  {
    id: 'users',
    label: 'Users & Roles',
    to: '/users',
    icon: ShieldCheck,
    section: 'governance',
    requiredAnyPermissions: ['users:manage', 'roles:manage'],
  },
  {
    id: 'audit-logs',
    label: 'Audit Logs',
    to: '/audit-logs',
    icon: ScrollText,
    section: 'governance',
    requiredAnyPermissions: ['audit:read'],
  },
];

export const SECTION_TITLES: Record<AdminNavItem['section'], string> = {
  workspace: 'Operations',
  content: 'Content Management',
  governance: 'System & Governance',
};
