import { Injectable } from '@nestjs/common';
import {
  ContentStatus,
  EnquiryCategory,
  EnquiryStatus,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type {
  ContentStatusCountSummary,
  DashboardAuditActionView,
  DashboardContentCounts,
  DashboardEnquiryMetrics,
  DashboardMetricsResponse,
  EnquiryCategoryCounts,
} from './dashboard.schemas.js';

interface StatusGroupRow {
  status: ContentStatus;
  _count: { _all: number };
}

const PENDING_ENQUIRY_STATUSES = new Set<EnquiryStatus>([
  EnquiryStatus.NEW,
  EnquiryStatus.CONTACTED,
  EnquiryStatus.FOLLOW_UP_REQUIRED,
  EnquiryStatus.IN_PROGRESS,
]);

const RECENT_AUDIT_LIMIT = 10;

function summarizeContentStatuses(
  rows: StatusGroupRow[],
): ContentStatusCountSummary {
  const summary: ContentStatusCountSummary = {
    published: 0,
    draft: 0,
    unpublished: 0,
    total: 0,
  };

  for (const row of rows) {
    const count = row._count._all;
    summary.total += count;
    if (row.status === ContentStatus.PUBLISHED) {
      summary.published += count;
    } else if (row.status === ContentStatus.DRAFT) {
      summary.draft += count;
    } else if (row.status === ContentStatus.UNPUBLISHED) {
      summary.unpublished += count;
    }
  }

  return summary;
}

function createEmptyCategoryCounts(): EnquiryCategoryCounts {
  return {
    [EnquiryCategory.ADMISSION]: 0,
    [EnquiryCategory.COUNSELLING]: 0,
    [EnquiryCategory.GENERAL]: 0,
    [EnquiryCategory.DONATION]: 0,
    [EnquiryCategory.VOLUNTEER]: 0,
  };
}

/**
 * Computes real-time operational metrics from PostgreSQL scoped to the caller's RBAC permissions.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboardMetrics(
    actor: AuthenticatedUserView,
  ): Promise<DashboardMetricsResponse> {
    const permissions = new Set(actor.permissions);
    const canReadEnquiries = permissions.has('enquiry:read');
    const canReadContent = permissions.has('content:read_draft');
    const canReadAudit = permissions.has('audit:read');

    const [enquiries, publishedVsDraftCounts, recentAdminActions] =
      await Promise.all([
        canReadEnquiries ? this.getEnquiryMetrics() : Promise.resolve(undefined),
        canReadContent ? this.getContentCounts() : Promise.resolve(undefined),
        canReadAudit ? this.getRecentAdminActions() : Promise.resolve(undefined),
      ]);

    return {
      ...(enquiries !== undefined ? { enquiries } : {}),
      ...(publishedVsDraftCounts !== undefined
        ? { publishedVsDraftCounts }
        : {}),
      ...(recentAdminActions !== undefined ? { recentAdminActions } : {}),
    };
  }

  private async getEnquiryMetrics(): Promise<DashboardEnquiryMetrics> {
    const [statusRows, categoryRows] = await Promise.all([
      this.prisma.enquiry.groupBy({
        by: ['status'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.enquiry.groupBy({
        by: ['category'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
    ]);

    let totalEnquiries = 0;
    let newEnquiries = 0;
    let pendingEnquiries = 0;

    for (const row of statusRows) {
      const count = row._count._all;
      totalEnquiries += count;
      if (row.status === EnquiryStatus.NEW) {
        newEnquiries += count;
      }
      if (PENDING_ENQUIRY_STATUSES.has(row.status)) {
        pendingEnquiries += count;
      }
    }

    const countsByCategory = createEmptyCategoryCounts();
    for (const row of categoryRows) {
      countsByCategory[row.category] = row._count._all;
    }

    return {
      totalEnquiries,
      newEnquiries,
      pendingEnquiries,
      countsByCategory,
    };
  }

  private async getContentCounts(): Promise<DashboardContentCounts> {
    const activeFilter = { deletedAt: null } as const;

    const [
      pageRows,
      serviceRows,
      announcementRows,
      blogRows,
      faqRows,
      staffRows,
      galleryRows,
      testimonialRows,
    ] = await Promise.all([
      this.prisma.websitePage.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.service.groupBy({
        by: ['status'],
        where: activeFilter,
        _count: { _all: true },
      }),
      this.prisma.announcement.groupBy({
        by: ['status'],
        where: activeFilter,
        _count: { _all: true },
      }),
      this.prisma.blogArticle.groupBy({
        by: ['status'],
        where: activeFilter,
        _count: { _all: true },
      }),
      this.prisma.faq.groupBy({
        by: ['status'],
        where: activeFilter,
        _count: { _all: true },
      }),
      this.prisma.staffMember.groupBy({
        by: ['status'],
        where: activeFilter,
        _count: { _all: true },
      }),
      this.prisma.galleryItem.groupBy({
        by: ['status'],
        where: activeFilter,
        _count: { _all: true },
      }),
      this.prisma.testimonial.groupBy({
        by: ['status'],
        where: activeFilter,
        _count: { _all: true },
      }),
    ]);

    return {
      pages: summarizeContentStatuses(pageRows),
      services: summarizeContentStatuses(serviceRows),
      announcements: summarizeContentStatuses(announcementRows),
      blog: summarizeContentStatuses(blogRows),
      faqs: summarizeContentStatuses(faqRows),
      staff: summarizeContentStatuses(staffRows),
      gallery: summarizeContentStatuses(galleryRows),
      testimonials: summarizeContentStatuses(testimonialRows),
    };
  }

  private async getRecentAdminActions(): Promise<DashboardAuditActionView[]> {
    const rows = await this.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: RECENT_AUDIT_LIMIT,
    });

    return rows.map((row) => ({
      id: row.id,
      actorId: row.actorId,
      actorEmail: row.actorEmail,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      metadataJson: row.metadataJson ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
