import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(csrfCookie.split(';')[0].split('=').slice(1).join('='));
}

describe('Rehabilitation Services API Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const testSlug = 'e2e-clinical-rehab-service';
  const cmEmail = 'e2e-services-cm@bsf.local';
  const emEmail = 'e2e-services-em@bsf.local';
  const adminEmail = 'e2e-services-admin@bsf.local';
  const testPassword = 'ServicesE2EPassword@123';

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

    await prisma.service.deleteMany({ where: { slug: testSlug } });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [cmEmail, emEmail, adminEmail] } },
    });

    const [passwordHash, cmRole, emRole, adminRole] = await Promise.all([
      argon2.hash(testPassword, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ENQUIRY_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
    ]);

    for (const [email, fullName, roleId] of [
      [cmEmail, 'E2E Services Content Manager', cmRole.id],
      [emEmail, 'E2E Services Enquiry Manager', emRole.id],
      [adminEmail, 'E2E Services Admin', adminRole.id],
    ] as const) {
      const user = await prisma.adminUser.create({
        data: { email, fullName, passwordHash, isActive: true },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId },
      });
    }
  });

  afterAll(async () => {
    await prisma.service.deleteMany({ where: { slug: testSlug } });
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-services-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-services-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [cmEmail, emEmail, adminEmail] } },
    });
    await app.close();
  });

  it('enforces clinical review gate on publish, exposes published services publicly, and enforces RBAC', async () => {
    // 1. ENQUIRY_MANAGER -> 403 on admin services
    const emLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-services-e2e')
      .send({ email: emEmail, password: testPassword })
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/admin/services')
      .set('Cookie', emLogin.headers['set-cookie'] as unknown as string[])
      .expect(403);

    // 2. CONTENT_MANAGER creates clinical draft service with clinicalReviewed: false
    const cmLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-services-e2e')
      .send({ email: cmEmail, password: testPassword })
      .expect(200);
    const cmCookies = cmLogin.headers['set-cookie'] as unknown as string[];
    const cmCsrf = extractCsrfValue(cmCookies);

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/admin/services')
      .set('User-Agent', 'supertest-services-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({
        slug: testSlug,
        title: 'Supervised Clinical Support E2E',
        shortSummary: 'Supervised clinical assessment and recovery monitoring.',
        description:
          'Detailed description of supervised clinical rehabilitation support services.',
        category: 'Clinical',
        isClinical: true,
        clinicalReviewed: false,
        displayOrder: 1,
      })
      .expect(201);

    const createdId = createRes.body.data.id as string;
    expect(createRes.body.data.status).toBe('DRAFT');

    // Draft service must NOT appear on public endpoints
    await request(app.getHttpServer())
      .get(`/api/v1/services/${testSlug}`)
      .expect(404);

    // 3. Attempt publish before clinical review -> 400 BadRequest
    await request(app.getHttpServer())
      .post(`/api/v1/admin/services/${createdId}/publish`)
      .set('User-Agent', 'supertest-services-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(400);

    // 4. Mark clinicalReviewed: true -> publish succeeds -> visible on public routes
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/services/${createdId}`)
      .set('User-Agent', 'supertest-services-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({ clinicalReviewed: true })
      .expect(200);

    const pubRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/services/${createdId}/publish`)
      .set('User-Agent', 'supertest-services-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(200);
    expect(pubRes.body.data.status).toBe('PUBLISHED');

    const publicList = await request(app.getHttpServer())
      .get('/api/v1/services?category=Clinical')
      .expect(200);
    expect(
      publicList.body.data.some((item: { slug: string }) => item.slug === testSlug),
    ).toBe(true);

    const publicDetail = await request(app.getHttpServer())
      .get(`/api/v1/services/${testSlug}`)
      .expect(200);
    expect(publicDetail.body.data.id).toBe(createdId);

    // 5. Unpublish hides from public route again
    await request(app.getHttpServer())
      .post(`/api/v1/admin/services/${createdId}/unpublish`)
      .set('User-Agent', 'supertest-services-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/services/${testSlug}`)
      .expect(404);

    // 6. CONTENT_MANAGER lacks content:delete -> 403; ADMIN soft-deletes cleanly
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/services/${createdId}`)
      .set('User-Agent', 'supertest-services-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(403);

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-services-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const adminCookies = adminLogin.headers['set-cookie'] as unknown as string[];
    const adminCsrf = extractCsrfValue(adminCookies);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/services/${createdId}`)
      .set('User-Agent', 'supertest-services-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .expect(200);
  }, 20_000);
});
