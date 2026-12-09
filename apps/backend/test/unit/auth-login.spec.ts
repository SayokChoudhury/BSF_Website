import { ForbiddenException, HttpException, UnauthorizedException } from '@nestjs/common';
import argon2 from 'argon2';
import { AuthService } from '../../src/modules/auth/auth.service.js';

function buildMockUser(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'admin@bsf.local',
    fullName: 'Test Admin',
    passwordHash: '$argon2id$v=19$m=65536,t=3,p=1$fakehash',
    isActive: true,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    deletedAt: null,
    roleAssignments: [
      {
        role: {
          name: 'ADMIN',
          rolePermissions: [
            { permission: { code: 'enquiry:read' } },
            { permission: { code: 'content:write' } },
          ],
        },
      },
    ],
    ...overrides,
  };
}

describe('AuthService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs in valid active user, resets failures, creates session, and returns roles & permissions', async () => {
    vi.spyOn(argon2, 'verify').mockResolvedValue(true);

    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue(buildMockUser({ failedLoginAttempts: 2 })),
        update: vi.fn().mockResolvedValue({}),
      },
      authSession: {
        create: vi.fn().mockResolvedValue({ id: 'sess-1' }),
      },
      $transaction: vi.fn().mockResolvedValue([{}, {}]),
    };
    const auditLogs = { record: vi.fn().mockResolvedValue({}) };
    const mailer = { sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    const result = await service.login(
      { email: 'admin@bsf.local', password: 'CorrectPassword123!' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(result.sessionToken).toHaveLength(64);
    expect(result.csrfToken).toHaveLength(64);
    expect(result.user.roles).toEqual(['ADMIN']);
    expect(result.user.permissions).toEqual(['content:write', 'enquiry:read']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(auditLogs.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_LOGIN_SUCCESS' }),
    );
  });

  it('locks account for 15 minutes on 5th failed login attempt', async () => {
    vi.spyOn(argon2, 'verify').mockResolvedValue(false);

    const updateMock = vi.fn().mockResolvedValue({});
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue(buildMockUser({ failedLoginAttempts: 4 })),
        update: updateMock,
      },
    };
    const auditLogs = { record: vi.fn().mockResolvedValue({}) };
    const mailer = { sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    await expect(
      service.login(
        { email: 'admin@bsf.local', password: 'WrongPassword' },
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(updateMock).toHaveBeenCalledWith({
      where: { id: '11111111-1111-4111-8111-111111111111' },
      data: expect.objectContaining({
        failedLoginAttempts: 5,
        lockedUntil: expect.any(Date),
      }),
    });
    expect(auditLogs.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_ACCOUNT_LOCKED' }),
    );
  });

  it('rejects locked account with 423 Locked', async () => {
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue(
          buildMockUser({
            lockedUntil: new Date(Date.now() + 10 * 60 * 1000),
          }),
        ),
      },
    };
    const auditLogs = { record: vi.fn().mockResolvedValue({}) };
    const mailer = { sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    try {
      await service.login(
        { email: 'admin@bsf.local', password: 'any' },
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      );
      expect.unreachable('Expected 423 Locked');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(423);
    }
  });

  it('rejects deactivated account with 403 Forbidden', async () => {
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue(buildMockUser({ isActive: false })),
      },
    };
    const auditLogs = { record: vi.fn().mockResolvedValue({}) };
    const mailer = { sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    await expect(
      service.login(
        { email: 'admin@bsf.local', password: 'any' },
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('resolves active session and revokes it on logout', async () => {
    const sessionRow = {
      id: '22222222-2222-4222-8222-222222222222',
      user: buildMockUser(),
    };
    const updateSessionMock = vi.fn().mockResolvedValue({});
    const prisma = {
      authSession: {
        findFirst: vi.fn().mockResolvedValue(sessionRow),
        update: updateSessionMock,
      },
    };
    const auditLogs = { record: vi.fn().mockResolvedValue({}) };
    const mailer = { sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    const out = await service.logout('raw-session-token', {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });

    expect(out).toEqual({ loggedOut: true });
    expect(updateSessionMock).toHaveBeenCalledWith({
      where: { id: '22222222-2222-4222-8222-222222222222' },
      data: { revokedAt: expect.any(Date) },
    });
    expect(auditLogs.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_LOGOUT' }),
    );
  });

  it('throws 401 when session is missing or revoked', async () => {
    const prisma = {
      authSession: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const auditLogs = { record: vi.fn() };
    const mailer = { sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) };
    const service = new AuthService(prisma as never, auditLogs as never, mailer as never);

    await expect(service.resolveSession('unknown-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('hashes and verifies passwords cleanly using real Argon2id', async () => {
    const plain = 'BSFStrongPassword@2026';
    const hash = await argon2.hash(plain, { type: argon2.argon2id });
    expect(hash).toMatch(/^\$argon2id\$/);
    await expect(argon2.verify(hash, plain)).resolves.toBe(true);
    await expect(argon2.verify(hash, 'WrongPassword@2026')).resolves.toBe(false);
  });
});
