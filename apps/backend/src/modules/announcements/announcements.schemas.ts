import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import type { ActiveMediaRefView } from '../../common/utils/media-ref.util.js';
import {
  AnnouncementType,
  ContentStatus,
} from '../../generated/prisma/client.js';

export const announcementUuidParamSchema = z.uuid({
  message: 'Valid announcement UUID identifier is required.',
});

export const announcementSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters long.')
  .max(140, 'Slug must not exceed 140 characters.')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Slug must contain only lowercase letters, numbers, and single hyphens.',
  );

const announcementTypeSchema = z.enum(
  [
    AnnouncementType.NOTICE,
    AnnouncementType.EVENT,
    AnnouncementType.AWARENESS_PROGRAMME,
    AnnouncementType.UPDATE,
  ],
  { message: 'Invalid announcementType value.' },
);

const optionalEventStartSchema = z
  .string()
  .trim()
  .min(1)
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: 'eventStartAt must be a valid ISO date or datetime.',
  })
  .nullable()
  .optional();

export const listPublicAnnouncementsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  announcementType: announcementTypeSchema.optional(),
});

export const listAdminAnnouncementsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      ContentStatus.DRAFT,
      ContentStatus.PUBLISHED,
      ContentStatus.UNPUBLISHED,
    ])
    .optional(),
  announcementType: announcementTypeSchema.optional(),
  isPinned: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

export const createAnnouncementSchema = z.object({
  slug: announcementSlugSchema,
  title: z
    .string()
    .trim()
    .min(2, 'Title must be at least 2 characters long.')
    .max(200, 'Title must not exceed 200 characters.'),
  summary: z
    .string()
    .trim()
    .min(5, 'Summary must be at least 5 characters long.')
    .max(1000, 'Summary must not exceed 1000 characters.'),
  body: z
    .string()
    .trim()
    .min(10, 'Body must be at least 10 characters long.')
    .max(30000, 'Body must not exceed 30000 characters.'),
  announcementType: announcementTypeSchema,
  eventStartAt: optionalEventStartSchema,
  coverMediaId: z
    .uuid({ message: 'coverMediaId must be a valid UUID.' })
    .nullable()
    .optional(),
  isPinned: z.boolean().optional().default(false),
});

export const updateAnnouncementSchema = z
  .object({
    slug: announcementSlugSchema.optional(),
    title: z.string().trim().min(2).max(200).optional(),
    summary: z.string().trim().min(5).max(1000).optional(),
    body: z.string().trim().min(10).max(30000).optional(),
    announcementType: announcementTypeSchema.optional(),
    eventStartAt: optionalEventStartSchema,
    coverMediaId: z
      .uuid({ message: 'coverMediaId must be a valid UUID.' })
      .nullable()
      .optional(),
    isPinned: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one field to update.',
  });

export type ListPublicAnnouncementsQueryInput = z.infer<
  typeof listPublicAnnouncementsQuerySchema
>;
export type ListAdminAnnouncementsQueryInput = z.infer<
  typeof listAdminAnnouncementsQuerySchema
>;
export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;
export type UpdateAnnouncementInput = z.infer<typeof updateAnnouncementSchema>;

export interface AnnouncementView {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  announcementType: AnnouncementType;
  eventStartAt: string | null;
  coverMediaId: string | null;
  coverMedia: ActiveMediaRefView | null;
  isPinned: boolean;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class CreateAnnouncementSwaggerDto {
  @ApiProperty({ example: 'bolpur-awareness-camp-december' })
  slug!: string;

  @ApiProperty({ example: 'Community Awareness Camp in Bolpur' })
  title!: string;

  @ApiProperty({
    example:
      'Open informational workshop for families and local community members.',
  })
  summary!: string;

  @ApiProperty({
    example:
      '<p>Join our counsellors for an awareness session on family recovery support.</p>',
  })
  body!: string;

  @ApiProperty({
    enum: AnnouncementType,
    example: AnnouncementType.AWARENESS_PROGRAMME,
  })
  announcementType!: AnnouncementType;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-20T10:00:00.000Z' })
  eventStartAt?: string | null;

  @ApiPropertyOptional({ nullable: true, example: null })
  coverMediaId?: string | null;

  @ApiPropertyOptional({ example: false, default: false })
  isPinned?: boolean;
}

export class UpdateAnnouncementSwaggerDto {
  @ApiPropertyOptional({ example: 'Updated Camp Notice' })
  title?: string;

  @ApiPropertyOptional({ example: true })
  isPinned?: boolean;
}
