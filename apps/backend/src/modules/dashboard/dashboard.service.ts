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

interface ContentCountRow {
  entity: keyof DashboardContentCounts;
  status: string;
  count: number;
}

const CONTENT_ENTITY_KEYS: ReadonlyArray<keyof DashboardContentCounts> = [
  'pages',
  'services',
  'announcements',
  'blog',
  'faqs',
  'staff',
  'gallery',
  'testimonials',
];

const PENDING_ENQUIRY_STATUSES = new Set<EnquiryStatus>([
  EnquiryStatus.NEW,
  EnquiryStatus.CONTACTED,
  EnquiryStatus.FOLLOW_UP_REQUIRED,
  EnquiryStatus.IN_PROGRESS,
]);

const RECENT_AUDIT_LIMIT = 10;

function createEmptyContentSummary(): ContentStatusCountSummary {
  return {
    published: 0,
    draft: 0,
    unpublished: 0,
    total: 0,
  };
}

function createEmptyContentCounts(): DashboardContentCounts {
  return {
    pages: createEmptyContentSummary(),
    services: createEmptyContentSummary(),
    announcements: createEmptyContentSummary(),
    blog: createEmptyContentSummary(),
    faqs: createEmptyContentSummary(),
    staff: createEmptyContentSummary(),
    gallery: createEmptyContentSummary(),
    testimonials: createEmptyContentSummary(),
  };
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
    const rows = await this.prisma.enquiry.groupBy({
      by: ['status', 'category'],
      where: { deletedAt: null },
      _count: { _all: true },
    });

    let totalEnquiries = 0;
    let newEnquiries = 0;
    let pendingEnquiries = 0;
    const countsByCategory = createEmptyCategoryCounts();

    for (const row of rows) {
      const count = row._count._all;
      totalEnquiries += count;
      countsByCategory[row.category] += count;
      if (row.status === EnquiryStatus.NEW) {
        newEnquiries += count;
      }
      if (PENDING_ENQUIRY_STATUSES.has(row.status)) {
        pendingEnquiries += count;
      }
    }

    return {
      totalEnquiries,
      newEnquiries,
      pendingEnquiries,
      countsByCategory,
    };
  }

  private async getContentCounts(): Promise<DashboardContentCounts> {
    // Consolidates 8 table status groupBy queries into 1 static read-only query
    // so dashboard loads never saturate PG_POOL_MAX=5 across multiple pool waves.
    // COUNT(*)::int avoids BigInt JSON serialization issues.
    const rows = await this.prisma.$queryRaw<ContentCountRow[]>`
      SELECT 'pages' AS entity, status::text AS status, COUNT(*)::int AS count FROM website_pages GROUP BY status
      UNION ALL
      SELECT 'services' AS entity, status::text AS status, COUNT(*)::int AS count FROM services WHERE deleted_at IS NULL GROUP BY status
      UNION ALL
      SELECT 'announcements' AS entity, status::text AS status, COUNT(*)::int AS count FROM announcements WHERE deleted_at IS NULL GROUP BY status
      UNION ALL
      SELECT 'blog' AS entity, status::text AS status, COUNT(*)::int AS count FROM blog_articles WHERE deleted_at IS NULL GROUP BY status
      UNION ALL
      SELECT 'faqs' AS entity, status::text AS status, COUNT(*)::int AS count FROM faqs WHERE deleted_at IS NULL GROUP BY status
      UNION ALL
      SELECT 'staff' AS entity, status::text AS status, COUNT(*)::int AS count FROM staff_members WHERE deleted_at IS NULL GROUP BY status
      UNION ALL
      SELECT 'gallery' AS entity, status::text AS status, COUNT(*)::int AS count FROM gallery_items WHERE deleted_at IS NULL GROUP BY status
      UNION ALL
      SELECT 'testimonials' AS entity, status::text AS status, COUNT(*)::int AS count FROM testimonials WHERE deleted_at IS NULL GROUP BY status
    `;

    const counts = createEmptyContentCounts();
    const validEntities = new Set<string>(CONTENT_ENTITY_KEYS);

    for (const row of rows) {
      if (!validEntities.has(row.entity)) continue;
      const summary = counts[row.entity];
      const count = Number(row.count);
      summary.total += count;
      if (row.status === ContentStatus.PUBLISHED) {
        summary.published += count;
      } else if (row.status === ContentStatus.DRAFT) {
        summary.draft += count;
      } else if (row.status === ContentStatus.UNPUBLISHED) {
        summary.unpublished += count;
      }
    }

    return counts;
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
