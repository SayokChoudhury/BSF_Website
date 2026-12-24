import { Logger } from '@nestjs/common';
import {
  JobQueueStatus,
  StatementArtifactStatus,
} from '../generated/prisma/client.js';
import {
  computeSha256Hex,
  decryptArchiveBuffer,
  encryptArchiveBuffer,
} from '../infrastructure/backup/admission-archive-crypto.util.js';
import {
  isS3NotFoundError,
  sanitizeKeySegment,
} from '../infrastructure/storage/invoice-s3.util.js';
import { computeFinanceSummary } from '../modules/finance/finance-summary.util.js';
import {
  subtractCalendarMonthsIst,
  subtractThreeCalendarMonthsIst,
} from './invoice-retention-purge.util.js';
import type { WorkerPrismaService } from './worker-prisma.service.js';

export const DEFAULT_FINANCE_B2_ARCHIVE_RETENTION_MONTHS = 24;
const FINANCE_ARCHIVE_KEY_REGEX =
  /^finance-archives\/(preprod|production)\/(\d{4})\/(\d{2})\/([^/]+)\/finance-ledger\.json\.enc$/;

export function resolveFinanceB2ArchiveRetentionMonths(
  raw?: string | number | null,
): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_FINANCE_B2_ARCHIVE_RETENTION_MONTHS;
  }
  const str = String(raw).trim();
  if (str.length === 0) {
    return DEFAULT_FINANCE_B2_ARCHIVE_RETENTION_MONTHS;
  }
  const parsed = Number(str);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 120) {
    throw new Error(
      `[Finance B2 Archive Purge Blocked] FINANCE_B2_ARCHIVE_RETENTION_MONTHS must be an integer between 1 and 120 (got "${str}").`,
    );
  }
  return parsed;
}

export interface FinanceRetentionExportTarget {
  bucket: string;
  key: string;
  encryptedBuffer: Buffer;
  encryptedSha256: string;
}

export interface FinanceRetentionArchivePayload {
  archiveFormatVersion: string;
  exportedAtIso: string;
  previousExportedAtIso?: string | null;
  mergedFromExistingArchive?: boolean;
  environment: 'preprod' | 'production';
  profile: {
    id: string;
    patientId: string;
    patientName: string;
    admissionStatus: string;
    admissionDate: string;
    dischargeDate: string;
    lastSettledCutoffAt: string | null;
  };
  financeSummary: ReturnType<typeof computeFinanceSummary>;
  transactions: Array<Record<string, unknown>>;
  statements: Array<Record<string, unknown>>;
  emailDeliveriesCount: number;
}

export interface FinanceRetentionCleanupDeps {
  bucket: string;
  encryptionKey: Buffer;
  defaultInvoiceBucket?: string;
  deleteStatementObject?: (bucket: string, key: string) => Promise<void>;
  /**
   * Optional reader returning the existing encrypted finance-ledger.json.enc
   * object (or `null` when none exists yet). Used to merge subsequent settled
   * updates into the single per-patient archive without overwriting prior history.
   */
  downloadExistingArchive?: (
    bucket: string,
    key: string,
  ) => Promise<Buffer | null>;
  uploadAndVerifyArchive: (
    target: FinanceRetentionExportTarget,
  ) => Promise<void>;
}

const ACTIVE_QUEUE_STATUSES = new Set<JobQueueStatus>([
  JobQueueStatus.PENDING,
  JobQueueStatus.RETRY,
  JobQueueStatus.PROCESSING,
]);

function toTimestampMs(val: unknown): number {
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function mergeById(
  existingItems: ReadonlyArray<Record<string, unknown>>,
  incomingItems: ReadonlyArray<Record<string, unknown>>,
  sortByDate?: boolean,
): Array<Record<string, unknown>> {
  const merged = new Map<string, Record<string, unknown>>();
  const unkeyed: Array<Record<string, unknown>> = [];

  for (const item of existingItems) {
    const id = typeof item.id === 'string' && item.id.trim() ? item.id : null;
    if (id) {
      merged.set(id, item);
    } else {
      unkeyed.push(item);
    }
  }
  for (const item of incomingItems) {
    const id = typeof item.id === 'string' && item.id.trim() ? item.id : null;
    if (id) {
      merged.set(id, item);
    } else {
      unkeyed.push(item);
    }
  }

  const combined = [...merged.values(), ...unkeyed];
  if (sortByDate) {
    combined.sort((a, b) => {
      const txDiff =
        toTimestampMs(a.transactionDate) - toTimestampMs(b.transactionDate);
      if (txDiff !== 0) return txDiff;
      return toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
    });
  }
  return combined;
}

function normalizeJsonArray(val: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(val)) return [];
  return val.filter(
    (entry): entry is Record<string, unknown> =>
      Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
  );
}

export interface FinanceRetentionCleanupSummary {
  dryRun: boolean;
  environment: 'preprod' | 'production';
  cutoffIso: string;
  scannedProfilesCount: number;
  eligibleCount: number;
  cleanedCount: number;
  clearedPdfObjectsCount: number;
  skippedActiveOrRecentCount: number;
  skippedUnsettledOrAdvanceCount: number;
  skippedActiveQueueOrPdfCount: number;
  failedCount: number;
  cleanedProfileIds: string[];
}

export function buildFinanceRetentionArchiveKey(input: {
  environment: 'preprod' | 'production';
  dischargeDate: Date;
  patientName: string;
  patientId: string;
}): string {
  const ist = new Date(input.dischargeDate.getTime() + 330 * 60 * 1000);
  const year = String(ist.getUTCFullYear());
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const safePatientName = sanitizeKeySegment(input.patientName, 'Patient', 60);
  const safePatientId = sanitizeKeySegment(input.patientId, 'ID', 40);
  return `finance-archives/${input.environment}/${year}/${month}/${safePatientName}_${safePatientId}/finance-ledger.json.enc`;
}

/**
 * Detects true unapplied advance credit (payments/advances/adjustments exceeding
 * completed + pending bills and refunds).
 *
 * - Distinguishes real unused advance credit from fully settled ledgers where
 *   `COMPLETED BILL + COMPLETED PAYMENT` cancel out (since `computeFinanceSummary`
 *   excludes completed bills from `rawNetDuePaise`).
 * - Standalone `PAYMENT` rows with zero `BILL` and zero `ADVANCE` rows (e.g. late
 *   payments recorded for an already-archived billing cycle) remain eligible for
 *   archival/merge so existing retention merge workflows do not stall.
 */
export function hasUnappliedAdvanceCredit(
  summary: ReturnType<typeof computeFinanceSummary>,
  transactions?: ReadonlyArray<{
    transactionType: string;
    status: string;
  }>,
): boolean {
  if (summary.advanceInr <= 0) {
    return false;
  }
  if (transactions) {
    const hasAdvanceTx = transactions.some(
      (tx) =>
        tx.transactionType === 'ADVANCE' && tx.status === 'COMPLETED',
    );
    const hasAnyBill = transactions.some(
      (tx) =>
        tx.transactionType === 'BILL' &&
        (tx.status === 'COMPLETED' || tx.status === 'PENDING'),
    );
    if (!hasAdvanceTx && !hasAnyBill) {
      return false;
    }
  }
  const toPaise = (inr: number) => Math.round(inr * 100);
  const pendingBilledPaise =
    toPaise(summary.pendingTotalInr) - toPaise(summary.pendingPaymentsInr);
  const unappliedAdvancePaise =
    toPaise(summary.completedPaidInr) +
    toPaise(summary.completedAdjustmentsInr) -
    toPaise(summary.completedBilledInr) -
    pendingBilledPaise -
    toPaise(summary.refundedTotalInr);
  return unappliedAdvancePaise > 0;
}

/**
 * Retention cleanup rule: For Discharged patient finance profiles >= 3 calendar months (IST)
 * post-discharge with zero pending dues and zero unapplied advance credit, exports & AES-256-GCM
 * encrypts the complete finance ledger to private Backblaze B2 FIRST and verifies checksum,
 * then automatically deletes any remaining/in-flight statement PDFs from private object storage,
 * and finally cleans PostgreSQL finance rows (including in-flight invoice/email jobs) while
 * preserving immutable `audit_logs` and archive metadata.
 */
export async function runFinanceRetentionCleanup(
  prisma: WorkerPrismaService,
  deps: FinanceRetentionCleanupDeps,
  options: {
    dryRun: boolean;
    environment: 'preprod' | 'production';
    referenceDate?: Date;
    logger?: Logger;
  },
): Promise<FinanceRetentionCleanupSummary> {
  const log = options.logger ?? new Logger('FinanceRetentionCleanup');
  const referenceDate = options.referenceDate ?? new Date();
  const cutoffDate = subtractThreeCalendarMonthsIst(referenceDate);

  const candidateProfiles = await prisma.patientFinanceProfile.findMany({
    where: {
      admissionStatus: { equals: 'Discharged', mode: 'insensitive' },
      dischargeDate: {
        not: null,
        lt: cutoffDate,
      },
    },
    include: {
      admissions: {
        select: {
          patientName: true,
          admissionStatus: true,
        },
      },
      transactions: {
        orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
      },
      statements: {
        include: {
          versions: {
            orderBy: { versionNumber: 'asc' },
          },
          invoiceJobs: {
            select: {
              id: true,
              status: true,
            },
          },
        },
      },
      emailDeliveries: {
        select: {
          id: true,
          queueStatus: true,
          deliveryStatus: true,
          acceptedAt: true,
          deliveredAt: true,
          createdAt: true,
        },
      },
    },
  });

  const summary: FinanceRetentionCleanupSummary = {
    dryRun: options.dryRun,
    environment: options.environment,
    cutoffIso: cutoffDate.toISOString(),
    scannedProfilesCount: candidateProfiles.length,
    eligibleCount: 0,
    cleanedCount: 0,
    clearedPdfObjectsCount: 0,
    skippedActiveOrRecentCount: 0,
    skippedUnsettledOrAdvanceCount: 0,
    skippedActiveQueueOrPdfCount: 0,
    failedCount: 0,
    cleanedProfileIds: [],
  };

  for (const profile of candidateProfiles) {
    // Nothing left to clean if transactions, statements, and deliveries are already empty
    if (
      profile.transactions.length === 0 &&
      profile.statements.length === 0 &&
      profile.emailDeliveries.length === 0
    ) {
      continue;
    }

    const hasActiveNonDischargedAdmission = profile.admissions.some(
      (a) => a.admissionStatus.trim().toLowerCase() !== 'discharged',
    );
    if (hasActiveNonDischargedAdmission || !profile.dischargeDate) {
      summary.skippedActiveOrRecentCount += 1;
      continue;
    }

    const financeSummary = computeFinanceSummary(profile.transactions);
    // Skip profiles with pending dues, pending items, or unapplied advance credit so
    // their full financial history remains live in PostgreSQL until settled/refunded.
    // (Fully settled ledgers with matching COMPLETED BILL + PAYMENT are still eligible.)
    if (
      financeSummary.balanceDueInr > 0 ||
      financeSummary.pendingCount > 0 ||
      hasUnappliedAdvanceCredit(financeSummary, profile.transactions)
    ) {
      summary.skippedUnsettledOrAdvanceCount += 1;
      continue;
    }

    // Never delete PDFs or ledger rows while any statement/email job is still queued or running.
    const hasActiveInvoiceJob = profile.statements.some((stmt) =>
      stmt.invoiceJobs.some((job) => ACTIVE_QUEUE_STATUSES.has(job.status)),
    );
    const hasActiveEmailJob = profile.emailDeliveries.some((job) =>
      ACTIVE_QUEUE_STATUSES.has(job.queueStatus),
    );
    if (hasActiveInvoiceJob || hasActiveEmailJob) {
      summary.skippedActiveQueueOrPdfCount += 1;
      continue;
    }

    // Collect all non-PURGED statement PDF objects (e.g., READY) so they
    // are cleared automatically after the encrypted B2 archive is verified.
    const pdfTargetsMap = new Map<string, { bucket: string; key: string }>();
    for (const stmt of profile.statements) {
      for (const ver of stmt.versions) {
        if (ver.artifactStatus === StatementArtifactStatus.PURGED) {
          continue;
        }
        const storageKey =
          typeof ver.storageKey === 'string' ? ver.storageKey.trim() : '';
        if (!storageKey) continue;
        const storageBucket =
          (typeof ver.storageBucket === 'string'
            ? ver.storageBucket.trim()
            : '') ||
          deps.defaultInvoiceBucket ||
          '';
        if (!storageBucket) continue;
        pdfTargetsMap.set(`${storageBucket}::${storageKey}`, {
          bucket: storageBucket,
          key: storageKey,
        });
      }
    }
    const pdfTargets = Array.from(pdfTargetsMap.values());

    summary.eligibleCount += 1;
    if (options.dryRun) {
      summary.clearedPdfObjectsCount += pdfTargets.length;
      summary.cleanedProfileIds.push(profile.id);
      continue;
    }

    try {
      const key = buildFinanceRetentionArchiveKey({
        environment: options.environment,
        dischargeDate: profile.dischargeDate,
        patientName: profile.patientName,
        patientId: profile.patientId,
      });

      // Keep exactly 1 archive object per patient: if a prior finance-ledger.json.enc
      // exists, decrypt & merge earlier history with the incoming rows before re-uploading.
      let existingPayload: FinanceRetentionArchivePayload | null = null;
      if (deps.downloadExistingArchive) {
        const existingEncrypted = await deps.downloadExistingArchive(
          deps.bucket,
          key,
        );
        if (existingEncrypted) {
          const decryptedRaw = decryptArchiveBuffer(
            existingEncrypted,
            deps.encryptionKey,
          );
          existingPayload = JSON.parse(
            decryptedRaw.toString('utf8'),
          ) as FinanceRetentionArchivePayload;
        }
      }

      const incomingTransactions = normalizeJsonArray(
        JSON.parse(JSON.stringify(profile.transactions)),
      );
      const incomingStatements = normalizeJsonArray(
        JSON.parse(JSON.stringify(profile.statements)),
      );

      const mergedTransactions = existingPayload
        ? mergeById(
            normalizeJsonArray(existingPayload.transactions),
            incomingTransactions,
            true,
          )
        : incomingTransactions;
      const mergedStatements = existingPayload
        ? mergeById(
            normalizeJsonArray(existingPayload.statements),
            incomingStatements,
          )
        : incomingStatements;
      const mergedFinanceSummary = computeFinanceSummary(
        mergedTransactions as unknown as Parameters<
          typeof computeFinanceSummary
        >[0],
      );
      const priorEmailCount =
        existingPayload &&
        typeof existingPayload.emailDeliveriesCount === 'number' &&
        Number.isFinite(existingPayload.emailDeliveriesCount)
          ? existingPayload.emailDeliveriesCount
          : 0;

      const exportPayload: FinanceRetentionArchivePayload = {
        archiveFormatVersion: 'v1',
        exportedAtIso: new Date().toISOString(),
        ...(existingPayload
          ? {
              previousExportedAtIso: existingPayload.exportedAtIso ?? null,
              mergedFromExistingArchive: true,
            }
          : {}),
        environment: options.environment,
        profile: {
          id: profile.id,
          patientId: profile.patientId,
          patientName: profile.patientName,
          admissionStatus: profile.admissionStatus,
          admissionDate: profile.admissionDate.toISOString().slice(0, 10),
          dischargeDate: profile.dischargeDate.toISOString().slice(0, 10),
          lastSettledCutoffAt:
            profile.lastSettledCutoffAt?.toISOString() ?? null,
        },
        financeSummary: mergedFinanceSummary,
        transactions: mergedTransactions,
        statements: mergedStatements,
        emailDeliveriesCount: priorEmailCount + profile.emailDeliveries.length,
      };

      const rawJson = Buffer.from(JSON.stringify(exportPayload), 'utf8');
      const encryptedBuffer = encryptArchiveBuffer(rawJson, deps.encryptionKey);
      const encryptedSha256 = computeSha256Hex(encryptedBuffer);

      // Step 1 (#6): Export & encrypt to B2 FIRST + verify upload before any deletion
      await deps.uploadAndVerifyArchive({
        bucket: deps.bucket,
        key,
        encryptedBuffer,
        encryptedSha256,
      });

      // Step 2: Automatically clear any remaining/in-flight statement PDFs from private object storage
      let clearedForProfile = 0;
      if (pdfTargets.length > 0 && deps.deleteStatementObject) {
        for (const pdf of pdfTargets) {
          if (
            options.environment === 'production' &&
            pdf.bucket.includes('preprod')
          ) {
            throw new Error(
              `[Environment Guard Abort] production cleanup cannot delete statement PDF from bucket="${pdf.bucket}".`,
            );
          }
          try {
            await deps.deleteStatementObject(pdf.bucket, pdf.key);
            clearedForProfile += 1;
          } catch (pdfErr) {
            if (!isS3NotFoundError(pdfErr)) {
              throw pdfErr;
            }
          }
        }
      }

      // Step 3: Clean PostgreSQL finance ledger rows & cascading jobs (preserving immutable audit_logs)
      await prisma.$transaction(async (tx) => {
        await tx.emailDeliveryJob.deleteMany({
          where: { patientName: profile.patientName },
        });
        await tx.patientStatement.deleteMany({
          where: { patientName: profile.patientName },
        });
        await tx.patientFinancialTransaction.deleteMany({
          where: { patientName: profile.patientName },
        });
      });

      summary.cleanedCount += 1;
      summary.clearedPdfObjectsCount += clearedForProfile;
      summary.cleanedProfileIds.push(profile.id);
      log.log(
        `Cleaned settled finance history patientId=${profile.patientId} profileId=${profile.id} clearedPdfObjects=${clearedForProfile} archiveKey=${key}`,
      );
    } catch (error) {
      summary.failedCount += 1;
      const msg = error instanceof Error ? error.message : String(error);
      log.warn(
        `Finance retention cleanup failed patientId=${profile.patientId}: ${msg}`,
      );
    }
  }

  if (typeof prisma.auditLog?.create === 'function') {
    await prisma.auditLog
      .create({
        data: {
          actorId: null,
          actorEmail: 'system-worker@bsf.local',
          action: options.dryRun
            ? 'FINANCE_RETENTION_CLEANUP_DRY_RUN'
            : 'FINANCE_RETENTION_CLEANED',
          resourceType: 'PATIENT_FINANCE_PROFILE',
          resourceId: null,
          metadataJson: {
            dryRun: summary.dryRun,
            environment: summary.environment,
            cutoffIso: summary.cutoffIso,
            scannedProfilesCount: summary.scannedProfilesCount,
            eligibleCount: summary.eligibleCount,
            cleanedCount: summary.cleanedCount,
            clearedPdfObjectsCount: summary.clearedPdfObjectsCount,
            skippedActiveOrRecentCount: summary.skippedActiveOrRecentCount,
            skippedUnsettledOrAdvanceCount:
              summary.skippedUnsettledOrAdvanceCount,
            skippedActiveQueueOrPdfCount: summary.skippedActiveQueueOrPdfCount,
            failedCount: summary.failedCount,
          },
        },
      })
      .catch((auditErr: unknown) => {
        const msg =
          auditErr instanceof Error ? auditErr.message : String(auditErr);
        log.warn(
          `Failed recording FINANCE_RETENTION_CLEANUP audit log: ${msg}`,
        );
      });
  }

  return summary;
}

export interface FinanceB2ArchivePurgeDeps {
  bucket: string;
  listArchiveKeys: (prefix: string) => Promise<string[]>;
  deleteArchiveObject: (
    bucket: string,
    key: string,
  ) => Promise<{ deletedVersionsCount: number; failedError?: string }>;
}

export interface FinanceB2ArchivePurgeSummary {
  dryRun: boolean;
  environment: 'preprod' | 'production';
  retentionMonths: number;
  cutoffYearMonth: string;
  scannedB2ArchivesCount: number;
  expiredB2ArchivesCount: number;
  purgedB2ArchivesCount: number;
  deletedVersionsCount: number;
  skippedNonMatchingOrEnvCount: number;
  skippedActiveReadmissionCount: number;
  failedCount: number;
}

function matchesActivePatientFolder(
  folderSegment: string,
  sanitizedActiveIds: readonly string[],
): boolean {
  for (const activeId of sanitizedActiveIds) {
    if (!activeId) continue;
    // Matches both <PATIENT_NAME>_<PATIENT_ID> and legacy <PATIENT_ID>_<profileId>
    if (
      folderSegment.endsWith(`_${activeId}`) ||
      folderSegment.startsWith(`${activeId}_`)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Purges encrypted Backblaze B2 finance archive objects strictly under
 * `finance-archives/<env>/<YYYY>/<MM>/<folder>/finance-ledger.json.enc` whose
 * discharge month is strictly older than `retentionMonths` (default 24, IST).
 * Never touches `archives/<env>/...` clinical dossiers or DB backups, and skips
 * any archive belonging to a patient who currently has a non-discharged active admission.
 */
export async function purgeExpiredFinanceB2Archives(
  prisma: WorkerPrismaService,
  deps: FinanceB2ArchivePurgeDeps,
  options: {
    dryRun: boolean;
    environment: 'preprod' | 'production';
    retentionMonths?: number;
    referenceDate?: Date;
    logger?: Logger;
  },
): Promise<FinanceB2ArchivePurgeSummary> {
  const log = options.logger ?? new Logger('FinanceB2ArchivePurge');
  const retentionMonths = resolveFinanceB2ArchiveRetentionMonths(
    options.retentionMonths ?? DEFAULT_FINANCE_B2_ARCHIVE_RETENTION_MONTHS,
  );
  const referenceDate = options.referenceDate ?? new Date();
  const cutoffDate = subtractCalendarMonthsIst(referenceDate, retentionMonths);
  const cutoffIst = new Date(cutoffDate.getTime() + 330 * 60 * 1000);
  const cutoffYearMonth = cutoffIst.toISOString().slice(0, 7);

  const prefix = `finance-archives/${options.environment}/`;
  const listedKeys = await deps.listArchiveKeys(prefix);

  const activeAdmissions = await prisma.patientAdmission.findMany({
    where: {
      NOT: { admissionStatus: { equals: 'Discharged', mode: 'insensitive' } },
    },
    select: { patientId: true },
  });
  const sanitizedActiveIds = Array.from(
    new Set(
      activeAdmissions
        .map((row) => sanitizeKeySegment(row.patientId, '', 40))
        .filter((id) => id.length > 0),
    ),
  );

  const summary: FinanceB2ArchivePurgeSummary = {
    dryRun: options.dryRun,
    environment: options.environment,
    retentionMonths,
    cutoffYearMonth,
    scannedB2ArchivesCount: listedKeys.length,
    expiredB2ArchivesCount: 0,
    purgedB2ArchivesCount: 0,
    deletedVersionsCount: 0,
    skippedNonMatchingOrEnvCount: 0,
    skippedActiveReadmissionCount: 0,
    failedCount: 0,
  };

  for (const rawKey of listedKeys) {
    const key = rawKey.replace(/^\/+/, '');
    const match = FINANCE_ARCHIVE_KEY_REGEX.exec(key);
    if (!match || match[1] !== options.environment) {
      summary.skippedNonMatchingOrEnvCount += 1;
      continue;
    }

    const archiveYearMonth = `${match[2]}-${match[3]}`;
    const folderSegment = match[4];
    if (archiveYearMonth >= cutoffYearMonth) {
      continue;
    }

    if (matchesActivePatientFolder(folderSegment, sanitizedActiveIds)) {
      summary.skippedActiveReadmissionCount += 1;
      continue;
    }

    summary.expiredB2ArchivesCount += 1;
    if (options.dryRun) {
      continue;
    }

    try {
      const del = await deps.deleteArchiveObject(deps.bucket, key);
      if (del.failedError) {
        summary.failedCount += 1;
        log.warn(
          `Failed purging expired finance B2 archive key="${key}": ${del.failedError}`,
        );
      } else {
        summary.purgedB2ArchivesCount += 1;
        summary.deletedVersionsCount += del.deletedVersionsCount;
      }
    } catch (err) {
      summary.failedCount += 1;
      const msg = err instanceof Error ? err.message : String(err);
      log.warn(
        `Failed purging expired finance B2 archive key="${key}": ${msg}`,
      );
    }
  }

  if (typeof prisma.auditLog?.create === 'function') {
    await prisma.auditLog
      .create({
        data: {
          actorId: null,
          actorEmail: 'system-worker@bsf.local',
          action: options.dryRun
            ? 'FINANCE_B2_ARCHIVES_PURGE_DRY_RUN'
            : 'FINANCE_B2_ARCHIVES_PURGED',
          resourceType: 'PATIENT_FINANCE_PROFILE',
          resourceId: null,
          metadataJson: {
            dryRun: summary.dryRun,
            environment: summary.environment,
            retentionMonths: summary.retentionMonths,
            cutoffYearMonth: summary.cutoffYearMonth,
            scannedB2ArchivesCount: summary.scannedB2ArchivesCount,
            expiredB2ArchivesCount: summary.expiredB2ArchivesCount,
            purgedB2ArchivesCount: summary.purgedB2ArchivesCount,
            deletedVersionsCount: summary.deletedVersionsCount,
            skippedNonMatchingOrEnvCount: summary.skippedNonMatchingOrEnvCount,
            skippedActiveReadmissionCount:
              summary.skippedActiveReadmissionCount,
            failedCount: summary.failedCount,
          },
        },
      })
      .catch((auditErr: unknown) => {
        const msg =
          auditErr instanceof Error ? auditErr.message : String(auditErr);
        log.warn(
          `Failed recording FINANCE_B2_ARCHIVES_PURGE audit log: ${msg}`,
        );
      });
  }

  return summary;
}
