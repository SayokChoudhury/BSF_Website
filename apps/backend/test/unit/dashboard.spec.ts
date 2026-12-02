import {
  ContentStatus,
  EnquiryCategory,
  EnquiryStatus,
} from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { DashboardService } from '../../src/modules/dashboard/dashboard.service.js';

function makeActor(permissions: string[]): AuthenticatedUserView {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'staff@bsf.local',
    fullName: 'Staff Member',
    lastLoginAt: null,
    roles: ['TEST_ROLE'],
    permissions,
  };
}

describe('DashboardService', () => {
  it('scopes metrics to enquiry:read and computes totals, pending counts, and category map', async () => {
    const enquiryGroupByMock = vi
      .fn()
      .mockResolvedValueOnce([
        { status: EnquiryStatus.NEW, _count: { _all: 3 } },
        { status: EnquiryStatus.FOLLOW_UP_REQUIRED, _count: { _all: 2 } },
        { status: EnquiryStatus.RESOLVED, _count: { _all: 4 } },
      ])
      .mockResolvedValueOnce([
        { category: EnquiryCategory.ADMISSION, _count: { _all: 5 } },
        { category: EnquiryCategory.DONATION, _count: { _all: 4 } },
      ]);
    const pageGroupByMock = vi.fn();
    const auditFindManyMock = vi.fn();

    const prisma = {
      enquiry: { groupBy: enquiryGroupByMock },
      websitePage: { groupBy: pageGroupByMock },
      auditLog: { findMany: auditFindManyMock },
    } as unknown as PrismaService;

    const service = new DashboardService(prisma);
    const result = await service.getDashboardMetrics(
      makeActor(['dashboard:read', 'enquiry:read']),
    );

    expect(result.enquiries).toEqual({
      totalEnquiries: 9,
      newEnquiries: 3,
      pendingEnquiries: 5,
      countsByCategory: {
        ADMISSION: 5,
        COUNSELLING: 0,
        GENERAL: 0,
        DONATION: 4,
        VOLUNTEER: 0,
      },
    });
    expect(result.publishedVsDraftCounts).toBeUndefined();
    expect(result.recentAdminActions).toBeUndefined();
    expect(pageGroupByMock).not.toHaveBeenCalled();
    expect(auditFindManyMock).not.toHaveBeenCalled();
  });

  it('scopes metrics to content:read_draft and aggregates published/draft/unpublished counts', async () => {
    const enquiryGroupByMock = vi.fn();
    const auditFindManyMock = vi.fn();

    const prisma = {
      enquiry: { groupBy: enquiryGroupByMock },
      websitePage: {
        groupBy: vi.fn().mockResolvedValue([
          { status: ContentStatus.PUBLISHED, _count: { _all: 7 } },
          { status: ContentStatus.DRAFT, _count: { _all: 1 } },
        ]),
      },
      service: {
        groupBy: vi.fn().mockResolvedValue([
          { status: ContentStatus.PUBLISHED, _count: { _all: 2 } },
          { status: ContentStatus.UNPUBLISHED, _count: { _all: 1 } },
        ]),
      },
      announcement: {
        groupBy: vi.fn().mockResolvedValue([
          { status: ContentStatus.DRAFT, _count: { _all: 3 } },
        ]),
      },
      blogArticle: {
        groupBy: vi.fn().mockResolvedValue([
          { status: ContentStatus.PUBLISHED, _count: { _all: 4 } },
        ]),
      },
      faq: {
        groupBy: vi.fn().mockResolvedValue([
          { status: ContentStatus.DRAFT, _count: { _all: 6 } },
        ]),
      },
      staffMember: { groupBy: vi.fn().mockResolvedValue([]) },
      galleryItem: { groupBy: vi.fn().mockResolvedValue([]) },
      testimonial: { groupBy: vi.fn().mockResolvedValue([]) },
      auditLog: { findMany: auditFindManyMock },
    } as unknown as PrismaService;

    const service = new DashboardService(prisma);
    const result = await service.getDashboardMetrics(
      makeActor(['dashboard:read', 'content:read_draft']),
    );

    expect(result.enquiries).toBeUndefined();
    expect(result.recentAdminActions).toBeUndefined();
    expect(result.publishedVsDraftCounts?.pages).toEqual({
      published: 7,
      draft: 1,
      unpublished: 0,
      total: 8,
    });
    expect(result.publishedVsDraftCounts?.services).toEqual({
      published: 2,
      draft: 0,
      unpublished: 1,
      total: 3,
    });
    expect(result.publishedVsDraftCounts?.faqs).toEqual({
      published: 0,
      draft: 6,
      unpublished: 0,
      total: 6,
    });
    expect(enquiryGroupByMock).not.toHaveBeenCalled();
    expect(auditFindManyMock).not.toHaveBeenCalled();
  });

  it('includes latest 10 recentAdminActions only when audit:read is granted', async () => {
    const now = new Date('2026-12-02T04:00:00.000Z');
    const auditFindManyMock = vi.fn().mockResolvedValue([
      {
        id: 'audit-1',
        actorId: '11111111-1111-4111-8111-111111111111',
        actorEmail: 'admin@bsf.local',
        action: 'SERVICE_PUBLISHED',
        resourceType: 'SERVICE',
        resourceId: '22222222-2222-4222-8222-222222222222',
        metadataJson: { slug: 'de-addiction' },
        createdAt: now,
      },
    ]);

    const emptyGroupBy = vi.fn().mockResolvedValue([]);
    const prisma = {
      enquiry: { groupBy: emptyGroupBy },
      websitePage: { groupBy: emptyGroupBy },
      service: { groupBy: emptyGroupBy },
      announcement: { groupBy: emptyGroupBy },
      blogArticle: { groupBy: emptyGroupBy },
      faq: { groupBy: emptyGroupBy },
      staffMember: { groupBy: emptyGroupBy },
      galleryItem: { groupBy: emptyGroupBy },
      testimonial: { groupBy: emptyGroupBy },
      auditLog: { findMany: auditFindManyMock },
    } as unknown as PrismaService;

    const service = new DashboardService(prisma);
    const result = await service.getDashboardMetrics(
      makeActor([
        'dashboard:read',
        'enquiry:read',
        'content:read_draft',
        'audit:read',
      ]),
    );

    expect(auditFindManyMock).toHaveBeenCalledWith({
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    expect(result.recentAdminActions).toEqual([
      {
        id: 'audit-1',
        actorId: '11111111-1111-4111-8111-111111111111',
        actorEmail: 'admin@bsf.local',
        action: 'SERVICE_PUBLISHED',
        resourceType: 'SERVICE',
        resourceId: '22222222-2222-4222-8222-222222222222',
        metadataJson: { slug: 'de-addiction' },
        createdAt: '2026-12-02T04:00:00.000Z',
      },
    ]);
  });
});
