import { EnquiryCategory } from '../../generated/prisma/client.js';

export type EnquiryCategoryCounts = Record<EnquiryCategory, number>;

export interface DashboardEnquiryMetrics {
  totalEnquiries: number;
  newEnquiries: number;
  pendingEnquiries: number;
  countsByCategory: EnquiryCategoryCounts;
}

export interface ContentStatusCountSummary {
  published: number;
  draft: number;
  unpublished: number;
  total: number;
}

export interface DashboardContentCounts {
  pages: ContentStatusCountSummary;
  services: ContentStatusCountSummary;
  announcements: ContentStatusCountSummary;
  blog: ContentStatusCountSummary;
  faqs: ContentStatusCountSummary;
  staff: ContentStatusCountSummary;
  gallery: ContentStatusCountSummary;
  testimonials: ContentStatusCountSummary;
}

export interface DashboardAuditActionView {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadataJson: unknown;
  createdAt: string;
}

export interface DashboardMetricsResponse {
  enquiries?: DashboardEnquiryMetrics;
  publishedVsDraftCounts?: DashboardContentCounts;
  recentAdminActions?: DashboardAuditActionView[];
}
