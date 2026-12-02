import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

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

  it('logs in seeded Super Admin, rotates session on /refresh, logs out, and invalidates /me', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-auth-e2e')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);

    expect(loginRes.body.success).toBe(true);
    expect(loginRes.body.data.user.roles).toContain('SUPER_ADMIN');
    expect(loginRes.body.data.user.permissions).toHaveLength(15);

    const initialCookies = loginRes.headers['set-cookie'] as string[];
    expect(initialCookies.some((c) => c.startsWith('bsf_session='))).toBe(true);

    const refreshRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('User-Agent', 'supertest-auth-e2e')
      .set('Cookie', initialCookies)
      .expect(200);

    const refreshedCookies = refreshRes.headers['set-cookie'] as string[];
    expect(refreshedCookies).toBeDefined();

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', initialCookies)
      .expect(401);

    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', refreshedCookies)
      .expect(200);
    expect(meRes.body.data.email).toBe(adminEmail);

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('User-Agent', 'supertest-auth-e2e')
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
    const oldSessionCookies = preResetLogin.headers['set-cookie'] as string[];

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
