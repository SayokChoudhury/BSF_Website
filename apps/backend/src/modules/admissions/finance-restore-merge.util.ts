import {
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
  Prisma,
} from '../../generated/prisma/client.js';
import { sanitizeKeySegment } from '../../infrastructure/storage/invoice-s3.util.js';
import { computeFinanceSummary } from '../finance/finance-summary.util.js';
import type { FinanceRestoreSummaryView } from './dto/admissions.dto.js';

export interface ArchivedTransactionCandidate {
  id: string;
  patientName: string;
  patientAccountId: string | null;
  transactionType: FinanceTransactionType;
  category: FinanceCategory;
  currency: string;
  transactionAmountInr: Prisma.Decimal;
  transactionDate: Date;
  transactionReason: string;
  paymentMethod: FinancePaymentMethod | null;
  referenceNo: string | null;
  status: FinanceTransactionStatus;
  isSettled: boolean;
  settledAt: Date | null;
  cancelledOrRefundedAt: Date | null;
  statusNote: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const VALID_TX_TYPES = new Set<string>(Object.values(FinanceTransactionType));
const VALID_CATEGORIES = new Set<string>(Object.values(FinanceCategory));
const VALID_PAYMENT_METHODS = new Set<string>(
  Object.values(FinancePaymentMethod),
);
const VALID_STATUSES = new Set<string>(Object.values(FinanceTransactionStatus));
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseDateOrFallback(raw: unknown, fallback: Date): Date {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw;
  }
  if (typeof raw === 'string') {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return fallback;
}

function parseNullableDate(raw: unknown): Date | null {
  if (!raw) return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
  if (typeof raw === 'string') {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function parseNullableUuid(raw: unknown): string | null {
  return typeof raw === 'string' && UUID_REGEX.test(raw.trim())
    ? raw.trim()
    : null;
}

function parseNullableString(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : null;
}

/**
 * Matches a B2 `finance-archives/<env>/<YYYY>/<MM>/<folder>/finance-ledger.json.enc`
 * object key against a patient by immutable `patientAccountId` (preferred) or
 * legacy `patientId` (supports `<PATIENT_NAME>_<PATIENT_ID>`, `<PATIENT_ID>_<profileId>`,
 * and `<PATIENT_ID>_<patientAccountId>` folder conventions).
 */
export function isFinanceArchiveKeyForPatient(
  key: string,
  environment: 'preprod' | 'production',
  patientId: string,
  patientAccountId?: string | null,
): boolean {
  const safePatientId = sanitizeKeySegment(patientId, '', 40);
  const safeAccountId = patientAccountId
    ? sanitizeKeySegment(patientAccountId, '', 64)
    : '';
  if (!safePatientId && !safeAccountId) return false;
  const normalized = key.replace(/^\/+/, '');
  const match =
    /^finance-archives\/(preprod|production)\/\d{4}\/\d{2}\/([^/]+)\/finance-ledger\.json\.enc$/.exec(
      normalized,
    );
  if (!match || match[1] !== environment) return false;
  const folder = match[2];
  if (safeAccountId) {
    if (
      folder === safeAccountId ||
      folder.endsWith(`_${safeAccountId}`) ||
      folder.startsWith(`${safeAccountId}_`)
    ) {
      return true;
    }
  }
  if (!safePatientId) return false;
  if (folder === safePatientId) return true;
  // Require the patient ID to match as a full boundary token and reject folders
  // that embed a second distinct BSF-PAT-... identifier.
  const embeddedPatientIds = folder.match(/BSF-PAT-\d{4}-\d+/gi);
  if (embeddedPatientIds && embeddedPatientIds.length > 0) {
    const targetUpper = safePatientId.toUpperCase();
    return (
      embeddedPatientIds.length === 1 &&
      embeddedPatientIds[0].toUpperCase() === targetUpper
    );
  }
  const escapedId = safePatientId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|_)${escapedId}(?:$|_)`, 'i').test(folder);
}

/**
 * Normalizes a raw archived JSON transaction record into a strictly typed
 * `ArchivedTransactionCandidate`. Throws a descriptive error if the record is
 * malformed or has an unknown status so restore fails closed instead of
 * silently dropping rows or coercing invalid statuses to `PENDING`.
 */
export function normalizeArchivedFinanceTransaction(
  raw: Record<string, unknown>,
  targetPatientName: string,
  targetPatientAccountId: string | null,
): ArchivedTransactionCandidate | null {
  const id = parseNullableUuid(raw.id);
  if (!id) {
    throw new Error(
      `Archived finance transaction is missing a valid UUID "id".`,
    );
  }

  const rawType = typeof raw.transactionType === 'string' ? raw.transactionType : '';
  if (!VALID_TX_TYPES.has(rawType)) {
    throw new Error(
      `Archived finance transaction (${id}) has invalid transactionType "${String(raw.transactionType)}".`,
    );
  }

  const rawAmount = raw.transactionAmountInr;
  const amountNum =
    typeof rawAmount === 'number'
      ? rawAmount
      : typeof rawAmount === 'string'
        ? Number(rawAmount.trim())
        : Number.NaN;
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    throw new Error(
      `Archived finance transaction (${id}) has invalid transactionAmountInr "${String(rawAmount)}".`,
    );
  }

  const rawCategory =
    typeof raw.category === 'string' && VALID_CATEGORIES.has(raw.category)
      ? (raw.category as FinanceCategory)
      : FinanceCategory.OTHER;

  const rawMethod =
    typeof raw.paymentMethod === 'string' &&
    VALID_PAYMENT_METHODS.has(raw.paymentMethod)
      ? (raw.paymentMethod as FinancePaymentMethod)
      : null;

  if (
    typeof raw.status !== 'string' ||
    !VALID_STATUSES.has(raw.status)
  ) {
    throw new Error(
      `Archived finance transaction (${id}) has unknown or missing status "${String(raw.status)}".`,
    );
  }
  const rawStatus = raw.status as FinanceTransactionStatus;

  const now = new Date();
  const transactionDate = parseDateOrFallback(raw.transactionDate, now);
  const createdAt = parseDateOrFallback(raw.createdAt, transactionDate);
  const updatedAt = parseDateOrFallback(raw.updatedAt, createdAt);
  const reason =
    parseNullableString(raw.transactionReason, 500) ??
    'Restored archived transaction';

  return {
    id,
    patientName: targetPatientName,
    patientAccountId: targetPatientAccountId,
    transactionType: rawType as FinanceTransactionType,
    category: rawCategory,
    currency: 'INR',
    transactionAmountInr: new Prisma.Decimal(amountNum.toFixed(2)),
    transactionDate,
    transactionReason: reason,
    paymentMethod: rawMethod,
    referenceNo: parseNullableString(raw.referenceNo, 100),
    status: rawStatus,
    isSettled:
      typeof raw.isSettled === 'boolean'
        ? raw.isSettled
        : rawStatus === FinanceTransactionStatus.COMPLETED,
    settledAt: parseNullableDate(raw.settledAt),
    cancelledOrRefundedAt: parseNullableDate(raw.cancelledOrRefundedAt),
    statusNote: parseNullableString(raw.statusNote, 300),
    createdById: parseNullableUuid(raw.createdById),
    updatedById: parseNullableUuid(raw.updatedById),
    createdAt,
    updatedAt,
  };
}

/**
 * Pure, idempotent merge of archived finance transactions with existing live
 * PostgreSQL transactions strictly using immutable transaction `id` (§8).
 *
 * - Never deduplicates by amount + date alone.
 * - Never overwrites existing live PostgreSQL rows.
 * - Returns missing archived rows sorted chronologically (`transactionDate ASC, createdAt ASC`).
 */
export function mergeArchivedAndLiveFinanceTransactions(input: {
  archivedRawList: ReadonlyArray<Record<string, unknown>>;
  liveRows: ReadonlyArray<{
    id: string;
    transactionType: FinanceTransactionType;
    transactionAmountInr: number | string | { toString(): string };
    status: FinanceTransactionStatus;
    transactionDate: Date;
    createdAt?: Date;
  }>;
  targetPatientName: string;
  targetPatientAccountId: string | null;
}): {
  toInsert: ArchivedTransactionCandidate[];
  skippedDuplicateCount: number;
  archivedValidCount: number;
  mergedChronologicalCount: number;
  mergedSummary: ReturnType<typeof computeFinanceSummary>;
} {
  const liveIds = new Set(input.liveRows.map((row) => row.id));
  const seenArchivedIds = new Set<string>();
  const toInsert: ArchivedTransactionCandidate[] = [];
  let skippedDuplicateCount = 0;
  let archivedValidCount = 0;

  for (const raw of input.archivedRawList) {
    const candidate = normalizeArchivedFinanceTransaction(
      raw,
      input.targetPatientName,
      input.targetPatientAccountId,
    );
    if (!candidate) continue;
    archivedValidCount += 1;

    if (liveIds.has(candidate.id) || seenArchivedIds.has(candidate.id)) {
      skippedDuplicateCount += 1;
      continue;
    }
    seenArchivedIds.add(candidate.id);
    toInsert.push(candidate);
  }

  toInsert.sort((a, b) => {
    const dateDiff = a.transactionDate.getTime() - b.transactionDate.getTime();
    if (dateDiff !== 0) return dateDiff;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  const combinedForSummary = [...input.liveRows, ...toInsert];
  const mergedSummary = computeFinanceSummary(combinedForSummary);

  return {
    toInsert,
    skippedDuplicateCount,
    archivedValidCount,
    mergedChronologicalCount: combinedForSummary.length,
    mergedSummary,
  };
}

export function buildFinanceRestoreSummaryView(input: {
  archivesFound: number;
  archivedTransactionsCount: number;
  liveTransactionsBeforeCount: number;
  insertedCount: number;
  skippedDuplicateCount: number;
  finalRows: ReadonlyArray<{
    transactionType: FinanceTransactionType;
    transactionAmountInr: number | string | { toString(): string };
    status: FinanceTransactionStatus;
  }>;
  sourceKeys: string[];
  statementsCount?: number;
  emailDeliveriesCount?: number;
}): FinanceRestoreSummaryView {
  const summary = computeFinanceSummary(input.finalRows);
  return {
    archivesFound: input.archivesFound,
    archivedTransactionsCount: input.archivedTransactionsCount,
    liveTransactionsBeforeCount: input.liveTransactionsBeforeCount,
    insertedCount: input.insertedCount,
    skippedDuplicateCount: input.skippedDuplicateCount,
    totalTransactionsAfterCount: input.finalRows.length,
    balanceDueInr: summary.balanceDueInr,
    advanceInr: summary.advanceInr,
    completedPaidInr: summary.completedPaidInr,
    refundedTotalInr: summary.refundedTotalInr,
    sourceKeys: input.sourceKeys,
    ...(input.statementsCount !== undefined
      ? { statementsCount: input.statementsCount }
      : {}),
    ...(input.emailDeliveriesCount !== undefined
      ? { emailDeliveriesCount: input.emailDeliveriesCount }
      : {}),
    ...(input.archivesFound > 0
      ? { historicalPdfsAvailable: false as const }
      : {}),
  };
}

/**
 * Preserves prior episode `currentMedications` inside historical `medicationRecords`
 * before clearing `currentMedications` for a fresh readmission assessment (§7).
 */
export function archiveCurrentMedicationsIntoHistory(input: {
  previousMedicationRecords: string | null;
  previousCurrentMedications: string | null;
  previousAdmissionDateIso: string;
  previousDischargeDateIso: string;
}): string | null {
  const prevRecords = input.previousMedicationRecords?.trim() || null;
  const prevCurrent = input.previousCurrentMedications?.trim() || null;
  if (!prevCurrent) {
    return prevRecords;
  }
  const historicalEntry = `[Prior Episode ${input.previousAdmissionDateIso} to ${input.previousDischargeDateIso}] Previous current medications: ${prevCurrent}`;
  if (prevRecords && prevRecords.includes(historicalEntry)) {
    return prevRecords;
  }
  return prevRecords ? `${prevRecords}\n${historicalEntry}` : historicalEntry;
}
