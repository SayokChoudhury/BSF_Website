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
  it('scopes metrics to enquiry:read and computes totals, pending counts, and category map in one query', async () => {
    const enquiryGroupByMock = vi.fn().mockResolvedValueOnce([
      {
        status: EnquiryStatus.NEW,
        category: EnquiryCategory.ADMISSION,
        _count: { _all: 3 },
      },
      {
        status: EnquiryStatus.FOLLOW_UP_REQUIRED,
        category: EnquiryCategory.ADMISSION,
        _count: { _all: 2 },
      },
      {
        status: EnquiryStatus.RESOLVED,
        category: EnquiryCategory.DONATION,
        _count: { _all: 4 },
      },
    ]);
    const queryRawMock = vi.fn();
    const auditFindManyMock = vi.fn();

    const prisma = {
      enquiry: { groupBy: enquiryGroupByMock },
      $queryRaw: queryRawMock,
      auditLog: { findMany: auditFindManyMock },
    } as unknown as PrismaService;

    const service = new DashboardService(prisma);
    const result = await service.getDashboardMetrics(
      makeActor(['dashboard:read', 'enquiry:read']),
    );

    expect(enquiryGroupByMock).toHaveBeenCalledTimes(1);
    expect(enquiryGroupByMock).toHaveBeenCalledWith({
      by: ['status', 'category'],
      where: { deletedAt: null },
      _count: { _all: true },
    });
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
    expect(queryRawMock).not.toHaveBeenCalled();
    expect(auditFindManyMock).not.toHaveBeenCalled();
  });

  it('scopes metrics to content:read_draft and aggregates published/draft/unpublished counts in one query', async () => {
    const enquiryGroupByMock = vi.fn();
    const auditFindManyMock = vi.fn();
    const queryRawMock = vi.fn().mockResolvedValue([
      { entity: 'pages', status: ContentStatus.PUBLISHED, count: 7 },
      { entity: 'pages', status: ContentStatus.DRAFT, count: 1 },
      { entity: 'services', status: ContentStatus.PUBLISHED, count: 2 },
      { entity: 'services', status: ContentStatus.UNPUBLISHED, count: 1 },
      { entity: 'announcements', status: ContentStatus.DRAFT, count: 3 },
      { entity: 'blog', status: ContentStatus.PUBLISHED, count: 4 },
      { entity: 'faqs', status: ContentStatus.DRAFT, count: 6 },
    ]);

    const prisma = {
      enquiry: { groupBy: enquiryGroupByMock },
      $queryRaw: queryRawMock,
      auditLog: { findMany: auditFindManyMock },
    } as unknown as PrismaService;

    const service = new DashboardService(prisma);
    const result = await service.getDashboardMetrics(
      makeActor(['dashboard:read', 'content:read_draft']),
    );

    expect(queryRawMock).toHaveBeenCalledTimes(1);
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
    expect(result.publishedVsDraftCounts?.gallery).toEqual({
      published: 0,
      draft: 0,
      unpublished: 0,
      total: 0,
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

    const prisma = {
      enquiry: { groupBy: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([]),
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
