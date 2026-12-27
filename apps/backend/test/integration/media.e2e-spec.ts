import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { ContentStatus } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(csrfCookie.split(';')[0].split('=').slice(1).join('='));
}

describe('Media Upload & Object Storage Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const contentMgrEmail = 'e2e-media-cm@bsf.local';
  const adminEmail = 'e2e-media-admin@bsf.local';
  const testPassword = 'MediaTestPassword@123';
  const testServiceSlug = 'e2e-media-published-ref-service';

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

    await prisma.service.deleteMany({ where: { slug: testServiceSlug } });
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
        fullName: 'E2E Media Content Manager',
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
        fullName: 'E2E Media Admin',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: adminUser.id, roleId: adminRole.id },
    });
  });

  afterAll(async () => {
    await prisma.service.deleteMany({ where: { slug: testServiceSlug } });
    await prisma.mediaAsset.deleteMany({
      where: { category: 'e2e-media-test' },
    });
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-media-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-media-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [contentMgrEmail, adminEmail] } },
    });
    await app.close();
  });

  it('rejects unauthenticated uploads and disguised .txt files, converts valid JPG -> WebP in RustFS, blocks published-reference deletes, and deletes unreferenced assets', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/media')
      .expect(401);

    const cmLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-media-e2e')
      .send({ email: contentMgrEmail, password: testPassword })
      .expect(200);
    const cmCookies = cmLogin.headers['set-cookie'] as unknown as string[];
    const cmCsrf = extractCsrfValue(cmCookies);

    // 1. Upload disguised .txt as .jpg -> rejected 422 UNSUPPORTED_MEDIA_TYPE
    const fakeJpg = Buffer.from('plain text disguised as jpeg', 'utf8');
    const rejectedRes = await request(app.getHttpServer())
      .post('/api/v1/admin/media')
      .set('User-Agent', 'supertest-media-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .field('altText', 'Fake jpg file')
      .field('category', 'e2e-media-test')
      .attach('file', fakeJpg, 'fake.jpg')
      .expect(422);
    expect(rejectedRes.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    // 2. Upload real JPEG -> converts to WebP & uploads to RustFS
    const realJpg = await sharp({
      create: {
        width: 320,
        height: 200,
        channels: 3,
        background: { r: 42, g: 120, b: 112 },
      },
    })
      .jpeg()
      .toBuffer();

    const uploadRes = await request(app.getHttpServer())
      .post('/api/v1/admin/media')
      .set('User-Agent', 'supertest-media-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .field('altText', 'Real campus image')
      .field('category', 'e2e-media-test')
      .field('consentVerified', 'true')
      .attach('file', realJpg, 'campus.jpg')
      .expect(201);

    const uploadedAsset = uploadRes.body.data as {
      id: string;
      mimeType: string;
      publicUrl: string;
      consentVerified: boolean;
      width: number;
    };
    expect(uploadedAsset.mimeType).toBe('image/webp');
    expect(uploadedAsset.consentVerified).toBe(true);
    expect(uploadedAsset.width).toBe(320);

    // Verify stored WebP is retrievable from local RustFS S3 URL
    const s3Fetch = await fetch(uploadedAsset.publicUrl);
    expect(s3Fetch.status).toBe(200);
    expect(s3Fetch.headers.get('content-type')).toContain('image/webp');

    // 3. List & update media metadata
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/admin/media?category=e2e-media-test')
      .set('Cookie', cmCookies)
      .expect(200);
    expect(
      listRes.body.data.some(
        (item: { id: string }) => item.id === uploadedAsset.id,
      ),
    ).toBe(true);

    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/media/${uploadedAsset.id}`)
      .set('User-Agent', 'supertest-media-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({
        altText: 'Updated campus photo alt text',
        focusX: 48,
        focusY: 22,
        zoom: 1.6,
      })
      .expect(200);
    expect(patchRes.body.data.altText).toBe('Updated campus photo alt text');
    expect(patchRes.body.data).toMatchObject({
      focusX: 48,
      focusY: 22,
      zoom: 1.6,
    });

    const updatedListRes = await request(app.getHttpServer())
      .get('/api/v1/admin/media?category=e2e-media-test')
      .set('Cookie', cmCookies)
      .expect(200);
    expect(
      updatedListRes.body.data.find(
        (item: { id: string }) => item.id === uploadedAsset.id,
      ),
    ).toMatchObject({ focusX: 48, focusY: 22, zoom: 1.6 });

    // 4. CONTENT_MANAGER lacks media:delete -> 403 Forbidden
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/media/${uploadedAsset.id}`)
      .set('User-Agent', 'supertest-media-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .expect(403);

    // 5. Log in as ADMIN, verify published reference blocks delete with 409 Conflict
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-media-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const adminCookies = adminLogin.headers['set-cookie'] as unknown as string[];
    const adminCsrf = extractCsrfValue(adminCookies);

    await prisma.service.create({
      data: {
        slug: testServiceSlug,
        title: 'Published Test Service',
        shortSummary: 'Summary',
        description: 'Description',
        category: 'Counselling',
        isClinical: false,
        status: ContentStatus.PUBLISHED,
        publishedAt: new Date(),
        coverMediaId: uploadedAsset.id,
      },
    });

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/media/${uploadedAsset.id}`)
      .set('User-Agent', 'supertest-media-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .expect(409);

    // 6. Unlink published reference and delete cleanly -> 200 OK
    await prisma.service.deleteMany({ where: { slug: testServiceSlug } });

    const deleteRes = await request(app.getHttpServer())
      .delete(`/api/v1/admin/media/${uploadedAsset.id}`)
      .set('User-Agent', 'supertest-media-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .expect(200);
    expect(deleteRes.body.data).toEqual({
      deleted: true,
      id: uploadedAsset.id,
    });
  });
});
