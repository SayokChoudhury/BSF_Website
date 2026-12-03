import { Injectable, NotFoundException } from '@nestjs/common';
import { ContentStatus, type Prisma } from '../../generated/prisma/client.js';
import { getBackendEnv } from '../../config/env.schema.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import type {
  CreatePreviewTokenInput,
  PreviewTokenResponse,
  UpdatePageInput,
  UpdatePageSectionInput,
  WebsitePageView,
} from './pages.schemas.js';
import { signPreviewToken, verifyPreviewToken } from './preview-token.util.js';

const PAGE_SELECT_INCLUDE_PUBLIC = {
  sections: {
    where: { isVisible: true },
    orderBy: [{ displayOrder: 'asc' as const }, { sectionKey: 'asc' as const }],
  },
} satisfies Prisma.WebsitePageInclude;

const PAGE_SELECT_INCLUDE_ALL = {
  sections: {
    orderBy: [{ displayOrder: 'asc' as const }, { sectionKey: 'asc' as const }],
  },
} satisfies Prisma.WebsitePageInclude;

type PageWithSections = Prisma.WebsitePageGetPayload<{
  include: typeof PAGE_SELECT_INCLUDE_ALL;
}>;

function mapPage(
  page: PageWithSections,
  isPreview?: boolean,
): WebsitePageView {
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    seoTitle: page.seoTitle,
    seoDescription: page.seoDescription,
    status: page.status,
    publishedAt: page.publishedAt?.toISOString() ?? null,
    updatedById: page.updatedById,
    createdAt: page.createdAt.toISOString(),
    updatedAt: page.updatedAt.toISOString(),
    sections: page.sections.map((section) => ({
      id: section.id,
      sectionKey: section.sectionKey,
      heading: section.heading,
      subheading: section.subheading,
      bodyJson: section.bodyJson,
      displayOrder: section.displayOrder,
      isVisible: section.isVisible,
      updatedAt: section.updatedAt.toISOString(),
    })),
    ...(isPreview !== undefined ? { isPreview } : {}),
  };
}

/**
 * Manages CMS website pages, editable page sections, on-demand cache revalidation,
 * and 5-minute HMAC-SHA256 draft preview tokens.
 */
@Injectable()
export class PagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async getPublicPageBySlug(slug: string): Promise<WebsitePageView> {
    const normalizedSlug = slug.trim().toLowerCase();
    const page = await this.prisma.websitePage.findFirst({
      where: {
        slug: normalizedSlug,
        status: ContentStatus.PUBLISHED,
      },
      include: PAGE_SELECT_INCLUDE_PUBLIC,
    });

    if (!page) {
      throw new NotFoundException('Page not found.');
    }

    return mapPage(page);
  }

  async getDraftPreviewPageBySlug(
    slug: string,
    token: string | undefined,
  ): Promise<WebsitePageView> {
    const normalizedSlug = slug.trim().toLowerCase();
    const secret = getBackendEnv().PREVIEW_SECRET;
    verifyPreviewToken(token, 'page', normalizedSlug, secret);

    const page = await this.prisma.websitePage.findUnique({
      where: { slug: normalizedSlug },
      include: PAGE_SELECT_INCLUDE_ALL,
    });

    if (!page) {
      throw new NotFoundException('Page not found.');
    }

    return mapPage(page, true);
  }

  async listAdminPages(): Promise<WebsitePageView[]> {
    const pages = await this.prisma.websitePage.findMany({
      include: PAGE_SELECT_INCLUDE_ALL,
      orderBy: { slug: 'asc' },
    });

    return pages.map((page) => mapPage(page));
  }

  async getAdminPageBySlug(slug: string): Promise<WebsitePageView> {
    const page = await this.findPageBySlugOrThrow(slug);
    return mapPage(page);
  }

  async updatePage(
    slug: string,
    input: UpdatePageInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<WebsitePageView> {
    const existing = await this.findPageBySlugOrThrow(slug);

    const updated = await this.prisma.websitePage.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.seoTitle !== undefined ? { seoTitle: input.seoTitle } : {}),
        ...(input.seoDescription !== undefined
          ? { seoDescription: input.seoDescription }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updatedById: actor.id,
      },
      include: PAGE_SELECT_INCLUDE_ALL,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'PAGE_UPDATED',
      resourceType: 'WEBSITE_PAGE',
      resourceId: updated.id,
      metadata: {
        slug: updated.slug,
        status: updated.status,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (
      existing.status === ContentStatus.PUBLISHED ||
      updated.status === ContentStatus.PUBLISHED
    ) {
      await this.revalidation.revalidateTags(['pages', `page:${updated.slug}`]);
    }

    return mapPage(updated);
  }

  async updatePageSection(
    slug: string,
    sectionKey: string,
    input: UpdatePageSectionInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<WebsitePageView> {
    const existingPage = await this.findPageBySlugOrThrow(slug);
    const normalizedKey = sectionKey.trim();

    const section = await this.prisma.pageSection.findUnique({
      where: {
        pageId_sectionKey: {
          pageId: existingPage.id,
          sectionKey: normalizedKey,
        },
      },
      select: { id: true },
    });

    if (!section) {
      throw new NotFoundException(
        `Section "${normalizedKey}" not found on page "${existingPage.slug}".`,
      );
    }

    const updatedPage = await this.prisma.$transaction(async (tx) => {
      await tx.pageSection.update({
        where: { id: section.id },
        data: {
          ...(input.heading !== undefined ? { heading: input.heading } : {}),
          ...(input.subheading !== undefined
            ? { subheading: input.subheading }
            : {}),
          ...(input.bodyJson !== undefined
            ? { bodyJson: input.bodyJson as Prisma.InputJsonValue }
            : {}),
          ...(input.displayOrder !== undefined
            ? { displayOrder: input.displayOrder }
            : {}),
          ...(input.isVisible !== undefined
            ? { isVisible: input.isVisible }
            : {}),
        },
      });

      return tx.websitePage.update({
        where: { id: existingPage.id },
        data: {
          updatedById: actor.id,
          ...(input.saveAsDraft ? { status: ContentStatus.DRAFT } : {}),
        },
        include: PAGE_SELECT_INCLUDE_ALL,
      });
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'PAGE_SECTION_UPDATED',
      resourceType: 'PAGE_SECTION',
      resourceId: section.id,
      metadata: {
        pageSlug: updatedPage.slug,
        sectionKey: normalizedKey,
        savedAsDraft: Boolean(input.saveAsDraft),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (
      updatedPage.status === ContentStatus.PUBLISHED ||
      existingPage.status === ContentStatus.PUBLISHED
    ) {
      await this.revalidation.revalidateTags([
        'pages',
        `page:${updatedPage.slug}`,
      ]);
    }

    return mapPage(updatedPage);
  }

  async publishPage(
    slug: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<WebsitePageView> {
    const existing = await this.findPageBySlugOrThrow(slug);

    const published = await this.prisma.websitePage.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
        updatedById: actor.id,
      },
      include: PAGE_SELECT_INCLUDE_ALL,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'PAGE_PUBLISHED',
      resourceType: 'WEBSITE_PAGE',
      resourceId: published.id,
      metadata: {
        slug: published.slug,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags([
      'pages',
      `page:${published.slug}`,
    ]);

    return mapPage(published);
  }

  async unpublishPage(
    slug: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<WebsitePageView> {
    const existing = await this.findPageBySlugOrThrow(slug);

    const unpublished = await this.prisma.websitePage.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.UNPUBLISHED,
        updatedById: actor.id,
      },
      include: PAGE_SELECT_INCLUDE_ALL,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'PAGE_UNPUBLISHED',
      resourceType: 'WEBSITE_PAGE',
      resourceId: unpublished.id,
      metadata: {
        slug: unpublished.slug,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags([
      'pages',
      `page:${unpublished.slug}`,
    ]);

    return mapPage(unpublished);
  }

  async createPreviewToken(
    input: CreatePreviewTokenInput,
  ): Promise<PreviewTokenResponse> {
    if (input.entityType === 'page') {
      await this.findPageBySlugOrThrow(input.slug);
    } else if (input.entityType === 'service') {
      const service = await this.prisma.service.findFirst({
        where: { slug: input.slug, deletedAt: null },
        select: { id: true },
      });
      if (!service) {
        throw new NotFoundException('Service not found.');
      }
    } else if (input.entityType === 'blog') {
      const article = await this.prisma.blogArticle.findFirst({
        where: { slug: input.slug, deletedAt: null },
        select: { id: true },
      });
      if (!article) {
        throw new NotFoundException('Blog article not found.');
      }
    } else {
      const announcement = await this.prisma.announcement.findFirst({
        where: { slug: input.slug, deletedAt: null },
        select: { id: true },
      });
      if (!announcement) {
        throw new NotFoundException('Announcement not found.');
      }
    }

    const env = getBackendEnv();
    const { token, expiresAt } = signPreviewToken(
      input.entityType,
      input.slug,
      env.PREVIEW_SECRET,
    );
    const frontendOrigin = env.FRONTEND_ORIGIN.replace(/\/+$/, '');
    const previewUrl = `${frontendOrigin}/api/preview?entityType=${encodeURIComponent(input.entityType)}&slug=${encodeURIComponent(input.slug)}&token=${encodeURIComponent(token)}`;

    return {
      token,
      entityType: input.entityType,
      slug: input.slug,
      expiresAt: expiresAt.toISOString(),
      previewUrl,
    };
  }

  private async findPageBySlugOrThrow(slug: string): Promise<PageWithSections> {
    const normalizedSlug = slug.trim().toLowerCase();
    const page = await this.prisma.websitePage.findUnique({
      where: { slug: normalizedSlug },
      include: PAGE_SELECT_INCLUDE_ALL,
    });
    if (!page) {
      throw new NotFoundException(`Page "${normalizedSlug}" not found.`);
    }
    return page;
  }
}
