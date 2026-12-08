import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { ContentStatus } from '../../generated/prisma/client.js';

export const PREVIEW_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const PREVIEW_ENTITY_TYPES = [
  'page',
  'service',
  'blog',
  'announcement',
] as const;

export type PreviewEntityType = (typeof PREVIEW_ENTITY_TYPES)[number];

export const pageSlugParamSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Page slug must be at least 2 characters.')
  .max(100, 'Page slug must not exceed 100 characters.')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid page slug format.');

export const sectionKeyParamSchema = z
  .string()
  .trim()
  .min(1, 'Section key is required.')
  .max(80, 'Section key must not exceed 80 characters.')
  .regex(/^[a-z0-9_]+$/i, 'Invalid section key format.');

export const updatePageSchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    seoTitle: z.string().trim().max(160).nullable().optional(),
    seoDescription: z.string().trim().max(320).nullable().optional(),
    status: z.literal(ContentStatus.DRAFT).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one page field to update.',
  });

export const updatePageSectionSchema = z
  .object({
    heading: z.string().trim().max(200).nullable().optional(),
    subheading: z.string().trim().max(2000).nullable().optional(),
    bodyJson: z.record(z.string(), z.unknown()).optional(),
    displayOrder: z.coerce.number().int().min(0).max(1000).optional(),
    isVisible: z.boolean().optional(),
    saveAsDraft: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.heading !== undefined ||
      data.subheading !== undefined ||
      data.bodyJson !== undefined ||
      data.displayOrder !== undefined ||
      data.isVisible !== undefined,
    { message: 'Provide at least one section field to update.' },
  );

export const createPreviewTokenSchema = z.object({
  entityType: z.enum(PREVIEW_ENTITY_TYPES, {
    message: 'entityType must be one of page, service, blog, or announcement.',
  }),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(160)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid slug format.'),
});

export type UpdatePageInput = z.infer<typeof updatePageSchema>;
export type UpdatePageSectionInput = z.infer<typeof updatePageSectionSchema>;
export type CreatePreviewTokenInput = z.infer<typeof createPreviewTokenSchema>;

export interface PublishedPageSectionSnapshot {
  sectionKey: string;
  heading: string | null;
  subheading: string | null;
  bodyJson: unknown;
  displayOrder: number;
  isVisible: boolean;
}

export interface PublishedPageSnapshot {
  title: string;
  seoTitle: string | null;
  seoDescription: string | null;
  publishedAt: string | null;
  sections: PublishedPageSectionSnapshot[];
}

export interface PageSectionView {
  id: string;
  sectionKey: string;
  heading: string | null;
  subheading: string | null;
  bodyJson: unknown;
  displayOrder: number;
  isVisible: boolean;
  updatedAt: string;
}

export interface WebsitePageView {
  id: string;
  slug: string;
  title: string;
  seoTitle: string | null;
  seoDescription: string | null;
  status: ContentStatus;
  publishedAt: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
  sections: PageSectionView[];
  publishedSnapshot?: PublishedPageSnapshot | null;
  isPreview?: boolean;
}

export interface PreviewTokenResponse {
  token: string;
  entityType: PreviewEntityType;
  slug: string;
  expiresAt: string;
  previewUrl: string;
}

export class UpdatePageSwaggerDto {
  @ApiPropertyOptional({ example: 'About Bolpur Shanti Foundation' })
  title?: string;

  @ApiPropertyOptional({
    example: 'About Us | Bolpur Shanti Foundation',
    nullable: true,
  })
  seoTitle?: string | null;

  @ApiPropertyOptional({
    example: 'Learn about Bolpur Shanti Foundation in Bolpur, Birbhum.',
    nullable: true,
  })
  seoDescription?: string | null;

  @ApiPropertyOptional({
    enum: [ContentStatus.DRAFT],
    description: 'Optionally revert page to DRAFT while editing',
  })
  status?: 'DRAFT';
}

export class UpdatePageSectionSwaggerDto {
  @ApiPropertyOptional({ example: 'Our History Since 2018', nullable: true })
  heading?: string | null;

  @ApiPropertyOptional({
    example: 'Serving Bolpur and Birbhum',
    nullable: true,
  })
  subheading?: string | null;

  @ApiPropertyOptional({
    example: { content: 'Updated section narrative text.' },
  })
  bodyJson?: Record<string, unknown>;

  @ApiPropertyOptional({ example: 1 })
  displayOrder?: number;

  @ApiPropertyOptional({ example: true })
  isVisible?: boolean;

  @ApiPropertyOptional({ example: false })
  saveAsDraft?: boolean;
}

export class CreatePreviewTokenSwaggerDto {
  @ApiProperty({ enum: PREVIEW_ENTITY_TYPES, example: 'page' })
  entityType!: PreviewEntityType;

  @ApiProperty({ example: 'about' })
  slug!: string;
}
