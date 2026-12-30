import { z } from 'zod';
import {
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
} from '../../../generated/prisma/client.js';

const optionalTrimmed = (maxLength: number) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed.length === 0 ? null : trimmed;
      }
      return val;
    },
    z.string().max(maxLength).nullable().optional(),
  );

const dateOrIsoSchema = z
  .string()
  .trim()
  .refine(
    (value) =>
      /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(value) &&
      !Number.isNaN(
        Date.parse(value.length === 10 ? `${value}T00:00:00.000Z` : value),
      ),
    { message: 'Enter a valid transaction date (YYYY-MM-DD or ISO timestamp).' },
  );

export const LEDGER_TRANSACTION_TYPES = [
  FinanceTransactionType.BILL,
  FinanceTransactionType.PAYMENT,
  FinanceTransactionType.ADVANCE,
  FinanceTransactionType.ADJUSTMENT,
  FinanceTransactionType.REFUND,
] as const;

export const createFinanceTransactionSchema = z.object({
  patientName: z
    .string()
    .trim()
    .min(2, 'Patient Full Name is required.')
    .max(160),
  transactionType: z.enum(LEDGER_TRANSACTION_TYPES),
  category: z.nativeEnum(FinanceCategory).default(FinanceCategory.TREATMENT_FEE),
  currency: z.literal('INR').default('INR'),
  transactionAmountInr: z.coerce
    .number()
    .finite()
    .positive('Transaction amount must be greater than 0 INR.')
    .max(999999999.99),
  transactionDate: dateOrIsoSchema,
  transactionReason: z
    .string()
    .trim()
    .min(2, 'Transaction reason is required.')
    .max(500),
  paymentMethod: z
    .nativeEnum(FinancePaymentMethod)
    .nullable()
    .optional(),
  referenceNo: optionalTrimmed(100),
  status: z.nativeEnum(FinanceTransactionStatus).optional(),
  isSettled: z.boolean().optional(),
  statusNote: optionalTrimmed(300),
});

export type CreateFinanceTransactionInput = z.infer<
  typeof createFinanceTransactionSchema
>;

export const updateFinanceTransactionSchema = z
  .object({
    transactionType: z.enum(LEDGER_TRANSACTION_TYPES).optional(),
    category: z.nativeEnum(FinanceCategory).optional(),
    currency: z.literal('INR').optional(),
    transactionAmountInr: z.coerce
      .number()
      .finite()
      .positive('Transaction amount must be greater than 0 INR.')
      .max(999999999.99)
      .optional(),
    transactionDate: dateOrIsoSchema.optional(),
    transactionReason: z.string().trim().min(2).max(500).optional(),
    paymentMethod: z.nativeEnum(FinancePaymentMethod).nullable().optional(),
    referenceNo: optionalTrimmed(100),
    status: z.nativeEnum(FinanceTransactionStatus).optional(),
    isSettled: z.boolean().optional(),
    statusNote: optionalTrimmed(300),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one transaction field to update.',
  });

export type UpdateFinanceTransactionInput = z.infer<
  typeof updateFinanceTransactionSchema
>;

export const listFinanceQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  patientName: z.string().trim().max(160).optional(),
  search: z.string().trim().max(160).optional(),
  status: z.nativeEnum(FinanceTransactionStatus).optional(),
  transactionType: z.nativeEnum(FinanceTransactionType).optional(),
  paymentMethod: z.nativeEnum(FinancePaymentMethod).optional(),
  fromDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  toDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export type ListFinanceQuery = z.infer<typeof listFinanceQuerySchema>;

export const financeIdParamSchema = z
  .string()
  .uuid('Invalid transaction UUID.');

export const exportFinanceQuerySchema = z.object({
  format: z.enum(['xlsx']).optional().default('xlsx'),
  scope: z.enum(['all', 'current_episode']).optional().default('all'),
});

export type ExportFinanceQuery = z.infer<typeof exportFinanceQuerySchema>;

export const emailFinanceOverviewSchema = z
  .object({
    duesOnly: z.boolean().optional().default(false),
  })
  .optional()
  .default({ duesOnly: false });

export type EmailFinanceOverviewInput = z.infer<
  typeof emailFinanceOverviewSchema
>;

export interface PatientEpisodeRangeView {
  id: string;
  episodeSequence: number;
  admissionDate: string;
  dischargeDate: string | null;
  admissionStatus: string;
  isCurrentActive: boolean;
}

export interface FinanceTransactionView {
  id: string;
  patientName: string;
  patientId?: string;
  episodeId?: string | null;
  episodeSequence?: number | null;
  episodeAdmissionDate?: string | null;
  episodeDischargeDate?: string | null;
  transactionType: FinanceTransactionType;
  category: FinanceCategory;
  currency: 'INR';
  transactionAmountInr: number;
  transactionDate: string;
  transactionReason: string;
  paymentMethod: FinancePaymentMethod | null;
  referenceNo: string | null;
  status: FinanceTransactionStatus;
  isSettled: boolean;
  settledAt: string | null;
  cancelledOrRefundedAt: string | null;
  statusNote: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatientFinanceSummaryView {
  currency: 'INR';
  totalTransactions: number;
  completedBilledInr: number;
  completedPaidInr: number;
  completedAdjustmentsInr: number;
  completedExpensesInr: number;
  pendingPaymentsInr: number;
  pendingBilledInr?: number;
  advanceInr: number;
  balanceDueInr: number;
  pendingCount: number;
  pendingTotalInr: number;
  cancelledCount: number;
  cancelledTotalInr: number;
  refundedCount: number;
  refundedTotalInr: number;
}
