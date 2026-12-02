import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import type { ActiveMediaRefView } from '../../common/utils/media-ref.util.js';
import { ContentStatus } from '../../generated/prisma/client.js';

export const staffUuidParamSchema = z.uuid({
  message: 'Valid staff UUID identifier is required.',
});

export const listAdminStaffQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      ContentStatus.DRAFT,
      ContentStatus.PUBLISHED,
      ContentStatus.UNPUBLISHED,
    ])
    .optional(),
  qualificationsVerified: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

export const createStaffSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters long.')
    .max(150, 'Full name must not exceed 150 characters.'),
  designation: z
    .string()
    .trim()
    .min(2, 'Designation must be at least 2 characters long.')
    .max(150, 'Designation must not exceed 150 characters.'),
  qualifications: z.string().trim().max(255).nullable().optional(),
  qualificationsVerified: z.boolean().optional().default(false),
  bio: z
    .string()
    .trim()
    .min(5, 'Bio must be at least 5 characters long.')
    .max(10000, 'Bio must not exceed 10000 characters.'),
  photoMediaId: z
    .uuid({ message: 'photoMediaId must be a valid UUID.' })
    .nullable()
    .optional(),
  displayOrder: z.coerce.number().int().min(0).max(10000).optional().default(0),
});

export const updateStaffSchema = z
  .object({
    fullName: z.string().trim().min(2).max(150).optional(),
    designation: z.string().trim().min(2).max(150).optional(),
    qualifications: z.string().trim().max(255).nullable().optional(),
    qualificationsVerified: z.boolean().optional(),
    bio: z.string().trim().min(5).max(10000).optional(),
    photoMediaId: z
      .uuid({ message: 'photoMediaId must be a valid UUID.' })
      .nullable()
      .optional(),
    displayOrder: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Provide at least one field to update.',
  });

export const reorderStaffSchema = z
  .object({
    items: z
      .array(
        z.object({
          id: z.uuid({ message: 'Each item id must be a valid UUID.' }),
          displayOrder: z.coerce.number().int().min(0).max(10000),
        }),
      )
      .min(1, 'Provide at least one staff profile to reorder.')
      .max(200),
  })
  .refine(
    (data) => new Set(data.items.map((item) => item.id)).size === data.items.length,
    { message: 'Duplicate staff IDs are not permitted in reorder items.' },
  );

export type ListAdminStaffQueryInput = z.infer<typeof listAdminStaffQuerySchema>;
export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
export type ReorderStaffInput = z.infer<typeof reorderStaffSchema>;

export interface PublicStaffMemberView {
  id: string;
  fullName: string;
  designation: string;
  qualifications: string | null;
  qualificationsVerified: boolean;
  bio: string;
  photoMedia: ActiveMediaRefView | null;
  displayOrder: number;
}

export interface AdminStaffMemberView extends PublicStaffMemberView {
  photoMediaId: string | null;
  status: ContentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class CreateStaffSwaggerDto {
  @ApiProperty({ example: '[PLACEHOLDER: Staff Member Name]' })
  fullName!: string;

  @ApiProperty({ example: 'Senior Counsellor' })
  designation!: string;

  @ApiPropertyOptional({
    example: 'M.Sc. in Counselling Psychology',
    nullable: true,
  })
  qualifications?: string | null;

  @ApiPropertyOptional({ example: false, default: false })
  qualificationsVerified?: boolean;

  @ApiProperty({
    example: '[PLACEHOLDER: Verified professional biography approved for publication.]',
  })
  bio!: string;

  @ApiPropertyOptional({ nullable: true, example: null })
  photoMediaId?: string | null;

  @ApiPropertyOptional({ example: 1, default: 0 })
  displayOrder?: number;
}

export class UpdateStaffSwaggerDto {
  @ApiPropertyOptional({ example: 'Updated Counsellor Designation' })
  designation?: string;

  @ApiPropertyOptional({ example: true })
  qualificationsVerified?: boolean;

  @ApiPropertyOptional({ example: 2 })
  displayOrder?: number;
}

export class ReorderStaffSwaggerDto {
  @ApiProperty({
    example: [
      { id: '11111111-1111-4111-8111-111111111111', displayOrder: 1 },
      { id: '22222222-2222-4222-8222-222222222222', displayOrder: 2 },
    ],
  })
  items!: Array<{ id: string; displayOrder: number }>;
}
