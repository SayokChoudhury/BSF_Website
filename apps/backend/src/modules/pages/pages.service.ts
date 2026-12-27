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
  PublishedPageSnapshot,
  UpdatePageInput,
  UpdatePageSectionInput,
  WebsitePageView,
} from './pages.schemas.js';
import { sanitizePageSectionBody } from './page-section-content.util.js';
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

const SHARED_SECTION_PAIR_MAP: Record<
  string,
  { targetSlug: string; targetSectionKey: string }
> = {
  'home:mission_vision': {
    targetSlug: 'about',
    targetSectionKey: 'vision_mission',
  },
  'about:vision_mission': {
    targetSlug: 'home',
    targetSectionKey: 'mission_vision',
  },
};

async function syncPairedSection(
  tx: Prisma.TransactionClient,
  sourceSlug: string,
  sourceSection: {
    sectionKey: string;
    heading: string | null;
    subheading: string | null;
    bodyJson: Prisma.JsonValue;
  },
  actorId: string,
): Promise<string | null> {
  const pair =
    SHARED_SECTION_PAIR_MAP[`${sourceSlug}:${sourceSection.sectionKey}`];
  if (!pair) return null;

  const siblingPage = await tx.websitePage.findUnique({
    where: { slug: pair.targetSlug },
    include: PAGE_SELECT_INCLUDE_ALL,
  });
  if (!siblingPage) return null;

  const siblingSection = siblingPage.sections.find(
    (sec) => sec.sectionKey === pair.targetSectionKey,
  );
  if (!siblingSection) return null;

  await tx.pageSection.update({
    where: { id: siblingSection.id },
    data: {
      heading: sourceSection.heading,
      subheading: sourceSection.subheading,
      bodyJson: sourceSection.bodyJson as Prisma.InputJsonValue,
    },
  });

  if (siblingPage.status === ContentStatus.PUBLISHED) {
    const updatedSiblingSections = siblingPage.sections.map((sec) =>
      sec.id === siblingSection.id
        ? {
            ...sec,
            heading: sourceSection.heading,
            subheading: sourceSection.subheading,
            bodyJson: sourceSection.bodyJson,
          }
        : sec,
    );
    const updatedSiblingSnapshot = buildPublishedSnapshot({
      ...siblingPage,
      sections: updatedSiblingSections,
    });
    await tx.websitePage.update({
      where: { id: siblingPage.id },
      data: {
        publishedSnapshotJson:
          updatedSiblingSnapshot as unknown as Prisma.InputJsonValue,
        updatedById: actorId,
      },
    });
  }

  return siblingPage.slug;
}

function buildPublishedSnapshot(
  page: Pick<
    PageWithSections,
    'title' | 'seoTitle' | 'seoDescription' | 'publishedAt' | 'sections'
  >,
  publishedAtOverride?: Date | null,
): PublishedPageSnapshot {
  const sortedSections = [...page.sections].sort(
    (a, b) =>
      a.displayOrder - b.displayOrder ||
      a.sectionKey.localeCompare(b.sectionKey),
  );
  return {
    title: page.title,
    seoTitle: page.seoTitle,
    seoDescription: page.seoDescription,
    publishedAt:
      (publishedAtOverride ?? page.publishedAt)?.toISOString() ?? null,
    sections: sortedSections.map((section) => ({
      sectionKey: section.sectionKey,
      heading: section.heading,
      subheading: section.subheading,
      bodyJson: sanitizePageSectionBody(section.bodyJson),
      displayOrder: section.displayOrder,
      isVisible: section.isVisible,
    })),
  };
}

function parsePublishedSnapshot(raw: unknown): PublishedPageSnapshot | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.title !== 'string' || !Array.isArray(obj.sections)) {
    return null;
  }
  const snapshot = raw as PublishedPageSnapshot;
  return {
    ...snapshot,
    sections: snapshot.sections.map((section) => ({
      ...section,
      bodyJson: sanitizePageSectionBody(section.bodyJson),
    })),
  };
}

function mapPage(
  page: PageWithSections,
  options?: { isPreview?: boolean; includePublishedSnapshot?: boolean },
): WebsitePageView {
  const publishedSnapshotRaw = (page as { publishedSnapshotJson?: unknown })
    .publishedSnapshotJson;
  const publishedSnapshot = options?.includePublishedSnapshot
    ? (parsePublishedSnapshot(publishedSnapshotRaw) ??
      (page.status === ContentStatus.PUBLISHED
        ? buildPublishedSnapshot(page)
        : null))
    : undefined;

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
      bodyJson: sanitizePageSectionBody(section.bodyJson),
      displayOrder: section.displayOrder,
      isVisible: section.isVisible,
      updatedAt: section.updatedAt.toISOString(),
    })),
    ...(options?.includePublishedSnapshot ? { publishedSnapshot } : {}),
    ...(options?.isPreview !== undefined
      ? { isPreview: options.isPreview }
      : {}),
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

    return mapPage(page, {
      isPreview: true,
      includePublishedSnapshot: true,
    });
  }

  async listAdminPages(): Promise<WebsitePageView[]> {
    const pages = await this.prisma.websitePage.findMany({
      include: PAGE_SELECT_INCLUDE_ALL,
      orderBy: { slug: 'asc' },
    });

    return pages.map((page) =>
      mapPage(page, { includePublishedSnapshot: true }),
    );
  }

  async getAdminPageBySlug(slug: string): Promise<WebsitePageView> {
    const page = await this.findPageBySlugOrThrow(slug);
    return mapPage(page, { includePublishedSnapshot: true });
  }

  async updatePage(
    slug: string,
    input: UpdatePageInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<WebsitePageView> {
    const existing = await this.findPageBySlugOrThrow(slug);
    const nextStatus = input.status ?? existing.status;

    let nextSnapshot: Prisma.InputJsonValue | undefined;
    if (
      existing.status === ContentStatus.PUBLISHED &&
      nextStatus === ContentStatus.DRAFT
    ) {
      nextSnapshot = ((existing as { publishedSnapshotJson?: unknown })
        .publishedSnapshotJson ??
        buildPublishedSnapshot(existing)) as Prisma.InputJsonValue;
    } else if (
      existing.status === ContentStatus.PUBLISHED &&
      nextStatus === ContentStatus.PUBLISHED
    ) {
      nextSnapshot = buildPublishedSnapshot({
        ...existing,
        title: input.title ?? existing.title,
        seoTitle:
          input.seoTitle !== undefined ? input.seoTitle : existing.seoTitle,
        seoDescription:
          input.seoDescription !== undefined
            ? input.seoDescription
            : existing.seoDescription,
      }) as unknown as Prisma.InputJsonValue;
    }

    const updated = await this.prisma.websitePage.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.seoTitle !== undefined ? { seoTitle: input.seoTitle } : {}),
        ...(input.seoDescription !== undefined
          ? { seoDescription: input.seoDescription }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(nextSnapshot !== undefined
          ? { publishedSnapshotJson: nextSnapshot }
          : {}),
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

    return mapPage(updated, { includePublishedSnapshot: true });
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
      select: { id: true, bodyJson: true },
    });

    if (!section) {
      throw new NotFoundException(
        `Section "${normalizedKey}" not found on page "${existingPage.slug}".`,
      );
    }

    const nextStatus = input.saveAsDraft
      ? ContentStatus.DRAFT
      : existingPage.status;
    const bodyJson = sanitizePageSectionBody(
      input.bodyJson !== undefined ? input.bodyJson : section.bodyJson,
    );

    let nextSnapshot: Prisma.InputJsonValue | undefined;
    if (
      existingPage.status === ContentStatus.PUBLISHED &&
      nextStatus === ContentStatus.DRAFT
    ) {
      nextSnapshot = (parsePublishedSnapshot(
        (existingPage as { publishedSnapshotJson?: unknown })
          .publishedSnapshotJson,
      ) ??
        buildPublishedSnapshot(
          existingPage,
        )) as unknown as Prisma.InputJsonValue;
    } else if (
      existingPage.status === ContentStatus.PUBLISHED &&
      nextStatus === ContentStatus.PUBLISHED
    ) {
      const mergedSections = existingPage.sections.map((sec) =>
        sec.id === section.id
          ? {
              ...sec,
              heading:
                input.heading !== undefined ? input.heading : sec.heading,
              subheading:
                input.subheading !== undefined
                  ? input.subheading
                  : sec.subheading,
              bodyJson: bodyJson as Prisma.JsonValue,
              displayOrder:
                input.displayOrder !== undefined
                  ? input.displayOrder
                  : sec.displayOrder,
              isVisible:
                input.isVisible !== undefined ? input.isVisible : sec.isVisible,
            }
          : sec,
      );
      nextSnapshot = buildPublishedSnapshot({
        ...existingPage,
        sections: mergedSections,
      }) as unknown as Prisma.InputJsonValue;
    }

    const { savedPage: updatedPage, syncedSlug } =
      await this.prisma.$transaction(async (tx) => {
        const savedSection = await tx.pageSection.update({
          where: { id: section.id },
          data: {
            ...(input.heading !== undefined ? { heading: input.heading } : {}),
            ...(input.subheading !== undefined
              ? { subheading: input.subheading }
              : {}),
            bodyJson: bodyJson as Prisma.InputJsonValue,
            ...(input.displayOrder !== undefined
              ? { displayOrder: input.displayOrder }
              : {}),
            ...(input.isVisible !== undefined
              ? { isVisible: input.isVisible }
              : {}),
          },
        });

        const savedPage = await tx.websitePage.update({
          where: { id: existingPage.id },
          data: {
            updatedById: actor.id,
            ...(input.saveAsDraft ? { status: ContentStatus.DRAFT } : {}),
            ...(nextSnapshot !== undefined
              ? { publishedSnapshotJson: nextSnapshot }
              : {}),
          },
          include: PAGE_SELECT_INCLUDE_ALL,
        });

        const synced =
          savedPage.status === ContentStatus.PUBLISHED
            ? await syncPairedSection(
                tx,
                savedPage.slug,
                savedSection,
                actor.id,
              )
            : null;

        return { savedPage, syncedSlug: synced };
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
        ...(syncedSlug ? { syncedPageSlug: syncedSlug } : {}),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (
      updatedPage.status === ContentStatus.PUBLISHED ||
      existingPage.status === ContentStatus.PUBLISHED
    ) {
      const tags = ['pages', `page:${updatedPage.slug}`];
      if (syncedSlug) {
        tags.push(`page:${syncedSlug}`);
      }
      await this.revalidation.revalidateTags(tags);
    }

    return mapPage(updatedPage, { includePublishedSnapshot: true });
  }

  async publishPage(
    slug: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<WebsitePageView> {
    const existing = await this.findPageBySlugOrThrow(slug);
    const effectivePublishedAt = existing.publishedAt ?? new Date();
    const publishedSnapshot = buildPublishedSnapshot(
      existing,
      effectivePublishedAt,
    );

    const sharedSections = existing.sections.filter((sec) =>
      Boolean(SHARED_SECTION_PAIR_MAP[`${existing.slug}:${sec.sectionKey}`]),
    );

    const syncedSlugs: string[] = [];
    const published =
      sharedSections.length > 0
        ? await this.prisma.$transaction(async (tx) => {
            const page = await tx.websitePage.update({
              where: { id: existing.id },
              data: {
                status: ContentStatus.PUBLISHED,
                publishedAt: effectivePublishedAt,
                publishedSnapshotJson:
                  publishedSnapshot as unknown as Prisma.InputJsonValue,
                updatedById: actor.id,
              },
              include: PAGE_SELECT_INCLUDE_ALL,
            });
            for (const sec of sharedSections) {
              const target = await syncPairedSection(
                tx,
                page.slug,
                sec,
                actor.id,
              );
              if (target) syncedSlugs.push(target);
            }
            return page;
          })
        : await this.prisma.websitePage.update({
            where: { id: existing.id },
            data: {
              status: ContentStatus.PUBLISHED,
              publishedAt: effectivePublishedAt,
              publishedSnapshotJson:
                publishedSnapshot as unknown as Prisma.InputJsonValue,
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
        ...(syncedSlugs.length > 0 ? { syncedPageSlugs: syncedSlugs } : {}),
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags([
      'pages',
      `page:${published.slug}`,
      ...syncedSlugs.map((s) => `page:${s}`),
    ]);

    return mapPage(published, { includePublishedSnapshot: true });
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

    return mapPage(unpublished, { includePublishedSnapshot: true });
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
