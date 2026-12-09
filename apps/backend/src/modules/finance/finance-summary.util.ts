import {
  FinanceTransactionStatus,
  FinanceTransactionType,
} from '../../generated/prisma/client.js';
import type { PatientFinanceSummaryView } from './dto/finance.dto.js';

export interface FinanceSummarySourceRow {
  transactionType: FinanceTransactionType;
  transactionAmountInr: number | string | { toString(): string };
  status: FinanceTransactionStatus;
}

function toPaise(rawAmount: number | string | { toString(): string }): number {
  const num = Number(typeof rawAmount === 'number' ? rawAmount : rawAmount.toString());
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function paiseToInr(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

/**
 * Resolves consistent settlement flags & timestamps from either explicit status
 * or pending/completed checkbox toggle (`isSettled`).
 */
export function resolveFinanceStatusState(input: {
  status?: FinanceTransactionStatus;
  isSettled?: boolean;
  now?: Date;
}): {
  status: FinanceTransactionStatus;
  isSettled: boolean;
  settledAt: Date | null;
  cancelledOrRefundedAt: Date | null;
} {
  const timestamp = input.now ?? new Date();

  if (
    input.status === FinanceTransactionStatus.CANCELLED ||
    input.status === FinanceTransactionStatus.REFUNDED
  ) {
    return {
      status: input.status,
      isSettled: false,
      settledAt: null,
      cancelledOrRefundedAt: timestamp,
    };
  }

  if (input.status === FinanceTransactionStatus.COMPLETED) {
    return {
      status: FinanceTransactionStatus.COMPLETED,
      isSettled: true,
      settledAt: timestamp,
      cancelledOrRefundedAt: null,
    };
  }

  if (input.status === FinanceTransactionStatus.PENDING) {
    return {
      status: FinanceTransactionStatus.PENDING,
      isSettled: false,
      settledAt: null,
      cancelledOrRefundedAt: null,
    };
  }

  if (input.isSettled === true) {
    return {
      status: FinanceTransactionStatus.COMPLETED,
      isSettled: true,
      settledAt: timestamp,
      cancelledOrRefundedAt: null,
    };
  }

  return {
    status: FinanceTransactionStatus.PENDING,
    isSettled: false,
    settledAt: null,
    cancelledOrRefundedAt: null,
  };
}

/**
 * Computes exact INR ledger metrics using integer paise arithmetic:
 * Raw Net Due = Pending Bills + Pending Payments + Refunded Transactions - Completed Payments/Advances - Completed Adjustments.
 * Balance Due = max(0, Raw Net Due); Advance = max(0, -Raw Net Due).
 * Completed bills/payments never add to Net Balance Due.
 */
export function computeFinanceSummary(
  rows: readonly FinanceSummarySourceRow[],
): PatientFinanceSummaryView {
  let completedBilledPaise = 0;
  let completedPaidPaise = 0;
  let completedAdjustmentsPaise = 0;
  let completedExpensesPaise = 0;

  let pendingCount = 0;
  let pendingPaise = 0;
  let pendingBilledPaise = 0;
  let pendingPaymentsPaise = 0;

  let cancelledCount = 0;
  let cancelledPaise = 0;

  let refundedCount = 0;
  let refundedPaise = 0;

  for (const row of rows) {
    const paise = toPaise(row.transactionAmountInr);

    if (row.status === FinanceTransactionStatus.COMPLETED) {
      if (row.transactionType === FinanceTransactionType.BILL) {
        completedBilledPaise += paise;
      } else if (
        row.transactionType === FinanceTransactionType.PAYMENT ||
        row.transactionType === FinanceTransactionType.ADVANCE
      ) {
        completedPaidPaise += paise;
      } else if (row.transactionType === FinanceTransactionType.ADJUSTMENT) {
        completedAdjustmentsPaise += paise;
      } else if (row.transactionType === FinanceTransactionType.EXPENSE) {
        completedExpensesPaise += paise;
      }
    } else if (row.status === FinanceTransactionStatus.PENDING) {
      pendingCount += 1;
      pendingPaise += paise;
      if (row.transactionType === FinanceTransactionType.BILL) {
        pendingBilledPaise += paise;
      } else if (row.transactionType === FinanceTransactionType.PAYMENT) {
        pendingPaymentsPaise += paise;
      }
    } else if (row.status === FinanceTransactionStatus.CANCELLED) {
      cancelledCount += 1;
      cancelledPaise += paise;
    } else if (row.status === FinanceTransactionStatus.REFUNDED) {
      refundedCount += 1;
      refundedPaise += paise;
    }
  }

  const rawNetDuePaise =
    pendingBilledPaise +
    pendingPaymentsPaise +
    refundedPaise -
    completedPaidPaise -
    completedAdjustmentsPaise;
  const balanceDuePaise = Math.max(0, rawNetDuePaise);
  const advancePaise = Math.max(0, -rawNetDuePaise);

  return {
    currency: 'INR',
    totalTransactions: rows.length,
    completedBilledInr: paiseToInr(completedBilledPaise),
    completedPaidInr: paiseToInr(completedPaidPaise),
    completedAdjustmentsInr: paiseToInr(completedAdjustmentsPaise),
    completedExpensesInr: paiseToInr(completedExpensesPaise),
    pendingPaymentsInr: paiseToInr(pendingPaymentsPaise),
    advanceInr: paiseToInr(advancePaise),
    balanceDueInr: paiseToInr(balanceDuePaise),
    pendingCount,
    pendingTotalInr: paiseToInr(pendingPaise),
    cancelledCount,
    cancelledTotalInr: paiseToInr(cancelledPaise),
    refundedCount,
    refundedTotalInr: paiseToInr(refundedPaise),
  };
}
