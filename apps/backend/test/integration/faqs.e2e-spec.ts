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

describe('FAQs & FAQ Categories API Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const tempCategorySlug = 'e2e-temp-faq-category';
  const faqQuestionPrefix = '[E2E Step 34]';
  const createdFaqIds: string[] = [];
  const cmEmail = 'e2e-faqs-cm@bsf.local';
  const emEmail = 'e2e-faqs-em@bsf.local';
  const adminEmail = 'e2e-faqs-admin@bsf.local';
  const testPassword = 'FaqsE2EPassword@123';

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

    await prisma.faq.deleteMany({
      where: { question: { startsWith: faqQuestionPrefix } },
    });
    await prisma.faqCategory.deleteMany({
      where: { slug: tempCategorySlug },
    });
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
      [cmEmail, 'E2E FAQs Content Manager', cmRole.id],
      [emEmail, 'E2E FAQs Enquiry Manager', emRole.id],
      [adminEmail, 'E2E FAQs Admin', adminRole.id],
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
    if (createdFaqIds.length > 0) {
      await prisma.faq.deleteMany({
        where: { id: { in: createdFaqIds } },
      });
    }
    await prisma.faq.deleteMany({
      where: { question: { startsWith: faqQuestionPrefix } },
    });
    await prisma.faqCategory.deleteMany({
      where: { slug: tempCategorySlug },
    });
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-faqs-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-faqs-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [cmEmail, emEmail, adminEmail] } },
    });
    await app.close();
  });

  async function loginAs(email: string) {
    const agent = request.agent(app.getHttpServer());
    const res = await agent
      .post('/api/v1/auth/login')
      .set('Origin', trustedOrigin)
      .set('User-Agent', 'supertest-faqs-e2e')
      .send({ email, password: testPassword })
      .expect(200);
    const setCookies = res.headers['set-cookie'] as unknown as string[];
    return { agent, csrf: extractCsrfValue(setCookies) };
  }

  it('enforces RBAC on FAQ admin endpoints, nests published FAQs under seeded category, and protects non-empty category deletion', async () => {
    const seededCategory = await prisma.faqCategory.findUniqueOrThrow({
      where: { slug: 'general-rehabilitation' },
    });

    const em = await loginAs(emEmail);
    await em.agent
      .get('/api/v1/admin/faq-categories')
      .expect(403);
    await em.agent
      .get('/api/v1/admin/faqs')
      .expect(403);

    const cm = await loginAs(cmEmail);

    // Create and update a temporary category
    const tempCatRes = await cm.agent
      .post('/api/v1/admin/faq-categories')
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cm.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .send({
        name: 'E2E Temporary FAQ Category',
        slug: tempCategorySlug,
        displayOrder: 99,
      })
      .expect(201);
    const tempCategoryId = (
      tempCatRes.body as { data: { id: string } }
    ).data.id;

    await cm.agent
      .patch(`/api/v1/admin/faq-categories/${tempCategoryId}`)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cm.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .send({ displayOrder: 95 })
      .expect(200);

    // Create a draft FAQ under the seeded "general-rehabilitation" category
    const testQuestion = `${faqQuestionPrefix} How do families request rehabilitation admission details?`;
    const draftRes = await cm.agent
      .post('/api/v1/admin/faqs')
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cm.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .send({
        categoryId: seededCategory.id,
        question: testQuestion,
        answer:
          '<p onclick="alert(1)">Reach out via our admissions desk.</p><script>bad()</script>',
        displayOrder: 0,
      })
      .expect(201);

    const draftBody = (
      draftRes.body as { data: { id: string; status: string; answer: string } }
    ).data;
    const faqId = draftBody.id;
    createdFaqIds.push(faqId);
    expect(draftBody.status).toBe('DRAFT');
    expect(draftBody.answer).not.toContain('<script');
    expect(draftBody.answer).not.toContain('onclick');

    // Draft FAQ must NOT appear in public GET /api/v1/faqs
    const publicBeforePublish = await request(app.getHttpServer())
      .get('/api/v1/faqs')
      .expect(200);
    const groupsBefore = (
      publicBeforePublish.body as {
        data: Array<{
          slug: string;
          faqs: Array<{ id: string }>;
        }>;
      }
    ).data;
    expect(
      groupsBefore.some((group) => group.faqs.some((item) => item.id === faqId)),
    ).toBe(false);

    // Publish FAQ and verify GET /api/v1/faqs returns it nested inside general-rehabilitation
    await cm.agent
      .post(`/api/v1/admin/faqs/${faqId}/publish`)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cm.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .expect(200);

    const publicAfterPublish = await request(app.getHttpServer())
      .get('/api/v1/faqs')
      .expect(200);
    const groupsAfter = (
      publicAfterPublish.body as {
        data: Array<{
          slug: string;
          faqs: Array<{ id: string; question: string; answer: string }>;
        }>;
      }
    ).data;
    const generalGroup = groupsAfter.find(
      (group) => group.slug === 'general-rehabilitation',
    );
    expect(generalGroup).toBeDefined();
    const publishedItem = generalGroup?.faqs.find((item) => item.id === faqId);
    expect(publishedItem?.question).toBe(testQuestion);
    expect(publishedItem?.answer).toContain(
      '<p>Reach out via our admissions desk.</p>',
    );

    // Unpublish removes it from public GET /api/v1/faqs
    await cm.agent
      .post(`/api/v1/admin/faqs/${faqId}/unpublish`)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cm.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .expect(200);

    const publicAfterUnpublish = await request(app.getHttpServer())
      .get('/api/v1/faqs')
      .expect(200);
    const groupsUnpublished = (
      publicAfterUnpublish.body as {
        data: Array<{
          slug: string;
          faqs: Array<{ id: string }>;
        }>;
      }
    ).data;
    expect(
      groupsUnpublished.some((group) =>
        group.faqs.some((item) => item.id === faqId),
      ),
    ).toBe(false);

    // CONTENT_MANAGER cannot delete FAQs or categories (requires content:delete)
    await cm.agent
      .delete(`/api/v1/admin/faqs/${faqId}`)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cm.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .expect(403);

    // ADMIN deletes FAQ and empty temp category; non-empty seeded category delete returns 409
    const admin = await loginAs(adminEmail);
    await admin.agent
      .delete(`/api/v1/admin/faqs/${faqId}`)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', admin.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .expect(200);

    await admin.agent
      .delete(`/api/v1/admin/faq-categories/${seededCategory.id}`)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', admin.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .expect(409);

    await admin.agent
      .delete(`/api/v1/admin/faq-categories/${tempCategoryId}`)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', admin.csrf)
      .set('User-Agent', 'supertest-faqs-e2e')
      .expect(200);
  });
});
