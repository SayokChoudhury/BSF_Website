import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sanitizeRichText } from '../../common/utils/html-sanitizer.util.js';
import {
  ACTIVE_MEDIA_REF_SELECT,
  assertMediaAssetExists,
  mapActiveMediaRef,
} from '../../common/utils/media-ref.util.js';
import { ContentStatus, type Prisma } from '../../generated/prisma/client.js';
import { getBackendEnv } from '../../config/env.schema.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { verifyPreviewToken } from '../pages/preview-token.util.js';
import type {
  AnnouncementView,
  CreateAnnouncementInput,
  ListAdminAnnouncementsQueryInput,
  ListPublicAnnouncementsQueryInput,
  UpdateAnnouncementInput,
} from './announcements.schemas.js';

const ANNOUNCEMENT_INCLUDE = {
  coverMedia: {
    select: ACTIVE_MEDIA_REF_SELECT,
  },
} satisfies Prisma.AnnouncementInclude;

type AnnouncementWithMedia = Prisma.AnnouncementGetPayload<{
  include: typeof ANNOUNCEMENT_INCLUDE;
}>;

function mapAnnouncement(row: AnnouncementWithMedia): AnnouncementView {
  const coverMedia = mapActiveMediaRef(row.coverMedia);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    body: row.body,
    announcementType: row.announcementType,
    eventStartAt: row.eventStartAt?.toISOString() ?? null,
    coverMediaId: coverMedia ? row.coverMediaId : null,
    coverMedia,
    isPinned: row.isPinned,
    status: row.status,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Manages public and administrative foundation announcements, events, and pinned notices.
 */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async listPublicAnnouncements(
    query: ListPublicAnnouncementsQueryInput,
  ): Promise<{
    data: AnnouncementView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.AnnouncementWhereInput = {
      status: ContentStatus.PUBLISHED,
      deletedAt: null,
      ...(query.announcementType
        ? { announcementType: query.announcementType }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.announcement.findMany({
        where,
        include: ANNOUNCEMENT_INCLUDE,
        orderBy: [
          { isPinned: 'desc' },
          { publishedAt: 'desc' },
          { createdAt: 'desc' },
        ],
        skip,
        take: query.limit,
      }),
      this.prisma.announcement.count({ where }),
    ]);

    return {
      data: rows.map(mapAnnouncement),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getPublicAnnouncementBySlug(slug: string): Promise<AnnouncementView> {
    const item = await this.prisma.announcement.findFirst({
      where: {
        slug: slug.trim().toLowerCase(),
        status: ContentStatus.PUBLISHED,
        deletedAt: null,
      },
      include: ANNOUNCEMENT_INCLUDE,
    });

    if (!item) {
      throw new NotFoundException('Announcement not found.');
    }

    return mapAnnouncement(item);
  }

  async getDraftPreviewAnnouncementBySlug(
    slug: string,
    token: string | undefined,
  ): Promise<AnnouncementView> {
    const normalizedSlug = slug.trim().toLowerCase();
    const secret = getBackendEnv().PREVIEW_SECRET;
    verifyPreviewToken(token, 'announcement', normalizedSlug, secret);

    const item = await this.prisma.announcement.findFirst({
      where: {
        slug: normalizedSlug,
        deletedAt: null,
      },
      include: ANNOUNCEMENT_INCLUDE,
    });

    if (!item) {
      throw new NotFoundException('Announcement not found.');
    }

    return mapAnnouncement(item);
  }

  async listAdminAnnouncements(
    query: ListAdminAnnouncementsQueryInput,
  ): Promise<{
    data: AnnouncementView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.AnnouncementWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.announcementType
        ? { announcementType: query.announcementType }
        : {}),
      ...(query.isPinned !== undefined ? { isPinned: query.isPinned } : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { slug: { contains: query.search, mode: 'insensitive' } },
              { summary: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.announcement.findMany({
        where,
        include: ANNOUNCEMENT_INCLUDE,
        orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.announcement.count({ where }),
    ]);

    return {
      data: rows.map(mapAnnouncement),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAdminAnnouncementById(id: string): Promise<AnnouncementView> {
    const item = await this.findActiveAnnouncementOrThrow(id);
    return mapAnnouncement(item);
  }

  async createAnnouncement(
    input: CreateAnnouncementInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AnnouncementView> {
    await this.assertUniqueActiveSlug(input.slug);
    await assertMediaAssetExists(
      this.prisma,
      input.coverMediaId,
      'coverMediaId',
    );

    const created = await this.prisma.announcement.create({
      data: {
        slug: input.slug,
        title: input.title,
        summary: input.summary,
        body: sanitizeRichText(input.body),
        announcementType: input.announcementType,
        eventStartAt: input.eventStartAt ? new Date(input.eventStartAt) : null,
        coverMediaId: input.coverMediaId ?? null,
        isPinned: input.isPinned,
        status: ContentStatus.DRAFT,
      },
      include: ANNOUNCEMENT_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ANNOUNCEMENT_CREATED',
      resourceType: 'ANNOUNCEMENT',
      resourceId: created.id,
      metadata: {
        slug: created.slug,
        announcementType: created.announcementType,
        isPinned: created.isPinned,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapAnnouncement(created);
  }

  async updateAnnouncement(
    id: string,
    input: UpdateAnnouncementInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AnnouncementView> {
    const existing = await this.findActiveAnnouncementOrThrow(id);

    if (input.slug && input.slug !== existing.slug) {
      await this.assertUniqueActiveSlug(input.slug, existing.id);
    }

    if (input.coverMediaId !== undefined) {
      await assertMediaAssetExists(
        this.prisma,
        input.coverMediaId,
        'coverMediaId',
      );
    }

    const updated = await this.prisma.announcement.update({
      where: { id: existing.id },
      data: {
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.body !== undefined
          ? { body: sanitizeRichText(input.body) }
          : {}),
        ...(input.announcementType !== undefined
          ? { announcementType: input.announcementType }
          : {}),
        ...(input.eventStartAt !== undefined
          ? {
              eventStartAt: input.eventStartAt
                ? new Date(input.eventStartAt)
                : null,
            }
          : {}),
        ...(input.coverMediaId !== undefined
          ? { coverMediaId: input.coverMediaId }
          : {}),
        ...(input.isPinned !== undefined ? { isPinned: input.isPinned } : {}),
      },
      include: ANNOUNCEMENT_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ANNOUNCEMENT_UPDATED',
      resourceType: 'ANNOUNCEMENT',
      resourceId: updated.id,
      metadata: {
        slug: updated.slug,
        status: updated.status,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (updated.status === ContentStatus.PUBLISHED) {
      await this.revalidation.revalidateTags(['announcements', 'home']);
    }

    return mapAnnouncement(updated);
  }

  async publishAnnouncement(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AnnouncementView> {
    const existing = await this.findActiveAnnouncementOrThrow(id);

    const published = await this.prisma.announcement.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
      },
      include: ANNOUNCEMENT_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ANNOUNCEMENT_PUBLISHED',
      resourceType: 'ANNOUNCEMENT',
      resourceId: published.id,
      metadata: { slug: published.slug },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['announcements', 'home']);

    return mapAnnouncement(published);
  }

  async unpublishAnnouncement(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<AnnouncementView> {
    const existing = await this.findActiveAnnouncementOrThrow(id);

    const unpublished = await this.prisma.announcement.update({
      where: { id: existing.id },
      data: { status: ContentStatus.UNPUBLISHED },
      include: ANNOUNCEMENT_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ANNOUNCEMENT_UNPUBLISHED',
      resourceType: 'ANNOUNCEMENT',
      resourceId: unpublished.id,
      metadata: { slug: unpublished.slug },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['announcements', 'home']);

    return mapAnnouncement(unpublished);
  }

  async deleteAnnouncement(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.findActiveAnnouncementOrThrow(id);
    const wasPublished = existing.status === ContentStatus.PUBLISHED;

    await this.prisma.announcement.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        status: ContentStatus.UNPUBLISHED,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'ANNOUNCEMENT_DELETED',
      resourceType: 'ANNOUNCEMENT',
      resourceId: existing.id,
      metadata: { slug: existing.slug },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (wasPublished) {
      await this.revalidation.revalidateTags(['announcements', 'home']);
    }

    return { deleted: true, id: existing.id };
  }

  private async findActiveAnnouncementOrThrow(
    id: string,
  ): Promise<AnnouncementWithMedia> {
    const item = await this.prisma.announcement.findFirst({
      where: { id, deletedAt: null },
      include: ANNOUNCEMENT_INCLUDE,
    });
    if (!item) {
      throw new NotFoundException('Announcement not found.');
    }
    return item;
  }

  private async assertUniqueActiveSlug(
    slug: string,
    excludeId?: string,
  ): Promise<void> {
    const conflict = await this.prisma.announcement.findFirst({
      where: {
        slug,
        deletedAt: null,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });

    if (conflict) {
      throw new ConflictException(
        `An announcement with slug "${slug}" already exists.`,
      );
    }
  }
}
