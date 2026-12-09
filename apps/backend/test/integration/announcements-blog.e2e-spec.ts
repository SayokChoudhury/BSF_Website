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

describe('Announcements & Blog Awareness APIs Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const pinnedSlug = 'e2e-pinned-notice';
  const regularSlug = 'e2e-regular-notice';
  const medicalSlug = 'e2e-medical-awareness-guide';

  const emEmail = 'e2e-ab-em@bsf.local';
  const cmEmail = 'e2e-ab-cm@bsf.local';
  const adminEmail = 'e2e-ab-admin@bsf.local';
  const testPassword = 'AnnounceBlogE2E@123';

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

    await prisma.announcement.deleteMany({
      where: { slug: { in: [pinnedSlug, regularSlug] } },
    });
    await prisma.blogArticle.deleteMany({
      where: { slug: medicalSlug },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [emEmail, cmEmail, adminEmail] } },
    });

    const [passwordHash, emRole, cmRole, adminRole] = await Promise.all([
      argon2.hash(testPassword, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ENQUIRY_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
    ]);

    for (const [email, fullName, roleId] of [
      [emEmail, 'E2E AB Enquiry Manager', emRole.id],
      [cmEmail, 'E2E AB Content Manager', cmRole.id],
      [adminEmail, 'E2E AB Admin', adminRole.id],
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
    await prisma.announcement.deleteMany({
      where: { slug: { in: [pinnedSlug, regularSlug] } },
    });
    await prisma.blogArticle.deleteMany({
      where: { slug: medicalSlug },
    });
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-ab-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-ab-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [emEmail, cmEmail, adminEmail] } },
    });
    await app.close();
  });

  it('sanitizes HTML, orders pinned announcements first, blocks unreviewed medical blogs, and supports search/topic filters', async () => {
    // 1. ENQUIRY_MANAGER -> 403 on admin announcements & blog
    const emLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-ab-e2e')
      .send({ email: emEmail, password: testPassword })
      .expect(200);
    const emCookies = emLogin.headers['set-cookie'] as unknown as string[];

    await request(app.getHttpServer())
      .get('/api/v1/admin/announcements')
      .set('Cookie', emCookies)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/admin/blog')
      .set('Cookie', emCookies)
      .expect(403);

    // 2. CONTENT_MANAGER creates regular and pinned announcements (with XSS script stripped)
    const cmLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-ab-e2e')
      .send({ email: cmEmail, password: testPassword })
      .expect(200);
    const cmCookies = cmLogin.headers['set-cookie'] as unknown as string[];
    const cmCsrf = extractCsrfValue(cmCookies);

    const regularRes = await request(app.getHttpServer())
      .post('/api/v1/admin/announcements')
      .set('User-Agent', 'supertest-ab-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({
        slug: regularSlug,
        title: 'Regular Camp Update',
        summary: 'Community workshop schedule in Bolpur.',
        body: '<p>Workshop open to families.</p><script>alert("xss")</script>',
        announcementType: 'EVENT',
        isPinned: false,
      })
      .expect(201);
    const regularId = regularRes.body.data.id as string;
    expect(regularRes.body.data.body).not.toContain('<script');

    const pinnedRes = await request(app.getHttpServer())
      .post('/api/v1/admin/announcements')
      .set('User-Agent', 'supertest-ab-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({
        slug: pinnedSlug,
        title: 'Pinned Important Notice',
        summary: 'Pinned notice about holiday office timings.',
        body: '<p>Important notice details for visitors.</p>',
        announcementType: 'NOTICE',
        isPinned: true,
      })
      .expect(201);
    const pinnedId = pinnedRes.body.data.id as string;

    for (const id of [regularId, pinnedId]) {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/announcements/${id}/publish`)
        .set('User-Agent', 'supertest-ab-e2e')
        .set('Cookie', cmCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', cmCsrf)
        .expect(200);
    }

    const publicAnnRes = await request(app.getHttpServer())
      .get('/api/v1/announcements?page=1&limit=10')
      .expect(200);
    const slugs = (publicAnnRes.body.data as Array<{ slug: string }>).map(
      (a) => a.slug,
    );
    expect(slugs.indexOf(pinnedSlug)).toBeGreaterThanOrEqual(0);
    expect(slugs.indexOf(pinnedSlug)).toBeLessThan(slugs.indexOf(regularSlug));

    // 3. Medical blog article blocked when medicallyReviewed: false
    const blogCreate = await request(app.getHttpServer())
      .post('/api/v1/admin/blog')
      .set('User-Agent', 'supertest-ab-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({
        slug: medicalSlug,
        title: 'Recovery Medical Assessment Basics',
        excerpt: 'Educational overview of clinical recovery assessment.',
        content:
          '<p onclick="steal()">Informational guide for families.</p><script>bad()</script>',
        topic: 'Clinical Awareness',
        authorName: 'BSF Editorial Team',
        isMedicalTopic: true,
        medicallyReviewed: false,
      })
      .expect(201);
    const blogId = blogCreate.body.data.id as string;
    expect(blogCreate.body.data.content).not.toContain('onclick');
    expect(blogCreate.body.data.content).not.toContain('<script');

    await request(app.getHttpServer())
      .post(`/api/v1/admin/blog/${blogId}/publish`)
      .set('User-Agent', 'supertest-ab-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(400);

    // 4. Mark medicallyReviewed: true -> publishes and appears in filtered public blog search
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/blog/${blogId}`)
      .set('User-Agent', 'supertest-ab-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({ medicallyReviewed: true, reviewerName: 'Dr. Test Reviewer' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/blog/${blogId}/publish`)
      .set('User-Agent', 'supertest-ab-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(200);

    const blogSearchRes = await request(app.getHttpServer())
      .get('/api/v1/blog?topic=Clinical%20Awareness&search=Assessment')
      .expect(200);
    expect(
      blogSearchRes.body.data.some((b: { slug: string }) => b.slug === medicalSlug),
    ).toBe(true);

    const blogSlugRes = await request(app.getHttpServer())
      .get(`/api/v1/blog/${medicalSlug}`)
      .expect(200);
    expect(blogSlugRes.body.data.medicallyReviewed).toBe(true);

    // 5. CONTENT_MANAGER cannot delete (403); ADMIN soft-deletes cleanly
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/blog/${blogId}`)
      .set('User-Agent', 'supertest-ab-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(403);

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-ab-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const adminCookies = adminLogin.headers['set-cookie'] as unknown as string[];
    const adminCsrf = extractCsrfValue(adminCookies);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/blog/${blogId}`)
      .set('User-Agent', 'supertest-ab-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .expect(200);
  });
});
