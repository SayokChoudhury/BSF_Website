import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ZodValidationException } from '../../src/common/pipes/zod-validation.pipe.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { siteIdentitySchema } from '../../src/modules/settings/settings.schemas.js';
import { SettingsService } from '../../src/modules/settings/settings.service.js';

const ADMIN_ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Admin User',
  lastLoginAt: null,
  roles: ['ADMIN'],
  permissions: ['settings:manage'],
};

const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('siteIdentitySchema background opacity range', () => {
  const baseIdentity = {
    name: 'Bolpur Shanti Foundation',
    tagline: 'De-addiction and Rehabilitation Centre',
    establishedYear: 2018,
    logoMediaId: null,
    faviconMediaId: null,
  };

  it('accepts the full inclusive 0–60% range and rejects values outside it', () => {
    expect(
      siteIdentitySchema.safeParse({
        ...baseIdentity,
        backgroundOpacity: 0,
      }).success,
    ).toBe(true);
    expect(
      siteIdentitySchema.safeParse({
        ...baseIdentity,
        backgroundOpacity: 60,
      }).success,
    ).toBe(true);
    expect(
      siteIdentitySchema.safeParse({
        ...baseIdentity,
        backgroundOpacity: -1,
      }).success,
    ).toBe(false);
    expect(
      siteIdentitySchema.safeParse({
        ...baseIdentity,
        backgroundOpacity: 61,
      }).success,
    ).toBe(false);
  });
});

describe('siteIdentitySchema document watermark opacity range', () => {
  const baseIdentity = {
    name: 'Bolpur Shanti Foundation',
    tagline: 'De-addiction and Rehabilitation Centre',
    establishedYear: 2018,
    logoMediaId: null,
    faviconMediaId: null,
  };

  it('accepts the full inclusive 0–60% range and rejects values outside it', () => {
    expect(
      siteIdentitySchema.safeParse({
        ...baseIdentity,
        documentWatermarkOpacity: 0,
      }).success,
    ).toBe(true);
    expect(
      siteIdentitySchema.safeParse({
        ...baseIdentity,
        documentWatermarkOpacity: 60,
      }).success,
    ).toBe(true);
    expect(
      siteIdentitySchema.safeParse({
        ...baseIdentity,
        documentWatermarkOpacity: -1,
      }).success,
    ).toBe(false);
    expect(
      siteIdentitySchema.safeParse({
        ...baseIdentity,
        documentWatermarkOpacity: 61,
      }).success,
    ).toBe(false);
  });
});

describe('SettingsService', () => {
  it('resolves saved crop metadata for public background and announcement images', async () => {
    const desktopId = '10000000-0000-4000-8000-000000000001';
    const mobileId = '10000000-0000-4000-8000-000000000002';
    const bannerId = '10000000-0000-4000-8000-000000000003';
    const watermarkId = '10000000-0000-4000-8000-000000000004';
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'site_identity',
            valueJson: {
              backgroundImageDesktopMediaId: desktopId,
              backgroundImageMobileMediaId: mobileId,
              documentWatermarkMediaId: watermarkId,
              documentWatermarkOpacity: 65,
            },
          },
          {
            key: 'announcement_banner',
            valueJson: { backgroundImageMediaId: bannerId },
          },
        ]),
      },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: desktopId,
            publicUrl: 'https://cdn.example/desktop.webp',
            focusX: 52,
            focusY: 21,
            zoom: 1.4,
          },
          {
            id: mobileId,
            publicUrl: 'https://cdn.example/mobile.webp',
            focusX: 50,
            focusY: 14,
            zoom: 1.8,
          },
          {
            id: bannerId,
            publicUrl: 'https://cdn.example/banner.webp',
            focusX: 63,
            focusY: 30,
            zoom: 1.2,
          },
          {
            id: watermarkId,
            publicUrl: 'https://cdn.example/watermark.webp',
            focusX: 50,
            focusY: 50,
            zoom: 1,
          },
        ]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const pub = await service.getPublicSettings();
    expect(pub.site_identity.backgroundImageDesktopFocus).toEqual({
      focusX: 52,
      focusY: 21,
      zoom: 1.4,
    });
    expect(pub.site_identity.backgroundImageMobileFocus).toEqual({
      focusX: 50,
      focusY: 14,
      zoom: 1.8,
    });
    expect(pub.announcement_banner.backgroundImageFocus).toEqual({
      focusX: 63,
      focusY: 30,
      zoom: 1.2,
    });
    expect(pub.site_identity.documentWatermarkMediaId).toBe(watermarkId);
    expect(pub.site_identity.documentWatermarkUrl).toBe(
      'https://cdn.example/watermark.webp',
    );
    expect(pub.site_identity.documentWatermarkOpacity).toBe(60);
  });

  it('masks bankDetails in public settings when bankDetailsAuthorized is false', async () => {
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'donation_info',
            valueJson: {
              enabled: true,
              introText: 'Support us',
              bankDetailsAuthorized: false,
              bankDetails: {
                accountName: 'Should Be Hidden',
                accountNumber: '123456',
                ifscCode: 'SBIN0001',
                bankName: 'SBI',
              },
            },
          },
        ]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const pub = await service.getPublicSettings();
    expect(pub.donation_info.bankDetailsAuthorized).toBe(false);
    expect(pub.donation_info.bankDetails).toBeNull();
  });

  it('publishes authority fields when saved site identity uses legacy chairman keys', async () => {
    const signatureId = '77777777-7777-4777-8777-777777777777';
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'site_identity',
            valueJson: {
              chairmanName: 'Dr. Legacy Name',
              chairmanDesignation: 'Director',
              chairmanSignatureMediaId: signatureId,
            },
          },
        ]),
      },
      mediaAsset: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: signatureId, publicUrl: 'https://cdn.example/authority.png' },
          ]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const pub = await service.getPublicSettings();
    expect(pub.site_identity.authorityName).toBe('Dr. Legacy Name');
    expect(pub.site_identity.authorityDesignation).toBe('Director');
    expect(pub.site_identity.authoritySignatureMediaId).toBe(signatureId);
    expect(pub.site_identity.authoritySignatureUrl).toBe(
      'https://cdn.example/authority.png',
    );
    expect(pub.site_identity).not.toHaveProperty('chairmanName');
    expect(pub.site_identity).not.toHaveProperty('chairmanDesignation');
    expect(pub.site_identity).not.toHaveProperty('chairmanSignatureMediaId');
  });

  it('throws 404 NotFoundException for unknown setting key', async () => {
    const service = new SettingsService(
      {} as unknown as PrismaService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.updateSetting(
        'unknown_key',
        { foo: 'bar' },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects unknown fields, empty payloads, and unauthorized bank details with 422', async () => {
    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.updateSetting('contact_info', {}, ADMIN_ACTOR, CLIENT_INFO),
    ).rejects.toThrow(ZodValidationException);

    await expect(
      service.updateSetting(
        'contact_info',
        { unexpectedField: 'oops' },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);

    await expect(
      service.updateSetting(
        'donation_info',
        {
          bankDetailsAuthorized: false,
          bankDetails: {
            accountName: 'BSF',
            accountNumber: '123456',
            ifscCode: 'SBIN0001',
            bankName: 'SBI',
          },
        },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);

    await expect(
      service.updateSetting(
        'announcement_banner',
        { ctaUrl: 'javascript:alert(1)' },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);

    await expect(
      service.updateSetting(
        'announcement_banner',
        {
          enabled: true,
          text: 'Opacity validation',
          ctaLabel: null,
          ctaUrl: null,
          backgroundImageOpacity: 61,
        },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);

    await expect(
      service.updateSetting(
        'contact_info',
        {
          googleMapsEmbedUrl:
            '<iframe src="https://www.google.com/maps/embed?pb=test"></iframe>',
        },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);
  });

  it('exposes the default Google Maps embed URL and link when contact_info is not yet saved', async () => {
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const pub = await service.getPublicSettings();
    expect(pub.contact_info.googleMapsEmbedUrl).toBe(
      'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3654.310120557326!2d87.71118007518461!3d23.66486517872858!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x39f9c3334eabb141%3A0x456045241e5031f1!2sBolpur%20Shanti%20Foundation!5e0!3m2!1sen!2sin!4v1798196181078!5m2!1sen!2sin',
    );
    expect(pub.contact_info.googleMapsLink).toBe(
      'https://maps.app.goo.gl/Hx8QxezjzisvRviJ6',
    );
    expect(pub.announcement_banner.backgroundImageOpacity).toBe(25);
  });

  it('rejects missing mediaAsset references on site_identity updates', async () => {
    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.updateSetting(
        'site_identity',
        { logoMediaId: '44444444-4444-4444-8444-444444444444' },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('persists validated partial update, logs WEBSITE_SETTING_UPDATED, and revalidates settings tag', async () => {
    const now = new Date();
    const recordAudit = vi.fn().mockResolvedValue({});
    const revalidateTags = vi.fn().mockResolvedValue(true);

    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue({
          id: '55555555-5555-4555-8555-555555555555',
          key: 'contact_info',
          valueJson: {
            address: 'Old Address',
            city: 'Bolpur',
            district: 'Birbhum',
            state: 'West Bengal',
            phones: ['+910000000000'],
            whatsappNumber: '+910000000000',
            email: 'info@bsf.local',
            officeHours: 'Mon-Fri',
            googleMapsEmbedUrl: '',
            googleMapsLink: '',
          },
        }),
        upsert: vi.fn(
          async ({ update }: { update: { valueJson: unknown } }) => ({
            id: '55555555-5555-4555-8555-555555555555',
            key: 'contact_info',
            valueJson: update.valueJson,
            updatedById: ADMIN_ACTOR.id,
            updatedAt: now,
          }),
        ),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: recordAudit } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    const updated = await service.updateSetting(
      'contact_info',
      { officeHours: 'Mon-Sat 9 AM - 6 PM' },
      ADMIN_ACTOR,
      CLIENT_INFO,
    );

    expect(updated.key).toBe('contact_info');
    expect(updated.valueJson.officeHours).toBe('Mon-Sat 9 AM - 6 PM');
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'WEBSITE_SETTING_UPDATED',
        resourceType: 'WEBSITE_SETTING',
      }),
    );
    expect(revalidateTags).toHaveBeenCalledWith(['settings']);
  });

  it('accepts authority fields and canonicalizes legacy saved site identity keys', async () => {
    const now = new Date();
    const upsert = vi.fn(
      async ({ update }: { update: { valueJson: unknown } }) => ({
        id: '55555555-5555-4555-8555-555555555555',
        key: 'site_identity',
        valueJson: update.valueJson,
        updatedById: ADMIN_ACTOR.id,
        updatedAt: now,
      }),
    );
    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue({
          id: '55555555-5555-4555-8555-555555555555',
          key: 'site_identity',
          valueJson: {
            chairmanName: 'Dr. Legacy Name',
            chairmanDesignation: 'Director',
            chairmanSignatureMediaId: null,
          },
        }),
        upsert,
      },
    } as unknown as PrismaService;
    const service = new SettingsService(
      prisma,
      { record: vi.fn().mockResolvedValue({}) } as unknown as AuditLogsService,
      {
        revalidateTags: vi.fn().mockResolvedValue(true),
      } as unknown as RevalidationService,
    );

    const saved = await service.updateSetting(
      'site_identity',
      { authorityDesignation: 'Executive Director' },
      ADMIN_ACTOR,
      CLIENT_INFO,
    );

    expect(saved.valueJson.authorityName).toBe('Dr. Legacy Name');
    expect(saved.valueJson.authorityDesignation).toBe('Executive Director');
    expect(saved.valueJson.authoritySignatureMediaId).toBeNull();
    expect(saved.valueJson).not.toHaveProperty('chairmanName');
    expect(saved.valueJson).not.toHaveProperty('chairmanDesignation');
    expect(saved.valueJson).not.toHaveProperty('chairmanSignatureMediaId');
    expect(upsert).toHaveBeenCalledOnce();
  });

  it('resolves upiQrImageUrl when bankDetailsAuthorized is true and validates upiQrMediaId asset existence', async () => {
    const qrAssetId = '66666666-6666-4666-8666-666666666666';
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'donation_info',
            valueJson: {
              enabled: true,
              introText: 'Support us',
              bankDetailsAuthorized: true,
              bankDetails: {
                accountName: 'Bolpur Shanti Foundation',
                accountNumber: '1234567890',
                ifscCode: 'SBIN0001234',
                bankName: 'State Bank of India',
                upiId: 'bsf@sbi',
                upiQrMediaId: qrAssetId,
              },
            },
          },
        ]),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      mediaAsset: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { id: qrAssetId, publicUrl: 'https://cdn.example/qr.webp' },
          ])
          .mockResolvedValueOnce([]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const pub = await service.getPublicSettings();
    expect(pub.donation_info.bankDetails?.upiQrMediaId).toBe(qrAssetId);
    expect(pub.donation_info.bankDetails?.upiQrImageUrl).toBe(
      'https://cdn.example/qr.webp',
    );

    await expect(
      service.updateSetting(
        'donation_info',
        {
          enabled: true,
          introText: 'Support us',
          bankDetailsAuthorized: true,
          bankDetails: {
            accountName: 'Bolpur Shanti Foundation',
            accountNumber: '1234567890',
            ifscCode: 'SBIN0001234',
            bankName: 'State Bank of India',
            upiQrMediaId: '77777111-7777-4777-8777-777777777777',
          },
        },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('resolves announcement_banner backgroundImageUrl and validates backgroundImageMediaId', async () => {
    const bannerAssetId = '88888888-8888-4888-8888-888888888888';
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'announcement_banner',
            valueJson: {
              enabled: true,
              text: 'Awareness Workshop Saturday',
              ctaLabel: 'Details',
              ctaUrl: '/announcements',
              backgroundImageMediaId: bannerAssetId,
              backgroundImageOpacity: 34,
            },
          },
        ]),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      mediaAsset: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { id: bannerAssetId, publicUrl: 'https://cdn.example/banner.webp' },
          ])
          .mockResolvedValueOnce([]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const pub = await service.getPublicSettings();
    expect(pub.announcement_banner.backgroundImageMediaId).toBe(bannerAssetId);
    expect(pub.announcement_banner.backgroundImageUrl).toBe(
      'https://cdn.example/banner.webp',
    );
    expect(pub.announcement_banner.backgroundImageOpacity).toBe(34);

    await expect(
      service.updateSetting(
        'announcement_banner',
        {
          enabled: true,
          text: 'Updated notice',
          backgroundImageMediaId: '99999111-9999-4999-8999-999999999999',
        },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('resolves site_identity global backgroundImageUrl/backgroundOpacity and rejects low-resolution assets', async () => {
    const bgAssetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const lowResId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'site_identity',
            valueJson: {
              name: 'Bolpur Shanti Foundation',
              tagline: 'De-addiction and Rehabilitation Centre',
              establishedYear: 2018,
              logoMediaId: null,
              faviconMediaId: null,
              backgroundImageMediaId: bgAssetId,
              backgroundOpacity: 16,
            },
          },
        ]),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      mediaAsset: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { id: bgAssetId, publicUrl: 'https://cdn.example/site-bg.webp' },
          ])
          .mockResolvedValueOnce([{ id: lowResId, width: 400, height: 300 }]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const pub = await service.getPublicSettings();
    expect(pub.site_identity.backgroundImageMediaId).toBe(bgAssetId);
    expect(pub.site_identity.backgroundImageUrl).toBe(
      'https://cdn.example/site-bg.webp',
    );
    expect(pub.site_identity.backgroundOpacity).toBe(16);

    await expect(
      service.updateSetting(
        'site_identity',
        { backgroundImageMediaId: lowResId },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(/too low/i);
  });

  it('resolves separate desktop/mobile backgrounds, falls back desktop to legacy image, and validates orientation and resolution', async () => {
    const desktopId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const mobileId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const legacyId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

    const prisma = {
      websiteSetting: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            {
              key: 'site_identity',
              valueJson: {
                name: 'Bolpur Shanti Foundation',
                tagline: 'De-addiction and Rehabilitation Centre',
                establishedYear: 2018,
                logoMediaId: null,
                faviconMediaId: null,
                backgroundImageDesktopMediaId: desktopId,
                backgroundImageMobileMediaId: mobileId,
                backgroundOpacity: 18,
              },
            },
          ])
          .mockResolvedValueOnce([
            {
              key: 'site_identity',
              valueJson: {
                name: 'Bolpur Shanti Foundation',
                tagline: 'De-addiction and Rehabilitation Centre',
                establishedYear: 2018,
                logoMediaId: null,
                faviconMediaId: null,
                backgroundImageMediaId: legacyId,
                backgroundOpacity: 12,
              },
            },
          ]),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      mediaAsset: {
        findMany: vi
          .fn()
          // 1. Both desktop + mobile resolved
          .mockResolvedValueOnce([
            { id: desktopId, publicUrl: 'https://cdn.example/desktop.webp' },
            { id: mobileId, publicUrl: 'https://cdn.example/mobile.webp' },
          ])
          // 2. Legacy fallback into backgroundImageDesktopUrl
          .mockResolvedValueOnce([
            { id: legacyId, publicUrl: 'https://cdn.example/legacy.webp' },
          ])
          // 3. Portrait image rejected for desktop slot
          .mockResolvedValueOnce([{ id: mobileId, width: 720, height: 1280 }])
          // 4. Landscape image rejected for mobile slot
          .mockResolvedValueOnce([{ id: desktopId, width: 1600, height: 900 }])
          // 5. Low-res portrait rejected for mobile slot
          .mockResolvedValueOnce([{ id: mobileId, width: 400, height: 720 }])
          // 6. Low-res landscape rejected for desktop slot
          .mockResolvedValueOnce([{ id: desktopId, width: 850, height: 480 }]),
      },
    } as unknown as PrismaService;

    const service = new SettingsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const both = await service.getPublicSettings();
    expect(both.site_identity.backgroundImageDesktopMediaId).toBe(desktopId);
    expect(both.site_identity.backgroundImageDesktopUrl).toBe(
      'https://cdn.example/desktop.webp',
    );
    expect(both.site_identity.backgroundImageMobileMediaId).toBe(mobileId);
    expect(both.site_identity.backgroundImageMobileUrl).toBe(
      'https://cdn.example/mobile.webp',
    );

    const legacy = await service.getPublicSettings();
    expect(legacy.site_identity.backgroundImageDesktopUrl).toBe(
      'https://cdn.example/legacy.webp',
    );
    expect(legacy.site_identity.backgroundImageMobileUrl).toBeNull();

    await expect(
      service.updateSetting(
        'site_identity',
        { backgroundImageDesktopMediaId: mobileId },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(/landscape orientation/i);

    await expect(
      service.updateSetting(
        'site_identity',
        { backgroundImageMobileMediaId: desktopId },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(/portrait orientation/i);

    await expect(
      service.updateSetting(
        'site_identity',
        { backgroundImageMobileMediaId: mobileId },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(/too low/i);

    await expect(
      service.updateSetting(
        'site_identity',
        { backgroundImageDesktopMediaId: desktopId },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(/too low/i);
  });

  it('defaults site_availability to live, enforces SUPER_ADMIN-only updates, logs toggle, and revalidates', async () => {
    const superActor: AuthenticatedUserView = {
      ...ADMIN_ACTOR,
      id: '22222222-2222-4222-8222-222222222222',
      email: 'super@bsf.local',
      roles: ['SUPER_ADMIN'],
    };
    const upsert = vi.fn().mockImplementation(async ({ create }) => ({
      id: 'set-avail',
      key: create.key,
      valueJson: create.valueJson,
      updatedById: create.updatedById,
      updatedAt: new Date('2026-12-26T15:00:00.000Z'),
    }));
    const prisma = {
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue(null),
        upsert,
      },
      mediaAsset: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const record = vi.fn().mockResolvedValue(undefined);
    const revalidateTags = vi.fn().mockResolvedValue(true);
    const service = new SettingsService(
      prisma,
      { record } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    // Zero-migration default: website is ON when no DB row exists
    const pub = await service.getPublicSettings();
    expect(pub.site_availability).toMatchObject({
      maintenanceMode: false,
      expectedBack: null,
    });

    // Non-SUPER_ADMIN (ADMIN with settings:manage) -> 403 Forbidden
    await expect(
      service.updateSetting(
        'site_availability',
        { maintenanceMode: true },
        ADMIN_ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(upsert).not.toHaveBeenCalled();

    // SUPER_ADMIN invalid empty title -> ZodValidationException
    await expect(
      service.updateSetting(
        'site_availability',
        { maintenanceMode: true, title: '   ' },
        superActor,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ZodValidationException);

    // SUPER_ADMIN turns Website OFF -> upserts, logs toggle, revalidates settings
    const saved = await service.updateSetting(
      'site_availability',
      {
        maintenanceMode: true,
        title: 'Scheduled Update',
        message: 'Back shortly.',
        expectedBack: '6:00 PM IST',
      },
      superActor,
      CLIENT_INFO,
    );
    expect(saved.valueJson).toMatchObject({
      maintenanceMode: true,
      title: 'Scheduled Update',
      message: 'Back shortly.',
      expectedBack: '6:00 PM IST',
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'WEBSITE_MAINTENANCE_MODE_TOGGLED',
        metadata: expect.objectContaining({
          key: 'site_availability',
          maintenanceMode: true,
        }),
      }),
    );
    expect(revalidateTags).toHaveBeenCalledWith(['settings']);
  });
});
