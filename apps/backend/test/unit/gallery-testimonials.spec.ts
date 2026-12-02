import { BadRequestException } from '@nestjs/common';
import {
  ContentStatus,
  GalleryCategory,
  GalleryMediaType,
} from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { createGalleryItemSchema } from '../../src/modules/gallery/gallery.schemas.js';
import { GalleryService } from '../../src/modules/gallery/gallery.service.js';
import { TestimonialsService } from '../../src/modules/testimonials/testimonials.service.js';

const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'cm@bsf.local',
  fullName: 'Content Manager',
  lastLoginAt: null,
  roles: ['CONTENT_MANAGER'],
  permissions: ['content:read_draft', 'content:write', 'content:publish'],
};
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const MEDIA_ID = '33333333-3333-4333-8333-333333333333';
const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('Gallery & Testimonials Consent Gating', () => {
  it('validates mediaType requirements on createGalleryItemSchema', () => {
    expect(
      createGalleryItemSchema.safeParse({
        title: 'Missing image mediaId',
        category: GalleryCategory.AWARENESS,
        mediaType: GalleryMediaType.IMAGE,
      }).success,
    ).toBe(false);

    expect(
      createGalleryItemSchema.safeParse({
        title: 'Bad video URL',
        category: GalleryCategory.AWARENESS,
        mediaType: GalleryMediaType.VIDEO_EMBED,
        externalVideoUrl: 'javascript:alert(1)',
      }).success,
    ).toBe(false);

    expect(
      createGalleryItemSchema.safeParse({
        title: 'Valid photo',
        category: GalleryCategory.ACTIVITIES,
        mediaType: GalleryMediaType.IMAGE,
        mediaId: MEDIA_ID,
      }).success,
    ).toBe(true);
  });

  it('blocks publishing gallery items unless consentVerified is true', async () => {
    const now = new Date();
    const prisma = {
      galleryItem: {
        findFirst: vi.fn().mockResolvedValue({
          id: ITEM_ID,
          title: 'Unverified Photo',
          caption: null,
          category: GalleryCategory.EVENTS,
          mediaType: GalleryMediaType.IMAGE,
          mediaId: MEDIA_ID,
          media: null,
          externalVideoUrl: null,
          consentVerified: false,
          eventDate: null,
          displayOrder: 0,
          status: ContentStatus.DRAFT,
          publishedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }),
      },
    } as unknown as PrismaService;

    const revalidateTags = vi.fn();
    const service = new GalleryService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    await expect(
      service.publishGalleryItem(ITEM_ID, ACTOR, CLIENT_INFO),
    ).rejects.toThrow(BadRequestException);
    expect(revalidateTags).not.toHaveBeenCalled();
  });

  it('blocks publishing testimonials unless consentDocumented is true and strips consentReference publicly', async () => {
    const now = new Date();
    const prisma = {
      testimonial: {
        findFirst: vi.fn().mockResolvedValue({
          id: ITEM_ID,
          authorDisplayName: 'Family Member (R.D.)',
          relationLabel: 'Parent',
          quote: 'Thank you for supporting our family with respect.',
          consentDocumented: false,
          consentReference: 'INTERNAL-REF-99',
          displayOrder: 1,
          status: ContentStatus.DRAFT,
          publishedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: ITEM_ID,
            authorDisplayName: 'Family Member (R.D.)',
            relationLabel: 'Parent',
            quote: 'Thank you for supporting our family with respect.',
            consentDocumented: true,
            consentReference: 'INTERNAL-REF-99',
            displayOrder: 1,
            status: ContentStatus.PUBLISHED,
            publishedAt: now,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          },
        ]),
      },
    } as unknown as PrismaService;

    const service = new TestimonialsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.publishTestimonial(ITEM_ID, ACTOR, CLIENT_INFO),
    ).rejects.toThrow(BadRequestException);

    const publicList = await service.listPublicTestimonials();
    expect(publicList).toHaveLength(1);
    expect(
      (publicList[0] as unknown as { consentReference?: string })
        .consentReference,
    ).toBeUndefined();
  });
});
