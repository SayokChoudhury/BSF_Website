import { z } from 'zod';
import { StatementBatchStatus } from '../../../generated/prisma/client.js';

const isoDateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must match YYYY-MM-DD format');

export const statementPresetEnum = z.enum([
  'previous_month',
  'current_month',
  'custom',
  'overall',
  'discharge_final',
]);

export const listStatementsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  patientName: z.string().trim().min(1).max(160).optional(),
  billingYearMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'billingYearMonth must match YYYY-MM')
    .optional(),
  isFinalSettlement: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ListStatementsQuery = z.infer<typeof listStatementsQuerySchema>;

export const generateStatementSchema = z
  .object({
    patientName: z.string().trim().min(1, 'patientName is required').max(160),
    preset: statementPresetEnum,
    fromDate: isoDateOnly.optional(),
    toDate: isoDateOnly.optional(),
    dispatchWorker: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.preset === 'custom' && (!val.fromDate || !val.toDate)) {
      ctx.addIssue({
        code: 'custom',
        path: ['fromDate'],
        message: 'fromDate and toDate are required for custom periods.',
      });
    }
  });
export type GenerateStatementInput = z.infer<typeof generateStatementSchema>;

export const adHocStatementPreviewSchema = z
  .object({
    patientName: z.string().trim().min(1, 'patientName is required').max(160),
    preset: statementPresetEnum,
    fromDate: isoDateOnly.optional(),
    toDate: isoDateOnly.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.preset === 'custom' && (!val.fromDate || !val.toDate)) {
      ctx.addIssue({
        code: 'custom',
        path: ['fromDate'],
        message: 'fromDate and toDate are required for custom periods.',
      });
    }
  });
export type AdHocStatementPreviewInput = z.infer<
  typeof adHocStatementPreviewSchema
>;

export const regenerateStatementSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Regeneration reason must be at least 5 characters')
    .max(300, 'Regeneration reason must not exceed 300 characters'),
  dispatchWorker: z.boolean().default(true),
});
export type RegenerateStatementInput = z.infer<
  typeof regenerateStatementSchema
>;

export const triggerMonthlyBatchSchema = z.object({
  referenceDate: isoDateOnly.optional(),
  dispatchWorker: z.boolean().default(true),
});
export type TriggerMonthlyBatchInput = z.infer<
  typeof triggerMonthlyBatchSchema
>;

export const listBatchesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(StatementBatchStatus).optional(),
});
export type ListBatchesQuery = z.infer<typeof listBatchesQuerySchema>;

export const triggerDischargeSettlementSchema = z.object({
  dischargeDate: isoDateOnly.optional(),
  dispatchWorker: z.boolean().default(true),
});
export type TriggerDischargeSettlementInput = z.infer<
  typeof triggerDischargeSettlementSchema
>;
