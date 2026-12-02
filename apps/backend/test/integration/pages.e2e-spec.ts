import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import type { ContentStatus, Prisma } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(csrfCookie.split(';')[0].split('=').slice(1).join('='));
}

describe('Pages, Sections & Preview Token Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  let originalAboutPage: {
    title: string;
    seoTitle: string | null;
    seoDescription: string | null;
    status: ContentStatus;
    publishedAt: Date | null;
    updatedById: string | null;
  } | null = null;
  let originalHistorySection: {
    id: string;
    heading: string | null;
    subheading: string | null;
    bodyJson: unknown;
    isVisible: boolean;
  } | null = null;

  const cmEmail = 'e2e-pages-cm@bsf.local';
  const emEmail = 'e2e-pages-em@bsf.local';
  const testPassword = 'PagesE2EPassword@123';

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

    const aboutPage = await prisma.websitePage.findUnique({
      where: { slug: 'about' },
      include: { sections: true },
    });
    if (aboutPage) {
      originalAboutPage = {
        title: aboutPage.title,
        seoTitle: aboutPage.seoTitle,
        seoDescription: aboutPage.seoDescription,
        status: aboutPage.status,
        publishedAt: aboutPage.publishedAt,
        updatedById: aboutPage.updatedById,
      };
      const historySection = aboutPage.sections.find(
        (s) => s.sectionKey === 'history',
      );
      if (historySection) {
        originalHistorySection = {
          id: historySection.id,
          heading: historySection.heading,
          subheading: historySection.subheading,
          bodyJson: historySection.bodyJson,
          isVisible: historySection.isVisible,
        };
      }
    }

    await prisma.adminUser.deleteMany({
      where: { email: { in: [cmEmail, emEmail] } },
    });

    const [passwordHash, cmRole, emRole] = await Promise.all([
      argon2.hash(testPassword, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ENQUIRY_MANAGER' } }),
    ]);

    for (const [email, fullName, roleId] of [
      [cmEmail, 'E2E Pages Content Manager', cmRole.id],
      [emEmail, 'E2E Pages Enquiry Manager', emRole.id],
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
    if (originalHistorySection) {
      await prisma.pageSection.update({
        where: { id: originalHistorySection.id },
        data: {
          heading: originalHistorySection.heading,
          subheading: originalHistorySection.subheading,
          bodyJson: originalHistorySection.bodyJson as Prisma.InputJsonValue,
          isVisible: originalHistorySection.isVisible,
        },
      });
    }
    if (originalAboutPage) {
      await prisma.websitePage.update({
        where: { slug: 'about' },
        data: originalAboutPage,
      });
    }
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-pages-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-pages-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [cmEmail, emEmail] } },
    });
    await app.close();
  });

  it('serves published pages publicly, keeps drafts hidden until published, and verifies signed 5-minute preview tokens', async () => {
    // 1. Seeded "about" page is publicly readable
    const initialPublic = await request(app.getHttpServer())
      .get('/api/v1/pages/about')
      .expect(200);
    expect(initialPublic.body.data.slug).toBe('about');
    expect(initialPublic.body.data.sections.length).toBeGreaterThanOrEqual(2);

    // 2. ENQUIRY_MANAGER -> 403 Forbidden on admin pages and preview token endpoints
    const emLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-pages-e2e')
      .send({ email: emEmail, password: testPassword })
      .expect(200);
    const emCookies = emLogin.headers['set-cookie'] as string[];
    const emCsrf = extractCsrfValue(emCookies);

    await request(app.getHttpServer())
      .get('/api/v1/admin/pages/about')
      .set('Cookie', emCookies)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/admin/preview-token')
      .set('User-Agent', 'supertest-pages-e2e')
      .set('Cookie', emCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', emCsrf)
      .send({ entityType: 'page', slug: 'about' })
      .expect(403);

    // 3. CONTENT_MANAGER updates "history" section with saveAsDraft: true -> page becomes DRAFT
    const cmLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-pages-e2e')
      .send({ email: cmEmail, password: testPassword })
      .expect(200);
    const cmCookies = cmLogin.headers['set-cookie'] as string[];
    const cmCsrf = extractCsrfValue(cmCookies);

    const draftHeading = 'Draft Updated History Section (E2E)';
    await request(app.getHttpServer())
      .patch('/api/v1/admin/pages/about/sections/history')
      .set('User-Agent', 'supertest-pages-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({
        heading: draftHeading,
        bodyJson: { content: 'Draft history text under editorial review.' },
        saveAsDraft: true,
      })
      .expect(200);

    // Draft page must NOT be exposed on public GET /api/v1/pages/about
    await request(app.getHttpServer()).get('/api/v1/pages/about').expect(404);

    // 4. Request preview token & view draft via /preview
    const tokenRes = await request(app.getHttpServer())
      .post('/api/v1/admin/preview-token')
      .set('User-Agent', 'supertest-pages-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({ entityType: 'page', slug: 'about' })
      .expect(200);
    const previewToken = tokenRes.body.data.token as string;
    expect(previewToken).toContain('.');

    // Token for "about" rejected on "home"
    await request(app.getHttpServer())
      .get(`/api/v1/pages/home/preview?token=${encodeURIComponent(previewToken)}`)
      .expect(401);

    // Valid token returns DRAFT content
    const previewRes = await request(app.getHttpServer())
      .get(`/api/v1/pages/about/preview?token=${encodeURIComponent(previewToken)}`)
      .expect(200);
    expect(previewRes.body.data.status).toBe('DRAFT');
    expect(previewRes.body.data.isPreview).toBe(true);
    expect(
      previewRes.body.data.sections.some(
        (s: { heading: string | null }) => s.heading === draftHeading,
      ),
    ).toBe(true);

    // 5. Publish page -> becomes publicly available again with updated content
    const publishRes = await request(app.getHttpServer())
      .post('/api/v1/admin/pages/about/publish')
      .set('User-Agent', 'supertest-pages-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(200);
    expect(publishRes.body.data.status).toBe('PUBLISHED');

    const finalPublic = await request(app.getHttpServer())
      .get('/api/v1/pages/about')
      .expect(200);
    expect(
      finalPublic.body.data.sections.some(
        (s: { heading: string | null }) => s.heading === draftHeading,
      ),
    ).toBe(true);
  });
});
