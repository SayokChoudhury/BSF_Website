import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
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
  let originalSiteIdentity: unknown = null;
  let originalSiteIdentityUpdatedById: string | null = null;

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

    const existingSiteIdentity = await prisma.websiteSetting.findUnique({
      where: { key: 'site_identity' },
    });
    if (existingSiteIdentity) {
      originalSiteIdentity = existingSiteIdentity.valueJson;
      originalSiteIdentityUpdatedById = existingSiteIdentity.updatedById;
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

  async function resolveExistingAdminId(
    userId: string | null,
  ): Promise<string | null> {
    if (!userId) return null;
    const exists = await prisma.adminUser.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    return exists ? exists.id : null;
  }

  afterAll(async () => {
    if (originalContactInfo !== null) {
      await prisma.websiteSetting.update({
        where: { key: 'contact_info' },
        data: {
          valueJson: originalContactInfo as Prisma.InputJsonValue,
          updatedById: await resolveExistingAdminId(originalUpdatedById),
        },
      });
    }
    if (originalSiteIdentity !== null) {
      await prisma.websiteSetting.update({
        where: { key: 'site_identity' },
        data: {
          valueJson: originalSiteIdentity as Prisma.InputJsonValue,
          updatedById: await resolveExistingAdminId(
            originalSiteIdentityUpdatedById,
          ),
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

    const authorityName = 'Settings E2E Authority';
    const authorityDesignation = 'Executive Director';
    const authorityPatch = await request(app.getHttpServer())
      .patch('/api/v1/admin/settings/site_identity')
      .set('User-Agent', 'supertest-settings-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        authorityName,
        authorityDesignation,
        documentWatermarkMediaId: null,
        documentWatermarkOpacity: 60,
      })
      .expect(200);
    expect(authorityPatch.body.data.valueJson.authorityName).toBe(authorityName);
    expect(authorityPatch.body.data.valueJson.authorityDesignation).toBe(
      authorityDesignation,
    );
    expect(authorityPatch.body.data.valueJson.documentWatermarkMediaId).toBeNull();
    expect(authorityPatch.body.data.valueJson.documentWatermarkOpacity).toBe(60);
    expect(authorityPatch.body.data.valueJson).not.toHaveProperty('chairmanName');

    const authorityPublic = await request(app.getHttpServer())
      .get('/api/v1/settings/public')
      .expect(200);
    expect(authorityPublic.body.data.site_identity.authorityName).toBe(
      authorityName,
    );
    expect(authorityPublic.body.data.site_identity.authorityDesignation).toBe(
      authorityDesignation,
    );
    expect(authorityPublic.body.data.site_identity.documentWatermarkOpacity).toBe(
      60,
    );
    expect(authorityPublic.body.data.site_identity.documentWatermarkUrl).toBeNull();
    expect(authorityPublic.body.data.site_identity).not.toHaveProperty(
      'chairmanName',
    );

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

    await request(app.getHttpServer())
      .patch('/api/v1/admin/settings/site_identity')
      .set('User-Agent', 'supertest-settings-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ documentWatermarkOpacity: 61 })
      .expect(422);

    // Raw iframe HTML in googleMapsEmbedUrl -> 422 (URL only)
    await request(app.getHttpServer())
      .patch('/api/v1/admin/settings/contact_info')
      .set('User-Agent', 'supertest-settings-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        googleMapsEmbedUrl:
          '<iframe src="https://www.google.com/maps/embed?pb=test"></iframe>',
      })
      .expect(422);

    // Valid partial update to contact_info -> 200 & reflects on /settings/public
    const updatedHours = 'Mon–Sat, 9:30 AM – 5:30 PM (E2E Verified)';
    const updatedMapEmbed =
      'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3654.310120557326!2d87.71118007518461!3d23.66486517872858!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x39f9c3334eabb141%3A0x456045241e5031f1!2sBolpur%20Shanti%20Foundation!5e0!3m2!1sen!2sin!4v1798196181078!5m2!1sen!2sin';
    const updatedMapLink = 'https://maps.app.goo.gl/Hx8QxezjzisvRviJ6';
    const patchRes = await request(app.getHttpServer())
      .patch('/api/v1/admin/settings/contact_info')
      .set('User-Agent', 'supertest-settings-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        officeHours: updatedHours,
        googleMapsEmbedUrl: updatedMapEmbed,
        googleMapsLink: updatedMapLink,
      })
      .expect(200);

    expect(patchRes.body.data.key).toBe('contact_info');
    expect(patchRes.body.data.valueJson.officeHours).toBe(updatedHours);
    expect(patchRes.body.data.valueJson.googleMapsEmbedUrl).toBe(
      updatedMapEmbed,
    );
    expect(patchRes.body.data.valueJson.googleMapsLink).toBe(updatedMapLink);

    const publicAfterRes = await request(app.getHttpServer())
      .get('/api/v1/settings/public')
      .expect(200);
    expect(publicAfterRes.body.data.contact_info.officeHours).toBe(
      updatedHours,
    );
    expect(publicAfterRes.body.data.contact_info.googleMapsEmbedUrl).toBe(
      updatedMapEmbed,
    );
    expect(publicAfterRes.body.data.contact_info.googleMapsLink).toBe(
      updatedMapLink,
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

  it('supports uploading desktop landscape & mobile portrait backgrounds, rejects wrong orientations, exposes both publicly, and protects referenced assets from deletion', async () => {
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-settings-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const adminCookies = adminLogin.headers['set-cookie'] as unknown as string[];
    const adminCsrf = extractCsrfValue(adminCookies);

    const landscapePng = await sharp({
      create: {
        width: 1280,
        height: 720,
        channels: 3,
        background: { r: 238, g: 244, b: 243 },
      },
    })
      .png()
      .toBuffer();
    const portraitPng = await sharp({
      create: {
        width: 720,
        height: 1280,
        channels: 3,
        background: { r: 226, g: 238, b: 235 },
      },
    })
      .png()
      .toBuffer();

    let desktopId: string | null = null;
    let mobileId: string | null = null;

    try {
      // Wrong orientation uploads rejected with 422
      const wrongDesktopUpload = await request(app.getHttpServer())
        .post('/api/v1/admin/media')
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .field('altText', 'Wrong portrait for desktop')
        .field('category', 'backgrounds')
        .attach('file', portraitPng, 'wrong-desktop.png')
        .expect(422);
      expect(wrongDesktopUpload.body.error.code).toBe('IMAGE_ORIENTATION_INVALID');

      const wrongMobileUpload = await request(app.getHttpServer())
        .post('/api/v1/admin/media')
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .field('altText', 'Wrong landscape for mobile')
        .field('category', 'backgrounds-mobile')
        .attach('file', landscapePng, 'wrong-mobile.png')
        .expect(422);
      expect(wrongMobileUpload.body.error.code).toBe('IMAGE_ORIENTATION_INVALID');

      // Valid landscape & portrait uploads succeed
      const desktopRes = await request(app.getHttpServer())
        .post('/api/v1/admin/media')
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .field('altText', 'E2E Desktop Background')
        .field('category', 'backgrounds')
        .attach('file', landscapePng, 'e2e-desktop.png')
        .expect(201);
      desktopId = desktopRes.body.data.id as string;

      const mobileRes = await request(app.getHttpServer())
        .post('/api/v1/admin/media')
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .field('altText', 'E2E Mobile Background')
        .field('category', 'backgrounds-mobile')
        .attach('file', portraitPng, 'e2e-mobile.png')
        .expect(201);
      mobileId = mobileRes.body.data.id as string;

      // Reject swapped orientations when assigning to site_identity
      await request(app.getHttpServer())
        .patch('/api/v1/admin/settings/site_identity')
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .send({ backgroundImageDesktopMediaId: mobileId })
        .expect(400);

      await request(app.getHttpServer())
        .patch('/api/v1/admin/settings/site_identity')
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .send({ backgroundImageMobileMediaId: desktopId })
        .expect(400);

      // Save both valid responsive background images
      await request(app.getHttpServer())
        .patch('/api/v1/admin/settings/site_identity')
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .send({
          backgroundImageMediaId: desktopId,
          backgroundImageDesktopMediaId: desktopId,
          backgroundImageMobileMediaId: mobileId,
          backgroundOpacity: 16,
        })
        .expect(200);

      const pubRes = await request(app.getHttpServer())
        .get('/api/v1/settings/public')
        .expect(200);
      expect(pubRes.body.data.site_identity.backgroundImageDesktopMediaId).toBe(
        desktopId,
      );
      expect(pubRes.body.data.site_identity.backgroundImageDesktopUrl).toBe(
        desktopRes.body.data.publicUrl,
      );
      expect(pubRes.body.data.site_identity.backgroundImageMobileMediaId).toBe(
        mobileId,
      );
      expect(pubRes.body.data.site_identity.backgroundImageMobileUrl).toBe(
        mobileRes.body.data.publicUrl,
      );

      // Both referenced assets are protected from deletion
      await request(app.getHttpServer())
        .delete(`/api/v1/admin/media/${desktopId}`)
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .expect(409);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/media/${mobileId}`)
        .set('User-Agent', 'supertest-settings-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .expect(409);
    } finally {
      if (originalSiteIdentity !== null) {
        await prisma.websiteSetting.update({
          where: { key: 'site_identity' },
          data: {
            valueJson: originalSiteIdentity as Prisma.InputJsonValue,
            updatedById: await resolveExistingAdminId(
              originalSiteIdentityUpdatedById,
            ),
          },
        });
      }
      for (const id of [desktopId, mobileId]) {
        if (!id) continue;
        await request(app.getHttpServer())
          .delete(`/api/v1/admin/media/${id}`)
          .set('User-Agent', 'supertest-settings-e2e')
          .set('Cookie', adminCookies)
          .set('Origin', trustedOrigin)
          .set('X-CSRF-Token', adminCsrf);
      }
    }
  });
});
