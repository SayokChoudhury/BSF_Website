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

describe('Gallery & Testimonials Consent-Gated Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';
  let testMediaId = '';
  const createdGalleryIds: string[] = [];
  const createdTestimonialIds: string[] = [];

  const emEmail = 'e2e-gt-em@bsf.local';
  const cmEmail = 'e2e-gt-cm@bsf.local';
  const adminEmail = 'e2e-gt-admin@bsf.local';
  const testPassword = 'GalleryTestimonialsE2E@123';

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

    await prisma.mediaAsset.deleteMany({
      where: { storageKey: 'e2e/gallery-test-photo.webp' },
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
      [emEmail, 'E2E GT Enquiry Manager', emRole.id],
      [cmEmail, 'E2E GT Content Manager', cmRole.id],
      [adminEmail, 'E2E GT Admin', adminRole.id],
    ] as const) {
      const user = await prisma.adminUser.create({
        data: { email, fullName, passwordHash, isActive: true },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId },
      });
    }

    const media = await prisma.mediaAsset.create({
      data: {
        storageKey: 'e2e/gallery-test-photo.webp',
        publicUrl: 'http://localhost:9000/bsf-media/e2e/gallery-test-photo.webp',
        originalFilename: 'gallery-test.jpg',
        mimeType: 'image/webp',
        sizeBytes: 2048,
        width: 800,
        height: 600,
        altText: 'Awareness workshop hall',
        category: 'e2e-gallery',
        consentVerified: true,
      },
    });
    testMediaId = media.id;
  });

  afterAll(async () => {
    if (createdGalleryIds.length > 0) {
      await prisma.galleryItem.deleteMany({
        where: { id: { in: createdGalleryIds } },
      });
    }
    if (createdTestimonialIds.length > 0) {
      await prisma.testimonial.deleteMany({
        where: { id: { in: createdTestimonialIds } },
      });
    }
    if (testMediaId) {
      await prisma.mediaAsset.deleteMany({ where: { id: testMediaId } });
    }
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-gt-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-gt-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [emEmail, cmEmail, adminEmail] } },
    });
    await app.close();
  });

  it('blocks publishing gallery items and testimonials without consent, then publishes once verified and exposes publicly', async () => {
    // 1. ENQUIRY_MANAGER -> 403 on admin gallery & testimonials
    const emLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-gt-e2e')
      .send({ email: emEmail, password: testPassword })
      .expect(200);
    const emCookies = emLogin.headers['set-cookie'] as unknown as string[];

    await request(app.getHttpServer())
      .get('/api/v1/admin/gallery')
      .set('Cookie', emCookies)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/admin/testimonials')
      .set('Cookie', emCookies)
      .expect(403);

    // 2. CONTENT_MANAGER creates unconsented gallery item & testimonial
    const cmLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-gt-e2e')
      .send({ email: cmEmail, password: testPassword })
      .expect(200);
    const cmCookies = cmLogin.headers['set-cookie'] as unknown as string[];
    const cmCsrf = extractCsrfValue(cmCookies);

    const galleryRes = await request(app.getHttpServer())
      .post('/api/v1/admin/gallery')
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({
        title: 'Community Seminar E2E',
        category: 'AWARENESS',
        mediaType: 'IMAGE',
        mediaId: testMediaId,
        consentVerified: false,
      })
      .expect(201);
    const galleryId = galleryRes.body.data.id as string;
    createdGalleryIds.push(galleryId);

    // Publish gallery item before consentVerified=true -> 400
    await request(app.getHttpServer())
      .post(`/api/v1/admin/gallery/${galleryId}/publish`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(400);

    const testimonialRes = await request(app.getHttpServer())
      .post('/api/v1/admin/testimonials')
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({
        authorDisplayName: 'Family Member (A.B.)',
        relationLabel: 'Relative',
        quote: 'Very supportive counsellors and calm atmosphere.',
        consentDocumented: false,
      })
      .expect(201);
    const testimonialId = testimonialRes.body.data.id as string;
    createdTestimonialIds.push(testimonialId);

    // Publish testimonial before consentDocumented=true -> 400
    await request(app.getHttpServer())
      .post(`/api/v1/admin/testimonials/${testimonialId}/publish`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(400);

    // 3. Document consent & publish both
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/gallery/${galleryId}`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({ consentVerified: true })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/gallery/${galleryId}/publish`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/testimonials/${testimonialId}`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({ consentDocumented: true, consentReference: 'CONSENT-E2E-001' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/testimonials/${testimonialId}/publish`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(200);

    // 4. Verify public endpoints expose them cleanly (and omit internal consentReference)
    const pubGallery = await request(app.getHttpServer())
      .get('/api/v1/gallery?category=AWARENESS')
      .expect(200);
    expect(
      pubGallery.body.data.some((g: { id: string }) => g.id === galleryId),
    ).toBe(true);

    const pubTestimonials = await request(app.getHttpServer())
      .get('/api/v1/testimonials')
      .expect(200);
    const matchedTestimonial = (
      pubTestimonials.body.data as Array<{
        id: string;
        consentReference?: string;
      }>
    ).find((t) => t.id === testimonialId);
    expect(matchedTestimonial).toBeDefined();
    expect(matchedTestimonial?.consentReference).toBeUndefined();

    // 5. CONTENT_MANAGER gets 403 on DELETE; ADMIN deletes cleanly
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/gallery/${galleryId}`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(403);

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-gt-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const adminCookies = adminLogin.headers['set-cookie'] as unknown as string[];
    const adminCsrf = extractCsrfValue(adminCookies);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/gallery/${galleryId}`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/testimonials/${testimonialId}`)
      .set('User-Agent', 'supertest-gt-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .expect(200);
  });
});
