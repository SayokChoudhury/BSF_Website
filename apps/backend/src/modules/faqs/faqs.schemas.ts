import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { ContentStatus } from '../../generated/prisma/client.js';

export const faqUuidParamSchema = z.uuid({
  message: 'Valid UUID identifier is required.',
});

export const faqCategorySlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters long.')
  .max(100, 'Slug must not exceed 100 characters.')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Slug must contain only lowercase letters, numbers, and single hyphens.',
  );

export const createFaqCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Category name must be at least 2 characters long.')
    .max(100, 'Category name must not exceed 100 characters.'),
  slug: faqCategorySlugSchema,
  displayOrder: z.coerce.number().int().min(0).max(10000).optional().default(0),
});

export const updateFaqCategorySchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    slug: faqCategorySlugSchema.optional(),
    displayOrder: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one category field to update.',
  });

export const listAdminFaqsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  categoryId: z.uuid({ message: 'categoryId must be a valid UUID.' }).optional(),
  status: z
    .enum([
      ContentStatus.DRAFT,
      ContentStatus.PUBLISHED,
      ContentStatus.UNPUBLISHED,
    ])
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

export const createFaqSchema = z.object({
  categoryId: z.uuid({ message: 'categoryId must be a valid UUID.' }),
  question: z
    .string()
    .trim()
    .min(5, 'Question must be at least 5 characters long.')
    .max(1000, 'Question must not exceed 1000 characters.'),
  answer: z
    .string()
    .trim()
    .min(5, 'Answer must be at least 5 characters long.')
    .max(10000, 'Answer must not exceed 10000 characters.'),
  displayOrder: z.coerce.number().int().min(0).max(10000).optional().default(0),
});

export const updateFaqSchema = z
  .object({
    categoryId: z.uuid({ message: 'categoryId must be a valid UUID.' }).optional(),
    question: z.string().trim().min(5).max(1000).optional(),
    answer: z.string().trim().min(5).max(10000).optional(),
    displayOrder: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one FAQ field to update.',
  });

export type CreateFaqCategoryInput = z.infer<typeof createFaqCategorySchema>;
export type UpdateFaqCategoryInput = z.infer<typeof updateFaqCategorySchema>;
export type ListAdminFaqsQueryInput = z.infer<typeof listAdminFaqsQuerySchema>;
export type CreateFaqInput = z.infer<typeof createFaqSchema>;
export type UpdateFaqInput = z.infer<typeof updateFaqSchema>;

export interface PublicFaqItemView {
  id: string;
  question: string;
  answer: string;
  displayOrder: number;
}

export interface PublicFaqCategoryGroupView {
  id: string;
  name: string;
  slug: string;
  displayOrder: number;
  faqs: PublicFaqItemView[];
}

export interface AdminFaqCategoryView {
  id: string;
  name: string;
  slug: string;
  displayOrder: number;
  faqCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminFaqView {
  id: string;
  categoryId: string;
  category: {
    id: string;
    name: string;
    slug: string;
  };
  question: string;
  answer: string;
  displayOrder: number;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class CreateFaqCategorySwaggerDto {
  @ApiProperty({ example: 'Family Support' })
  name!: string;

  @ApiProperty({ example: 'family-support' })
  slug!: string;

  @ApiPropertyOptional({ example: 3, default: 0 })
  displayOrder?: number;
}

export class UpdateFaqCategorySwaggerDto {
  @ApiPropertyOptional({ example: 'Updated Category Name' })
  name?: string;

  @ApiPropertyOptional({ example: 'updated-category-slug' })
  slug?: string;

  @ApiPropertyOptional({ example: 4 })
  displayOrder?: number;
}

export class CreateFaqSwaggerDto {
  @ApiProperty({ example: '11111111-1111-4111-8111-111111111111' })
  categoryId!: string;

  @ApiProperty({ example: 'Can family members visit during the programme?' })
  question!: string;

  @ApiProperty({
    example:
      'Yes, scheduled family visits and counselling sessions are arranged in coordination with staff.',
  })
  answer!: string;

  @ApiPropertyOptional({ example: 1, default: 0 })
  displayOrder?: number;
}

export class UpdateFaqSwaggerDto {
  @ApiPropertyOptional({ example: 'Updated FAQ question text?' })
  question?: string;

  @ApiPropertyOptional({ example: 'Updated FAQ answer text.' })
  answer?: string;

  @ApiPropertyOptional({ example: 2 })
  displayOrder?: number;
}
