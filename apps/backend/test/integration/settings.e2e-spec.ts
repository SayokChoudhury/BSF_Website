import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(csrfCookie.split(';')[0].split('=').slice(1).join('='));
}

describe('Website Settings API Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';
  let originalContactInfo: unknown = null;
  let originalUpdatedById: string | null = null;

  const contentMgrEmail = 'e2e-settings-cm@bsf.local';
  const adminEmail = 'e2e-settings-admin@bsf.local';
  const testPassword = 'SettingsE2EPassword@123';

  beforeAll(async () => {
    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    prisma = moduleFixture.get(PrismaService);
    await app.init();

    const existingContact = await prisma.websiteSetting.findUnique({
      where: { key: 'contact_info' },
    });
    if (existingContact) {
      originalContactInfo = existingContact.valueJson;
      originalUpdatedById = existingContact.updatedById;
    }

    await prisma.adminUser.deleteMany({
      where: { email: { in: [contentMgrEmail, adminEmail] } },
    });

    const [passwordHash, cmRole, adminRole] = await Promise.all([
      argon2.hash(testPassword, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
    ]);

    const cmUser = await prisma.adminUser.create({
      data: {
        email: contentMgrEmail,
        fullName: 'E2E Settings Content Manager',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: cmUser.id, roleId: cmRole.id },
    });

    const adminUser = await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'E2E Settings Admin',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: adminUser.id, roleId: adminRole.id },
    });
  });

  afterAll(async () => {
    if (originalContactInfo !== null) {
      await prisma.websiteSetting.update({
        where: { key: 'contact_info' },
        data: {
          valueJson: originalContactInfo as Prisma.InputJsonValue,
          updatedById: originalUpdatedById,
        },
      });
    }
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-settings-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-settings-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [contentMgrEmail, adminEmail] } },
    });
    await app.close();
  });

  it('serves seeded public settings without auth and blocks unauthorized admin access', async () => {
    const publicRes = await request(app.getHttpServer())
      .get('/api/v1/settings/public')
      .expect(200);

    expect(publicRes.body.success).toBe(true);
    expect(publicRes.body.data.site_identity.name).toBe(
      'Bolpur Shanti Foundation',
    );
    expect(publicRes.body.data.donation_info.bankDetailsAuthorized).toBe(false);
    expect(publicRes.body.data.donation_info.bankDetails).toBeNull();

    await request(app.getHttpServer())
      .get('/api/v1/admin/settings')
      .expect(401);

    const cmLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-settings-e2e')
      .send({ email: contentMgrEmail, password: testPassword })
      .expect(200);
    const cmCookies = cmLogin.headers['set-cookie'] as unknown as string[];

    await request(app.getHttpServer())
      .get('/api/v1/admin/settings')
      .set('Cookie', cmCookies)
      .expect(403);
  });

  it('allows ADMIN to list settings, validates per-key Zod rules, persists contact_info updates, and records audit log', async () => {
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-settings-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const adminCookies = adminLogin.headers['set-cookie'] as unknown as string[];
    const adminCsrf = extractCsrfValue(adminCookies);
    const adminId = adminLogin.body.data.user.id as string;

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/admin/settings')
      .set('Cookie', adminCookies)
      .expect(200);
    expect(listRes.body.data.length).toBeGreaterThanOrEqual(6);

    // Invalid payload on donation_info -> 422
    await request(app.getHttpServer())
      .patch('/api/v1/admin/settings/donation_info')
      .set('User-Agent', 'supertest-settings-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        bankDetailsAuthorized: false,
        bankDetails: {
          accountName: 'Unauthorized',
          accountNumber: '123456',
          ifscCode: 'SBIN0001',
          bankName: 'SBI',
        },
      })
      .expect(422);

    // Valid partial update to contact_info -> 200 & reflects on /settings/public
    const updatedHours = 'Mon–Sat, 9:30 AM – 5:30 PM (E2E Verified)';
    const patchRes = await request(app.getHttpServer())
      .patch('/api/v1/admin/settings/contact_info')
      .set('User-Agent', 'supertest-settings-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ officeHours: updatedHours })
      .expect(200);

    expect(patchRes.body.data.key).toBe('contact_info');
    expect(patchRes.body.data.valueJson.officeHours).toBe(updatedHours);

    const publicAfterRes = await request(app.getHttpServer())
      .get('/api/v1/settings/public')
      .expect(200);
    expect(publicAfterRes.body.data.contact_info.officeHours).toBe(
      updatedHours,
    );

    const auditEntry = await prisma.auditLog.findFirst({
      where: {
        actorId: adminId,
        action: 'WEBSITE_SETTING_UPDATED',
        resourceType: 'WEBSITE_SETTING',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(auditEntry).not.toBeNull();
  });
});
