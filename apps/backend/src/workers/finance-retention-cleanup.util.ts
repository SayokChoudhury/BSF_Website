import { Logger } from '@nestjs/common';
import {
  EmailDeliveryStatus,
  JobQueueStatus,
  StatementArtifactStatus,
} from '../generated/prisma/client.js';
import {
  computeSha256Hex,
  encryptArchiveBuffer,
} from '../infrastructure/backup/admission-archive-crypto.util.js';
import { sanitizeKeySegment } from '../infrastructure/storage/invoice-s3.util.js';
import { computeFinanceSummary } from '../modules/finance/finance-summary.util.js';
import { subtractThreeCalendarMonthsIst } from './invoice-retention-purge.util.js';
import type { WorkerPrismaService } from './worker-prisma.service.js';

export interface FinanceRetentionExportTarget {
  bucket: string;
  key: string;
  encryptedBuffer: Buffer;
  encryptedSha256: string;
}

export interface FinanceRetentionCleanupDeps {
  bucket: string;
  encryptionKey: Buffer;
  uploadAndVerifyArchive: (
    target: FinanceRetentionExportTarget,
  ) => Promise<void>;
}

export interface FinanceRetentionCleanupSummary {
  dryRun: boolean;
  environment: 'preprod' | 'production';
  cutoffIso: string;
  scannedProfilesCount: number;
  eligibleCount: number;
  cleanedCount: number;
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
 * Locked Decision #6: For Discharged patient finance profiles >= 3 calendar months (IST)
 * post-discharge with zero pending dues, zero advance credit, zero active queues, and all
 * invoice PDFs already purged, exports & AES-256-GCM encrypts the complete finance ledger to
 * private Backblaze B2 FIRST and verifies checksum BEFORE cleaning PostgreSQL finance rows,
 * while preserving immutable `audit_logs` and archive metadata.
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
    if (
      financeSummary.balanceDueInr > 0 ||
      financeSummary.advanceInr > 0 ||
      financeSummary.pendingCount > 0
    ) {
      summary.skippedUnsettledOrAdvanceCount += 1;
      continue;
    }

    const hasPendingInvoiceJob = profile.statements.some((s) =>
      s.invoiceJobs.some(
        (j) =>
          j.status === JobQueueStatus.PENDING ||
          j.status === JobQueueStatus.PROCESSING ||
          j.status === JobQueueStatus.RETRY,
      ),
    );
    const hasActiveVersionOrPdf = profile.statements.some((s) =>
      s.versions.some(
        (v) =>
          v.artifactStatus === StatementArtifactStatus.PENDING ||
          v.artifactStatus === StatementArtifactStatus.GENERATING ||
          v.artifactStatus === StatementArtifactStatus.UPLOADING ||
          v.artifactStatus === StatementArtifactStatus.READY,
      ),
    );
    const hasActiveEmailJob = profile.emailDeliveries.some(
      (e) =>
        e.queueStatus === JobQueueStatus.PENDING ||
        e.queueStatus === JobQueueStatus.PROCESSING ||
        e.queueStatus === JobQueueStatus.RETRY ||
        e.deliveryStatus === EmailDeliveryStatus.PENDING ||
        e.deliveryStatus === EmailDeliveryStatus.PROCESSING,
    );

    if (hasPendingInvoiceJob || hasActiveVersionOrPdf || hasActiveEmailJob) {
      summary.skippedActiveQueueOrPdfCount += 1;
      continue;
    }

    summary.eligibleCount += 1;
    if (options.dryRun) {
      summary.cleanedProfileIds.push(profile.id);
      continue;
    }

    try {
      const exportPayload = {
        archiveFormatVersion: 'v1',
        exportedAtIso: new Date().toISOString(),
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
        financeSummary,
        transactions: profile.transactions,
        statements: profile.statements,
        emailDeliveriesCount: profile.emailDeliveries.length,
      };

      const rawJson = Buffer.from(JSON.stringify(exportPayload), 'utf8');
      const encryptedBuffer = encryptArchiveBuffer(rawJson, deps.encryptionKey);
      const encryptedSha256 = computeSha256Hex(encryptedBuffer);
      const key = buildFinanceRetentionArchiveKey({
        environment: options.environment,
        dischargeDate: profile.dischargeDate,
        patientName: profile.patientName,
        patientId: profile.patientId,
      });

      // Step 1 (#6): Export & encrypt to B2 FIRST + verify upload before DB deletion
      await deps.uploadAndVerifyArchive({
        bucket: deps.bucket,
        key,
        encryptedBuffer,
        encryptedSha256,
      });

      // Step 2: Clean PostgreSQL finance ledger rows (preserving immutable audit_logs)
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
      summary.cleanedProfileIds.push(profile.id);
      log.log(
        `Cleaned settled finance history patientId=${profile.patientId} profileId=${profile.id} archiveKey=${key}`,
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
            skippedActiveOrRecentCount: summary.skippedActiveOrRecentCount,
            skippedUnsettledOrAdvanceCount:
              summary.skippedUnsettledOrAdvanceCount,
            skippedActiveQueueOrPdfCount: summary.skippedActiveQueueOrPdfCount,
            failedCount: summary.failedCount,
          },
        },
      })
      .catch(() => undefined);
  }

  return summary;
}
