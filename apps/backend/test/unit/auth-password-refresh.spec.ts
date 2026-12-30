import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import argon2 from 'argon2';
import { AuthService } from '../../src/modules/auth/auth.service.js';

function setTestEnv() {
  process.env.APP_URL = 'http://localhost:4000';
}

describe('AuthService — Forgot Password, Reset Password & Refresh', () => {
  beforeEach(() => {
    setTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forgotPassword returns generic message without sending email when user does not exist', async () => {
    const prisma = {
      adminUser: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const auditLogs = { record: vi.fn() };
    const mailer = { sendPasswordResetEmail: vi.fn() };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    const res = await service.forgotPassword(
      { email: 'unknown@bsf.local' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(res.message).toContain('If an active administrator account matches');
    expect(mailer.sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(auditLogs.record).not.toHaveBeenCalled();
  });

  it('forgotPassword creates hashed token, invalidates old unused tokens, and sends reset email', async () => {
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'admin@bsf.local',
        }),
      },
      passwordResetToken: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockResolvedValue({ id: 'prt-1' }),
      },
      $transaction: vi.fn().mockResolvedValue([{}, {}]),
    };
    const auditLogs = { record: vi.fn().mockResolvedValue({}) };
    const mailer = { sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    const res = await service.forgotPassword(
      { email: 'admin@bsf.local' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(res.message).toContain('If an active administrator account matches');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mailer.sendPasswordResetEmail).toHaveBeenCalledWith(
      'admin@bsf.local',
      expect.stringMatching(
        /^http:\/\/localhost:4000\/admin\/reset-password\?token=[a-f0-9]{64}$/,
      ),
    );
    expect(auditLogs.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_PASSWORD_RESET_REQUESTED' }),
    );
  });

  it('resetPassword rejects invalid or expired token with 400 BadRequestException', async () => {
    const prisma = {
      passwordResetToken: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const auditLogs = { record: vi.fn() };
    const mailer = { sendPasswordResetEmail: vi.fn() };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    await expect(
      service.resetPassword(
        { token: 'a'.repeat(64), newPassword: 'NewStrongPassword@123' },
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('resetPassword updates Argon2id hash, marks token used, and revokes all active sessions', async () => {
    vi.spyOn(argon2, 'hash').mockResolvedValue('$argon2id$newhash');

    const prisma = {
      passwordResetToken: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'prt-1',
          userId: '11111111-1111-4111-8111-111111111111',
          user: {
            id: '11111111-1111-4111-8111-111111111111',
            email: 'admin@bsf.local',
            isActive: true,
            deletedAt: null,
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      adminUser: { update: vi.fn().mockResolvedValue({}) },
      authSession: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    };
    const auditLogs = { record: vi.fn().mockResolvedValue({}) };
    const mailer = { sendPasswordResetEmail: vi.fn() };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    const res = await service.resetPassword(
      { token: 'b'.repeat(64), newPassword: 'NewStrongPassword@123' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(res.reset).toBe(true);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.authSession.updateMany).toHaveBeenCalledWith({
      where: {
        userId: '11111111-1111-4111-8111-111111111111',
        revokedAt: null,
      },
      data: { revokedAt: expect.any(Date) },
    });
    expect(auditLogs.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_PASSWORD_RESET' }),
    );
  });

  it('resetPassword rejects concurrent replay when token was already consumed (HIGH-S6)', async () => {
    vi.spyOn(argon2, 'hash').mockResolvedValue('$argon2id$newhash');
    const adminUpdate = vi.fn();
    const prisma = {
      passwordResetToken: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'prt-1',
          userId: '11111111-1111-4111-8111-111111111111',
          user: {
            id: '11111111-1111-4111-8111-111111111111',
            email: 'admin@bsf.local',
            isActive: true,
            deletedAt: null,
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      adminUser: { update: adminUpdate },
      authSession: { updateMany: vi.fn() },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    };
    const service = new AuthService(prisma as never, { record: vi.fn() } as never, {} as never);
    await expect(
      service.resetPassword(
        { token: 'b'.repeat(64), newPassword: 'NewStrongPassword@123' },
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(adminUpdate).not.toHaveBeenCalled();
  });

  it('refreshSession rotates session token and revokes old session', async () => {
    const prisma = {
      authSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'old-sess-1',
          user: {
            id: '11111111-1111-4111-8111-111111111111',
            email: 'admin@bsf.local',
            fullName: 'Admin',
            lastLoginAt: new Date(),
            isActive: true,
            deletedAt: null,
            roleAssignments: [],
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    };
    const auditLogs = { record: vi.fn() };
    const mailer = { sendPasswordResetEmail: vi.fn() };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    const result = await service.refreshSession('old-raw-token', {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });

    expect(result.sessionToken).toHaveLength(64);
    expect(result.csrfToken).toHaveLength(64);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('refreshSession rejects concurrent replay when session was already rotated (HIGH-S6)', async () => {
    const createMock = vi.fn();
    const prisma = {
      authSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'old-sess-1',
          user: {
            id: '11111111-1111-4111-8111-111111111111',
            email: 'admin@bsf.local',
            fullName: 'Admin',
            lastLoginAt: new Date(),
            isActive: true,
            deletedAt: null,
            roleAssignments: [],
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: createMock,
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    };
    const service = new AuthService(prisma as never, { record: vi.fn() } as never, {} as never);
    await expect(
      service.refreshSession('old-raw-token', {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('refreshSession throws 401 when missing cookie', async () => {
    const service = new AuthService({} as never, {} as never, {} as never);
    await expect(
      service.refreshSession(null, { ipAddress: null, userAgent: null }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

