import { z } from 'zod';
import { EmailDeliveryStatus } from '../../../generated/prisma/client.js';

export const uuidParamSchema = z.string().uuid('Must be a valid UUID');

export const listEmailCampaignsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(20).default(5),
  billingYearMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'billingYearMonth must match YYYY-MM')
    .optional(),
});
export type ListEmailCampaignsQuery = z.infer<
  typeof listEmailCampaignsQuerySchema
>;

export const createEmailCampaignSchema = z.object({
  batchId: z.string().uuid('batchId must be a valid UUID'),
});
export type CreateEmailCampaignInput = z.infer<
  typeof createEmailCampaignSchema
>;

export const listEmailDeliveryLogsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  campaignId: z.string().uuid().optional(),
  deliveryStatus: z.nativeEnum(EmailDeliveryStatus).optional(),
  patientName: z.string().trim().min(1).max(160).optional(),
});
export type ListEmailDeliveryLogsQuery = z.infer<
  typeof listEmailDeliveryLogsQuerySchema
>;

export const resendEmailDeliverySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Resend reason must be at least 5 characters for audit compliance')
    .max(300, 'Resend reason must not exceed 300 characters'),
});
export type ResendEmailDeliveryInput = z.infer<
  typeof resendEmailDeliverySchema
>;

export const guardianEmailReadinessQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type GuardianEmailReadinessQuery = z.infer<
  typeof guardianEmailReadinessQuerySchema
>;
