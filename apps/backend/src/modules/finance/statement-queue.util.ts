import { randomUUID } from 'node:crypto';
import {
  JobQueueStatus,
  Prisma,
  type PrismaClient,
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementBatchType,
  StatementPeriodType,
  TriggerSource,
} from '../../generated/prisma/client.js';
import {
  serializeStatementSnapshotJson,
} from '../../workers/statement-snapshot-json.util.js';
import {
  type CalculatedStatementSnapshot,
  calculatePatientStatementSnapshot,
  paiseToInrDecimalString,
} from './financial-statement-calculator.util.js';
import {
  formatIstDateMedium,
  formatIstYyyyMmDd,
  getCalendarMonthPeriod,
  getPreviousCalendarMonthPeriod,
  parseIstDateBoundary,
  resolveStatementPeriod,
  type ResolvedStatementPeriod,
  type StatementPeriodPreset,
} from './statement-period.util.js';
import { normalizePreviousTreatmentPeriods } from '../admissions/dto/admissions.dto.js';

export interface MonthlyBatchEnsureResult {
  batchId: string;
  billingYearMonth: string;
  created: boolean;
  totalQueuedJobs: number;
  newlyQueuedJobs: number;
  reissuedExistingStatements?: number;
  status: StatementBatchStatus;
  diagnostics?: {
    verifiedPatientsInDb: number;
    eligibleInPeriod: number;
    skippedPostPeriodAdmission: number;
    skippedAlreadyStatemented: number;
    skippedIneligibleCohort: number;
    skippedNoTransactions?: number;
    reissuedExistingStatements: number;
  };
}

export interface SingleStatementQueueResult {
  batchId: string;
  statementId: string;
  statementVersionId: string;
  jobId: string;
  statementNumber: string;
  created: boolean;
  alreadyPending?: boolean;
}

export interface StatementBrandingData {
  faviconLogoDataUri: string | null;
  chairmanName: string | null;
  chairmanSignatureDataUri: string | null;
}

/**
 * Shared site branding loader for both Playwright PDF rendering and Admin HTML preview.
 * Reads `website_settings` (`site_identity`) for favicon/logo, chairmanName, and chairmanSignatureMediaId.
 */
export async function loadStatementBrandingData(
  prisma: PrismaClient,
  fetchMediaDataUri: (
    storageKey: string | null,
    publicUrl: string | null,
  ) => Promise<string | null>,
): Promise<StatementBrandingData> {
  try {
    const setting = await prisma.websiteSetting.findUnique({
      where: { key: 'site_identity' },
      select: { valueJson: true },
    });
    const value =
      setting?.valueJson && typeof setting.valueJson === 'object'
        ? (setting.valueJson as Record<string, unknown>)
        : null;

    const faviconId =
      typeof value?.faviconMediaId === 'string' && value.faviconMediaId
        ? value.faviconMediaId
        : typeof value?.logoMediaId === 'string' && value.logoMediaId
          ? value.logoMediaId
          : null;

    const chairmanName =
      typeof value?.chairmanName === 'string' && value.chairmanName.trim()
        ? value.chairmanName.trim()
        : null;

    const signatureId =
      typeof value?.chairmanSignatureMediaId === 'string' &&
      value.chairmanSignatureMediaId
        ? value.chairmanSignatureMediaId
        : null;

    const mediaIds = [faviconId, signatureId].filter(
      (id): id is string => Boolean(id),
    );
    const assetById = new Map<
      string,
      { storageKey: string; publicUrl: string }
    >();
    if (mediaIds.length > 0) {
      const assets = await prisma.mediaAsset.findMany({
        where: { id: { in: mediaIds }, deletedAt: null },
        select: { id: true, storageKey: true, publicUrl: true },
      });
      for (const a of assets) {
        assetById.set(a.id, {
          storageKey: a.storageKey,
          publicUrl: a.publicUrl,
        });
      }
    }

    const loadAsset = async (
      id: string | null,
      label: string,
    ): Promise<string | null> => {
      if (!id) return null;
      const asset = assetById.get(id);
      if (!asset) {
        console.warn(
          `[StatementBranding] Site identity ${label} media asset id="${id}" was not found or was deleted.`,
        );
        return null;
      }
      return fetchMediaDataUri(asset.storageKey, asset.publicUrl);
    };

    const [faviconLogoDataUri, chairmanSignatureDataUri] = await Promise.all([
      loadAsset(faviconId, 'favicon/logo'),
      loadAsset(signatureId, 'chairman signature'),
    ]);

    return {
      faviconLogoDataUri,
      chairmanName,
      chairmanSignatureDataUri,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn(
      `[StatementBranding] Failed to load site branding settings: ${msg}`,
    );
    return {
      faviconLogoDataUri: null,
      chairmanName: null,
      chairmanSignatureDataUri: null,
    };
  }
}

/**
 * Shared site favicon loader for both Playwright PDF rendering and Admin HTML preview.
 * Reads `website_settings` (`site_identity`) -> `faviconMediaId ?? logoMediaId` -> S3 media data URI.
 */
export async function loadSiteFaviconDataUri(
  prisma: PrismaClient,
  fetchMediaDataUri: (
    storageKey: string | null,
    publicUrl: string | null,
  ) => Promise<string | null>,
): Promise<string | null> {
  const branding = await loadStatementBrandingData(prisma, fetchMediaDataUri);
  return branding.faviconLogoDataUri;
}

const ACTIVE_ELIGIBLE_STATUSES = ['Admitted', 'Active', 'Follow-Up'] as const;
const ACTIVE_ELIGIBLE_STATUS_SET = new Set(
  ACTIVE_ELIGIBLE_STATUSES.map((s) => s.toLowerCase()),
);

export function isActiveEligibleStatus(
  status: string | null | undefined,
): boolean {
  if (!status) return false;
  return ACTIVE_ELIGIBLE_STATUS_SET.has(status.trim().toLowerCase());
}

/**
 * Resolves the active readmission episode boundary when an archived patient was
 * discharged and readmitted in the same calendar month (status: Admitted, Active, Follow-Up).
 */
export function resolveSameMonthReadmissionCutoff(patient: {
  admissionDate: Date;
  admissionStatus: string;
  previousTreatmentPeriods?: unknown;
  createdAt?: Date | null;
}): {
  currentAdmissionIso: string;
  currentAdmissionStart: Date;
  lastPrevDischargeIso: string;
  lastPrevDischargeEnd: Date;
  readmissionCreatedAt: Date | null;
} | null {
  if (!isActiveEligibleStatus(patient.admissionStatus)) {
    return null;
  }

  const periods = normalizePreviousTreatmentPeriods(
    patient.previousTreatmentPeriods,
  );
  if (periods.length === 0) {
    return null;
  }

  let lastPrevDischargeIso: string | null = null;
  for (const p of periods) {
    if (!lastPrevDischargeIso || p.dischargeDate > lastPrevDischargeIso) {
      lastPrevDischargeIso = p.dischargeDate;
    }
  }
  if (!lastPrevDischargeIso) {
    return null;
  }

  const currentAdmissionIso = patient.admissionDate.toISOString().slice(0, 10);
  if (lastPrevDischargeIso.slice(0, 7) !== currentAdmissionIso.slice(0, 7)) {
    return null;
  }

  return {
    currentAdmissionIso,
    currentAdmissionStart: parseIstDateBoundary(currentAdmissionIso, false),
    lastPrevDischargeIso,
    lastPrevDischargeEnd: parseIstDateBoundary(lastPrevDischargeIso, true),
    readmissionCreatedAt: patient.createdAt ?? null,
  };
}

/**
 * Excludes past-treatment transactions from a readmitted patient's new invoice
 * when the patient was discharged and readmitted in the same calendar month
 * (Admitted / Active / Follow-Up). Historical queries ending strictly before the
 * readmission date remain unchanged.
 */
export function filterTransactionsForStatement<
  T extends { transactionDate: Date; createdAt?: Date | null },
>(
  transactions: readonly T[],
  patient: {
    admissionDate: Date;
    admissionStatus: string;
    previousTreatmentPeriods?: unknown;
    createdAt?: Date | null;
  },
  period: Pick<ResolvedStatementPeriod, 'periodEnd'>,
): T[] {
  const cutoff = resolveSameMonthReadmissionCutoff(patient);
  if (!cutoff) {
    return [...transactions];
  }

  const periodEndIso = formatIstYyyyMmDd(period.periodEnd);
  if (periodEndIso < cutoff.currentAdmissionIso) {
    return [...transactions];
  }

  const sameDayReadmission =
    cutoff.lastPrevDischargeIso === cutoff.currentAdmissionIso;

  return transactions.filter((tx) => {
    const txTime = tx.transactionDate.getTime();
    if (txTime < cutoff.currentAdmissionStart.getTime()) {
      return false;
    }
    if (sameDayReadmission && cutoff.readmissionCreatedAt && tx.createdAt) {
      return tx.createdAt.getTime() >= cutoff.readmissionCreatedAt.getTime();
    }
    if (sameDayReadmission && txTime <= cutoff.lastPrevDischargeEnd.getTime()) {
      return false;
    }
    return true;
  });
}

export function isPrismaUniqueViolation(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

export function buildStatementNumber(
  prefix: 'STMT' | 'FNL',
  billingYearMonth: string | null,
  patientId: string,
): string {
  const ym = (
    billingYearMonth ?? new Date().toISOString().slice(0, 7)
  ).replaceAll('-', '');
  const tail = patientId.replace(/[^A-Za-z0-9]/g, '').slice(-4) || 'PAT';
  const rand = randomUUID().replaceAll('-', '').slice(0, 6).toUpperCase();
  return `BSF-${prefix}-${ym}-${tail}-${rand}`;
}

export function buildStatementVersionDecimalFields(
  snapshot: CalculatedStatementSnapshot,
) {
  const { totals } = snapshot;
  const serialized = serializeStatementSnapshotJson(snapshot);
  return {
    currency: 'INR',
    openingBalanceInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.openingBalancePaise),
    ),
    previousOutstandingInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.previousOutstandingPaise),
    ),
    paymentsReceivedInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.paymentsReceivedPaise),
    ),
    billsChargesInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.billsChargesPaise),
    ),
    expensesInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.expensesPaise),
    ),
    advancesInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.advancesPaise),
    ),
    adjustmentsInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.adjustmentsPaise),
    ),
    refundsInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.refundsPaise),
    ),
    totalChargesInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.totalChargesPaise),
    ),
    totalPaymentsInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.totalPaymentsPaise),
    ),
    closingBalanceInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.closingBalancePaise),
    ),
    pendingAmountInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.pendingAmountPaise),
    ),
    outstandingAmountInr: new Prisma.Decimal(
      paiseToInrDecimalString(totals.outstandingAmountPaise),
    ),
    snapshotPayloadJson: serialized as unknown as Prisma.InputJsonValue,
  };
}

async function persistStatementAndJob(
  prisma: PrismaClient,
  input: {
    batchId: string;
    jobType: string;
    statementPeriodType: StatementPeriodType;
    stmtIdempotencyKey: string;
    snapshot: CalculatedStatementSnapshot;
    triggerSource: TriggerSource;
    generatedById: string | null;
  },
): Promise<{
  statementId: string;
  statementVersionId: string;
  jobId: string;
  statementNumber: string;
}> {
  return prisma.$transaction(async (tx) => {
    const statement = await tx.patientStatement.create({
      data: {
        statementNumber: input.snapshot.statementNumber,
        patientName: input.snapshot.patient.patientName,
        periodType: input.statementPeriodType,
        billingYearMonth: input.snapshot.period.billingYearMonth,
        periodStart: new Date(input.snapshot.period.periodStartIso),
        periodEnd: new Date(input.snapshot.period.periodEndIso),
        idempotencyKey: input.stmtIdempotencyKey,
        isFinalSettlement: input.snapshot.isFinalSettlement,
        currentVersion: 1,
      },
    });

    const version = await tx.patientStatementVersion.create({
      data: {
        statementId: statement.id,
        versionNumber: 1,
        triggerSource: input.triggerSource,
        generatedById: input.generatedById,
        ...buildStatementVersionDecimalFields(input.snapshot),
      },
    });

    const job = await tx.invoiceJob.create({
      data: {
        jobType: input.jobType,
        batchId: input.batchId,
        statementId: statement.id,
        statementVersionId: version.id,
        idempotencyKey: `JOB:STATEMENT:${version.id}`,
      },
    });

    return {
      statementId: statement.id,
      statementVersionId: version.id,
      jobId: job.id,
      statementNumber: statement.statementNumber,
    };
  });
}

/**
 * Shared transactional queueing helper for the previous IST calendar month's batch.
 * Used identically by Worker CLI (`InvoiceBatchProcessor`) and HTTP Admin triggers.
 */
export async function ensureMonthlyBatchInDb(
  prisma: PrismaClient,
  input?: {
    referenceDate?: Date;
    billingYearMonth?: string;
    reissueExisting?: boolean;
    triggerSource?: TriggerSource;
    triggeredById?: string | null;
  },
): Promise<MonthlyBatchEnsureResult> {
  const referenceDate = input?.referenceDate ?? new Date();
  const triggerSource = input?.triggerSource ?? TriggerSource.CRON;
  const triggeredById = input?.triggeredById ?? null;
  const period = input?.billingYearMonth?.trim()
    ? getCalendarMonthPeriod(input.billingYearMonth.trim())
    : getPreviousCalendarMonthPeriod(referenceDate);
  const billingYearMonth = period.billingYearMonth!;
  const baseIdempotencyKey = `MONTHLY:${billingYearMonth}`;
  const batchIdempotencyKey = input?.reissueExisting
    ? `${baseIdempotencyKey}:${randomUUID().slice(0, 8)}`
    : baseIdempotencyKey;

  const existingBatch = await prisma.invoiceBatch.findFirst({
    where: {
      billingYearMonth,
      batchType: {
        in: [
          StatementBatchType.MONTHLY_SCHEDULED,
          StatementBatchType.MONTHLY_MANUAL,
        ],
      },
      status: input?.reissueExisting
        ? { in: [StatementBatchStatus.PENDING, StatementBatchStatus.PROCESSING] }
        : { not: StatementBatchStatus.CANCELLED },
    },
    orderBy: { createdAt: 'desc' },
  });

  let targetBatch = existingBatch;
  let batchCreated = false;

  if (!targetBatch) {
    try {
      targetBatch = await prisma.invoiceBatch.create({
        data: {
          idempotencyKey: batchIdempotencyKey,
          batchType:
            triggerSource === TriggerSource.CRON
              ? StatementBatchType.MONTHLY_SCHEDULED
              : StatementBatchType.MONTHLY_MANUAL,
          billingYearMonth,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          triggerSource,
          triggeredById,
          status: StatementBatchStatus.PENDING,
        },
      });
      batchCreated = true;
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        // Fallback when either a concurrent active batch beat us, idempotencyKey collided,
        // or the database still carries the legacy status <> 'CANCELLED' unique index.
        const concurrentOrLegacy = await prisma.invoiceBatch.findFirst({
          where: {
            billingYearMonth,
            batchType: {
              in: [
                StatementBatchType.MONTHLY_SCHEDULED,
                StatementBatchType.MONTHLY_MANUAL,
              ],
            },
            status: { not: StatementBatchStatus.CANCELLED },
          },
          orderBy: { createdAt: 'desc' },
        });
        if (concurrentOrLegacy && batchIdempotencyKey === baseIdempotencyKey) {
          targetBatch = concurrentOrLegacy;
        } else if (
          concurrentOrLegacy &&
          (concurrentOrLegacy.status === StatementBatchStatus.PENDING ||
            concurrentOrLegacy.status === StatementBatchStatus.PROCESSING)
        ) {
          targetBatch = concurrentOrLegacy;
        } else {
          // Retrying with a fresh suffixed idempotencyKey in case baseIdempotencyKey collided
          // with a historical terminal batch; if DB still has legacy active index, fall back cleanly.
          try {
            targetBatch = await prisma.invoiceBatch.create({
              data: {
                idempotencyKey: `${baseIdempotencyKey}:${randomUUID().slice(0, 8)}`,
                batchType:
                  triggerSource === TriggerSource.CRON
                    ? StatementBatchType.MONTHLY_SCHEDULED
                    : StatementBatchType.MONTHLY_MANUAL,
                billingYearMonth,
                periodStart: period.periodStart,
                periodEnd: period.periodEnd,
                triggerSource,
                triggeredById,
                status: StatementBatchStatus.PENDING,
              },
            });
            batchCreated = true;
          } catch (retryErr) {
            if (isPrismaUniqueViolation(retryErr) && concurrentOrLegacy) {
              targetBatch = concurrentOrLegacy;
            } else {
              throw retryErr;
            }
          }
        }
      } else {
        throw error;
      }
    }
  }

  const verifiedPatients = await prisma.patientAdmission.findMany({
    where: {
      guardianEmailVerified: true,
      guardianEmail: { not: null },
    },
    select: {
      patientName: true,
      patientId: true,
      admissionDate: true,
      admissionStatus: true,
      assignedRoomBedNo: true,
      dischargeDate: true,
      lastSettledCutoffAt: true,
      previousTreatmentPeriods: true,
      createdAt: true,
      guardianEmail: true,
    },
    orderBy: [{ patientId: 'asc' }],
  });

  let verifiedPatientsInDb = 0;
  let skippedPostPeriodAdmission = 0;
  let skippedIneligibleCohort = 0;
  let skippedNoTransactions = 0;
  let skippedAlreadyStatemented = 0;
  let eligibleInPeriod = 0;
  let newlyQueuedCount = 0;
  let reissuedCount = 0;

  const periodEndDateOnly = formatIstYyyyMmDd(period.periodEnd);

  for (const patient of verifiedPatients) {
    if (!patient.guardianEmail?.trim()) {
      continue;
    }
    verifiedPatientsInDb += 1;

    const rawTransactions = await prisma.patientFinancialTransaction.findMany({
      where: { patientName: patient.patientName },
      orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
    });
    const transactions = filterTransactionsForStatement(
      rawTransactions,
      patient,
      period,
    );

    const admissionDateOnly = patient.admissionDate.toISOString().slice(0, 10);
    if (admissionDateOnly > periodEndDateOnly) {
      const hasTxInPeriod = transactions.some(
        (tx) =>
          tx.transactionDate >= period.periodStart &&
          tx.transactionDate <= period.periodEnd,
      );
      if (!hasTxInPeriod) {
        skippedPostPeriodAdmission += 1;
        continue;
      }
    }

    const isActiveCohort = isActiveEligibleStatus(patient.admissionStatus);
    const hasAnyTransactionUpToPeriodEnd = transactions.some(
      (tx) => tx.transactionDate <= period.periodEnd,
    );

    const hasPostDischargeActivity =
      patient.lastSettledCutoffAt === null
        ? transactions.some(
            (tx) =>
              tx.transactionDate >= period.periodStart &&
              tx.transactionDate <= period.periodEnd,
          )
        : transactions.some(
            (tx) =>
              tx.transactionDate > patient.lastSettledCutoffAt! &&
              tx.transactionDate <= period.periodEnd,
          );

    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: buildStatementNumber(
        'STMT',
        billingYearMonth,
        patient.patientId,
      ),
      versionNumber: 1,
      generatedAt: referenceDate,
      isFinalSettlement: false,
      patient,
      period,
      transactions,
    });

    const shouldInclude = isActiveCohort
      ? hasAnyTransactionUpToPeriodEnd
      : snapshot.totals.outstandingAmountPaise > 0n || hasPostDischargeActivity;

    if (!shouldInclude) {
      if (isActiveCohort) {
        skippedNoTransactions += 1;
      } else {
        skippedIneligibleCohort += 1;
      }
      continue;
    }

    eligibleInPeriod += 1;

    const stmtIdempotencyKey = `STMT:MONTHLY:${billingYearMonth}:${patient.patientId}`;
    const existingStatement = await prisma.patientStatement.findUnique({
      where: { idempotencyKey: stmtIdempotencyKey },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: { versionNumber: true, artifactStatus: true },
        },
        invoiceJobs: {
          where: {
            status: {
              in: [
                JobQueueStatus.PENDING,
                JobQueueStatus.PROCESSING,
                JobQueueStatus.RETRY,
              ],
            },
          },
          take: 1,
          select: { id: true },
        },
      },
    });
    if (existingStatement) {
      if (!input?.reissueExisting) {
        skippedAlreadyStatemented += 1;
        continue;
      }

      const latestVersion = existingStatement.versions?.[0];
      const latestArtifact = latestVersion?.artifactStatus;
      const hasInFlightJob =
        (existingStatement.invoiceJobs?.length ?? 0) > 0 ||
        latestArtifact === StatementArtifactStatus.PENDING ||
        latestArtifact === StatementArtifactStatus.GENERATING ||
        latestArtifact === StatementArtifactStatus.UPLOADING;

      if (hasInFlightJob) {
        skippedAlreadyStatemented += 1;
        continue;
      }

      const nextVersionNumber =
        (latestVersion?.versionNumber ?? existingStatement.currentVersion ?? 1) +
        1;
      const reissuedSnapshot = calculatePatientStatementSnapshot({
        statementNumber: existingStatement.statementNumber,
        versionNumber: nextVersionNumber,
        generatedAt: referenceDate,
        isFinalSettlement: false,
        patient,
        period,
        transactions,
      });

      await prisma.$transaction(async (tx) => {
        const newVersion = await tx.patientStatementVersion.create({
          data: {
            statementId: existingStatement.id,
            versionNumber: nextVersionNumber,
            regenerationReason: `Reissued monthly statement run (${billingYearMonth})`,
            triggerSource,
            generatedById: triggeredById,
            ...buildStatementVersionDecimalFields(reissuedSnapshot),
          },
        });

        await tx.patientStatement.update({
          where: { id: existingStatement.id },
          data: { currentVersion: nextVersionNumber },
        });

        await tx.invoiceJob.create({
          data: {
            jobType: 'GENERATE_STATEMENT',
            batchId: targetBatch.id,
            statementId: existingStatement.id,
            statementVersionId: newVersion.id,
            idempotencyKey: `JOB:STATEMENT:${newVersion.id}`,
          },
        });
      });

      newlyQueuedCount += 1;
      reissuedCount += 1;
      continue;
    }

    try {
      await persistStatementAndJob(prisma, {
        batchId: targetBatch.id,
        jobType: 'GENERATE_STATEMENT',
        statementPeriodType: StatementPeriodType.MONTHLY,
        stmtIdempotencyKey,
        snapshot,
        triggerSource,
        generatedById: triggeredById,
      });
      newlyQueuedCount += 1;
    } catch (err) {
      if (!isPrismaUniqueViolation(err)) {
        throw err;
      }
      skippedAlreadyStatemented += 1;
    }
  }

  let latestBatch = targetBatch;
  if (batchCreated) {
    const finalStatus =
      newlyQueuedCount === 0
        ? StatementBatchStatus.COMPLETED
        : StatementBatchStatus.PENDING;
    latestBatch = await prisma.invoiceBatch.update({
      where: { id: targetBatch.id },
      data: {
        totalPatients: newlyQueuedCount,
        status: finalStatus,
        ...(newlyQueuedCount === 0 ? { completedAt: new Date() } : {}),
      },
    });
  } else if (newlyQueuedCount > 0) {
    const currentJobCount = await prisma.invoiceJob.count({
      where: { batchId: targetBatch.id },
    });
    latestBatch = await prisma.invoiceBatch.update({
      where: { id: targetBatch.id },
      data: {
        totalPatients: currentJobCount,
        status: StatementBatchStatus.PENDING,
        completedAt: null,
      },
    });
  }

  return {
    batchId: latestBatch.id,
    billingYearMonth,
    created: batchCreated,
    totalQueuedJobs: latestBatch.totalPatients,
    newlyQueuedJobs: newlyQueuedCount,
    reissuedExistingStatements: reissuedCount,
    status: latestBatch.status,
    diagnostics: {
      verifiedPatientsInDb,
      eligibleInPeriod,
      skippedPostPeriodAdmission,
      skippedAlreadyStatemented,
      skippedIneligibleCohort,
      skippedNoTransactions,
      reissuedExistingStatements: reissuedCount,
    },
  };
}

/**
 * Shared single-patient statement & discharge final settlement queue creator.
 */
export async function createSinglePatientStatementJobInDb(
  prisma: PrismaClient,
  input: {
    patientName: string;
    preset: StatementPeriodPreset;
    fromDate?: string;
    toDate?: string;
    isFinalSettlement?: boolean;
    triggerSource?: TriggerSource;
    triggeredById?: string | null;
    now?: Date;
  },
): Promise<SingleStatementQueueResult> {
  const now = input.now ?? new Date();
  const isFinalSettlement = input.isFinalSettlement ?? false;
  const triggerSource =
    input.triggerSource ??
    (isFinalSettlement ? TriggerSource.DISCHARGE : TriggerSource.MANUAL);
  const triggeredById = input.triggeredById ?? null;

  const patient = await prisma.patientAdmission.findUniqueOrThrow({
    where: { patientName: input.patientName },
    select: {
      patientName: true,
      patientId: true,
      admissionDate: true,
      admissionStatus: true,
      assignedRoomBedNo: true,
      dischargeDate: true,
      lastSettledCutoffAt: true,
      previousTreatmentPeriods: true,
      createdAt: true,
    },
  });

  const period: ResolvedStatementPeriod = resolveStatementPeriod({
    preset: isFinalSettlement ? 'discharge_final' : input.preset,
    fromDate: input.fromDate,
    toDate: input.toDate,
    admissionDate: patient.admissionDate,
    dischargeDate: patient.dischargeDate,
    lastSettledCutoffAt: patient.lastSettledCutoffAt,
    referenceDate: now,
  });

  const admissionDateOnly = patient.admissionDate.toISOString().slice(0, 10);
  const currentEpisodeStart = parseIstDateBoundary(admissionDateOnly, false);
  const previousPeriods = normalizePreviousTreatmentPeriods(
    patient.previousTreatmentPeriods,
  );
  const isReadmittedPatient = previousPeriods.length > 0;
  const effectivePeriod: ResolvedStatementPeriod =
    isFinalSettlement &&
    isReadmittedPatient &&
    period.periodStart.getTime() < currentEpisodeStart.getTime()
      ? {
          ...period,
          periodStart: currentEpisodeStart,
          periodLabel: `${formatIstDateMedium(currentEpisodeStart)} – ${formatIstDateMedium(period.periodEnd)}`,
        }
      : period;
  const periodStartDateOnly = formatIstYyyyMmDd(effectivePeriod.periodStart);
  const periodEndDateOnly = formatIstYyyyMmDd(effectivePeriod.periodEnd);
  if (!isFinalSettlement) {
    const readmissionCutoff = resolveSameMonthReadmissionCutoff(patient);
    const txCountInPeriod =
      readmissionCutoff && periodEndDateOnly >= readmissionCutoff.currentAdmissionIso
        ? filterTransactionsForStatement(
            await prisma.patientFinancialTransaction.findMany({
              where: {
                patientName: patient.patientName,
                transactionDate: {
                  gte: effectivePeriod.periodStart,
                  lte: effectivePeriod.periodEnd,
                },
              },
              select: { transactionDate: true, createdAt: true },
            }),
            patient,
            effectivePeriod,
          ).length
        : await prisma.patientFinancialTransaction.count({
            where: {
              patientName: patient.patientName,
              transactionDate: {
                gte: effectivePeriod.periodStart,
                lte: effectivePeriod.periodEnd,
              },
            },
          });
    if (txCountInPeriod === 0) {
      if (admissionDateOnly > periodEndDateOnly) {
        throw new Error(
          `Patient "${patient.patientName}" was admitted on ${admissionDateOnly}, which is after the statement period ending ${periodEndDateOnly}, and has no financial transactions in that period. Only patients admitted on or before the selected month/period (or with prior transactions in that period) can be included.`,
        );
      }
      throw new Error(
        `No financial transactions exist for patient "${patient.patientName}" in the selected period (${periodStartDateOnly} to ${periodEndDateOnly}). Queue PDF requires at least 1 transaction in the selected period.`,
      );
    }
  }

  const stmtIdempotencyKey = isFinalSettlement
    ? `STMT:DISCHARGE:${patient.patientId}:${formatIstYyyyMmDd(effectivePeriod.periodEnd)}`
    : `STMT:INDIVIDUAL:${patient.patientId}:${effectivePeriod.preset}:${formatIstYyyyMmDd(effectivePeriod.periodStart)}:${formatIstYyyyMmDd(effectivePeriod.periodEnd)}:${randomUUID().slice(0, 8)}`;

  if (!isFinalSettlement) {
    const existingPending = await prisma.invoiceJob.findFirst({
      where: {
        statement: {
          patientName: patient.patientName,
          periodStart: effectivePeriod.periodStart,
          periodEnd: effectivePeriod.periodEnd,
        },
        OR: [
          {
            status: {
              in: [
                JobQueueStatus.PENDING,
                JobQueueStatus.PROCESSING,
                JobQueueStatus.RETRY,
              ],
            },
          },
          {
            statementVersion: {
              artifactStatus: {
                in: [
                  StatementArtifactStatus.PENDING,
                  StatementArtifactStatus.GENERATING,
                  StatementArtifactStatus.UPLOADING,
                ],
              },
            },
          },
        ],
      },
      include: {
        statement: { select: { statementNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (existingPending) {
      return {
        batchId: existingPending.batchId,
        statementId: existingPending.statementId,
        statementVersionId: existingPending.statementVersionId,
        jobId: existingPending.id,
        statementNumber: existingPending.statement.statementNumber,
        created: false,
        alreadyPending: true,
      };
    }
  }

  if (isFinalSettlement) {
    const existing = await prisma.patientStatement.findUnique({
      where: { idempotencyKey: stmtIdempotencyKey },
      include: {
        versions: { orderBy: { versionNumber: 'desc' }, take: 1 },
        invoiceJobs: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (existing && existing.versions[0] && existing.invoiceJobs[0]) {
      return {
        batchId: existing.invoiceJobs[0].batchId,
        statementId: existing.id,
        statementVersionId: existing.versions[0].id,
        jobId: existing.invoiceJobs[0].id,
        statementNumber: existing.statementNumber,
        created: false,
      };
    }
  }

  const rawTransactions = await prisma.patientFinancialTransaction.findMany({
    where: { patientName: patient.patientName },
    orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
  });
  const transactions = isFinalSettlement
    ? isReadmittedPatient
      ? rawTransactions.filter(
          (tx) => tx.transactionDate.getTime() >= currentEpisodeStart.getTime(),
        )
      : rawTransactions
    : filterTransactionsForStatement(rawTransactions, patient, effectivePeriod);

  if (isFinalSettlement && transactions.length === 0) {
    throw new Error(
      isReadmittedPatient
        ? `No financial transactions exist for "${patient.patientName}" in the current treatment period (from ${admissionDateOnly}). Final Discharge Settlement requires at least 1 transaction in the current treatment episode.`
        : `No financial transactions exist for "${patient.patientName}". Final Discharge Settlement requires at least 1 transaction stored in the database.`,
    );
  }

  const snapshot = calculatePatientStatementSnapshot({
    statementNumber: buildStatementNumber(
      isFinalSettlement ? 'FNL' : 'STMT',
      effectivePeriod.billingYearMonth,
      patient.patientId,
    ),
    versionNumber: 1,
    generatedAt: now,
    isFinalSettlement,
    patient,
    period: effectivePeriod,
    transactions,
  });

  const batchIdempotencyKey = isFinalSettlement
    ? `DISCHARGE:${patient.patientId}:${formatIstYyyyMmDd(effectivePeriod.periodEnd)}`
    : `INDIVIDUAL:${patient.patientId}:${randomUUID()}`;

  const batch = await prisma.invoiceBatch.create({
    data: {
      idempotencyKey: batchIdempotencyKey,
      batchType: isFinalSettlement
        ? StatementBatchType.DISCHARGE_SETTLEMENT
        : StatementBatchType.INDIVIDUAL_MANUAL,
      billingYearMonth: effectivePeriod.billingYearMonth,
      periodStart: effectivePeriod.periodStart,
      periodEnd: effectivePeriod.periodEnd,
      triggerSource,
      triggeredById,
      status: StatementBatchStatus.PENDING,
      totalPatients: 1,
    },
  });

  const periodTypeMap: Record<StatementPeriodPreset, StatementPeriodType> = {
    previous_month: StatementPeriodType.MONTHLY,
    current_month: StatementPeriodType.CUSTOM,
    custom: StatementPeriodType.CUSTOM,
    overall: StatementPeriodType.OVERALL,
    discharge_final: StatementPeriodType.DISCHARGE_FINAL,
  };

  const created = await persistStatementAndJob(prisma, {
    batchId: batch.id,
    jobType: isFinalSettlement ? 'DISCHARGE_SETTLEMENT' : 'GENERATE_STATEMENT',
    statementPeriodType: periodTypeMap[effectivePeriod.preset],
    stmtIdempotencyKey,
    snapshot,
    triggerSource,
    generatedById: triggeredById,
  });

  return {
    batchId: batch.id,
    ...created,
    created: true,
  };
}
