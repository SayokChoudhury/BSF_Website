import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { ContentStatus } from '../../generated/prisma/client.js';

export const serviceUuidParamSchema = z.uuid({
  message: 'Valid service UUID identifier is required.',
});

export const serviceSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters long.')
  .max(120, 'Slug must not exceed 120 characters.')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Slug must contain only lowercase letters, numbers, and single hyphens.',
  );

export const listPublicServicesQuerySchema = z.object({
  category: z.string().trim().min(1).max(80).optional(),
});

export const listAdminServicesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      ContentStatus.DRAFT,
      ContentStatus.PUBLISHED,
      ContentStatus.UNPUBLISHED,
    ])
    .optional(),
  category: z.string().trim().min(1).max(80).optional(),
  isClinical: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

export const createServiceSchema = z.object({
  slug: serviceSlugSchema,
  title: z
    .string()
    .trim()
    .min(2, 'Service title must be at least 2 characters long.')
    .max(160, 'Service title must not exceed 160 characters.'),
  shortSummary: z
    .string()
    .trim()
    .min(5, 'Short summary must be at least 5 characters long.')
    .max(1000, 'Short summary must not exceed 1000 characters.'),
  description: z
    .string()
    .trim()
    .min(10, 'Description must be at least 10 characters long.')
    .max(20000, 'Description must not exceed 20000 characters.'),
  category: z
    .string()
    .trim()
    .min(2, 'Category is required.')
    .max(80, 'Category must not exceed 80 characters.'),
  isClinical: z.boolean().optional().default(false),
  clinicalReviewed: z.boolean().optional().default(false),
  coverMediaId: z
    .uuid({ message: 'coverMediaId must be a valid UUID.' })
    .nullable()
    .optional(),
  displayOrder: z.coerce.number().int().min(0).max(10000).optional().default(0),
});

export const updateServiceSchema = z
  .object({
    slug: serviceSlugSchema.optional(),
    title: z
      .string()
      .trim()
      .min(2, 'Service title must be at least 2 characters long.')
      .max(160)
      .optional(),
    shortSummary: z.string().trim().min(5).max(1000).optional(),
    description: z.string().trim().min(10).max(20000).optional(),
    category: z.string().trim().min(2).max(80).optional(),
    isClinical: z.boolean().optional(),
    clinicalReviewed: z.boolean().optional(),
    coverMediaId: z
      .uuid({ message: 'coverMediaId must be a valid UUID.' })
      .nullable()
      .optional(),
    displayOrder: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'Provide at least one field to update.',
  });

export type ListPublicServicesQueryInput = z.infer<
  typeof listPublicServicesQuerySchema
>;
export type ListAdminServicesQueryInput = z.infer<
  typeof listAdminServicesQuerySchema
>;
export type CreateServiceInput = z.infer<typeof createServiceSchema>;
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;

export interface ServiceCoverMediaView {
  id: string;
  publicUrl: string;
  altText: string;
  width: number | null;
  height: number | null;
}

export interface ServiceView {
  id: string;
  slug: string;
  title: string;
  shortSummary: string;
  description: string;
  category: string;
  isClinical: boolean;
  clinicalReviewed: boolean;
  coverMediaId: string | null;
  coverMedia: ServiceCoverMediaView | null;
  displayOrder: number;
  status: ContentStatus;
  publishedAt: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export class CreateServiceSwaggerDto {
  @ApiProperty({ example: 'family-counselling-support' })
  slug!: string;

  @ApiProperty({ example: 'Family Counselling & Support Sessions' })
  title!: string;

  @ApiProperty({
    example:
      'Structured confidential guidance sessions helping families navigate recovery together.',
  })
  shortSummary!: string;

  @ApiProperty({
    example:
      'Detailed overview of our family counselling workshops, peer discussions, and ongoing rehabilitation support.',
  })
  description!: string;

  @ApiProperty({ example: 'Counselling' })
  category!: string;

  @ApiPropertyOptional({ example: false, default: false })
  isClinical?: boolean;

  @ApiPropertyOptional({ example: false, default: false })
  clinicalReviewed?: boolean;

  @ApiPropertyOptional({ nullable: true, example: null })
  coverMediaId?: string | null;

  @ApiPropertyOptional({ example: 1, default: 0 })
  displayOrder?: number;
}

export class UpdateServiceSwaggerDto {
  @ApiPropertyOptional({ example: 'Updated Service Title' })
  title?: string;

  @ApiPropertyOptional({ example: true })
  isClinical?: boolean;

  @ApiPropertyOptional({ example: true })
  clinicalReviewed?: boolean;

  @ApiPropertyOptional({ example: 2 })
  displayOrder?: number;
}
