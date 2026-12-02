import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ContentStatus } from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { reorderStaffSchema } from '../../src/modules/staff/staff.schemas.js';
import { StaffService } from '../../src/modules/staff/staff.service.js';

const ADMIN_ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Admin User',
  lastLoginAt: null,
  roles: ['ADMIN'],
  permissions: ['staff:manage'],
};

const STAFF_ID = '22222222-2222-4222-8222-222222222222';
const STAFF_ID_2 = '33333333-3333-4333-8333-333333333333';
const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

function makeStaffRow(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    id: STAFF_ID,
    fullName: '[PLACEHOLDER: Staff Name]',
    designation: 'Senior Counsellor',
    qualifications: 'M.Sc. Counselling Psychology',
    qualificationsVerified: false,
    bio: '[PLACEHOLDER: Approved biography text.]',
    photoMediaId: null,
    photoMedia: null,
    displayOrder: 1,
    status: ContentStatus.PUBLISHED,
    publishedAt: now,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

describe('StaffModule Schemas & StaffService', () => {
  it('omits unverified qualifications on public GET /api/v1/staff while exposing verified ones', async () => {
    const prisma = {
      staffMember: {
        findMany: vi.fn().mockResolvedValue([
          makeStaffRow({
            id: STAFF_ID,
            qualifications: 'Unverified Degree',
            qualificationsVerified: false,
          }),
          makeStaffRow({
            id: STAFF_ID_2,
            qualifications: 'Verified M.Phil.',
            qualificationsVerified: true,
          }),
        ]),
      },
    } as unknown as PrismaService;

    const service = new StaffService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const publicList = await service.listPublicStaff();
    expect(publicList).toHaveLength(2);
    expect(publicList[0].qualifications).toBeNull();
    expect(publicList[0].qualificationsVerified).toBe(false);
    expect(publicList[1].qualifications).toBe('Verified M.Phil.');
    expect(publicList[1].qualificationsVerified).toBe(true);
  });

  it('rejects duplicate IDs in reorderStaffSchema and unknown staff IDs in reorderStaff', async () => {
    expect(
      reorderStaffSchema.safeParse({
        items: [
          { id: STAFF_ID, displayOrder: 1 },
          { id: STAFF_ID, displayOrder: 2 },
        ],
      }).success,
    ).toBe(false);

    const prisma = {
      staffMember: {
        findMany: vi.fn().mockResolvedValue([{ id: STAFF_ID }]),
      },
    } as unknown as PrismaService;

    const service = new StaffService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.reorderStaff(
        {
          items: [
            { id: STAFF_ID, displayOrder: 1 },
            { id: STAFF_ID_2, displayOrder: 2 },
          ],
        },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 404 NotFoundException for missing staff ID', async () => {
    const prisma = {
      staffMember: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const service = new StaffService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(service.getAdminStaffById(STAFF_ID)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('publishes staff profile, records audit event, and revalidates staff + about tags', async () => {
    const draft = makeStaffRow({
      status: ContentStatus.DRAFT,
      publishedAt: null,
    });
    const published = makeStaffRow({
      status: ContentStatus.PUBLISHED,
      qualificationsVerified: true,
    });
    const recordAudit = vi.fn().mockResolvedValue({});
    const revalidateTags = vi.fn().mockResolvedValue(true);

    const prisma = {
      staffMember: {
        findFirst: vi.fn().mockResolvedValue(draft),
        update: vi.fn().mockResolvedValue(published),
      },
    } as unknown as PrismaService;

    const service = new StaffService(
      prisma,
      { record: recordAudit } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    const result = await service.publishStaff(
      STAFF_ID,
      ADMIN_ACTOR,
      CLIENT_INFO,
    );
    expect(result.status).toBe(ContentStatus.PUBLISHED);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'STAFF_MEMBER_PUBLISHED',
        resourceType: 'STAFF_MEMBER',
        resourceId: STAFF_ID,
      }),
    );
    expect(revalidateTags).toHaveBeenCalledWith(['staff', 'about']);
  });
});
