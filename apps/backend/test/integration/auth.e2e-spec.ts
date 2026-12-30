import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { getBackendEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

function extractCookieValue(setCookies: string[], name: string): string {
  const prefix = `${name}=`;
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0] ?? '';
    if (firstPart.startsWith(prefix)) {
      return decodeURIComponent(firstPart.slice(prefix.length));
    }
  }
  return '';
}

describe('Auth Login, Me, Refresh, Reset & Logout Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const adminEmail = 'e2e-superadmin@bsf.local';
  const adminPassword = 'E2ESuperPass@123';
  const tempEmail = 'e2e-reset-temp@bsf.local';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    prisma = moduleFixture.get(PrismaService);
    await app.init();

    await prisma.adminUser.deleteMany({
      where: { email: { in: [adminEmail, tempEmail] } },
    });

    const [superAdminHash, tempHash, superAdminRole, adminRole] =
      await Promise.all([
        argon2.hash(adminPassword, { type: argon2.argon2id }),
        argon2.hash('InitialTempPass@123', { type: argon2.argon2id }),
        prisma.role.findUniqueOrThrow({ where: { name: 'SUPER_ADMIN' } }),
        prisma.role.findUnique({ where: { name: 'ADMIN' } }),
      ]);

    const superAdminUser = await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'E2E Ephemeral Super Admin',
        passwordHash: superAdminHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: superAdminUser.id, roleId: superAdminRole.id },
    });

    const tempUser = await prisma.adminUser.create({
      data: {
        email: tempEmail,
        fullName: 'E2E Temp Reset User',
        passwordHash: tempHash,
        isActive: true,
      },
    });
    if (adminRole) {
      await prisma.userRoleAssignment.create({
        data: { userId: tempUser.id, roleId: adminRole.id },
      });
    }
  });

  afterAll(async () => {
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-auth-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-auth-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [adminEmail, tempEmail] } },
    });
    await fetch('http://localhost:8025/api/v1/messages', {
      method: 'DELETE',
    }).catch(() => undefined);
    await app.close();
  });

  it('rejects unauthenticated GET /api/v1/auth/me with 401', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .expect(401);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects invalid email payload with 422 VALIDATION_ERROR', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-auth-e2e')
      .send({ email: 'not-an-email', password: '' })
      .expect(422);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects wrong password with 401 UNAUTHORIZED', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-auth-e2e')
      .send({ email: adminEmail, password: 'WrongPassword999!' })
      .expect(401);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('logs in seeded Super Admin, enforces CSRF/Origin checks, rotates session on /refresh, logs out, and invalidates /me', async () => {
    const env = getBackendEnv();
    const trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-auth-e2e')
      .set('Origin', trustedOrigin)
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);

    expect(loginRes.body.success).toBe(true);
    expect(loginRes.body.data.user.roles).toContain('SUPER_ADMIN');
    expect(loginRes.body.data.user.permissions).toHaveLength(34);

    const initialCookies = loginRes.headers['set-cookie'] as unknown as string[];
    expect(initialCookies.some((c) => c.startsWith('bsf_session='))).toBe(true);
    const initialCsrf = extractCookieValue(initialCookies, 'bsf_csrf');
    expect(initialCsrf.length).toBeGreaterThan(0);

    // /refresh rejects missing or mismatched CSRF token (HIGH-S5)
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('User-Agent', 'supertest-auth-e2e')
      .set('Origin', trustedOrigin)
      .set('Cookie', initialCookies)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('User-Agent', 'supertest-auth-e2e')
      .set('Origin', trustedOrigin)
      .set('Cookie', initialCookies)
      .set('X-CSRF-Token', 'wrong-csrf-token')
      .expect(403);

    const refreshRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('User-Agent', 'supertest-auth-e2e')
      .set('Origin', trustedOrigin)
      .set('Cookie', initialCookies)
      .set('X-CSRF-Token', initialCsrf)
      .expect(200);

    const refreshedCookies = refreshRes.headers['set-cookie'] as unknown as string[];
    expect(refreshedCookies).toBeDefined();
    const refreshedCsrf = extractCookieValue(refreshedCookies, 'bsf_csrf');
    expect(refreshedCsrf.length).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', initialCookies)
      .expect(401);

    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', refreshedCookies)
      .expect(200);
    expect(meRes.body.data.email).toBe(adminEmail);

    // /logout rejects cross-origin & null Origin (403) while allowing same-origin logout
    // even if bsf_csrf drifted/missing on a shared clinic PC (POST-H7)
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('User-Agent', 'supertest-auth-e2e')
      .set('Origin', 'https://evil.example')
      .set('Cookie', refreshedCookies)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('User-Agent', 'supertest-auth-e2e')
      .set('Origin', 'null')
      .set('Cookie', refreshedCookies)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('User-Agent', 'supertest-auth-e2e')
      .set('Origin', trustedOrigin)
      .set('Cookie', refreshedCookies)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', refreshedCookies)
      .expect(401);
  });

  it('completes forgot-password -> Mailpit token -> reset-password -> revokes old sessions -> login with new password', async () => {
    const preResetLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-auth-e2e')
      .send({ email: tempEmail, password: 'InitialTempPass@123' })
      .expect(200);
    const oldSessionCookies = preResetLogin.headers['set-cookie'] as unknown as string[];

    const forgotRes = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .set('User-Agent', 'supertest-auth-e2e')
      .send({ email: tempEmail })
      .expect(200);
    expect(forgotRes.body.success).toBe(true);

    const listRes = await fetch('http://localhost:8025/api/v1/messages');
    const listJson = (await listRes.json()) as {
      messages?: Array<{ ID: string; Subject: string }>;
    };
    const latestMsg = listJson.messages?.[0];
    expect(latestMsg?.Subject).toContain('Password Reset Request');

    const msgRes = await fetch(
      `http://localhost:8025/api/v1/message/${latestMsg!.ID}`,
    );
    const msgJson = (await msgRes.json()) as { Text: string };
    const tokenMatch = msgJson.Text.match(/token=([a-f0-9]{64})/);
    expect(tokenMatch?.[1]).toBeDefined();
    const rawResetToken = tokenMatch![1];

    const resetRes = await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .set('User-Agent', 'supertest-auth-e2e')
      .send({ token: rawResetToken, newPassword: 'RotatedTempPass@456' })
      .expect(200);
    expect(resetRes.body.data.reset).toBe(true);

    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .set('User-Agent', 'supertest-auth-e2e')
      .send({ token: rawResetToken, newPassword: 'AnotherPassword@789' })
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', oldSessionCookies)
      .expect(401);

    const postResetLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-auth-e2e')
      .send({ email: tempEmail, password: 'RotatedTempPass@456' })
      .expect(200);
    expect(postResetLogin.body.data.user.email).toBe(tempEmail);
  });
});

describe('Auth Refresh Replay & Lockout Reset Integration (e2e)', () => {
  let replayApp: INestApplication<App>;
  let prisma: PrismaService;
  const replayEmail = 'e2e-replay-reset@bsf.local';
  const replayPassword = 'ReplayValidPass@123';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    replayApp = moduleRef.createNestApplication();
    await replayApp.init();
    prisma = moduleRef.get(PrismaService);

    await prisma.adminUser.deleteMany({ where: { email: replayEmail } });
    const hash = await argon2.hash(replayPassword, { type: argon2.argon2id });
    const adminRole = await prisma.role.findUniqueOrThrow({
      where: { name: 'ADMIN' },
    });
    const user = await prisma.adminUser.create({
      data: {
        email: replayEmail,
        fullName: 'E2E Replay Reset User',
        passwordHash: hash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: user.id, roleId: adminRole.id },
    });
  });

  afterAll(async () => {
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-replay-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-replay-e2e' },
    });
    await prisma.adminUser.deleteMany({ where: { email: replayEmail } });
    await replayApp.close();
  });

  it('prevents concurrent refresh token replay (HIGH-S6)', async () => {
    const env = getBackendEnv();
    const trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    // Cross-origin login attempts MUST be rejected (HIGH-S5) — kept in replayApp to avoid exhausting app's 5 req/min throttle bucket
    await request(replayApp.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-replay-e2e')
      .set('Origin', 'https://evil.example')
      .send({ email: replayEmail, password: replayPassword })
      .expect(403);

    const loginRes = await request(replayApp.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-replay-e2e')
      .set('Origin', trustedOrigin)
      .send({ email: replayEmail, password: replayPassword })
      .expect(200);
    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    const csrf = extractCookieValue(cookies, 'bsf_csrf');

    const [resA, resB] = await Promise.all([
      request(replayApp.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('User-Agent', 'supertest-replay-e2e')
        .set('Origin', trustedOrigin)
        .set('Cookie', cookies)
        .set('X-CSRF-Token', csrf),
      request(replayApp.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('User-Agent', 'supertest-replay-e2e')
        .set('Origin', trustedOrigin)
        .set('Cookie', cookies)
        .set('X-CSRF-Token', csrf),
    ]);

    expect([resA.status, resB.status].sort((a, b) => a - b)).toEqual([200, 401]);
  });

  it('resets failedLoginAttempts to 1 and clears expired lockedUntil on next wrong password (HIGH-S7)', async () => {
    const expiredLock = new Date(Date.now() - 60_000);
    await prisma.adminUser.updateMany({
      where: { email: replayEmail, deletedAt: null },
      data: { failedLoginAttempts: 5, lockedUntil: expiredLock },
    });

    await request(replayApp.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-replay-e2e')
      .send({ email: replayEmail, password: 'StillWrongPassword@999' })
      .expect(401);

    const updated = await prisma.adminUser.findFirstOrThrow({
      where: { email: replayEmail, deletedAt: null },
      select: { failedLoginAttempts: true, lockedUntil: true },
    });
    expect(updated.failedLoginAttempts).toBe(1);
    expect(updated.lockedUntil).toBeNull();
  });
});

describe('Auth Login Lockout & Rate Limiting Integration (e2e)', () => {
  let lockoutApp: INestApplication<App>;
  let verifyApp: INestApplication<App>;
  let prisma: PrismaService;
  const lockoutEmail = 'e2e-lockout-user@bsf.local';

  beforeAll(async () => {
    const moduleA = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    lockoutApp = moduleA.createNestApplication();
    await lockoutApp.init();

    const moduleB = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    verifyApp = moduleB.createNestApplication();
    await verifyApp.init();

    prisma = moduleA.get(PrismaService);
    await prisma.adminUser.deleteMany({ where: { email: lockoutEmail } });

    const hash = await argon2.hash('LockoutValidPass@123', {
      type: argon2.argon2id,
    });
    const adminRole = await prisma.role.findUniqueOrThrow({
      where: { name: 'ADMIN' },
    });
    const user = await prisma.adminUser.create({
      data: {
        email: lockoutEmail,
        fullName: 'E2E Lockout Test User',
        passwordHash: hash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: user.id, roleId: adminRole.id },
    });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-lockout-e2e' },
    });
    await prisma.adminUser.deleteMany({ where: { email: lockoutEmail } });
    await verifyApp.close();
    await lockoutApp.close();
  });

  it('locks account after 5 invalid login attempts (423 Locked) and rate-limits 6th attempt (429)', async () => {
    for (let i = 0; i < 5; i++) {
      await request(lockoutApp.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'supertest-lockout-e2e')
        .send({ email: lockoutEmail, password: 'WrongPassword@999' })
        .expect(401);
    }

    // 6th request within 1 minute hits @Throttle limit (5 req/min)
    await request(lockoutApp.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-lockout-e2e')
      .send({ email: lockoutEmail, password: 'LockoutValidPass@123' })
      .expect(429);

    // Fresh app instance without rate-limit bucket confirms DB account lockout (423)
    const lockedRes = await request(verifyApp.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-lockout-e2e')
      .send({ email: lockoutEmail, password: 'LockoutValidPass@123' })
      .expect(423);
    expect(lockedRes.body.success).toBe(false);
  });
});
