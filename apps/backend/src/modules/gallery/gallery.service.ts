import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ACTIVE_MEDIA_REF_SELECT,
  assertMediaAssetExists,
  mapActiveMediaRef,
} from '../../common/utils/media-ref.util.js';
import {
  ContentStatus,
  GalleryMediaType,
  type Prisma,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import type {
  CreateGalleryItemInput,
  GalleryItemView,
  ListAdminGalleryQueryInput,
  ListPublicGalleryQueryInput,
  UpdateGalleryItemInput,
} from './gallery.schemas.js';

const GALLERY_INCLUDE = {
  media: {
    select: ACTIVE_MEDIA_REF_SELECT,
  },
} satisfies Prisma.GalleryItemInclude;

type GalleryWithMedia = Prisma.GalleryItemGetPayload<{
  include: typeof GALLERY_INCLUDE;
}>;

function mapGalleryItem(row: GalleryWithMedia): GalleryItemView {
  const media = mapActiveMediaRef(row.media);
  return {
    id: row.id,
    title: row.title,
    caption: row.caption,
    category: row.category,
    mediaType: row.mediaType,
    mediaId: media ? row.mediaId : null,
    media,
    externalVideoUrl: row.externalVideoUrl,
    consentVerified: row.consentVerified,
    eventDate: row.eventDate?.toISOString().slice(0, 10) ?? null,
    displayOrder: row.displayOrder,
    status: row.status,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Manages public and administrative gallery items with mandatory informed consent verification.
 */
@Injectable()
export class GalleryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly revalidation: RevalidationService,
  ) {}

  async listPublicGallery(
    query: ListPublicGalleryQueryInput,
  ): Promise<GalleryItemView[]> {
    const rows = await this.prisma.galleryItem.findMany({
      where: {
        status: ContentStatus.PUBLISHED,
        consentVerified: true,
        deletedAt: null,
        ...(query.category ? { category: query.category } : {}),
      },
      include: GALLERY_INCLUDE,
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
    });

    return rows.map(mapGalleryItem);
  }

  async listAdminGallery(query: ListAdminGalleryQueryInput): Promise<{
    data: GalleryItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.GalleryItemWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.consentVerified !== undefined
        ? { consentVerified: query.consentVerified }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.galleryItem.findMany({
        where,
        include: GALLERY_INCLUDE,
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.galleryItem.count({ where }),
    ]);

    return {
      data: rows.map(mapGalleryItem),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAdminGalleryById(id: string): Promise<GalleryItemView> {
    const row = await this.findActiveGalleryOrThrow(id);
    return mapGalleryItem(row);
  }

  async createGalleryItem(
    input: CreateGalleryItemInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<GalleryItemView> {
    await assertMediaAssetExists(this.prisma, input.mediaId, 'mediaId');

    const created = await this.prisma.galleryItem.create({
      data: {
        title: input.title,
        caption: input.caption ?? null,
        category: input.category,
        mediaType: input.mediaType,
        mediaId: input.mediaId ?? null,
        externalVideoUrl: input.externalVideoUrl ?? null,
        consentVerified: input.consentVerified,
        eventDate: input.eventDate ? new Date(input.eventDate) : null,
        displayOrder: input.displayOrder,
        status: ContentStatus.DRAFT,
      },
      include: GALLERY_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'GALLERY_ITEM_CREATED',
      resourceType: 'GALLERY_ITEM',
      resourceId: created.id,
      metadata: {
        category: created.category,
        mediaType: created.mediaType,
        consentVerified: created.consentVerified,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapGalleryItem(created);
  }

  async updateGalleryItem(
    id: string,
    input: UpdateGalleryItemInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<GalleryItemView> {
    const existing = await this.findActiveGalleryOrThrow(id);

    const nextMediaType = input.mediaType ?? existing.mediaType;
    const nextMediaId =
      input.mediaId !== undefined ? input.mediaId : existing.mediaId;
    const nextVideoUrl =
      input.externalVideoUrl !== undefined
        ? input.externalVideoUrl
        : existing.externalVideoUrl;

    if (nextMediaType === GalleryMediaType.IMAGE && !nextMediaId) {
      throw new BadRequestException(
        'mediaId is required when mediaType is IMAGE.',
      );
    }
    if (nextMediaType === GalleryMediaType.VIDEO_EMBED && !nextVideoUrl) {
      throw new BadRequestException(
        'externalVideoUrl is required when mediaType is VIDEO_EMBED.',
      );
    }

    if (input.mediaId !== undefined) {
      await assertMediaAssetExists(this.prisma, input.mediaId, 'mediaId');
    }

    const nextConsentVerified =
      input.consentVerified ?? existing.consentVerified;
    if (existing.status === ContentStatus.PUBLISHED && !nextConsentVerified) {
      throw new BadRequestException(
        'Published gallery items cannot have consentVerified set to false.',
      );
    }

    const updated = await this.prisma.galleryItem.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.caption !== undefined ? { caption: input.caption } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.mediaType !== undefined ? { mediaType: input.mediaType } : {}),
        ...(input.mediaId !== undefined ? { mediaId: input.mediaId } : {}),
        ...(input.externalVideoUrl !== undefined
          ? { externalVideoUrl: input.externalVideoUrl }
          : {}),
        ...(input.consentVerified !== undefined
          ? { consentVerified: input.consentVerified }
          : {}),
        ...(input.eventDate !== undefined
          ? { eventDate: input.eventDate ? new Date(input.eventDate) : null }
          : {}),
        ...(input.displayOrder !== undefined
          ? { displayOrder: input.displayOrder }
          : {}),
      },
      include: GALLERY_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'GALLERY_ITEM_UPDATED',
      resourceType: 'GALLERY_ITEM',
      resourceId: updated.id,
      metadata: {
        consentVerified: updated.consentVerified,
        status: updated.status,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (updated.status === ContentStatus.PUBLISHED) {
      await this.revalidation.revalidateTags(['gallery', 'home']);
    }

    return mapGalleryItem(updated);
  }

  async publishGalleryItem(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<GalleryItemView> {
    const existing = await this.findActiveGalleryOrThrow(id);

    if (!existing.consentVerified) {
      throw new BadRequestException(
        'Gallery items cannot be published without verified informed consent (consentVerified = true).',
      );
    }

    const published = await this.prisma.galleryItem.update({
      where: { id: existing.id },
      data: {
        status: ContentStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
      },
      include: GALLERY_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'GALLERY_ITEM_PUBLISHED',
      resourceType: 'GALLERY_ITEM',
      resourceId: published.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['gallery', 'home']);

    return mapGalleryItem(published);
  }

  async unpublishGalleryItem(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<GalleryItemView> {
    const existing = await this.findActiveGalleryOrThrow(id);

    const unpublished = await this.prisma.galleryItem.update({
      where: { id: existing.id },
      data: { status: ContentStatus.UNPUBLISHED },
      include: GALLERY_INCLUDE,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'GALLERY_ITEM_UNPUBLISHED',
      resourceType: 'GALLERY_ITEM',
      resourceId: unpublished.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation.revalidateTags(['gallery', 'home']);

    return mapGalleryItem(unpublished);
  }

  async deleteGalleryItem(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.findActiveGalleryOrThrow(id);
    const wasPublished = existing.status === ContentStatus.PUBLISHED;

    await this.prisma.galleryItem.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        status: ContentStatus.UNPUBLISHED,
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'GALLERY_ITEM_DELETED',
      resourceType: 'GALLERY_ITEM',
      resourceId: existing.id,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    if (wasPublished) {
      await this.revalidation.revalidateTags(['gallery', 'home']);
    }

    return { deleted: true, id: existing.id };
  }

  private async findActiveGalleryOrThrow(id: string): Promise<GalleryWithMedia> {
    const item = await this.prisma.galleryItem.findFirst({
      where: { id, deletedAt: null },
      include: GALLERY_INCLUDE,
    });
    if (!item) {
      throw new NotFoundException('Gallery item not found.');
    }
    return item;
  }
}
