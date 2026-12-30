import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import argon2 from 'argon2';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import type {
  AdminUserSummaryView,
  CreateAdminUserInput,
  ListUsersQueryInput,
  RoleWithPermissionsView,
  UpdateAdminUserInput,
  UpdateUserRolesInput,
} from './users-rbac.schemas.js';

const USER_WITH_ROLES_INCLUDE = {
  roleAssignments: {
    include: {
      role: {
        select: { name: true },
      },
    },
  },
} satisfies Prisma.AdminUserInclude;

type AdminUserWithRoles = Prisma.AdminUserGetPayload<{
  include: typeof USER_WITH_ROLES_INCLUDE;
}>;

function mapAdminUser(user: AdminUserWithRoles): AdminUserSummaryView {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    isActive: user.isActive,
    failedLoginAttempts: user.failedLoginAttempts,
    lockedUntil: user.lockedUntil?.toISOString() ?? null,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
    roles: user.roleAssignments.map((assignment) => assignment.role.name).sort(),
  };
}

function normalizeUniqueRoleNames(roleNames: string[]): string[] {
  return Array.from(new Set(roleNames.map((name) => name.trim().toUpperCase())));
}

const BASIC_NON_PRIVILEGED_PERMISSIONS = new Set([
  'dashboard:read',
  'enquiry:read',
]);

type RoleWithOptionalPermissions = {
  id: string;
  name: string;
  rolePermissions?: ReadonlyArray<{ permission: { code: string } }>;
};

function extractRolePermissionCodes(
  roles: ReadonlyArray<RoleWithOptionalPermissions>,
): Set<string> {
  const codes = new Set<string>();
  for (const role of roles) {
    for (const rp of role.rolePermissions ?? []) {
      codes.add(rp.permission.code);
    }
  }
  return codes;
}

function assertRoleAssignmentAllowed(options: {
  actor: AuthenticatedUserView;
  roles: ReadonlyArray<RoleWithOptionalPermissions>;
  previousRoles?: ReadonlyArray<string>;
  requireRolesManageForNonBasic: boolean;
}): void {
  const actorIsSuperAdmin = options.actor.roles.includes('SUPER_ADMIN');
  if (actorIsSuperAdmin) {
    return;
  }

  const nextNames = options.roles.map((role) => role.name);
  if (
    nextNames.includes('SUPER_ADMIN') ||
    (options.previousRoles?.includes('SUPER_ADMIN') ?? false)
  ) {
    throw new ForbiddenException(
      'Only SUPER_ADMIN can assign or revoke the SUPER_ADMIN role.',
    );
  }

  const actorPermSet = new Set(options.actor.permissions);
  const requestedPermCodes = extractRolePermissionCodes(options.roles);
  const missingFromActor = [...requestedPermCodes].filter(
    (code) => !actorPermSet.has(code),
  );
  if (missingFromActor.length > 0) {
    throw new ForbiddenException(
      'Cannot assign roles granting permissions you do not hold.',
    );
  }

  if (options.requireRolesManageForNonBasic) {
    const hasNonBasicPermission = [...requestedPermCodes].some(
      (code) => !BASIC_NON_PRIVILEGED_PERMISSIONS.has(code),
    );
    if (hasNonBasicPermission && !actorPermSet.has('roles:manage')) {
      throw new ForbiddenException(
        'Assigning roles beyond basic non-privileged defaults requires roles:manage permission.',
      );
    }
  }
}

/**
 * Manages administrator accounts, RBAC role assignments, and role/permission listings.
 */
@Injectable()
export class UsersRbacService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async listUsers(query: ListUsersQueryInput): Promise<{
    data: AdminUserSummaryView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.AdminUserWhereInput = {
      deletedAt: null,
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { email: { contains: query.search, mode: 'insensitive' } },
              { fullName: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.role
        ? {
            roleAssignments: {
              some: {
                role: {
                  name: { equals: query.role.trim().toUpperCase() },
                },
              },
            },
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [users, total] = await this.prisma.$transaction([
      this.prisma.adminUser.findMany({
        where,
        include: USER_WITH_ROLES_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.adminUser.count({ where }),
    ]);

    return {
      data: users.map(mapAdminUser),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getUserById(userId: string): Promise<AdminUserSummaryView> {
    const user = await this.findActiveUserOrThrow(userId);
    return mapAdminUser(user);
  }

  async createUser(
    input: CreateAdminUserInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminUserSummaryView> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.prisma.adminUser.findFirst({
      where: {
        email: { equals: normalizedEmail, mode: 'insensitive' },
        deletedAt: null,
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException(
        'An active administrator account with this email already exists.',
      );
    }

    const roles = await this.resolveRolesByNames(input.roleNames);
    assertRoleAssignmentAllowed({
      actor,
      roles,
      requireRolesManageForNonBasic: true,
    });
    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.adminUser.create({
        data: {
          email: normalizedEmail,
          fullName: input.fullName.trim(),
          passwordHash,
          isActive: input.isActive,
        },
      });

      await tx.userRoleAssignment.createMany({
        data: roles.map((role) => ({
          userId: user.id,
          roleId: role.id,
          assignedById: actor.id,
        })),
      });

      return tx.adminUser.findUniqueOrThrow({
        where: { id: user.id },
        include: USER_WITH_ROLES_INCLUDE,
      });
    });

    const assignedRoles = roles.map((role) => role.name).sort();
    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMIN_USER_CREATED',
      resourceType: 'ADMIN_USER',
      resourceId: created.id,
      metadata: {
        targetEmail: created.email,
        assignedRoles,
        isActive: created.isActive,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapAdminUser(created);
  }

  async updateUser(
    userId: string,
    input: UpdateAdminUserInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminUserSummaryView> {
    if (userId === actor.id && input.isActive === false) {
      throw new BadRequestException(
        'Administrators cannot deactivate their own account.',
      );
    }

    const existing = await this.findActiveUserOrThrow(userId);
    const actorIsSuperAdmin = actor.roles.includes('SUPER_ADMIN');
    if (
      !actorIsSuperAdmin &&
      existing.roleAssignments.some((a) => a.role.name === 'SUPER_ADMIN')
    ) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can modify a SUPER_ADMIN account.',
      );
    }
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      if (input.isActive === false) {
        if (typeof tx.$executeRaw === 'function') {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bsf_super_admin_guard'))`;
        }
        const fresh =
          typeof tx.adminUser.findFirst === 'function'
            ? await tx.adminUser.findFirst({
                where: { id: existing.id, deletedAt: null },
                include: USER_WITH_ROLES_INCLUDE,
              })
            : existing;
        const freshIsSuperAdmin = Boolean(
          fresh?.roleAssignments.some((a) => a.role.name === 'SUPER_ADMIN'),
        );
        if (!actorIsSuperAdmin && freshIsSuperAdmin) {
          throw new ForbiddenException(
            'Only SUPER_ADMIN can modify a SUPER_ADMIN account.',
          );
        }
        if (fresh && freshIsSuperAdmin && fresh.isActive) {
          const otherActiveSuperAdmins = await tx.adminUser.count({
            where: {
              id: { not: existing.id },
              isActive: true,
              deletedAt: null,
              roleAssignments: { some: { role: { name: 'SUPER_ADMIN' } } },
            },
          });
          if (otherActiveSuperAdmins === 0) {
            throw new ConflictException(
              'Cannot deactivate the last active SUPER_ADMIN account.',
            );
          }
        }
      }

      const user = await tx.adminUser.update({
        where: { id: existing.id },
        data: {
          ...(input.fullName !== undefined
            ? { fullName: input.fullName.trim() }
            : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.unlockAccount
            ? { failedLoginAttempts: 0, lockedUntil: null }
            : {}),
        },
        include: USER_WITH_ROLES_INCLUDE,
      });

      if (input.isActive === false) {
        await tx.authSession.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: now },
        });
      }

      return user;
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action:
        input.isActive === false ? 'ADMIN_USER_DEACTIVATED' : 'ADMIN_USER_UPDATED',
      resourceType: 'ADMIN_USER',
      resourceId: updated.id,
      metadata: {
        targetEmail: updated.email,
        changes: {
          ...(input.fullName !== undefined
            ? { fullName: updated.fullName }
            : {}),
          ...(input.isActive !== undefined
            ? { isActive: updated.isActive }
            : {}),
          ...(input.unlockAccount ? { unlocked: true } : {}),
        },
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapAdminUser(updated);
  }

  async updateUserRoles(
    userId: string,
    input: UpdateUserRolesInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AdminUserSummaryView> {
    const existing = await this.findActiveUserOrThrow(userId);
    const roles = await this.resolveRolesByNames(input.roleNames);

    const previousRoles = existing.roleAssignments
      .map((assignment) => assignment.role.name)
      .sort();
    const nextRoles = roles.map((role) => role.name).sort();
    assertRoleAssignmentAllowed({
      actor,
      roles,
      previousRoles,
      requireRolesManageForNonBasic: false,
    });

    if (
      userId === actor.id &&
      previousRoles.includes('SUPER_ADMIN') &&
      !nextRoles.includes('SUPER_ADMIN')
    ) {
      throw new BadRequestException(
        'You cannot remove your own SUPER_ADMIN role.',
      );
    }

    const actorIsSuperAdmin = actor.roles.includes('SUPER_ADMIN');
    const updated = await this.prisma.$transaction(async (tx) => {
      if (!nextRoles.includes('SUPER_ADMIN')) {
        if (typeof tx.$executeRaw === 'function') {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bsf_super_admin_guard'))`;
        }
        const fresh =
          typeof tx.adminUser.findFirst === 'function'
            ? await tx.adminUser.findFirst({
                where: { id: existing.id, deletedAt: null },
                include: USER_WITH_ROLES_INCLUDE,
              })
            : existing;
        const freshIsSuperAdmin = Boolean(
          fresh?.roleAssignments.some((a) => a.role.name === 'SUPER_ADMIN'),
        );
        if (!actorIsSuperAdmin && freshIsSuperAdmin) {
          throw new ForbiddenException(
            'Only SUPER_ADMIN can assign or revoke the SUPER_ADMIN role.',
          );
        }
        if (fresh && freshIsSuperAdmin && fresh.isActive) {
          const otherActiveSuperAdmins = await tx.adminUser.count({
            where: {
              id: { not: existing.id },
              isActive: true,
              deletedAt: null,
              roleAssignments: { some: { role: { name: 'SUPER_ADMIN' } } },
            },
          });
          if (otherActiveSuperAdmins === 0) {
            throw new ConflictException(
              'Cannot remove SUPER_ADMIN role from the last active SUPER_ADMIN account.',
            );
          }
        }
      }

      await tx.userRoleAssignment.deleteMany({
        where: { userId: existing.id },
      });

      await tx.userRoleAssignment.createMany({
        data: roles.map((role) => ({
          userId: existing.id,
          roleId: role.id,
          assignedById: actor.id,
        })),
      });

      return tx.adminUser.findUniqueOrThrow({
        where: { id: existing.id },
        include: USER_WITH_ROLES_INCLUDE,
      });
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMIN_USER_ROLES_UPDATED',
      resourceType: 'ADMIN_USER',
      resourceId: updated.id,
      metadata: {
        targetEmail: updated.email,
        previousRoles,
        newRoles: nextRoles,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapAdminUser(updated);
  }

  async deactivateUser(
    userId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deactivated: true; id: string }> {
    if (userId === actor.id) {
      throw new BadRequestException(
        'Administrators cannot deactivate their own account.',
      );
    }

    const existing = await this.findActiveUserOrThrow(userId);
    const actorIsSuperAdmin = actor.roles.includes('SUPER_ADMIN');
    if (
      !actorIsSuperAdmin &&
      existing.roleAssignments.some((a) => a.role.name === 'SUPER_ADMIN')
    ) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN can deactivate a SUPER_ADMIN account.',
      );
    }
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      if (typeof tx.$executeRaw === 'function') {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bsf_super_admin_guard'))`;
      }
      const fresh =
        typeof tx.adminUser.findFirst === 'function'
          ? await tx.adminUser.findFirst({
              where: { id: existing.id, deletedAt: null },
              include: USER_WITH_ROLES_INCLUDE,
            })
          : existing;
      const freshIsSuperAdmin = Boolean(
        fresh?.roleAssignments.some((a) => a.role.name === 'SUPER_ADMIN'),
      );
      if (!actorIsSuperAdmin && freshIsSuperAdmin) {
        throw new ForbiddenException(
          'Only SUPER_ADMIN can deactivate a SUPER_ADMIN account.',
        );
      }
      if (fresh && freshIsSuperAdmin && fresh.isActive) {
        const otherActiveSuperAdmins = await tx.adminUser.count({
          where: {
            id: { not: existing.id },
            isActive: true,
            deletedAt: null,
            roleAssignments: { some: { role: { name: 'SUPER_ADMIN' } } },
          },
        });
        if (otherActiveSuperAdmins === 0) {
          throw new ConflictException(
            'Cannot deactivate the last active SUPER_ADMIN account.',
          );
        }
      }

      await tx.adminUser.update({
        where: { id: existing.id },
        data: {
          isActive: false,
          deletedAt: now,
        },
      });
      await tx.authSession.updateMany({
        where: { userId: existing.id, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ADMIN_USER_DEACTIVATED',
      resourceType: 'ADMIN_USER',
      resourceId: existing.id,
      metadata: {
        targetEmail: existing.email,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { deactivated: true, id: existing.id };
  }

  async listRoles(): Promise<RoleWithPermissionsView[]> {
    const roles = await this.prisma.role.findMany({
      orderBy: { name: 'asc' },
      include: {
        rolePermissions: {
          include: {
            permission: true,
          },
        },
      },
    });

    return roles.map((role) => ({
      id: role.id,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      permissions: role.rolePermissions
        .map((rp) => ({
          id: rp.permission.id,
          code: rp.permission.code,
          module: rp.permission.module,
          description: rp.permission.description,
        }))
        .sort((a, b) => a.code.localeCompare(b.code)),
    }));
  }

  private async findActiveUserOrThrow(
    userId: string,
  ): Promise<AdminUserWithRoles> {
    const user = await this.prisma.adminUser.findFirst({
      where: {
        id: userId,
        deletedAt: null,
      },
      include: USER_WITH_ROLES_INCLUDE,
    });

    if (!user) {
      throw new NotFoundException('Administrator account not found.');
    }

    return user;
  }

  private async resolveRolesByNames(
    roleNames: string[],
  ): Promise<RoleWithOptionalPermissions[]> {
    const normalized = normalizeUniqueRoleNames(roleNames);
    const roles = await this.prisma.role.findMany({
      where: {
        name: { in: normalized },
      },
      include: {
        rolePermissions: {
          include: {
            permission: {
              select: { code: true },
            },
          },
        },
      },
    });

    const foundNames = new Set(roles.map((role) => role.name));
    const missing = normalized.filter((name) => !foundNames.has(name));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Unknown role name(s): ${missing.join(', ')}`,
      );
    }

    return roles;
  }
}
