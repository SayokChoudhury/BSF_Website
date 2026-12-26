import {
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
} from '../../generated/prisma/client.js';
import {
  formatIstDateDdMmYyyy,
  type ResolvedStatementPeriod,
} from './statement-period.util.js';

export interface StatementLedgerEntryInput {
  id: string;
  transactionType: FinanceTransactionType;
  category: FinanceCategory;
  transactionAmountInr: number | string | { toString(): string };
  transactionDate: Date;
  transactionReason: string;
  paymentMethod: FinancePaymentMethod | null;
  referenceNo: string | null;
  status: FinanceTransactionStatus;
}

export interface StatementPatientInfoInput {
  patientName: string;
  patientId: string;
  admissionDate: Date;
  admissionStatus: string;
  assignedRoomBedNo: string | null;
  dischargeDate: Date | null;
}

export interface StatementLineItemSnapshot {
  id: string;
  dateDisplay: string;
  transactionDateIso: string;
  transactionType: FinanceTransactionType;
  headLabel: string;
  details: string;
  statusLabel: string;
  amountPaise: string;
  amountFormatted: string;
}

export interface CalculatedStatementTotals {
  currency: 'INR';
  openingBalancePaise: bigint;
  priorEpisodeAdvancePaise?: bigint;
  priorEpisodeDuePaise?: bigint;
  previousOutstandingPaise: bigint;
  paymentsReceivedPaise: bigint;
  advancesPaise: bigint;
  adjustmentsPaise: bigint;
  totalPaymentsPaise: bigint;
  billsChargesPaise: bigint;
  expensesPaise: bigint;
  refundsPaise: bigint;
  totalChargesPaise: bigint;
  closingBalancePaise: bigint;
  advanceCreditPaise: bigint;
  outstandingAmountPaise: bigint;
  pendingAmountPaise: bigint;
}

export interface StatementEpisodeMetadataSnapshot {
  id: string;
  episodeSequence: number;
  admissionDateIso: string;
  dischargeDateIso: string | null;
}

export interface CalculatedStatementSnapshot {
  statementNumber: string;
  versionNumber: number;
  generatedAtIso: string;
  isFinalSettlement: boolean;
  episode?: StatementEpisodeMetadataSnapshot | null;
  patient: {
    patientName: string;
    patientId: string;
    admissionStatus: string;
    admissionDateIso: string;
    assignedRoomBedNo: string | null;
    dischargeDateIso: string | null;
  };
  period: {
    preset: ResolvedStatementPeriod['preset'];
    billingYearMonth: string | null;
    periodStartIso: string;
    periodEndIso: string;
    periodLabel: string;
    pillLabel: string;
  };
  totals: CalculatedStatementTotals;
  receivedEntries: StatementLineItemSnapshot[];
  expenseEntries: StatementLineItemSnapshot[];
  hasActivityInPeriodOrUnsettled: boolean;
}

const CATEGORY_LABELS: Record<FinanceCategory, string> = {
  TREATMENT_FEE: 'Treatment Fee',
  MEDICINE: 'Medication & Pharmacy',
  DOCTOR_VISIT: 'Doctor Consultation',
  ROOM_BOARD: 'Room & Boarding',
  DIAGNOSTICS: 'Diagnostic Lab Tests',
  ADMISSION_ADVANCE: 'Admission Advance',
  OTHER: 'General & Other',
};

const METHOD_LABELS: Record<FinancePaymentMethod, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'NEFT / Bank Transfer',
  CARD: 'Card',
  CHEQUE: 'Cheque',
  N_A: 'N/A',
};

const STATUS_LABELS: Record<FinanceTransactionStatus, string> = {
  PENDING: 'Pending',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
};

const INDIAN_NUMBER_FORMATTER = new Intl.NumberFormat('en-IN');

/**
 * Parses an INR numeric value or decimal string into exact integer paise (BigInt)
 * without using IEEE-754 floating-point multiplication.
 */
export function parseInrToPaise(
  rawAmount: number | string | { toString(): string },
): bigint {
  const raw = (
    typeof rawAmount === 'number'
      ? Number.isFinite(rawAmount)
        ? rawAmount.toFixed(2)
        : '0'
      : rawAmount.toString()
  ).trim();

  if (!raw) return 0n;

  const match = raw.match(/^([+-])?(\d+)(?:\.(\d+))?$/);
  if (!match) {
    throw new Error(`Invalid decimal INR amount: "${raw}"`);
  }

  const sign = match[1] === '-' ? -1n : 1n;
  const wholePart = BigInt(match[2]);
  const fracRaw = match[3] ?? '';
  const fracTwo = fracRaw.slice(0, 2).padEnd(2, '0');
  let paise = wholePart * 100n + BigInt(fracTwo);

  if (fracRaw.length > 2) {
    const thirdDigit = Number.parseInt(fracRaw[2], 10);
    if (thirdDigit >= 5) {
      paise += 1n;
    }
  }

  return sign * paise;
}

export function paiseToInrNumber(paise: bigint): number {
  return Number(paiseToInrDecimalString(paise));
}

export function paiseToInrDecimalString(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const whole = abs / 100n;
  const frac = abs % 100n;
  return `${negative ? '-' : ''}${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

export function formatInrPlain(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const whole = abs / 100n;
  const frac = abs % 100n;
  const groupedWhole = INDIAN_NUMBER_FORMATTER.format(whole);
  return `${negative ? '-' : ''}${groupedWhole}.${frac.toString().padStart(2, '0')}`;
}

export function formatInrWithSymbol(paise: bigint): string {
  const negative = paise < 0n;
  const absFormatted = formatInrPlain(negative ? -paise : paise);
  return negative ? `-₹ ${absFormatted}` : `₹ ${absFormatted}`;
}

function classifyWalletDeltaPaise(tx: StatementLedgerEntryInput): {
  kind:
    | 'PAYMENT'
    | 'ADVANCE'
    | 'ADJUSTMENT'
    | 'BILL'
    | 'EXPENSE'
    | 'REFUND'
    | 'IGNORE';
  paise: bigint;
  isPending: boolean;
} {
  if (tx.status === FinanceTransactionStatus.CANCELLED) {
    return { kind: 'IGNORE', paise: 0n, isPending: false };
  }

  const paise = parseInrToPaise(tx.transactionAmountInr);
  const isPending = tx.status === FinanceTransactionStatus.PENDING;

  if (
    tx.transactionType === FinanceTransactionType.REFUND ||
    tx.status === FinanceTransactionStatus.REFUNDED
  ) {
    return { kind: 'REFUND', paise, isPending: false };
  }

  if (tx.transactionType === FinanceTransactionType.PAYMENT) {
    return {
      kind: tx.status === FinanceTransactionStatus.COMPLETED ? 'PAYMENT' : 'IGNORE',
      paise,
      isPending,
    };
  }

  if (tx.transactionType === FinanceTransactionType.ADVANCE) {
    return {
      kind: tx.status === FinanceTransactionStatus.COMPLETED ? 'ADVANCE' : 'IGNORE',
      paise,
      isPending,
    };
  }

  if (tx.transactionType === FinanceTransactionType.ADJUSTMENT) {
    return {
      kind:
        tx.status === FinanceTransactionStatus.COMPLETED ? 'ADJUSTMENT' : 'IGNORE',
      paise,
      isPending,
    };
  }

  if (tx.transactionType === FinanceTransactionType.EXPENSE) {
    return { kind: 'EXPENSE', paise, isPending };
  }

  // BILL (non-cancelled, non-refunded)
  return { kind: 'BILL', paise, isPending };
}

function computeAggregateForSlice(rows: readonly StatementLedgerEntryInput[]): {
  paymentsReceivedPaise: bigint;
  advancesPaise: bigint;
  adjustmentsPaise: bigint;
  billsChargesPaise: bigint;
  expensesPaise: bigint;
  refundsPaise: bigint;
  pendingAmountPaise: bigint;
} {
  let paymentsReceivedPaise = 0n;
  let advancesPaise = 0n;
  let adjustmentsPaise = 0n;
  let billsChargesPaise = 0n;
  let expensesPaise = 0n;
  let refundsPaise = 0n;
  let pendingAmountPaise = 0n;

  for (const row of rows) {
    const classified = classifyWalletDeltaPaise(row);
    if (classified.isPending) {
      pendingAmountPaise += classified.paise;
    }

    switch (classified.kind) {
      case 'PAYMENT':
        paymentsReceivedPaise += classified.paise;
        break;
      case 'ADVANCE':
        advancesPaise += classified.paise;
        break;
      case 'ADJUSTMENT':
        adjustmentsPaise += classified.paise;
        break;
      case 'BILL':
        billsChargesPaise += classified.paise;
        break;
      case 'EXPENSE':
        expensesPaise += classified.paise;
        break;
      case 'REFUND':
        refundsPaise += classified.paise;
        break;
      case 'IGNORE':
        break;
    }
  }

  return {
    paymentsReceivedPaise,
    advancesPaise,
    adjustmentsPaise,
    billsChargesPaise,
    expensesPaise,
    refundsPaise,
    pendingAmountPaise,
  };
}

function formatLineDetails(tx: StatementLedgerEntryInput): string {
  const refPart = tx.referenceNo?.trim()
    ? ` – Ref #${tx.referenceNo.trim()}`
    : '';
  return `${tx.transactionReason.trim()}${refPart}`;
}

/**
 * Computes net unused advance credit (> 0) from completed prior-episode
 * transactions only. Returns 0n when prior episodes had zero net credit or
 * negative balance (never leaks individual prior transactions or pending rows).
 */
export function computePriorEpisodeAdvancePaise(
  priorEpisodeTransactions: readonly StatementLedgerEntryInput[],
): bigint {
  let completedInflow = 0n;
  let completedOutflow = 0n;
  for (const tx of priorEpisodeTransactions) {
    if (
      tx.status !== FinanceTransactionStatus.COMPLETED &&
      tx.status !== FinanceTransactionStatus.REFUNDED
    ) {
      continue;
    }
    const paise = parseInrToPaise(tx.transactionAmountInr);
    if (
      tx.transactionType === FinanceTransactionType.REFUND ||
      tx.status === FinanceTransactionStatus.REFUNDED
    ) {
      completedOutflow += paise;
    } else if (
      tx.transactionType === FinanceTransactionType.PAYMENT ||
      tx.transactionType === FinanceTransactionType.ADVANCE ||
      tx.transactionType === FinanceTransactionType.ADJUSTMENT
    ) {
      completedInflow += paise;
    } else if (
      tx.transactionType === FinanceTransactionType.BILL ||
      tx.transactionType === FinanceTransactionType.EXPENSE
    ) {
      completedOutflow += paise;
    }
  }
  const netCredit = completedInflow - completedOutflow;
  return netCredit > 0n ? netCredit : 0n;
}

/**
 * Computes net carry-over balance from prior episodes specifically for Final
 * Discharge Settlement using the SF-REP-04 continuous wallet model:
 *   Inflows  = COMPLETED PAYMENT + ADVANCE + ADJUSTMENT
 *   Outflows = all non-CANCELLED BILL + EXPENSE (completed or pending) + REFUND / REFUNDED
 * Positive net -> priorEpisodeAdvancePaise; negative net -> priorEpisodeDuePaise.
 */
export function computePriorEpisodeCarryOverPaise(
  priorEpisodeTransactions: readonly StatementLedgerEntryInput[],
): {
  priorEpisodeAdvancePaise: bigint;
  priorEpisodeDuePaise: bigint;
} {
  let inflowPaise = 0n;
  let outflowPaise = 0n;

  for (const tx of priorEpisodeTransactions) {
    if (tx.status === FinanceTransactionStatus.CANCELLED) {
      continue;
    }
    const paise = parseInrToPaise(tx.transactionAmountInr);
    if (
      tx.transactionType === FinanceTransactionType.REFUND ||
      tx.status === FinanceTransactionStatus.REFUNDED
    ) {
      outflowPaise += paise;
    } else if (
      tx.transactionType === FinanceTransactionType.PAYMENT ||
      tx.transactionType === FinanceTransactionType.ADVANCE ||
      tx.transactionType === FinanceTransactionType.ADJUSTMENT
    ) {
      if (tx.status === FinanceTransactionStatus.COMPLETED) {
        inflowPaise += paise;
      }
    } else if (
      tx.transactionType === FinanceTransactionType.BILL ||
      tx.transactionType === FinanceTransactionType.EXPENSE
    ) {
      outflowPaise += paise;
    }
  }

  const netPaise = inflowPaise - outflowPaise;
  return {
    priorEpisodeAdvancePaise: netPaise > 0n ? netPaise : 0n,
    priorEpisodeDuePaise: netPaise < 0n ? -netPaise : 0n,
  };
}

/**
 * Locked Option A (SF-REP-04 Unified Wallet Model) deterministic calculation:
 *   Closing = Opening + (Completed Payments + Advances + Adjustments) - (Bills + Expenses) - Refunds
 *   Total Period Charges = Bills + Expenses (Refunds are tracked separately in refundsPaise)
 *   Positive Closing -> Remaining Advance / Credit Balance
 *   Negative Closing -> Outstanding Balance Due
 */
export function calculatePatientStatementSnapshot(input: {
  statementNumber: string;
  versionNumber?: number;
  generatedAt?: Date;
  isFinalSettlement?: boolean;
  episode?: StatementEpisodeMetadataSnapshot | null;
  priorEpisodeAdvancePaise?: bigint;
  priorEpisodeDuePaise?: bigint;
  patient: StatementPatientInfoInput;
  period: ResolvedStatementPeriod;
  transactions: readonly StatementLedgerEntryInput[];
}): CalculatedStatementSnapshot {
  const generatedAt = input.generatedAt ?? new Date();
  const isFinalSettlement = input.isFinalSettlement ?? false;
  const priorEpisodeAdvancePaise =
    input.priorEpisodeAdvancePaise && input.priorEpisodeAdvancePaise > 0n
      ? input.priorEpisodeAdvancePaise
      : 0n;
  const priorEpisodeDuePaise =
    input.priorEpisodeDuePaise && input.priorEpisodeDuePaise > 0n
      ? input.priorEpisodeDuePaise
      : 0n;
  const startMs = input.period.periodStart.getTime();
  const endMs = input.period.periodEnd.getTime();

  const sorted = [...input.transactions].sort(
    (a, b) => a.transactionDate.getTime() - b.transactionDate.getTime(),
  );

  const priorRows: StatementLedgerEntryInput[] = [];
  const periodRows: StatementLedgerEntryInput[] = [];

  for (const tx of sorted) {
    const tMs = tx.transactionDate.getTime();
    if (tMs < startMs) {
      priorRows.push(tx);
    } else if (tMs <= endMs) {
      periodRows.push(tx);
    }
  }

  const priorAgg = computeAggregateForSlice(priorRows);
  const openingBalancePaise =
    priorEpisodeAdvancePaise -
    priorEpisodeDuePaise +
    priorAgg.paymentsReceivedPaise +
    priorAgg.advancesPaise +
    priorAgg.adjustmentsPaise -
    (priorAgg.billsChargesPaise + priorAgg.expensesPaise + priorAgg.refundsPaise);
  const previousOutstandingPaise =
    openingBalancePaise < 0n ? -openingBalancePaise : 0n;

  const periodAgg = computeAggregateForSlice(periodRows);
  const totalPaymentsPaise =
    periodAgg.paymentsReceivedPaise +
    periodAgg.advancesPaise +
    periodAgg.adjustmentsPaise;
  const totalChargesPaise =
    periodAgg.billsChargesPaise + periodAgg.expensesPaise;

  const closingBalancePaise =
    openingBalancePaise +
    totalPaymentsPaise -
    totalChargesPaise -
    periodAgg.refundsPaise;
  const advanceCreditPaise = closingBalancePaise > 0n ? closingBalancePaise : 0n;
  const outstandingAmountPaise =
    closingBalancePaise < 0n ? -closingBalancePaise : 0n;

  const receivedEntries: StatementLineItemSnapshot[] = [];
  const expenseEntries: StatementLineItemSnapshot[] = [];

  for (const tx of periodRows) {
    const classified = classifyWalletDeltaPaise(tx);
    if (classified.kind === 'IGNORE') continue;

    if (
      classified.kind === 'PAYMENT' ||
      classified.kind === 'ADVANCE' ||
      classified.kind === 'ADJUSTMENT'
    ) {
      const modeOrType =
        classified.kind === 'ADVANCE'
          ? `Admission Advance${tx.paymentMethod ? ` (${METHOD_LABELS[tx.paymentMethod]})` : ''}`
          : classified.kind === 'ADJUSTMENT'
            ? 'Credit Adjustment'
            : (tx.paymentMethod ? METHOD_LABELS[tx.paymentMethod] : 'Payment');
      receivedEntries.push({
        id: tx.id,
        dateDisplay: formatIstDateDdMmYyyy(tx.transactionDate),
        transactionDateIso: tx.transactionDate.toISOString(),
        transactionType: tx.transactionType,
        headLabel: modeOrType,
        details: formatLineDetails(tx),
        statusLabel: STATUS_LABELS[tx.status],
        amountPaise: classified.paise.toString(),
        amountFormatted: formatInrPlain(classified.paise),
      });
    } else {
      const headLabel =
        classified.kind === 'REFUND'
          ? 'Payment Refund'
          : CATEGORY_LABELS[tx.category];
      expenseEntries.push({
        id: tx.id,
        dateDisplay: formatIstDateDdMmYyyy(tx.transactionDate),
        transactionDateIso: tx.transactionDate.toISOString(),
        transactionType: tx.transactionType,
        headLabel,
        details: formatLineDetails(tx),
        statusLabel: STATUS_LABELS[tx.status],
        amountPaise: classified.paise.toString(),
        amountFormatted: formatInrPlain(classified.paise),
      });
    }
  }

  const hasActivityInPeriodOrUnsettled =
    receivedEntries.length > 0 ||
    expenseEntries.length > 0 ||
    outstandingAmountPaise > 0n ||
    priorEpisodeAdvancePaise > 0n ||
    priorEpisodeDuePaise > 0n ||
    isFinalSettlement;

  return {
    statementNumber: input.statementNumber,
    versionNumber: input.versionNumber ?? 1,
    generatedAtIso: generatedAt.toISOString(),
    isFinalSettlement,
    ...(input.episode ? { episode: input.episode } : {}),
    patient: {
      patientName: input.patient.patientName,
      patientId: input.patient.patientId,
      admissionStatus: input.patient.admissionStatus,
      admissionDateIso: input.patient.admissionDate.toISOString().slice(0, 10),
      assignedRoomBedNo: input.patient.assignedRoomBedNo,
      dischargeDateIso: input.patient.dischargeDate
        ? input.patient.dischargeDate.toISOString().slice(0, 10)
        : null,
    },
    period: {
      preset: input.period.preset,
      billingYearMonth: input.period.billingYearMonth,
      periodStartIso: input.period.periodStart.toISOString(),
      periodEndIso: input.period.periodEnd.toISOString(),
      periodLabel: input.period.periodLabel,
      pillLabel: input.period.pillLabel,
    },
    totals: {
      currency: 'INR',
      openingBalancePaise,
      ...(priorEpisodeAdvancePaise > 0n ? { priorEpisodeAdvancePaise } : {}),
      ...(priorEpisodeDuePaise > 0n ? { priorEpisodeDuePaise } : {}),
      previousOutstandingPaise,
      paymentsReceivedPaise: periodAgg.paymentsReceivedPaise,
      advancesPaise: periodAgg.advancesPaise,
      adjustmentsPaise: periodAgg.adjustmentsPaise,
      totalPaymentsPaise,
      billsChargesPaise: periodAgg.billsChargesPaise,
      expensesPaise: periodAgg.expensesPaise,
      refundsPaise: periodAgg.refundsPaise,
      totalChargesPaise,
      closingBalancePaise,
      advanceCreditPaise,
      outstandingAmountPaise,
      pendingAmountPaise: periodAgg.pendingAmountPaise,
    },
    receivedEntries,
    expenseEntries,
    hasActivityInPeriodOrUnsettled,
  };
}
