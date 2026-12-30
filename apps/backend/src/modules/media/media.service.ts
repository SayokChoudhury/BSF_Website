import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import sharp from 'sharp';
import {
  ContentStatus,
  type MediaAsset,
  type Prisma,
} from '../../generated/prisma/client.js';
import { validateAndOptimizeImageToWebp } from '../../infrastructure/media/image-optimization.util.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { RevalidationService } from '../../infrastructure/revalidation/revalidation.service.js';
import { ObjectStorageService } from '../../infrastructure/storage/object-storage.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import {
  type ListMediaQueryInput,
  MAX_IMAGE_WIDTH_PX,
  type MediaAssetView,
  type UpdateMediaBodyInput,
  type UploadedImageFile,
  type UploadMediaBodyInput,
} from './media.schemas.js';

function sanitizeSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 48) : 'general';
}

function sanitizeFilename(raw: string): string {
  const base = Array.from(basename(raw || 'upload.bin'))
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('');
  return (base || 'upload.bin').slice(0, 255);
}

function mapMediaAsset(asset: MediaAsset): MediaAssetView {
  return {
    id: asset.id,
    storageKey: asset.storageKey,
    publicUrl: asset.publicUrl,
    originalFilename: asset.originalFilename,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    width: asset.width,
    height: asset.height,
    focusX: asset.focusX ?? 50,
    focusY: asset.focusY ?? 50,
    zoom: asset.zoom ?? 1,
    altText: asset.altText,
    category: asset.category,
    consentVerified: asset.consentVerified,
    uploadedById: asset.uploadedById,
    createdAt: asset.createdAt.toISOString(),
    updatedAt: asset.updatedAt.toISOString(),
  };
}

function settingsReferenceMedia(valueJson: unknown, mediaId: string): boolean {
  if (typeof valueJson !== 'object' || valueJson === null) {
    return false;
  }
  const obj = valueJson as Record<string, unknown>;
  const bank =
    typeof obj.bankDetails === 'object' && obj.bankDetails !== null
      ? (obj.bankDetails as Record<string, unknown>)
      : null;
  return (
    obj.logoMediaId === mediaId ||
    obj.faviconMediaId === mediaId ||
    obj.authoritySignatureMediaId === mediaId ||
    obj.chairmanSignatureMediaId === mediaId ||
    obj.documentWatermarkMediaId === mediaId ||
    obj.ogImageMediaId === mediaId ||
    obj.backgroundImageMediaId === mediaId ||
    obj.backgroundImageDesktopMediaId === mediaId ||
    obj.backgroundImageMobileMediaId === mediaId ||
    bank?.upiQrMediaId === mediaId
  );
}

/**
 * Validates, optimizes (WebP + EXIF strip), stores, and manages media assets.
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorageService,
    private readonly auditLogs: AuditLogsService,
    @Optional() private readonly revalidation?: RevalidationService,
  ) {
    const rawCacheMb = Number.parseInt(
      process.env.SHARP_MEMORY_CACHE_MB ?? '20',
      10,
    );
    const rawConcurrency = Number.parseInt(
      process.env.SHARP_CONCURRENCY ?? '1',
      10,
    );
    sharp.cache({
      memory: Number.isNaN(rawCacheMb) ? 20 : Math.max(0, rawCacheMb),
      files: 0,
      items: 20,
    });
    sharp.concurrency(
      Number.isNaN(rawConcurrency) ? 1 : Math.max(1, Math.min(8, rawConcurrency)),
    );
  }

  async listMedia(query: ListMediaQueryInput): Promise<{
    data: MediaAssetView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const where: Prisma.MediaAssetWhereInput = {
      deletedAt: null,
      ...(query.category
        ? { category: { equals: query.category, mode: 'insensitive' } }
        : {}),
      ...(query.consentVerified !== undefined
        ? { consentVerified: query.consentVerified }
        : {}),
      ...(query.search
        ? {
          OR: [
            { altText: { contains: query.search, mode: 'insensitive' } },
            {
              originalFilename: {
                contains: query.search,
                mode: 'insensitive',
              },
            },
            { category: { contains: query.search, mode: 'insensitive' } },
          ],
        }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [assets, total] = await this.prisma.$transaction([
      this.prisma.mediaAsset.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.mediaAsset.count({ where }),
    ]);

    return {
      data: assets.map(mapMediaAsset),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async uploadMedia(
    file: UploadedImageFile | undefined,
    input: UploadMediaBodyInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<MediaAssetView> {
    const safeCategory = sanitizeSegment(input.category);
    const isDesktopBackgroundCategory =
      safeCategory === 'backgrounds' || safeCategory === 'background';
    const isMobileBackgroundCategory =
      safeCategory === 'backgrounds-mobile' ||
      safeCategory === 'background-mobile';
    const processed = await validateAndOptimizeImageToWebp(file, {
      maxWidth: isMobileBackgroundCategory ? 1280 : MAX_IMAGE_WIDTH_PX,
      maxHeight: isDesktopBackgroundCategory
        ? 1280
        : isMobileBackgroundCategory
          ? MAX_IMAGE_WIDTH_PX
          : MAX_IMAGE_WIDTH_PX,
      fit: 'inside',
      ...(isDesktopBackgroundCategory
        ? {
          minWidth: 960,
          minHeight: 540,
          orientation: 'landscape' as const,
          quality: 80,
        }
        : isMobileBackgroundCategory
          ? {
            minWidth: 540,
            minHeight: 960,
            orientation: 'portrait' as const,
            quality: 80,
          }
          : { quality: 82 }),
      label: isDesktopBackgroundCategory
        ? 'desktop background image'
        : isMobileBackgroundCategory
          ? 'mobile background image'
          : 'image file',
    });

    const now = new Date();
    const year = String(now.getUTCFullYear());
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    const storageKey = `media/${safeCategory}/${year}/${month}/${randomUUID()}.webp`;

    const uploaded = await this.storage.uploadObject({
      key: storageKey,
      body: processed.buffer,
      contentType: 'image/webp',
    });

    let asset: MediaAsset;
    try {
      asset = await this.prisma.mediaAsset.create({
        data: {
          storageKey: uploaded.key,
          publicUrl: uploaded.publicUrl,
          originalFilename: sanitizeFilename(file?.originalname ?? 'upload.bin'),
          mimeType: 'image/webp',
          sizeBytes: processed.info.size,
          width: processed.info.width,
          height: processed.info.height,
          altText: input.altText.trim(),
          category: safeCategory,
          consentVerified: input.consentVerified,
          uploadedById: actor.id,
        },
      });
    } catch (error) {
      await this.storage.deleteObject(uploaded.key);
      throw error;
    }

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'MEDIA_ASSET_UPLOADED',
      resourceType: 'MEDIA_ASSET',
      resourceId: asset.id,
      metadata: {
        storageKey: asset.storageKey,
        category: asset.category,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
        width: asset.width,
        height: asset.height,
        consentVerified: asset.consentVerified,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return mapMediaAsset(asset);
  }

  async updateMedia(
    id: string,
    input: UpdateMediaBodyInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<MediaAssetView> {
    const existing = await this.findActiveAssetOrThrow(id);

    const updated = await this.prisma.mediaAsset.update({
      where: { id: existing.id },
      data: {
        ...(input.altText !== undefined ? { altText: input.altText.trim() } : {}),
        ...(input.category !== undefined
          ? { category: sanitizeSegment(input.category) }
          : {}),
        ...(input.consentVerified !== undefined
          ? { consentVerified: input.consentVerified }
          : {}),
        ...(input.focusX !== undefined ? { focusX: input.focusX } : {}),
        ...(input.focusY !== undefined ? { focusY: input.focusY } : {}),
        ...(input.zoom !== undefined ? { zoom: input.zoom } : {}),
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'MEDIA_ASSET_UPDATED',
      resourceType: 'MEDIA_ASSET',
      resourceId: updated.id,
      metadata: {
        altText: updated.altText,
        category: updated.category,
        consentVerified: updated.consentVerified,
        focusX: updated.focusX,
        focusY: updated.focusY,
        zoom: updated.zoom,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    await this.revalidation?.revalidateTags([
      'pages',
      'services',
      'staff',
      'gallery',
      'announcements',
      'blog',
      'settings',
    ]);

    return mapMediaAsset(updated);
  }

  async deleteMedia(
    id: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.findActiveAssetOrThrow(id);
    await this.assertNotReferencedByPublishedContent(existing.id);

    await this.prisma.mediaAsset.update({
      where: { id: existing.id },
      data: { deletedAt: new Date() },
    });

    await this.storage.deleteObject(existing.storageKey);

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'MEDIA_ASSET_DELETED',
      resourceType: 'MEDIA_ASSET',
      resourceId: existing.id,
      metadata: {
        storageKey: existing.storageKey,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { deleted: true, id: existing.id };
  }

  private async findActiveAssetOrThrow(id: string): Promise<MediaAsset> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id, deletedAt: null },
    });
    if (!asset) {
      throw new NotFoundException('Media asset not found.');
    }
    return asset;
  }

  private async assertNotReferencedByPublishedContent(
    mediaId: string,
  ): Promise<void> {
    const [
      serviceCount,
      staffCount,
      galleryCount,
      announcementCount,
      blogCount,
      settingsRows,
    ] = await this.prisma.$transaction([
      this.prisma.service.count({
        where: {
          coverMediaId: mediaId,
          status: ContentStatus.PUBLISHED,
          deletedAt: null,
        },
      }),
      this.prisma.staffMember.count({
        where: {
          photoMediaId: mediaId,
          status: ContentStatus.PUBLISHED,
          deletedAt: null,
        },
      }),
      this.prisma.galleryItem.count({
        where: {
          mediaId,
          status: ContentStatus.PUBLISHED,
          deletedAt: null,
        },
      }),
      this.prisma.announcement.count({
        where: {
          coverMediaId: mediaId,
          status: ContentStatus.PUBLISHED,
          deletedAt: null,
        },
      }),
      this.prisma.blogArticle.count({
        where: {
          coverMediaId: mediaId,
          status: ContentStatus.PUBLISHED,
          deletedAt: null,
        },
      }),
      this.prisma.websiteSetting.findMany({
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
      }),
    ]);

    const referencedBySettings = settingsRows.some((row) =>
      settingsReferenceMedia(row.valueJson, mediaId),
    );

    if (
      serviceCount +
      staffCount +
      galleryCount +
      announcementCount +
      blogCount >
      0 ||
      referencedBySettings
    ) {
      throw new ConflictException(
        'Cannot delete media asset because it is referenced by published content or website settings.',
      );
    }
  }
}
