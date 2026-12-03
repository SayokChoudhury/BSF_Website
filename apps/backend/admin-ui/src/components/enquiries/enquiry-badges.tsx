import { cn } from '@/lib/utils';
import type { EnquiryCategory } from '@/types/dashboard';
import type { EnquiryStatus } from '@/types/enquiries';

export const ENQUIRY_STATUS_OPTIONS: ReadonlyArray<{
  value: EnquiryStatus;
  label: string;
}> = [
  { value: 'NEW', label: 'New' },
  { value: 'CONTACTED', label: 'Contacted' },
  { value: 'FOLLOW_UP_REQUIRED', label: 'Follow-Up Required' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'CLOSED', label: 'Closed' },
];

export const ENQUIRY_CATEGORY_OPTIONS: ReadonlyArray<{
  value: EnquiryCategory;
  label: string;
}> = [
  { value: 'ADMISSION', label: 'Admission' },
  { value: 'COUNSELLING', label: 'Counselling' },
  { value: 'GENERAL', label: 'General' },
  { value: 'DONATION', label: 'Donation' },
  { value: 'VOLUNTEER', label: 'Volunteer' },
];

const STATUS_STYLE_MAP: Record<EnquiryStatus, string> = {
  NEW: 'border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]',
  CONTACTED: 'border-[#E0E7FF] bg-[#EEF2FF] text-[#4338CA]',
  FOLLOW_UP_REQUIRED: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]',
  IN_PROGRESS: 'border-[#B9E9E4] bg-[#EEF4F3] text-[#1E5F5B]',
  RESOLVED: 'border-[#A7F3D0] bg-[#D1FAE5] text-[#065F46]',
  CLOSED: 'border-[#E2E8F0] bg-[#F1F5F9] text-[#475569]',
};

const STATUS_LABEL_MAP: Record<EnquiryStatus, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  FOLLOW_UP_REQUIRED: 'Follow-Up Required',
  IN_PROGRESS: 'In Progress',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};

const CATEGORY_LABEL_MAP: Record<EnquiryCategory, string> = {
  ADMISSION: 'Admission',
  COUNSELLING: 'Counselling',
  GENERAL: 'General',
  DONATION: 'Donation',
  VOLUNTEER: 'Volunteer',
};

export function EnquiryStatusBadge({ status }: { status: EnquiryStatus }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap',
        STATUS_STYLE_MAP[status],
      )}
    >
      {STATUS_LABEL_MAP[status] ?? status}
    </span>
  );
}

export function EnquiryCategoryBadge({
  category,
}: {
  category: EnquiryCategory;
}) {
  return (
    <span className="inline-flex items-center rounded-md border border-[#D8E3E1] bg-[#F8FAF9] px-2 py-0.5 text-xs font-medium text-[#1A2423] whitespace-nowrap">
      {CATEGORY_LABEL_MAP[category] ?? category}
    </span>
  );
}

export function formatEnquiryDate(isoDate: string | null): string {
  if (!isoDate) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(isoDate));
  } catch {
    return isoDate;
  }
}
