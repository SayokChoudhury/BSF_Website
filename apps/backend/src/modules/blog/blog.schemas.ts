import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import type { ActiveMediaRefView } from '../../common/utils/media-ref.util.js';
import { ContentStatus } from '../../generated/prisma/client.js';

export const blogUuidParamSchema = z.uuid({
  message: 'Valid blog article UUID identifier is required.',
});

export const blogSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters long.')
  .max(160, 'Slug must not exceed 160 characters.')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Slug must contain only lowercase letters, numbers, and single hyphens.',
  );

export const listPublicBlogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  topic: z.string().trim().min(1).max(80).optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

export const listAdminBlogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      ContentStatus.DRAFT,
      ContentStatus.PUBLISHED,
      ContentStatus.UNPUBLISHED,
    ])
    .optional(),
  topic: z.string().trim().min(1).max(80).optional(),
  isMedicalTopic: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

export const createBlogArticleSchema = z.object({
  slug: blogSlugSchema,
  title: z
    .string()
    .trim()
    .min(2, 'Title must be at least 2 characters long.')
    .max(220, 'Title must not exceed 220 characters.'),
  excerpt: z
    .string()
    .trim()
    .min(10, 'Excerpt must be at least 10 characters long.')
    .max(1200, 'Excerpt must not exceed 1200 characters.'),
  content: z
    .string()
    .trim()
    .min(20, 'Article content must be at least 20 characters long.')
    .max(50000, 'Article content must not exceed 50000 characters.'),
  topic: z
    .string()
    .trim()
    .min(2, 'Topic is required.')
    .max(80, 'Topic must not exceed 80 characters.'),
  authorName: z
    .string()
    .trim()
    .min(2, 'authorName is required.')
    .max(120, 'authorName must not exceed 120 characters.'),
  isMedicalTopic: z.boolean().optional().default(false),
  medicallyReviewed: z.boolean().optional().default(false),
  reviewerName: z.string().trim().max(120).nullable().optional(),
  coverMediaId: z
    .uuid({ message: 'coverMediaId must be a valid UUID.' })
    .nullable()
    .optional(),
  seoTitle: z.string().trim().max(160).nullable().optional(),
  seoDescription: z.string().trim().max(320).nullable().optional(),
});

export const updateBlogArticleSchema = z
  .object({
    slug: blogSlugSchema.optional(),
    title: z.string().trim().min(2).max(220).optional(),
    excerpt: z.string().trim().min(10).max(1200).optional(),
    content: z.string().trim().min(20).max(50000).optional(),
    topic: z.string().trim().min(2).max(80).optional(),
    authorName: z.string().trim().min(2).max(120).optional(),
    isMedicalTopic: z.boolean().optional(),
    medicallyReviewed: z.boolean().optional(),
    reviewerName: z.string().trim().max(120).nullable().optional(),
    coverMediaId: z
      .uuid({ message: 'coverMediaId must be a valid UUID.' })
      .nullable()
      .optional(),
    seoTitle: z.string().trim().max(160).nullable().optional(),
    seoDescription: z.string().trim().max(320).nullable().optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one field to update.',
  });

export type ListPublicBlogQueryInput = z.infer<typeof listPublicBlogQuerySchema>;
export type ListAdminBlogQueryInput = z.infer<typeof listAdminBlogQuerySchema>;
export type CreateBlogArticleInput = z.infer<typeof createBlogArticleSchema>;
export type UpdateBlogArticleInput = z.infer<typeof updateBlogArticleSchema>;

export interface BlogArticleView {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  topic: string;
  authorName: string;
  isMedicalTopic: boolean;
  medicallyReviewed: boolean;
  reviewerName: string | null;
  coverMediaId: string | null;
  coverMedia: ActiveMediaRefView | null;
  seoTitle: string | null;
  seoDescription: string | null;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class CreateBlogArticleSwaggerDto {
  @ApiProperty({ example: 'supporting-family-recovery-holistically' })
  slug!: string;

  @ApiProperty({ example: 'Supporting a Loved One Through Recovery' })
  title!: string;

  @ApiProperty({
    example:
      'Practical, compassionate communication approaches for families supporting recovery.',
  })
  excerpt!: string;

  @ApiProperty({
    example:
      '<p>Educational awareness guide for families seeking patience, structure, and professional counselling.</p>',
  })
  content!: string;

  @ApiProperty({ example: 'Family Support' })
  topic!: string;

  @ApiProperty({ example: 'Bolpur Shanti Foundation Editorial Team' })
  authorName!: string;

  @ApiPropertyOptional({ example: false, default: false })
  isMedicalTopic?: boolean;

  @ApiPropertyOptional({ example: false, default: false })
  medicallyReviewed?: boolean;

  @ApiPropertyOptional({ nullable: true, example: null })
  reviewerName?: string | null;

  @ApiPropertyOptional({ nullable: true, example: null })
  coverMediaId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: null })
  seoTitle?: string | null;

  @ApiPropertyOptional({ nullable: true, example: null })
  seoDescription?: string | null;
}

export class UpdateBlogArticleSwaggerDto {
  @ApiPropertyOptional({ example: 'Updated Recovery Guide Title' })
  title?: string;

  @ApiPropertyOptional({ example: true })
  medicallyReviewed?: boolean;

  @ApiPropertyOptional({ nullable: true, example: 'Dr. S. Mukherjee' })
  reviewerName?: string | null;
}
