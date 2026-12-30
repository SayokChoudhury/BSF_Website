import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { sanitizeRichText } from '../../src/common/utils/html-sanitizer.util.js';
import {
  AnnouncementType,
  ContentStatus,
} from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { AnnouncementsService } from '../../src/modules/announcements/announcements.service.js';
import { BlogService } from '../../src/modules/blog/blog.service.js';
import { signPreviewToken } from '../../src/modules/pages/preview-token.util.js';

const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'cm@bsf.local',
  fullName: 'Content Manager',
  lastLoginAt: null,
  roles: ['CONTENT_MANAGER'],
  permissions: ['content:read_draft', 'content:write', 'content:publish'],
};
const RECORD_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('HTML Rich-Text Sanitizer', () => {
  it('strips scripts, iframes, event handlers, and javascript URLs while preserving safe tags', () => {
    const dirty =
      '<p onclick="alert(1)">Welcome to <strong>BSF</strong>.</p>' +
      '<script>fetch("https://evil.test")</script>' +
      '<iframe src="https://evil.test"></iframe>' +
      '<a href="javascript:alert(1)">Bad</a> ' +
      '<a href="https://example.org" target="_blank">Safe</a>';

    const clean = sanitizeRichText(dirty);

    expect(clean).toContain('<p>Welcome to <strong>BSF</strong>.</p>');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain(
      '<a href="https://example.org" target="_blank" rel="noopener noreferrer">Safe</a>',
    );
  });

  it('does not double-escape already-escaped query entities in href URLs (POST-M6)', () => {
    const clean = sanitizeRichText(
      '<a href="https://example.org/search?a=1&b=2&amp;c=3">Link</a>',
    );
    expect(clean).toBe(
      '<a href="https://example.org/search?a=1&amp;b=2&amp;c=3">Link</a>',
    );
    expect(clean).not.toContain('&amp;amp;');
  });
});

describe('AnnouncementsService', () => {
  it('rejects duplicate active slug with 409 ConflictException', async () => {
    const prisma = {
      announcement: {
        findFirst: vi.fn().mockResolvedValue({ id: RECORD_ID }),
      },
    } as unknown as PrismaService;

    const service = new AnnouncementsService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(
      service.createAnnouncement(
        {
          slug: 'existing-notice',
          title: 'Notice Title',
          summary: 'Summary line here.',
          body: 'Detailed announcement body content.',
          announcementType: AnnouncementType.NOTICE,
          isPinned: false,
        },
        ACTOR,
        CLIENT_INFO,
      ),
    ).rejects.toThrow(ConflictException);
  });
});

describe('BlogService Medical Review Gate', () => {
  it('blocks publishing medical-topic blog articles unless medicallyReviewed is true', async () => {
    const now = new Date();
    const prisma = {
      blogArticle: {
        findFirst: vi.fn().mockResolvedValue({
          id: RECORD_ID,
          slug: 'medical-withdrawal-overview',
          title: 'Understanding Medical Withdrawal',
          excerpt: 'Overview of supervised recovery considerations.',
          content: '<p>Educational overview content.</p>',
          topic: 'Medical Care',
          authorName: 'BSF Editorial',
          isMedicalTopic: true,
          medicallyReviewed: false,
          reviewerName: null,
          coverMediaId: null,
          coverMedia: null,
          seoTitle: null,
          seoDescription: null,
          status: ContentStatus.DRAFT,
          publishedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }),
      },
    } as unknown as PrismaService;

    const revalidateTags = vi.fn();
    const service = new BlogService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    await expect(
      service.publishArticle(RECORD_ID, ACTOR, CLIENT_INFO),
    ).rejects.toThrow(BadRequestException);
    expect(revalidateTags).not.toHaveBeenCalled();
  });

  it('publishes reviewed medical article, logs BLOG_ARTICLE_PUBLISHED, and revalidates blog + home', async () => {
    const now = new Date();
    const reviewed = {
      id: RECORD_ID,
      slug: 'medical-withdrawal-overview',
      title: 'Understanding Medical Withdrawal',
      excerpt: 'Overview of supervised recovery considerations.',
      content: '<p>Educational overview content.</p>',
      topic: 'Medical Care',
      authorName: 'BSF Editorial',
      isMedicalTopic: true,
      medicallyReviewed: true,
      reviewerName: 'Dr. Reviewer',
      coverMediaId: null,
      coverMedia: null,
      seoTitle: null,
      seoDescription: null,
      status: ContentStatus.DRAFT,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const recordAudit = vi.fn().mockResolvedValue({});
    const revalidateTags = vi.fn().mockResolvedValue(true);

    const prisma = {
      blogArticle: {
        findFirst: vi.fn().mockResolvedValue(reviewed),
        update: vi.fn().mockResolvedValue({
          ...reviewed,
          status: ContentStatus.PUBLISHED,
          publishedAt: now,
        }),
      },
    } as unknown as PrismaService;

    const service = new BlogService(
      prisma,
      { record: recordAudit } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    const published = await service.publishArticle(
      RECORD_ID,
      ACTOR,
      CLIENT_INFO,
    );
    expect(published.status).toBe(ContentStatus.PUBLISHED);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'BLOG_ARTICLE_PUBLISHED',
        resourceType: 'BLOG_ARTICLE',
        resourceId: RECORD_ID,
      }),
    );
    expect(revalidateTags).toHaveBeenCalledWith(['blog', 'home']);
  });
});

describe('Announcement & Blog Draft Preview (HIGH-C5)', () => {
  const previewSecret = 'unit-test-preview-secret-min-32-characters!!';

  beforeEach(() => {
    vi.stubEnv('PREVIEW_SECRET', previewSecret);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns DRAFT announcement for valid signed token and rejects wrong scope or missing record', async () => {
    const now = new Date();
    const draftAnnouncement = {
      id: RECORD_ID,
      slug: 'draft-notice',
      title: 'Draft Notice',
      summary: 'Draft summary.',
      body: '<p>Draft body.</p>',
      announcementType: AnnouncementType.NOTICE,
      eventStartAt: null,
      coverMediaId: null,
      coverMedia: null,
      isPinned: false,
      status: ContentStatus.DRAFT,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const findFirst = vi.fn().mockResolvedValue(draftAnnouncement);
    const service = new AnnouncementsService(
      { announcement: { findFirst } } as unknown as PrismaService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const { token } = signPreviewToken('announcement', 'draft-notice', previewSecret);
    const preview = await service.getDraftPreviewAnnouncementBySlug(
      'draft-notice',
      token,
    );
    expect(preview.status).toBe(ContentStatus.DRAFT);
    expect(preview.slug).toBe('draft-notice');
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { slug: 'draft-notice', deletedAt: null },
      }),
    );

    const wrongScope = signPreviewToken('blog', 'draft-notice', previewSecret).token;
    await expect(
      service.getDraftPreviewAnnouncementBySlug('draft-notice', wrongScope),
    ).rejects.toThrow(UnauthorizedException);

    findFirst.mockResolvedValueOnce(null);
    await expect(
      service.getDraftPreviewAnnouncementBySlug('draft-notice', token),
    ).rejects.toThrow(NotFoundException);
  });

  it('returns DRAFT blog article for valid signed token and rejects wrong entity scope', async () => {
    const now = new Date();
    const draftArticle = {
      id: RECORD_ID,
      slug: 'draft-article',
      title: 'Draft Article',
      excerpt: 'Draft excerpt.',
      content: '<p>Draft article body.</p>',
      topic: 'Awareness',
      authorName: 'BSF Editorial',
      isMedicalTopic: false,
      medicallyReviewed: false,
      reviewerName: null,
      coverMediaId: null,
      coverMedia: null,
      seoTitle: null,
      seoDescription: null,
      status: ContentStatus.DRAFT,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const findFirst = vi.fn().mockResolvedValue(draftArticle);
    const service = new BlogService(
      { blogArticle: { findFirst } } as unknown as PrismaService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    const { token } = signPreviewToken('blog', 'draft-article', previewSecret);
    const preview = await service.getDraftPreviewArticleBySlug(
      'draft-article',
      token,
    );
    expect(preview.status).toBe(ContentStatus.DRAFT);
    expect(preview.slug).toBe('draft-article');

    const wrongScope = signPreviewToken(
      'announcement',
      'draft-article',
      previewSecret,
    ).token;
    await expect(
      service.getDraftPreviewArticleBySlug('draft-article', wrongScope),
    ).rejects.toThrow(UnauthorizedException);
  });
});
