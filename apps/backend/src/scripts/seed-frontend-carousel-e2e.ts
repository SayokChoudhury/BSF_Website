import { PrismaPg } from '@prisma/adapter-pg';
import {
  AnnouncementType,
  ContentStatus,
  GalleryCategory,
  GalleryMediaType,
  PrismaClient,
} from '../generated/prisma/client.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'DATABASE_URL is required to seed frontend carousel E2E fixtures.',
  );
}

const parsedDatabaseUrl = new URL(databaseUrl);
const databaseName = parsedDatabaseUrl.pathname
  .replace(/^\/+/, '')
  .toLowerCase();
const isLocalDatabase = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
  parsedDatabaseUrl.hostname.toLowerCase(),
);
if (!isLocalDatabase || !databaseName.includes('test')) {
  throw new Error(
    `[Frontend E2E fixture safety guard] Refusing to seed host="${parsedDatabaseUrl.hostname}" database="${databaseName}". A local test database is required.`,
  );
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

const now = new Date();
const publishedAt = new Date(now.getTime() - 60_000);

const galleryMediaFixtures = [
  {
    storageKey: 'e2e/frontend-carousel/campus-one.webp',
    filename: 'e2e-campus-one.webp',
    altText: 'E2E fixture: campus common area',
  },
  {
    storageKey: 'e2e/frontend-carousel/campus-two.webp',
    filename: 'e2e-campus-two.webp',
    altText: 'E2E fixture: campus garden',
  },
  {
    storageKey: 'e2e/frontend-carousel/activity-one.webp',
    filename: 'e2e-activity-one.webp',
    altText: 'E2E fixture: group activity room',
  },
  {
    storageKey: 'e2e/frontend-carousel/activity-two.webp',
    filename: 'e2e-activity-two.webp',
    altText: 'E2E fixture: awareness programme room',
  },
] as const;

async function seedFixtures(): Promise<void> {
  const mediaByKey = new Map<string, string>();

  for (const [index, fixture] of galleryMediaFixtures.entries()) {
    const media = await prisma.mediaAsset.upsert({
      where: { storageKey: fixture.storageKey },
      update: {
        publicUrl: `http://localhost:9000/bsf-media/${fixture.storageKey}`,
        originalFilename: fixture.filename,
        altText: fixture.altText,
        category: 'e2e-carousel',
        consentVerified: true,
        deletedAt: null,
      },
      create: {
        storageKey: fixture.storageKey,
        publicUrl: `http://localhost:9000/bsf-media/${fixture.storageKey}`,
        originalFilename: fixture.filename,
        mimeType: 'image/webp',
        sizeBytes: 2048,
        width: 1280,
        height: 960,
        altText: fixture.altText,
        category: 'e2e-carousel',
        consentVerified: true,
      },
    });
    mediaByKey.set(fixture.storageKey, media.id);

    const category =
      index < 2
        ? GalleryCategory.INFRASTRUCTURE
        : GalleryCategory.ACTIVITIES;
    const title =
      index < 2
        ? `E2E Carousel Campus ${index + 1}`
        : `E2E Carousel Activity ${index - 1}`;

    await prisma.galleryItem.upsert({
      where: {
        id: `f1000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      },
      update: {
        title,
        caption: 'Automated browser-test fixture; not public content.',
        category,
        mediaType: GalleryMediaType.IMAGE,
        mediaId: media.id,
        consentVerified: true,
        displayOrder: index + 1,
        status: ContentStatus.PUBLISHED,
        publishedAt,
        deletedAt: null,
      },
      create: {
        id: `f1000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        title,
        caption: 'Automated browser-test fixture; not public content.',
        category,
        mediaType: GalleryMediaType.IMAGE,
        mediaId: media.id,
        consentVerified: true,
        displayOrder: index + 1,
        status: ContentStatus.PUBLISHED,
        publishedAt,
      },
    });
  }

  const announcementCoverMedia = await prisma.mediaAsset.upsert({
    where: { storageKey: 'e2e/frontend-carousel/announcement-cover.webp' },
    update: {
      publicUrl: '/images/site-background-default.webp',
      originalFilename: 'e2e-announcement-cover.webp',
      altText: 'E2E fixture announcement cover image',
      category: 'e2e-carousel',
      consentVerified: true,
      focusX: 38,
      focusY: 42,
      zoom: 1.1,
      deletedAt: null,
    },
    create: {
      storageKey: 'e2e/frontend-carousel/announcement-cover.webp',
      publicUrl: '/images/site-background-default.webp',
      originalFilename: 'e2e-announcement-cover.webp',
      mimeType: 'image/webp',
      sizeBytes: 2048,
      width: 1600,
      height: 900,
      altText: 'E2E fixture announcement cover image',
      category: 'e2e-carousel',
      consentVerified: true,
      focusX: 38,
      focusY: 42,
      zoom: 1.1,
    },
  });

  const services = [
    {
      id: 'f2000000-0000-4000-8000-000000000001',
      slug: 'e2e-carousel-support-one',
      title: 'E2E Carousel Support One',
      summary: 'First automated carousel fixture.',
      description: 'Automated browser-test fixture; not public content.',
      order: 9901,
    },
    {
      id: 'f2000000-0000-4000-8000-000000000002',
      slug: 'e2e-carousel-support-two',
      title: 'E2E Carousel Support Two',
      summary: 'Second automated carousel fixture.',
      description: 'Automated browser-test fixture; not public content.',
      order: 9902,
    },
  ] as const;

  for (const service of services) {
    await prisma.service.upsert({
      where: { id: service.id },
      update: {
        slug: service.slug,
        title: service.title,
        shortSummary: service.summary,
        description: service.description,
        category: 'E2E',
        isClinical: false,
        displayOrder: service.order,
        status: ContentStatus.PUBLISHED,
        publishedAt,
        deletedAt: null,
      },
      create: {
        id: service.id,
        slug: service.slug,
        title: service.title,
        shortSummary: service.summary,
        description: service.description,
        category: 'E2E',
        isClinical: false,
        displayOrder: service.order,
        status: ContentStatus.PUBLISHED,
        publishedAt,
      },
    });
  }

  const testimonials = [
    {
      id: 'f3000000-0000-4000-8000-000000000001',
      authorDisplayName: 'E2E Fixture Family One',
      quote: 'Automated carousel fixture one; this is not a real testimonial.',
      order: 9901,
    },
    {
      id: 'f3000000-0000-4000-8000-000000000002',
      authorDisplayName: 'E2E Fixture Family Two',
      quote: 'Automated carousel fixture two; this is not a real testimonial.',
      order: 9902,
    },
  ] as const;

  for (const testimonial of testimonials) {
    await prisma.testimonial.upsert({
      where: { id: testimonial.id },
      update: {
        authorDisplayName: testimonial.authorDisplayName,
        relationLabel: 'E2E fixture',
        quote: testimonial.quote,
        consentDocumented: true,
        consentReference: 'E2E-CAROUSEL-FIXTURE',
        displayOrder: testimonial.order,
        status: ContentStatus.PUBLISHED,
        publishedAt,
        deletedAt: null,
      },
      create: {
        id: testimonial.id,
        authorDisplayName: testimonial.authorDisplayName,
        relationLabel: 'E2E fixture',
        quote: testimonial.quote,
        consentDocumented: true,
        consentReference: 'E2E-CAROUSEL-FIXTURE',
        displayOrder: testimonial.order,
        status: ContentStatus.PUBLISHED,
        publishedAt,
      },
    });
  }

  const announcements = [
    {
      id: 'f4000000-0000-4000-8000-000000000001',
      slug: 'e2e-carousel-notice-one',
      title: 'E2E Carousel Notice One',
      summary: 'First automated carousel fixture notice.',
      body: 'Automated browser-test fixture; not public content.',
      type: AnnouncementType.NOTICE,
      coverMediaId: announcementCoverMedia.id,
    },
    {
      id: 'f4000000-0000-4000-8000-000000000002',
      slug: 'e2e-carousel-notice-two',
      title: 'E2E Carousel Notice Two',
      summary: 'Second automated carousel fixture notice.',
      body: 'Automated browser-test fixture; not public content.',
      type: AnnouncementType.UPDATE,
      coverMediaId: null,
    },
  ] as const;

  for (const announcement of announcements) {
    await prisma.announcement.upsert({
      where: { id: announcement.id },
      update: {
        slug: announcement.slug,
        title: announcement.title,
        summary: announcement.summary,
        body: announcement.body,
        announcementType: announcement.type,
        coverMediaId: announcement.coverMediaId,
        isPinned: false,
        status: ContentStatus.PUBLISHED,
        publishedAt: now,
        deletedAt: null,
      },
      create: {
        id: announcement.id,
        slug: announcement.slug,
        title: announcement.title,
        summary: announcement.summary,
        body: announcement.body,
        announcementType: announcement.type,
        coverMediaId: announcement.coverMediaId,
        isPinned: false,
        status: ContentStatus.PUBLISHED,
        publishedAt: now,
      },
    });
  }

  if (mediaByKey.size !== galleryMediaFixtures.length) {
    throw new Error(
      'Not all frontend carousel gallery media fixtures were seeded.',
    );
  }
}

try {
  await seedFixtures();
  process.stdout.write('Seeded frontend carousel E2E fixtures.\n');
} finally {
  await prisma.$disconnect();
}
