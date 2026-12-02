import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';

export const uuidParamSchema = z.uuid({
  message: 'Valid UUID identifier is required.',
});

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(120).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((val) => val === 'true')
    .optional(),
  role: z.string().trim().min(1).max(50).optional(),
});

export const createAdminUserSchema = z.object({
  email: z.email({ message: 'Enter a valid email address.' }).trim().toLowerCase(),
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters long.')
    .max(150, 'Full name must not exceed 150 characters.'),
  password: z
    .string()
    .min(12, 'Password must be at least 12 characters long.')
    .max(128, 'Password must not exceed 128 characters.'),
  roleNames: z
    .array(z.string().trim().min(1))
    .min(1, 'At least one role must be assigned.'),
  isActive: z.boolean().optional().default(true),
});

export const updateAdminUserSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters long.')
      .max(150, 'Full name must not exceed 150 characters.')
      .optional(),
    isActive: z.boolean().optional(),
    unlockAccount: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.fullName !== undefined ||
      data.isActive !== undefined ||
      data.unlockAccount === true,
    {
      message: 'Provide at least one field to update.',
    },
  );

export const updateUserRolesSchema = z.object({
  roleNames: z
    .array(z.string().trim().min(1))
    .min(1, 'At least one role must be assigned.'),
});

export type ListUsersQueryInput = z.infer<typeof listUsersQuerySchema>;
export type CreateAdminUserInput = z.infer<typeof createAdminUserSchema>;
export type UpdateAdminUserInput = z.infer<typeof updateAdminUserSchema>;
export type UpdateUserRolesInput = z.infer<typeof updateUserRolesSchema>;

export interface AdminUserSummaryView {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  failedLoginAttempts: number;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  roles: string[];
}

export interface RoleWithPermissionsView {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: Array<{
    id: string;
    code: string;
    module: string;
    description: string | null;
  }>;
}

export class CreateAdminUserSwaggerDto {
  @ApiProperty({ example: 'editor@bsf.local' })
  email!: string;

  @ApiProperty({ example: 'Content Editor' })
  fullName!: string;

  @ApiProperty({ example: 'StrongEditorPass@123' })
  password!: string;

  @ApiProperty({ example: ['CONTENT_MANAGER'], type: [String] })
  roleNames!: string[];

  @ApiPropertyOptional({ example: true, default: true })
  isActive?: boolean;
}

export class UpdateAdminUserSwaggerDto {
  @ApiPropertyOptional({ example: 'Updated Editor Name' })
  fullName?: string;

  @ApiPropertyOptional({ example: true })
  isActive?: boolean;

  @ApiPropertyOptional({ example: true })
  unlockAccount?: boolean;
}

export class UpdateUserRolesSwaggerDto {
  @ApiProperty({ example: ['ADMIN'], type: [String] })
  roleNames!: string[];
}
