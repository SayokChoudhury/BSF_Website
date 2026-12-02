import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  listAuditLogsQuerySchema,
  resolveAuditDateRange,
} from '../../src/modules/audit-logs/audit-logs.schemas.js';
import { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { UsersRbacService } from '../../src/modules/users-rbac/users-rbac.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

const SUPER_ADMIN_ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'superadmin@bsf.local',
  fullName: 'Super Admin',
  lastLoginAt: null,
  roles: ['SUPER_ADMIN'],
  permissions: ['users:manage', 'roles:manage', 'audit:read'],
};

const TARGET_USER_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('UsersRbacService', () => {
  it('rejects duplicate active email addresses with 409 ConflictException', async () => {
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue({ id: TARGET_USER_ID }),
      },
    } as unknown as PrismaService;
    const auditLogs = { record: vi.fn() } as unknown as AuditLogsService;
    const service = new UsersRbacService(prisma, auditLogs);

    await expect(
      service.createUser(
        {
          email: 'existing@bsf.local',
          fullName: 'Existing User',
          password: 'ValidPassword@123',
          roleNames: ['CONTENT_MANAGER'],
          isActive: true,
        },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects unknown role names when creating a user', async () => {
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      role: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;
    const auditLogs = { record: vi.fn() } as unknown as AuditLogsService;
    const service = new UsersRbacService(prisma, auditLogs);

    await expect(
      service.createUser(
        {
          email: 'new@bsf.local',
          fullName: 'New User',
          password: 'ValidPassword@123',
          roleNames: ['NON_EXISTENT_ROLE'],
          isActive: true,
        },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('prevents Super Admin from deactivating themselves via updateUser or deactivateUser', async () => {
    const prisma = {} as unknown as PrismaService;
    const auditLogs = { record: vi.fn() } as unknown as AuditLogsService;
    const service = new UsersRbacService(prisma, auditLogs);

    await expect(
      service.updateUser(
        SUPER_ADMIN_ACTOR.id,
        { isActive: false },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.deactivateUser(
        SUPER_ADMIN_ACTOR.id,
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('prevents Super Admin from stripping their own SUPER_ADMIN role', async () => {
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue({
          id: SUPER_ADMIN_ACTOR.id,
          email: SUPER_ADMIN_ACTOR.email,
          fullName: SUPER_ADMIN_ACTOR.fullName,
          isActive: true,
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          roleAssignments: [{ role: { name: 'SUPER_ADMIN' } }],
        }),
      },
      role: {
        findMany: vi.fn().mockResolvedValue([{ id: 'r2', name: 'ADMIN' }]),
      },
    } as unknown as PrismaService;
    const auditLogs = { record: vi.fn() } as unknown as AuditLogsService;
    const service = new UsersRbacService(prisma, auditLogs);

    await expect(
      service.updateUserRoles(
        SUPER_ADMIN_ACTOR.id,
        { roleNames: ['ADMIN'] },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 404 NotFoundException when getting a missing or soft-deleted user', async () => {
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;
    const auditLogs = { record: vi.fn() } as unknown as AuditLogsService;
    const service = new UsersRbacService(prisma, auditLogs);

    await expect(service.getUserById(TARGET_USER_ID)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('AuditLogs Query Validation & Listing', () => {
  it('validates audit log query parameters and date bounds', () => {
    const valid = listAuditLogsQuerySchema.safeParse({
      page: '2',
      limit: '10',
      actorId: SUPER_ADMIN_ACTOR.id,
      action: 'ADMIN_USER',
      resourceType: 'ADMIN_USER',
      from: '2026-12-01',
      to: '2026-12-02',
    });
    expect(valid.success).toBe(true);

    const reversedRange = listAuditLogsQuerySchema.safeParse({
      from: '2026-12-10',
      to: '2026-12-01',
    });
    expect(reversedRange.success).toBe(false);

    const range = resolveAuditDateRange('2026-12-01', '2026-12-01');
    expect(range?.gte?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(range?.lte?.toISOString()).toBe('2026-12-01T23:59:59.999Z');
  });

  it('queries paginated audit logs with filters and returns meta', async () => {
    const prisma = {
      auditLog: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn().mockResolvedValue([[], 0]),
    } as unknown as PrismaService;
    const service = new AuditLogsService(prisma);

    const result = await service.listAuditLogs({
      page: 1,
      limit: 20,
      action: 'ADMIN_USER_CREATED',
      resourceType: 'ADMIN_USER',
    });

    expect(result.data).toEqual([]);
    expect(result.meta).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 1,
    });
  });
});
