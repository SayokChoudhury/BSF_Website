import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { isValidDateRange } from '../../../common/utils/date-range.util.js';
import {
  EnquiryCategory,
  EnquiryStatus,
} from '../../../generated/prisma/client.js';

export const enquiryUuidParamSchema = z.uuid({
  message: 'Valid enquiry UUID identifier is required.',
});

const enquiryStatusSchema = z.enum(
  [
    EnquiryStatus.NEW,
    EnquiryStatus.CONTACTED,
    EnquiryStatus.FOLLOW_UP_REQUIRED,
    EnquiryStatus.IN_PROGRESS,
    EnquiryStatus.RESOLVED,
    EnquiryStatus.CLOSED,
  ],
  { message: 'Invalid enquiry status value.' },
);

const enquiryCategorySchema = z.enum(
  [
    EnquiryCategory.ADMISSION,
    EnquiryCategory.COUNSELLING,
    EnquiryCategory.GENERAL,
    EnquiryCategory.DONATION,
    EnquiryCategory.VOLUNTEER,
  ],
  { message: 'Invalid enquiry category value.' },
);

const optionalDateStringSchema = z
  .string()
  .trim()
  .min(1)
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: 'Must be a valid ISO date or datetime.',
  })
  .optional();

const enquiryFilterFields = {
  search: z.string().trim().min(1).max(120).optional(),
  status: z.union([enquiryStatusSchema, z.literal('PENDING')]).optional(),
  category: enquiryCategorySchema.optional(),
  assignedTo: z
    .union([
      z.uuid({ message: 'assignedTo must be a valid UUID or "unassigned".' }),
      z.literal('unassigned'),
    ])
    .optional(),
  fromDate: optionalDateStringSchema,
  toDate: optionalDateStringSchema,
};

export const exportEnquiriesQuerySchema = z
  .object(enquiryFilterFields)
  .refine((data) => isValidDateRange(data.fromDate, data.toDate), {
    message: '`fromDate` must not be later than `toDate`.',
    path: ['fromDate'],
  });

export const listEnquiriesQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    ...enquiryFilterFields,
  })
  .refine((data) => isValidDateRange(data.fromDate, data.toDate), {
    message: '`fromDate` must not be later than `toDate`.',
    path: ['fromDate'],
  });

export const updateEnquirySchema = z
  .object({
    status: enquiryStatusSchema.optional(),
    assignedToId: z
      .uuid({ message: 'assignedToId must be a valid UUID.' })
      .nullable()
      .optional(),
  })
  .refine(
    (data) => data.status !== undefined || data.assignedToId !== undefined,
    { message: 'Provide `status` or `assignedToId` to update.' },
  );

export const createEnquiryFollowUpSchema = z.object({
  note: z
    .string()
    .trim()
    .min(2, 'Follow-up note must be at least 2 characters long.')
    .max(2000, 'Follow-up note must not exceed 2000 characters.'),
  newStatus: enquiryStatusSchema.optional(),
  followUpDate: optionalDateStringSchema,
});

export type ExportEnquiriesQueryDto = z.infer<typeof exportEnquiriesQuerySchema>;
export type ListEnquiriesQueryDto = z.infer<typeof listEnquiriesQuerySchema>;
export type UpdateEnquiryDto = z.infer<typeof updateEnquirySchema>;
export type CreateEnquiryFollowUpDto = z.infer<
  typeof createEnquiryFollowUpSchema
>;

export interface StaffActorRef {
  id: string;
  email: string;
  fullName: string;
}

export interface EnquiryFollowUpView {
  id: string;
  enquiryId: string;
  note: string;
  previousStatus: EnquiryStatus | null;
  newStatus: EnquiryStatus | null;
  followUpDate: string | null;
  createdAt: string;
  author: StaffActorRef;
}

export interface AdminEnquiryListItemView {
  id: string;
  referenceCode: string;
  enquirerName: string;
  relationship: string;
  phone: string;
  email: string | null;
  preferredContactMethod: string;
  category: EnquiryCategory;
  status: EnquiryStatus;
  assignedToId: string | null;
  assignedTo: StaffActorRef | null;
  followUpCount: number;
  sourcePage: string | null;
  consentGiven: boolean;
  consentAt: string;
  retentionExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminEnquiryDetailView extends AdminEnquiryListItemView {
  message: string;
  followUps: EnquiryFollowUpView[];
}

export class UpdateEnquirySwaggerDto {
  @ApiPropertyOptional({ enum: EnquiryStatus, example: EnquiryStatus.CONTACTED })
  status?: EnquiryStatus;

  @ApiPropertyOptional({
    example: '11111111-1111-4111-8111-111111111111',
    nullable: true,
  })
  assignedToId?: string | null;
}

export class CreateEnquiryFollowUpSwaggerDto {
  @ApiProperty({
    example: 'Spoke with brother; scheduled intake orientation for Friday.',
  })
  note!: string;

  @ApiPropertyOptional({ enum: EnquiryStatus, example: EnquiryStatus.CONTACTED })
  newStatus?: EnquiryStatus;

  @ApiPropertyOptional({ example: '2026-12-05T10:30:00.000Z' })
  followUpDate?: string;
}
