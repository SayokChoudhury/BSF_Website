import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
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

  it('acquires pg_advisory_xact_lock and blocks demoting/deactivating the last active SUPER_ADMIN (HIGH-S4)', async () => {
    const targetSuperAdmin = {
      id: TARGET_USER_ID,
      email: 'other-super@bsf.local',
      fullName: 'Other Super',
      isActive: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      roleAssignments: [{ role: { name: 'SUPER_ADMIN' } }],
    };
    const executeRawMock = vi.fn().mockResolvedValue(1);
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue(targetSuperAdmin),
        count: vi.fn().mockResolvedValue(0),
        update: vi.fn(),
      },
      role: {
        findMany: vi.fn().mockResolvedValue([{ id: 'r2', name: 'ADMIN' }]),
      },
      $executeRaw: executeRawMock,
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    } as unknown as PrismaService;
    const service = new UsersRbacService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      service.updateUserRoles(
        TARGET_USER_ID,
        { roleNames: ['ADMIN'] },
        SUPER_ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ConflictException);
    expect(executeRawMock).toHaveBeenCalledTimes(1);
    const lockSql = (executeRawMock.mock.calls[0][0] as readonly string[]).join(' ');
    expect(lockSql).toContain('pg_advisory_xact_lock');

    executeRawMock.mockClear();
    await expect(
      service.deactivateUser(TARGET_USER_ID, SUPER_ADMIN_ACTOR, CLIENT_INFO),
    ).rejects.toThrow(ConflictException);
    expect(executeRawMock).toHaveBeenCalledTimes(1);
  });

  it('blocks delegated non-SUPER_ADMIN privilege escalation across createUser, updateUserRoles, updateUser, and deactivateUser (HIGH-S3)', async () => {
    const delegatedUserMgr: AuthenticatedUserView = {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'delegated-hr@bsf.local',
      fullName: 'Delegated HR',
      lastLoginAt: null,
      roles: ['DELEGATED_HR'],
      permissions: ['users:manage', 'dashboard:read'],
    };
    const delegatedRoleMgr: AuthenticatedUserView = {
      id: '44444444-4444-4444-8444-444444444444',
      email: 'delegated-rbac@bsf.local',
      fullName: 'Delegated RBAC',
      lastLoginAt: null,
      roles: ['DELEGATED_RBAC'],
      permissions: ['users:manage', 'roles:manage', 'dashboard:read', 'enquiry:read'],
    };
    const superTarget = {
      id: TARGET_USER_ID,
      email: 'super2@bsf.local',
      fullName: 'Super Two',
      isActive: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      roleAssignments: [{ role: { name: 'SUPER_ADMIN' } }],
    };
    const staffTarget = {
      ...superTarget,
      id: '55555555-5555-4555-8555-555555555555',
      email: 'staff@bsf.local',
      roleAssignments: [{ role: { name: 'VIEWER' } }],
    };

    const roleCatalog = [
      {
        id: 'r-super',
        name: 'SUPER_ADMIN',
        rolePermissions: [{ permission: { code: 'users:manage' } }, { permission: { code: 'settings:manage' } }],
      },
      {
        id: 'r-admin',
        name: 'ADMIN',
        rolePermissions: [{ permission: { code: 'finance:write' } }],
      },
      {
        id: 'r-viewer',
        name: 'VIEWER',
        rolePermissions: [{ permission: { code: 'dashboard:read' } }],
      },
      {
        id: 'r-editor',
        name: 'USER_EDITOR',
        rolePermissions: [{ permission: { code: 'users:manage' } }],
      },
    ];

    const prisma = {
      adminUser: {
        findFirst: vi.fn(async ({ where }: { where: { id?: string; email?: unknown } }) => {
          if (where.email) return null;
          if (where.id === TARGET_USER_ID) return superTarget;
          if (where.id === staffTarget.id) return staffTarget;
          return null;
        }),
      },
      role: {
        findMany: vi.fn(async ({ where }: { where: { name: { in: string[] } } }) =>
          roleCatalog.filter((r) => where.name.in.includes(r.name)),
        ),
      },
      $transaction: vi.fn(),
    } as unknown as PrismaService;
    const service = new UsersRbacService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    // Non-SUPER_ADMIN with users:manage cannot create SUPER_ADMIN or non-basic role without roles:manage
    await expect(
      service.createUser(
        {
          email: 'x@bsf.local',
          fullName: 'X',
          password: 'ValidPassword@123',
          roleNames: ['SUPER_ADMIN'],
          isActive: true,
        },
        delegatedUserMgr,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.createUser(
        {
          email: 'x2@bsf.local',
          fullName: 'X2',
          password: 'ValidPassword@123',
          roleNames: ['USER_EDITOR'],
          isActive: true,
        },
        delegatedUserMgr,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Non-SUPER_ADMIN with roles:manage cannot promote to SUPER_ADMIN, demote SUPER_ADMIN, or grant higher permissions
    await expect(
      service.updateUserRoles(
        staffTarget.id,
        { roleNames: ['SUPER_ADMIN'] },
        delegatedRoleMgr,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.updateUserRoles(
        staffTarget.id,
        { roleNames: ['ADMIN'] },
        delegatedRoleMgr,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.updateUserRoles(
        TARGET_USER_ID,
        { roleNames: ['VIEWER'] },
        delegatedRoleMgr,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.updateUser(
        TARGET_USER_ID,
        { fullName: 'Tampered' },
        delegatedRoleMgr,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.deactivateUser(TARGET_USER_ID, delegatedRoleMgr, CLIENT_INFO),
    ).rejects.toThrow(ForbiddenException);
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
