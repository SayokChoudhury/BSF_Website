import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import type { ActiveMediaRefView } from '../../common/utils/media-ref.util.js';
import {
  ContentStatus,
  GalleryCategory,
  GalleryMediaType,
} from '../../generated/prisma/client.js';

export const galleryUuidParamSchema = z.uuid({
  message: 'Valid gallery item UUID identifier is required.',
});

const galleryCategorySchema = z.enum(
  [
    GalleryCategory.ACTIVITIES,
    GalleryCategory.AWARENESS,
    GalleryCategory.EVENTS,
    GalleryCategory.CELEBRATIONS,
    GalleryCategory.INFRASTRUCTURE,
  ],
  { message: 'Invalid gallery category.' },
);

const galleryMediaTypeSchema = z.enum(
  [GalleryMediaType.IMAGE, GalleryMediaType.VIDEO_EMBED],
  { message: 'mediaType must be IMAGE or VIDEO_EMBED.' },
);

const nullableHttpVideoUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => /^https?:\/\/.+/i.test(val), {
    message: 'externalVideoUrl must be a valid http(s) URL.',
  })
  .nullable();

const optionalIsoDateSchema = z
  .string()
  .trim()
  .min(1)
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: 'eventDate must be a valid ISO date.',
  })
  .nullable()
  .optional();

export const listPublicGalleryQuerySchema = z.object({
  category: galleryCategorySchema.optional(),
});

export const listAdminGalleryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      ContentStatus.DRAFT,
      ContentStatus.PUBLISHED,
      ContentStatus.UNPUBLISHED,
    ])
    .optional(),
  category: galleryCategorySchema.optional(),
  consentVerified: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

export const createGalleryItemSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2, 'Title must be at least 2 characters long.')
      .max(160, 'Title must not exceed 160 characters.'),
    caption: z.string().trim().max(2000).nullable().optional(),
    category: galleryCategorySchema,
    mediaType: galleryMediaTypeSchema.optional().default(GalleryMediaType.IMAGE),
    mediaId: z
      .uuid({ message: 'mediaId must be a valid UUID.' })
      .nullable()
      .optional(),
    externalVideoUrl: nullableHttpVideoUrlSchema.optional(),
    consentVerified: z.boolean().optional().default(false),
    eventDate: optionalIsoDateSchema,
    displayOrder: z.coerce.number().int().min(0).max(10000).optional().default(0),
  })
  .refine(
    (data) =>
      data.mediaType !== GalleryMediaType.IMAGE || Boolean(data.mediaId),
    {
      message: 'mediaId is required when mediaType is IMAGE.',
      path: ['mediaId'],
    },
  )
  .refine(
    (data) =>
      data.mediaType !== GalleryMediaType.VIDEO_EMBED ||
      Boolean(data.externalVideoUrl),
    {
      message: 'externalVideoUrl is required when mediaType is VIDEO_EMBED.',
      path: ['externalVideoUrl'],
    },
  );

export const updateGalleryItemSchema = z
  .object({
    title: z.string().trim().min(2).max(160).optional(),
    caption: z.string().trim().max(2000).nullable().optional(),
    category: galleryCategorySchema.optional(),
    mediaType: galleryMediaTypeSchema.optional(),
    mediaId: z
      .uuid({ message: 'mediaId must be a valid UUID.' })
      .nullable()
      .optional(),
    externalVideoUrl: nullableHttpVideoUrlSchema.optional(),
    consentVerified: z.boolean().optional(),
    eventDate: optionalIsoDateSchema,
    displayOrder: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one field to update.',
  });

export type ListPublicGalleryQueryInput = z.infer<
  typeof listPublicGalleryQuerySchema
>;
export type ListAdminGalleryQueryInput = z.infer<
  typeof listAdminGalleryQuerySchema
>;
export type CreateGalleryItemInput = z.infer<typeof createGalleryItemSchema>;
export type UpdateGalleryItemInput = z.infer<typeof updateGalleryItemSchema>;

export interface GalleryItemView {
  id: string;
  title: string;
  caption: string | null;
  category: GalleryCategory;
  mediaType: GalleryMediaType;
  mediaId: string | null;
  media: ActiveMediaRefView | null;
  externalVideoUrl: string | null;
  consentVerified: boolean;
  eventDate: string | null;
  displayOrder: number;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class CreateGalleryItemSwaggerDto {
  @ApiProperty({ example: 'Community Awareness Programme at Bolpur' })
  title!: string;

  @ApiPropertyOptional({ nullable: true, example: 'Outreach hall session' })
  caption?: string | null;

  @ApiProperty({ enum: GalleryCategory, example: GalleryCategory.AWARENESS })
  category!: GalleryCategory;

  @ApiPropertyOptional({
    enum: GalleryMediaType,
    default: GalleryMediaType.IMAGE,
  })
  mediaType?: GalleryMediaType;

  @ApiPropertyOptional({
    nullable: true,
    example: '11111111-1111-4111-8111-111111111111',
  })
  mediaId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: null })
  externalVideoUrl?: string | null;

  @ApiPropertyOptional({ example: false, default: false })
  consentVerified?: boolean;

  @ApiPropertyOptional({ nullable: true, example: '2026-11-15' })
  eventDate?: string | null;

  @ApiPropertyOptional({ example: 1, default: 0 })
  displayOrder?: number;
}

export class UpdateGalleryItemSwaggerDto {
  @ApiPropertyOptional({ example: 'Updated Gallery Caption Title' })
  title?: string;

  @ApiPropertyOptional({ example: true })
  consentVerified?: boolean;

  @ApiPropertyOptional({ example: 2 })
  displayOrder?: number;
}
