import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ContentStatus } from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import {
  PREVIEW_TOKEN_TTL_MS,
  updatePageSectionSchema,
} from '../../src/modules/pages/pages.schemas.js';
import { PagesService } from '../../src/modules/pages/pages.service.js';
import {
  signPreviewToken,
  verifyPreviewToken,
} from '../../src/modules/pages/preview-token.util.js';

const SECRET = 'super-secret-preview-signing-key-with-at-least-32-chars';
const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'cm@bsf.local',
  fullName: 'Content Manager',
  lastLoginAt: null,
  roles: ['CONTENT_MANAGER'],
  permissions: ['content:read_draft', 'content:write', 'content:publish'],
};
const CLIENT_INFO = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('HMAC Preview Token Utility', () => {
  it('signs and verifies a valid 5-minute preview token for matching entityType and slug', () => {
    const now = 1_700_000_000_000;
    const { token, expiresAt } = signPreviewToken('page', 'about', SECRET, now);

    expect(expiresAt.getTime()).toBe(now + PREVIEW_TOKEN_TTL_MS);

    const payload = verifyPreviewToken(
      token,
      'page',
      'about',
      SECRET,
      now + 60_000,
    );
    expect(payload.slug).toBe('about');
    expect(payload.entityType).toBe('page');
  });

  it('rejects expired, tampered, or mismatched-slug preview tokens with 401 Unauthorized', () => {
    const now = 1_700_000_000_000;
    const { token } = signPreviewToken('page', 'about', SECRET, now);

    // Expired after 5 minutes
    expect(() =>
      verifyPreviewToken(
        token,
        'page',
        'about',
        SECRET,
        now + PREVIEW_TOKEN_TTL_MS + 1,
      ),
    ).toThrow(UnauthorizedException);

    // Slug mismatch
    expect(() =>
      verifyPreviewToken(token, 'page', 'contact', SECRET, now + 1000),
    ).toThrow(UnauthorizedException);

    // Tampered signature
    const [body, sig] = token.split('.');
    const flipped = `${body}.${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
    expect(() =>
      verifyPreviewToken(flipped, 'page', 'about', SECRET, now + 1000),
    ).toThrow(UnauthorizedException);

    // Wrong secret
    expect(() =>
      verifyPreviewToken(token, 'page', 'about', 'wrong-secret', now + 1000),
    ).toThrow(UnauthorizedException);
  });
});

describe('PagesService', () => {
  it('throws 404 NotFoundException when public page is missing or not published', async () => {
    const prisma = {
      websitePage: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const service = new PagesService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
      { revalidateTags: vi.fn() } as unknown as RevalidationService,
    );

    await expect(service.getPublicPageBySlug('about')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('publishes page, records PAGE_PUBLISHED audit log, and revalidates page tags', async () => {
    const now = new Date();
    const pageId = '22222222-2222-4222-8222-222222222222';
    const basePage = {
      id: pageId,
      slug: 'about',
      title: 'About Us',
      seoTitle: 'About Us',
      seoDescription: 'About BSF',
      status: ContentStatus.DRAFT,
      publishedAt: null,
      updatedById: ACTOR.id,
      createdAt: now,
      updatedAt: now,
      sections: [],
    };

    const recordAudit = vi.fn().mockResolvedValue({});
    const revalidateTags = vi.fn().mockResolvedValue(true);
    const prisma = {
      websitePage: {
        findUnique: vi.fn().mockResolvedValue(basePage),
        update: vi.fn().mockResolvedValue({
          ...basePage,
          status: ContentStatus.PUBLISHED,
          publishedAt: now,
        }),
      },
    } as unknown as PrismaService;

    const service = new PagesService(
      prisma,
      { record: recordAudit } as unknown as AuditLogsService,
      { revalidateTags } as unknown as RevalidationService,
    );

    const published = await service.publishPage('about', ACTOR, CLIENT_INFO);
    expect(published.status).toBe(ContentStatus.PUBLISHED);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PAGE_PUBLISHED',
        resourceType: 'WEBSITE_PAGE',
        resourceId: pageId,
      }),
    );
    expect(revalidateTags).toHaveBeenCalledWith(['pages', 'page:about']);
  });

  it('allows updating heading/subheading when section bodyJson is an empty object {}', () => {
    const parsed = updatePageSectionSchema.safeParse({
      heading: 'Donation & Support Enquiry',
      subheading: 'Updated subheading for support enquiries.',
      bodyJson: {},
      displayOrder: 4,
      isVisible: true,
    });
    expect(parsed.success).toBe(true);
  });
});
