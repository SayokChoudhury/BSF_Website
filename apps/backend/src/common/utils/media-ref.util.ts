import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service.js';

/**
 * Shared Prisma select projection for resolving active referenced media assets.
 */
export const ACTIVE_MEDIA_REF_SELECT = {
  id: true,
  publicUrl: true,
  altText: true,
  width: true,
  height: true,
  focusX: true,
  focusY: true,
  zoom: true,
  deletedAt: true,
} as const;

export interface ActiveMediaRefView {
  id: string;
  publicUrl: string;
  altText: string;
  width: number | null;
  height: number | null;
  focusX: number;
  focusY: number;
  zoom: number;
}

export function mapActiveMediaRef(
  media:
    | {
        id: string;
        publicUrl: string;
        altText: string;
        width: number | null;
        height: number | null;
        focusX: number;
        focusY: number;
        zoom: number;
        deletedAt: Date | null;
      }
    | null
    | undefined,
): ActiveMediaRefView | null {
  if (!media || media.deletedAt !== null) {
    return null;
  }
  return {
    id: media.id,
    publicUrl: media.publicUrl,
    altText: media.altText,
    width: media.width,
    height: media.height,
    focusX: media.focusX ?? 50,
    focusY: media.focusY ?? 50,
    zoom: media.zoom ?? 1,
  };
}

/**
 * Validates that an optional mediaAsset UUID points to a non-deleted record.
 */
export async function assertMediaAssetExists(
  prisma: PrismaService,
  mediaId: string | null | undefined,
  fieldName = 'mediaId',
): Promise<void> {
  if (!mediaId) {
    return;
  }
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: mediaId, deletedAt: null },
    select: { id: true },
  });
  if (!asset) {
    throw new BadRequestException(`Referenced ${fieldName} was not found.`);
  }
}
