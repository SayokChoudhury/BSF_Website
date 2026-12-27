import { ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';

export const MAX_MEDIA_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMAGE_WIDTH_PX = 1920;
export const ALLOWED_MEDIA_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export interface UploadedImageFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

const multipartBooleanSchema = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .transform((value) => value === true || value === 'true');

export const mediaUuidParamSchema = z.uuid({
  message: 'Valid media UUID identifier is required.',
});

export const uploadMediaBodySchema = z.object({
  altText: z
    .string()
    .trim()
    .min(1, 'altText is required for accessibility.')
    .max(300, 'altText must not exceed 300 characters.'),
  category: z
    .string()
    .trim()
    .min(1, 'category is required.')
    .max(60, 'category must not exceed 60 characters.'),
  consentVerified: multipartBooleanSchema.optional().default(false),
});

export const listMediaQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  category: z.string().trim().min(1).max(60).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  consentVerified: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export const updateMediaBodySchema = z
  .object({
    altText: z
      .string()
      .trim()
      .min(1, 'altText cannot be empty.')
      .max(300, 'altText must not exceed 300 characters.')
      .optional(),
    category: z
      .string()
      .trim()
      .min(1, 'category cannot be empty.')
      .max(60, 'category must not exceed 60 characters.')
      .optional(),
    consentVerified: z.boolean().optional(),
    focusX: z.number().int().min(0).max(100).optional(),
    focusY: z.number().int().min(0).max(100).optional(),
    zoom: z.number().min(1).max(3).optional(),
  })
  .refine(
    (data) =>
      data.altText !== undefined ||
      data.category !== undefined ||
      data.consentVerified !== undefined ||
      data.focusX !== undefined || data.focusY !== undefined || data.zoom !== undefined,
    { message: 'Provide at least one field to update.' },
  );

export type UploadMediaBodyInput = z.infer<typeof uploadMediaBodySchema>;
export type ListMediaQueryInput = z.infer<typeof listMediaQuerySchema>;
export type UpdateMediaBodyInput = z.infer<typeof updateMediaBodySchema>;

export interface MediaAssetView {
  id: string;
  storageKey: string;
  publicUrl: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  focusX: number;
  focusY: number;
  zoom: number;
  altText: string;
  category: string;
  consentVerified: boolean;
  uploadedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export class UpdateMediaSwaggerDto {
  @ApiPropertyOptional({ example: 'Community wellness workshop hall at Bolpur' })
  altText?: string;

  @ApiPropertyOptional({ example: 'gallery' })
  category?: string;

  @ApiPropertyOptional({ example: true })
  consentVerified?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, example: 50 })
  focusX?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, example: 50 })
  focusY?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 3, example: 1.2 })
  zoom?: number;
}
