import {
  FinanceTransactionStatus,
  FinanceTransactionType,
} from '../../generated/prisma/client.js';
import type { PatientFinanceSummaryView } from './dto/finance.dto.js';
import {
  paiseToInrNumber,
  parseInrToPaise,
} from './financial-statement-calculator.util.js';

export interface FinanceSummarySourceRow {
  transactionType: FinanceTransactionType;
  transactionAmountInr: number | string | { toString(): string };
  status: FinanceTransactionStatus;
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
  let completedBilledPaise = 0n;
  let completedPaidPaise = 0n;
  let completedAdjustmentsPaise = 0n;
  let completedExpensesPaise = 0n;

  let pendingCount = 0;
  let pendingPaise = 0n;
  let pendingBilledPaise = 0n;
  let pendingPaymentsPaise = 0n;

  let cancelledCount = 0;
  let cancelledPaise = 0n;

  let refundedCount = 0;
  let refundedPaise = 0n;

  for (const row of rows) {
    const paise = parseInrToPaise(row.transactionAmountInr);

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
      } else if (row.transactionType === FinanceTransactionType.REFUND) {
        refundedCount += 1;
        refundedPaise += paise;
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
  const balanceDuePaise = rawNetDuePaise > 0n ? rawNetDuePaise : 0n;
  const advancePaise = rawNetDuePaise < 0n ? -rawNetDuePaise : 0n;

  return {
    currency: 'INR',
    totalTransactions: rows.length,
    completedBilledInr: paiseToInrNumber(completedBilledPaise),
    completedPaidInr: paiseToInrNumber(completedPaidPaise),
    completedAdjustmentsInr: paiseToInrNumber(completedAdjustmentsPaise),
    completedExpensesInr: paiseToInrNumber(completedExpensesPaise),
    pendingPaymentsInr: paiseToInrNumber(pendingPaymentsPaise),
    pendingBilledInr: paiseToInrNumber(pendingBilledPaise),
    advanceInr: paiseToInrNumber(advancePaise),
    balanceDueInr: paiseToInrNumber(balanceDuePaise),
    pendingCount,
    pendingTotalInr: paiseToInrNumber(pendingPaise),
    cancelledCount,
    cancelledTotalInr: paiseToInrNumber(cancelledPaise),
    refundedCount,
    refundedTotalInr: paiseToInrNumber(refundedPaise),
  };
}
