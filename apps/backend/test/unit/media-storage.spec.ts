import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import sharp from 'sharp';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import {
  MAX_MEDIA_UPLOAD_BYTES,
  updateMediaBodySchema,
} from '../../src/modules/media/media.schemas.js';
import { MediaService } from '../../src/modules/media/media.service.js';

const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Test Admin',
  lastLoginAt: null,
  roles: ['ADMIN'],
  permissions: ['content:read_draft', 'media:upload', 'media:delete'],
};

const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
const ASSET_ID = '33333333-3333-4333-8333-333333333333';

describe('MediaService', () => {
  it('validates and persists image focus and zoom metadata', async () => {
    expect(() =>
      updateMediaBodySchema.parse({ focusX: 101, focusY: 22, zoom: 1.7 }),
    ).toThrow();
    expect(() => updateMediaBodySchema.parse({ zoom: 3.1 })).toThrow();
    expect(() => updateMediaBodySchema.parse({})).toThrow();

    const now = new Date();
    const updatedAsset = {
      id: ASSET_ID,
      storageKey: 'media/staff/2026/12/person.webp',
      publicUrl: 'https://media.example/person.webp',
      originalFilename: 'person.jpg',
      mimeType: 'image/webp',
      sizeBytes: 1200,
      width: 800,
      height: 1200,
      focusX: 46,
      focusY: 22,
      zoom: 1.7,
      altText: 'Staff portrait',
      category: 'staff',
      consentVerified: true,
      uploadedById: ACTOR.id,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    const update = vi.fn().mockResolvedValue(updatedAsset);
    const record = vi.fn();
    const service = new MediaService(
      {
        mediaAsset: {
          findFirst: vi.fn().mockResolvedValue({ id: ASSET_ID }),
          update,
        },
      } as unknown as PrismaService,
      {} as unknown as ObjectStorageService,
      { record } as unknown as AuditLogsService,
    );

    const result = await service.updateMedia(
      ASSET_ID,
      updateMediaBodySchema.parse({ focusX: 46, focusY: 22, zoom: 1.7 }),
      ACTOR,
      CLIENT_INFO,
    );

    expect(update).toHaveBeenCalledWith({
      where: { id: ASSET_ID },
      data: { focusX: 46, focusY: 22, zoom: 1.7 },
    });
    expect(result).toMatchObject({ focusX: 46, focusY: 22, zoom: 1.7 });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'MEDIA_ASSET_UPDATED',
        metadata: expect.objectContaining({ focusX: 46, focusY: 22, zoom: 1.7 }),
      }),
    );
  });

  it('rejects missing files and files exceeding 5 MB with 400 BadRequestException', async () => {
    const service = new MediaService(
      {} as unknown as PrismaService,
      {} as unknown as ObjectStorageService,
      {} as unknown as AuditLogsService,
    );

    await expect(
      service.uploadMedia(
        undefined,
        { altText: 'Test', category: 'gallery', consentVerified: false },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);

    const oversizedBuffer = Buffer.alloc(MAX_MEDIA_UPLOAD_BYTES + 1, 0xff);
    await expect(
      service.uploadMedia(
        {
          fieldname: 'file',
          originalname: 'huge.jpg',
          encoding: '7bit',
          mimetype: 'image/jpeg',
          buffer: oversizedBuffer,
          size: oversizedBuffer.byteLength,
        },
        { altText: 'Too big', category: 'gallery', consentVerified: false },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a .txt file renamed to .jpg using magic-byte verification', async () => {
    const service = new MediaService(
      {} as unknown as PrismaService,
      {} as unknown as ObjectStorageService,
      {} as unknown as AuditLogsService,
    );

    const textPayload = Buffer.from('not really a jpeg image payload', 'utf8');

    await expect(
      service.uploadMedia(
        {
          fieldname: 'file',
          originalname: 'malicious.jpg',
          encoding: '7bit',
          mimetype: 'image/jpeg',
          buffer: textPayload,
          size: textPayload.byteLength,
        },
        { altText: 'Disguised file', category: 'gallery', consentVerified: false },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('converts valid JPEG to WebP, resizes >1920px, strips EXIF, stores object, and records audit log', async () => {
    const jpegWithExif = await sharp({
      create: {
        width: 2200,
        height: 400,
        channels: 3,
        background: { r: 30, g: 95, b: 91 },
      },
    })
      .withMetadata({
        exif: { IFD0: { Make: 'TestCamera', Software: 'GPS Embedded' } },
      })
      .jpeg()
      .toBuffer();

    let uploadedBody: Buffer | undefined;
    const storage = {
      uploadObject: vi.fn(
        async (input: { key: string; body: Buffer; contentType: string }) => {
          uploadedBody = input.body;
          return {
            key: input.key,
            publicUrl: `http://localhost:9000/bsf-media/${input.key}`,
          };
        },
      ),
    } as unknown as ObjectStorageService;

    const createdAt = new Date();
    const prisma = {
      mediaAsset: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: ASSET_ID,
          ...data,
          createdAt,
          updatedAt: createdAt,
          deletedAt: null,
        })),
      },
    } as unknown as PrismaService;
    const recordAudit = vi.fn().mockResolvedValue({});
    const auditLogs = {
      record: recordAudit,
    } as unknown as AuditLogsService;

    const service = new MediaService(prisma, storage, auditLogs);
    const result = await service.uploadMedia(
      {
        fieldname: 'file',
        originalname: 'campus.jpg',
        encoding: '7bit',
        mimetype: 'image/jpeg',
        buffer: jpegWithExif,
        size: jpegWithExif.byteLength,
      },
      {
        altText: 'Campus wellness center',
        category: 'Gallery Photos!',
        consentVerified: true,
      },
      ACTOR,
      CLIENT_INFO,
    );

    expect(result.mimeType).toBe('image/webp');
    expect(result.category).toBe('gallery-photos');
    expect(result.width).toBe(1920);
    expect(uploadedBody).toBeDefined();

    const outputMeta = await sharp(uploadedBody!).metadata();
    expect(outputMeta.format).toBe('webp');
    expect(outputMeta.width).toBe(1920);
    expect(outputMeta.exif).toBeUndefined();
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'MEDIA_ASSET_UPLOADED',
        resourceType: 'MEDIA_ASSET',
        resourceId: ASSET_ID,
      }),
    );
  });

  it('blocks deletion with 409 Conflict when referenced by published content', async () => {
    const now = new Date();
    const prisma = {
      mediaAsset: {
        findFirst: vi.fn().mockResolvedValue({
          id: ASSET_ID,
          storageKey: 'media/gallery/2026/12/sample.webp',
          publicUrl: 'http://localhost:9000/bsf-media/media/gallery/2026/12/sample.webp',
          originalFilename: 'sample.jpg',
          mimeType: 'image/webp',
          sizeBytes: 1200,
          width: 800,
          height: 600,
          altText: 'Sample',
          category: 'gallery',
          consentVerified: true,
          uploadedById: ACTOR.id,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }),
      },
      service: { count: vi.fn() },
      staffMember: { count: vi.fn() },
      galleryItem: { count: vi.fn() },
      announcement: { count: vi.fn() },
      blogArticle: { count: vi.fn() },
      websiteSetting: { findMany: vi.fn() },
      $transaction: vi.fn().mockResolvedValue([1, 0, 0, 0, 0, []]),
    } as unknown as PrismaService;

    const service = new MediaService(
      prisma,
      {} as unknown as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      service.deleteMedia(ASSET_ID, ACTOR, CLIENT_INFO),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects corrupted binary files carrying a PNG magic header and preserves aspect ratio for small WebP images', async () => {
    const service = new MediaService(
      {
        mediaAsset: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            id: ASSET_ID,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null,
          })),
        },
      } as unknown as PrismaService,
      {
        uploadObject: vi.fn(async ({ key }: { key: string }) => ({
          key,
          publicUrl: `http://localhost:9000/bsf-media/${key}`,
        })),
      } as unknown as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const pngHeaderCorruptBody = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0xff, 0xff,
    ]);
    await expect(
      service.uploadMedia(
        {
          fieldname: 'file',
          originalname: 'broken.png',
          encoding: '7bit',
          mimetype: 'image/png',
          buffer: pngHeaderCorruptBody,
          size: pngHeaderCorruptBody.byteLength,
        },
        { altText: 'Corrupt image', category: 'gallery', consentVerified: false },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(UnprocessableEntityException);

    const smallPng = await sharp({
      create: {
        width: 400,
        height: 200,
        channels: 4,
        background: { r: 20, g: 120, b: 100, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const uploaded = await service.uploadMedia(
      {
        fieldname: 'file',
        originalname: 'banner-small.png',
        encoding: '7bit',
        mimetype: 'image/png',
        buffer: smallPng,
        size: smallPng.byteLength,
      },
      { altText: 'Small image', category: 'banners', consentVerified: false },
      ACTOR,
      CLIENT_INFO,
    );

    expect(uploaded.width).toBe(400);
    expect(uploaded.height).toBe(200);
    expect(uploaded.mimeType).toBe('image/webp');
  });

  it('rejects low-resolution background uploads and downscales oversized background images cleanly', async () => {
    const service = new MediaService(
      {
        mediaAsset: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            id: ASSET_ID,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null,
          })),
        },
      } as unknown as PrismaService,
      {
        uploadObject: vi.fn(async ({ key }: { key: string }) => ({
          key,
          publicUrl: `http://localhost:9000/bsf-media/${key}`,
        })),
      } as unknown as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const tinyBg = await sharp({
      create: {
        width: 400,
        height: 300,
        channels: 3,
        background: { r: 238, g: 244, b: 243 },
      },
    })
      .png()
      .toBuffer();

    await expect(
      service.uploadMedia(
        {
          fieldname: 'file',
          originalname: 'tiny-bg.png',
          encoding: '7bit',
          mimetype: 'image/png',
          buffer: tinyBg,
          size: tinyBg.byteLength,
        },
        { altText: 'Tiny bg', category: 'backgrounds', consentVerified: false },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(UnprocessableEntityException);

    const hugeBg = await sharp({
      create: {
        width: 2800,
        height: 1600,
        channels: 3,
        background: { r: 238, g: 244, b: 243 },
      },
    })
      .png()
      .toBuffer();

    const uploaded = await service.uploadMedia(
      {
        fieldname: 'file',
        originalname: 'huge-bg.png',
        encoding: '7bit',
        mimetype: 'image/png',
        buffer: hugeBg,
        size: hugeBg.byteLength,
      },
      { altText: 'Sanctuary bg', category: 'backgrounds', consentVerified: false },
      ACTOR,
      CLIENT_INFO,
    );

    expect(uploaded.width).toBeLessThanOrEqual(1920);
    expect(uploaded.height).toBeLessThanOrEqual(1280);
    expect(uploaded.mimeType).toBe('image/webp');
  });

  it('enforces landscape orientation on backgrounds and portrait orientation/resolution on backgrounds-mobile', async () => {
    const service = new MediaService(
      {
        mediaAsset: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            id: ASSET_ID,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null,
          })),
        },
      } as unknown as PrismaService,
      {
        uploadObject: vi.fn(async ({ key }: { key: string }) => ({
          key,
          publicUrl: `http://localhost:9000/bsf-media/${key}`,
        })),
      } as unknown as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const portraitBg = await sharp({
      create: {
        width: 1080,
        height: 1920,
        channels: 3,
        background: { r: 238, g: 244, b: 243 },
      },
    })
      .png()
      .toBuffer();

    // Portrait rejected for desktop backgrounds
    await expect(
      service.uploadMedia(
        {
          fieldname: 'file',
          originalname: 'portrait-wrong.png',
          encoding: '7bit',
          mimetype: 'image/png',
          buffer: portraitBg,
          size: portraitBg.byteLength,
        },
        { altText: 'Portrait bg', category: 'backgrounds', consentVerified: false },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'IMAGE_ORIENTATION_INVALID' }),
    });

    // Oversized portrait accepted and downscaled cleanly for backgrounds-mobile
    const hugePortrait = await sharp({
      create: {
        width: 1600,
        height: 2800,
        channels: 3,
        background: { r: 238, g: 244, b: 243 },
      },
    })
      .png()
      .toBuffer();
    const uploadedMobile = await service.uploadMedia(
      {
        fieldname: 'file',
        originalname: 'mobile-bg.png',
        encoding: '7bit',
        mimetype: 'image/png',
        buffer: hugePortrait,
        size: hugePortrait.byteLength,
      },
      {
        altText: 'Mobile sanctuary bg',
        category: 'backgrounds-mobile',
        consentVerified: false,
      },
      ACTOR,
      CLIENT_INFO,
    );
    expect(uploadedMobile.width).toBeLessThanOrEqual(1280);
    expect(uploadedMobile.height).toBeLessThanOrEqual(1920);
    expect(uploadedMobile.height!).toBeGreaterThan(uploadedMobile.width!);
    expect(uploadedMobile.mimeType).toBe('image/webp');

    // Landscape rejected for backgrounds-mobile
    const landscapeBg = await sharp({
      create: {
        width: 1600,
        height: 900,
        channels: 3,
        background: { r: 238, g: 244, b: 243 },
      },
    })
      .png()
      .toBuffer();
    await expect(
      service.uploadMedia(
        {
          fieldname: 'file',
          originalname: 'landscape-wrong.png',
          encoding: '7bit',
          mimetype: 'image/png',
          buffer: landscapeBg,
          size: landscapeBg.byteLength,
        },
        {
          altText: 'Wrong orientation',
          category: 'backgrounds-mobile',
          consentVerified: false,
        },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'IMAGE_ORIENTATION_INVALID' }),
    });

    // Low-res portrait rejected with portrait recommendation message
    const tinyPortrait = await sharp({
      create: {
        width: 400,
        height: 700,
        channels: 3,
        background: { r: 238, g: 244, b: 243 },
      },
    })
      .png()
      .toBuffer();
    await expect(
      service.uploadMedia(
        {
          fieldname: 'file',
          originalname: 'tiny-portrait.png',
          encoding: '7bit',
          mimetype: 'image/png',
          buffer: tinyPortrait,
          size: tinyPortrait.byteLength,
        },
        {
          altText: 'Tiny portrait',
          category: 'backgrounds-mobile',
          consentVerified: false,
        },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(/1080×1920px portrait/);
  });

  it('blocks deletion when referenced by backgroundImageDesktopMediaId or backgroundImageMobileMediaId', async () => {
    const now = new Date();
    const assetRow = {
      id: ASSET_ID,
      storageKey: 'media/backgrounds-mobile/2026/12/sample.webp',
      publicUrl:
        'http://localhost:9000/bsf-media/media/backgrounds-mobile/2026/12/sample.webp',
      originalFilename: 'mobile.webp',
      mimeType: 'image/webp',
      sizeBytes: 1200,
      width: 720,
      height: 1280,
      altText: 'Mobile bg',
      category: 'backgrounds-mobile',
      consentVerified: false,
      uploadedById: ACTOR.id,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    for (const field of [
      'backgroundImageDesktopMediaId',
      'backgroundImageMobileMediaId',
    ] as const) {
      const prisma = {
        mediaAsset: { findFirst: vi.fn().mockResolvedValue(assetRow) },
        service: { count: vi.fn() },
        staffMember: { count: vi.fn() },
        galleryItem: { count: vi.fn() },
        announcement: { count: vi.fn() },
        blogArticle: { count: vi.fn() },
        websiteSetting: { findMany: vi.fn() },
        $transaction: vi.fn().mockResolvedValue([
          0,
          0,
          0,
          0,
          0,
          [{ valueJson: { [field]: ASSET_ID } }],
        ]),
      } as unknown as PrismaService;

      const service = new MediaService(
        prisma,
        {} as unknown as ObjectStorageService,
        { record: vi.fn() } as unknown as AuditLogsService,
      );

      await expect(
        service.deleteMedia(ASSET_ID, ACTOR, CLIENT_INFO),
      ).rejects.toThrow(ConflictException);
    }
  });

  it('blocks deletion of media referenced by donation_info, announcement_banner, and documentWatermarkMediaId (HIGH-C4)', async () => {
    const settingFindMany = vi.fn();
    const deleteObject = vi.fn();
    const now = new Date();
    const asset = {
      id: ASSET_ID,
      storageKey: 'media/settings/2026/12/live.webp',
      publicUrl: 'http://localhost:9000/bsf-media/media/settings/2026/12/live.webp',
      originalFilename: 'live.png',
      mimeType: 'image/webp',
      sizeBytes: 900,
      width: 400,
      height: 400,
      altText: 'Live asset',
      category: 'brand',
      consentVerified: true,
      uploadedById: ACTOR.id,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const cases = [
      { valueJson: { documentWatermarkMediaId: ASSET_ID } },
      { valueJson: { backgroundImageMediaId: ASSET_ID } },
      { valueJson: { bankDetails: { upiQrMediaId: ASSET_ID } } },
    ];

    for (const row of cases) {
      const prisma = {
        mediaAsset: { findFirst: vi.fn().mockResolvedValue(asset) },
        service: { count: vi.fn() },
        staffMember: { count: vi.fn() },
        galleryItem: { count: vi.fn() },
        announcement: { count: vi.fn() },
        blogArticle: { count: vi.fn() },
        websiteSetting: { findMany: settingFindMany },
        $transaction: vi.fn().mockResolvedValue([0, 0, 0, 0, 0, [row]]),
      } as unknown as PrismaService;

      const service = new MediaService(
        prisma,
        { deleteObject } as unknown as ObjectStorageService,
        { record: vi.fn() } as unknown as AuditLogsService,
      );

      await expect(
        service.deleteMedia(ASSET_ID, ACTOR, CLIENT_INFO),
      ).rejects.toThrow(ConflictException);
      expect(settingFindMany).toHaveBeenCalledWith({
        where: {
          key: {
            in: [
              'site_identity',
              'seo_defaults',
              'donation_info',
              'announcement_banner',
            ],
          },
        },
        select: { valueJson: true },
      });
    }
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it('checks all non-deleted content rows including DRAFT/UNPUBLISHED before deleting media (POST-M5)', async () => {
    const now = new Date();
    const serviceCount = vi.fn();
    const staffCount = vi.fn();
    const galleryCount = vi.fn();
    const announcementCount = vi.fn();
    const blogCount = vi.fn();
    const prisma = {
      mediaAsset: {
        findFirst: vi.fn().mockResolvedValue({
          id: ASSET_ID,
          storageKey: 'media/blog/2026/12/draft.webp',
          publicUrl: 'http://localhost:9000/bsf-media/media/blog/2026/12/draft.webp',
          originalFilename: 'draft.webp',
          mimeType: 'image/webp',
          sizeBytes: 900,
          width: 400,
          height: 400,
          altText: 'Draft cover',
          category: 'blog',
          consentVerified: true,
          uploadedById: ACTOR.id,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }),
      },
      service: { count: serviceCount },
      staffMember: { count: staffCount },
      galleryItem: { count: galleryCount },
      announcement: { count: announcementCount },
      blogArticle: { count: blogCount },
      websiteSetting: { findMany: vi.fn() },
      $transaction: vi.fn().mockResolvedValue([0, 0, 0, 0, 1, []]),
    } as unknown as PrismaService;

    const service = new MediaService(
      prisma,
      {} as unknown as ObjectStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      service.deleteMedia(ASSET_ID, ACTOR, CLIENT_INFO),
    ).rejects.toThrow(ConflictException);
    expect(serviceCount).toHaveBeenCalledWith({
      where: { coverMediaId: ASSET_ID, deletedAt: null },
    });
    expect(staffCount).toHaveBeenCalledWith({
      where: { photoMediaId: ASSET_ID, deletedAt: null },
    });
    expect(galleryCount).toHaveBeenCalledWith({
      where: { mediaId: ASSET_ID, deletedAt: null },
    });
    expect(announcementCount).toHaveBeenCalledWith({
      where: { coverMediaId: ASSET_ID, deletedAt: null },
    });
    expect(blogCount).toHaveBeenCalledWith({
      where: { coverMediaId: ASSET_ID, deletedAt: null },
    });
  });
});
