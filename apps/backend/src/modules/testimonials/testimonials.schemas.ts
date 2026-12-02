import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { ContentStatus } from '../../generated/prisma/client.js';

export const testimonialUuidParamSchema = z.uuid({
  message: 'Valid testimonial UUID identifier is required.',
});

export const listAdminTestimonialsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      ContentStatus.DRAFT,
      ContentStatus.PUBLISHED,
      ContentStatus.UNPUBLISHED,
    ])
    .optional(),
  consentDocumented: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

export const createTestimonialSchema = z.object({
  authorDisplayName: z
    .string()
    .trim()
    .min(2, 'authorDisplayName must be at least 2 characters long.')
    .max(120, 'authorDisplayName must not exceed 120 characters.'),
  relationLabel: z.string().trim().max(100).nullable().optional(),
  quote: z
    .string()
    .trim()
    .min(10, 'Quote must be at least 10 characters long.')
    .max(2000, 'Quote must not exceed 2000 characters.'),
  consentDocumented: z.boolean().optional().default(false),
  consentReference: z.string().trim().max(150).nullable().optional(),
  displayOrder: z.coerce.number().int().min(0).max(10000).optional().default(0),
});

export const updateTestimonialSchema = z
  .object({
    authorDisplayName: z.string().trim().min(2).max(120).optional(),
    relationLabel: z.string().trim().max(100).nullable().optional(),
    quote: z.string().trim().min(10).max(2000).optional(),
    consentDocumented: z.boolean().optional(),
    consentReference: z.string().trim().max(150).nullable().optional(),
    displayOrder: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one field to update.',
  });

export type ListAdminTestimonialsQueryInput = z.infer<
  typeof listAdminTestimonialsQuerySchema
>;
export type CreateTestimonialInput = z.infer<typeof createTestimonialSchema>;
export type UpdateTestimonialInput = z.infer<typeof updateTestimonialSchema>;

export interface PublicTestimonialView {
  id: string;
  authorDisplayName: string;
  relationLabel: string | null;
  quote: string;
  displayOrder: number;
  publishedAt: string | null;
}

export interface AdminTestimonialView extends PublicTestimonialView {
  consentDocumented: boolean;
  consentReference: string | null;
  status: ContentStatus;
  createdAt: string;
  updatedAt: string;
}

export class CreateTestimonialSwaggerDto {
  @ApiProperty({ example: 'Family Member (Initials A.S.)' })
  authorDisplayName!: string;

  @ApiPropertyOptional({ nullable: true, example: 'Family Caregiver' })
  relationLabel?: string | null;

  @ApiProperty({
    example:
      'The counsellors guided our family with patience and clarity throughout the programme.',
  })
  quote!: string;

  @ApiPropertyOptional({ example: false, default: false })
  consentDocumented?: boolean;

  @ApiPropertyOptional({ nullable: true, example: 'CONSENT-2026-014' })
  consentReference?: string | null;

  @ApiPropertyOptional({ example: 1, default: 0 })
  displayOrder?: number;
}

export class UpdateTestimonialSwaggerDto {
  @ApiPropertyOptional({ example: true })
  consentDocumented?: boolean;

  @ApiPropertyOptional({ nullable: true, example: 'CONSENT-2026-014' })
  consentReference?: string | null;

  @ApiPropertyOptional({ example: 2 })
  displayOrder?: number;
}
