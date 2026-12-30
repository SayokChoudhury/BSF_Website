import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { getBackendEnv } from '../../config/env.schema.js';
import { MailerService } from '../../infrastructure/mailer/mailer.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import {
  ACCOUNT_LOCK_DURATION_MS,
  type AuthenticatedUserView,
  type ForgotPasswordInput,
  type LoginInput,
  MAX_FAILED_LOGIN_ATTEMPTS,
  PASSWORD_RESET_TTL_MS,
  type ResetPasswordInput,
  type ResolvedSessionContext,
  SESSION_TTL_MS,
} from './auth.schemas.js';

export interface RequestClientInfo {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface LoginResult {
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
  user: AuthenticatedUserView;
}

let cachedDummyPasswordHashPromise: Promise<string> | null = null;

function getDummyPasswordHash(): Promise<string> {
  if (!cachedDummyPasswordHashPromise) {
    cachedDummyPasswordHashPromise = argon2.hash(
      'bsf-dummy-timing-equalizer-password',
    );
  }
  return cachedDummyPasswordHashPromise;
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function extractRolesAndPermissions(
  roleAssignments: Array<{
    role: {
      name: string;
      rolePermissions: Array<{ permission: { code: string } }>;
    };
  }>,
): { roles: string[]; permissions: string[] } {
  const roles = roleAssignments.map((assignment) => assignment.role.name);
  const permissionSet = new Set<string>();
  for (const assignment of roleAssignments) {
    for (const rp of assignment.role.rolePermissions) {
      permissionSet.add(rp.permission.code);
    }
  }
  return {
    roles: roles.sort(),
    permissions: Array.from(permissionSet).sort(),
  };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly mailer: MailerService,
  ) {}

  async login(
    input: LoginInput,
    clientInfo: RequestClientInfo,
  ): Promise<LoginResult> {
    const email = input.email.trim().toLowerCase();

    const user = await this.prisma.adminUser.findFirst({
      where: {
        email: { equals: email, mode: 'insensitive' },
        deletedAt: null,
      },
      include: {
        roleAssignments: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      await argon2
        .verify(await getDummyPasswordHash(), input.password)
        .catch(() => false);
      await this.auditLogs.record({
        actorEmail: email,
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'AUTH_SESSION',
        metadata: { reason: 'USER_NOT_FOUND' },
        ipAddress: clientInfo.ipAddress,
        userAgent: clientInfo.userAgent,
      });
      throw new UnauthorizedException('Invalid email or password.');
    }

    if (!user.isActive) {
      await this.auditLogs.record({
        actorId: user.id,
        actorEmail: user.email,
        action: 'AUTH_LOGIN_BLOCKED',
        resourceType: 'ADMIN_USER',
        resourceId: user.id,
        metadata: { reason: 'INACTIVE_ACCOUNT' },
        ipAddress: clientInfo.ipAddress,
        userAgent: clientInfo.userAgent,
      });
      throw new ForbiddenException(
        'Account is deactivated. Contact a Super Administrator.',
      );
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      await this.auditLogs.record({
        actorId: user.id,
        actorEmail: user.email,
        action: 'AUTH_LOGIN_LOCKED',
        resourceType: 'ADMIN_USER',
        resourceId: user.id,
        metadata: { lockedUntil: user.lockedUntil.toISOString() },
        ipAddress: clientInfo.ipAddress,
        userAgent: clientInfo.userAgent,
      });
      throw new HttpException(
        'Account temporarily locked due to repeated failed login attempts. Try again later.',
        HttpStatus.LOCKED,
      );
    }

    const passwordValid = await argon2.verify(user.passwordHash, input.password);
    if (!passwordValid) {
      const failureOutcome = await (typeof this.prisma.$transaction ===
      'function'
        ? this.prisma.$transaction(async (tx) => {
            const fresh =
              typeof tx.adminUser.findUnique === 'function'
                ? await tx.adminUser.findUnique({
                    where: { id: user.id },
                    select: { failedLoginAttempts: true, lockedUntil: true },
                  })
                : null;
            const currentLockedUntil = fresh?.lockedUntil ?? user.lockedUntil;
            const lockoutExpired = Boolean(
              currentLockedUntil && currentLockedUntil <= now,
            );
            const updatedUser = lockoutExpired
              ? await tx.adminUser.update({
                  where: { id: user.id },
                  data: { failedLoginAttempts: 1, lockedUntil: null },
                  select: { failedLoginAttempts: true },
                })
              : await tx.adminUser.update({
                  where: { id: user.id },
                  data: { failedLoginAttempts: { increment: 1 } },
                  select: { failedLoginAttempts: true },
                });
            const attempts = updatedUser.failedLoginAttempts;
            const lockNow = attempts >= MAX_FAILED_LOGIN_ATTEMPTS;
            if (lockNow) {
              await tx.adminUser.update({
                where: { id: user.id },
                data: {
                  lockedUntil: new Date(
                    now.getTime() + ACCOUNT_LOCK_DURATION_MS,
                  ),
                },
              });
            }
            return { nextAttempts: attempts, shouldLock: lockNow };
          })
        : (async () => {
            const lockoutExpired = Boolean(
              user.lockedUntil && user.lockedUntil <= now,
            );
            const nextAttempts = lockoutExpired
              ? 1
              : user.failedLoginAttempts + 1;
            const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
            await this.prisma.adminUser.update({
              where: { id: user.id },
              data: {
                failedLoginAttempts: nextAttempts,
                lockedUntil: shouldLock
                  ? new Date(now.getTime() + ACCOUNT_LOCK_DURATION_MS)
                  : null,
              },
            });
            return { nextAttempts, shouldLock };
          })());
      const { nextAttempts, shouldLock } = failureOutcome;

      await this.auditLogs.record({
        actorId: user.id,
        actorEmail: user.email,
        action: shouldLock ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
        resourceType: 'ADMIN_USER',
        resourceId: user.id,
        metadata: {
          failedLoginAttempts: nextAttempts,
          locked: shouldLock,
        },
        ipAddress: clientInfo.ipAddress,
        userAgent: clientInfo.userAgent,
      });

      throw new UnauthorizedException('Invalid email or password.');
    }

    const sessionToken = randomBytes(32).toString('hex');
    const csrfToken = randomBytes(32).toString('hex');
    const tokenHash = hashToken(sessionToken);
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

    await this.prisma.$transaction([
      this.prisma.adminUser.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: now,
        },
      }),
      this.prisma.authSession.create({
        data: {
          userId: user.id,
          tokenHash,
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
          expiresAt,
        },
      }),
    ]);

    const { roles, permissions } = extractRolesAndPermissions(
      user.roleAssignments,
    );

    await this.auditLogs.record({
      actorId: user.id,
      actorEmail: user.email,
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'AUTH_SESSION',
      resourceId: user.id,
      metadata: { roles },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      sessionToken,
      csrfToken,
      expiresAt,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        lastLoginAt: now.toISOString(),
        roles,
        permissions,
      },
    };
  }

  async resolveSession(rawToken: string): Promise<ResolvedSessionContext> {
    if (!rawToken) {
      throw new UnauthorizedException('Authentication required.');
    }

    const tokenHash = hashToken(rawToken);
    const now = new Date();

    const session = await this.prisma.authSession.findFirst({
      where: {
        tokenHash,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      include: {
        user: {
          include: {
            roleAssignments: {
              include: {
                role: {
                  include: {
                    rolePermissions: {
                      include: { permission: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!session || session.user.deletedAt !== null || !session.user.isActive) {
      throw new UnauthorizedException('Session is invalid or expired.');
    }

    const { roles, permissions } = extractRolesAndPermissions(
      session.user.roleAssignments,
    );

    return {
      sessionId: session.id,
      user: {
        id: session.user.id,
        email: session.user.email,
        fullName: session.user.fullName,
        lastLoginAt: session.user.lastLoginAt?.toISOString() ?? null,
        roles,
        permissions,
      },
    };
  }

  async refreshSession(
    rawToken: string | null,
    clientInfo: RequestClientInfo,
  ): Promise<LoginResult> {
    if (!rawToken) {
      throw new UnauthorizedException('Authentication required.');
    }

    const context = await this.resolveSession(rawToken);
    const now = new Date();
    const nextSessionToken = randomBytes(32).toString('hex');
    const nextCsrfToken = randomBytes(32).toString('hex');
    const nextTokenHash = hashToken(nextSessionToken);
    const nextExpiresAt = new Date(now.getTime() + SESSION_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.authSession.updateMany({
        where: {
          id: context.sessionId,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { revokedAt: now },
      });
      if (revoked.count !== 1) {
        // Possible concurrent replay of an already-rotated refresh token.
        throw new UnauthorizedException('Session has expired or been rotated.');
      }
      await tx.authSession.create({
        data: {
          userId: context.user.id,
          tokenHash: nextTokenHash,
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
          expiresAt: nextExpiresAt,
        },
      });
    });

    return {
      sessionToken: nextSessionToken,
      csrfToken: nextCsrfToken,
      expiresAt: nextExpiresAt,
      user: context.user,
    };
  }

  async forgotPassword(
    input: ForgotPasswordInput,
    clientInfo: RequestClientInfo,
  ): Promise<{ message: string }> {
    const genericMessage =
      'If an active administrator account matches that email, a password reset link has been sent.';
    const email = input.email.trim().toLowerCase();

    const user = await this.prisma.adminUser.findFirst({
      where: {
        email: { equals: email, mode: 'insensitive' },
        deletedAt: null,
        isActive: true,
      },
    });

    if (!user) {
      return { message: genericMessage };
    }

    const now = new Date();
    const rawResetToken = randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawResetToken);
    const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

    await this.prisma.$transaction([
      this.prisma.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      }),
      this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      }),
    ]);

    const appUrl = getBackendEnv().APP_URL.replace(/\/+$/, '');
    const resetUrl = `${appUrl}/admin/reset-password?token=${rawResetToken}`;

    try {
      await this.mailer.sendPasswordResetEmail(user.email, resetUrl);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Password reset email dispatch failed: ${msg}`);
    }

    await this.auditLogs.record({
      actorId: user.id,
      actorEmail: user.email,
      action: 'AUTH_PASSWORD_RESET_REQUESTED',
      resourceType: 'ADMIN_USER',
      resourceId: user.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { message: genericMessage };
  }

  async resetPassword(
    input: ResetPasswordInput,
    clientInfo: RequestClientInfo,
  ): Promise<{ reset: true; message: string }> {
    const tokenHash = hashToken(input.token.trim());
    const now = new Date();

    const resetRecord = await this.prisma.passwordResetToken.findFirst({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: now },
      },
      include: { user: true },
    });

    if (
      !resetRecord ||
      resetRecord.user.deletedAt !== null ||
      !resetRecord.user.isActive
    ) {
      throw new BadRequestException('Reset token is invalid or has expired.');
    }

    const nextPasswordHash = await argon2.hash(input.newPassword, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: resetRecord.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) {
        throw new BadRequestException(
          'Reset token is invalid or has already been used.',
        );
      }
      await tx.adminUser.update({
        where: { id: resetRecord.userId },
        data: {
          passwordHash: nextPasswordHash,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });
      await tx.passwordResetToken.updateMany({
        where: { userId: resetRecord.userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.authSession.updateMany({
        where: { userId: resetRecord.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    await this.auditLogs.record({
      actorId: resetRecord.user.id,
      actorEmail: resetRecord.user.email,
      action: 'AUTH_PASSWORD_RESET',
      resourceType: 'ADMIN_USER',
      resourceId: resetRecord.user.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      reset: true,
      message:
        'Password updated successfully. Please sign in with your new password.',
    };
  }

  async logout(
    rawToken: string | null,
    clientInfo: RequestClientInfo,
  ): Promise<{ loggedOut: true }> {
    if (!rawToken) {
      throw new UnauthorizedException('Authentication required.');
    }

    const context = await this.resolveSession(rawToken);
    await this.prisma.authSession.update({
      where: { id: context.sessionId },
      data: { revokedAt: new Date() },
    });

    await this.auditLogs.record({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'AUTH_LOGOUT',
      resourceType: 'AUTH_SESSION',
      resourceId: context.sessionId,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { loggedOut: true };
  }
}
