import { Logger } from '@nestjs/common';
import {
  EmailDeliveryStatus,
  JobQueueStatus,
  StatementArtifactStatus,
} from '../generated/prisma/client.js';
import type { StatementArtifactStorage } from './statement-artifact-storage.interface.js';
import type { WorkerPrismaService } from './worker-prisma.service.js';

const IST_OFFSET_MS = 330 * 60 * 1000;

/**
 * Computes exact N-calendar-month IST retention cutoff from `referenceDate`
 * (clamping month-end days safely, e.g. May 31 -> Feb 28/29).
 */
export function subtractCalendarMonthsIst(
  referenceDate: Date = new Date(),
  months = 3,
): Date {
  const istShifted = new Date(referenceDate.getTime() + IST_OFFSET_MS);
  const targetYear = istShifted.getUTCFullYear();
  const targetMonth = istShifted.getUTCMonth() - Math.trunc(months);
  const rawDay = istShifted.getUTCDate();
  const hours = istShifted.getUTCHours();
  const minutes = istShifted.getUTCMinutes();
  const seconds = istShifted.getUTCSeconds();
  const ms = istShifted.getUTCMilliseconds();

  const normalized = new Date(Date.UTC(targetYear, targetMonth, 1));
  const daysInTargetMonth = new Date(
    Date.UTC(
      normalized.getUTCFullYear(),
      normalized.getUTCMonth() + 1,
      0,
    ),
  ).getUTCDate();
  const clampedDay = Math.min(rawDay, daysInTargetMonth);

  const cutoffIst = Date.UTC(
    normalized.getUTCFullYear(),
    normalized.getUTCMonth(),
    clampedDay,
    hours,
    minutes,
    seconds,
    ms,
  );
  return new Date(cutoffIst - IST_OFFSET_MS);
}

/**
 * Computes exact 3-calendar-month IST retention cutoff from `referenceDate`.
 */
export function subtractThreeCalendarMonthsIst(
  referenceDate: Date = new Date(),
): Date {
  return subtractCalendarMonthsIst(referenceDate, 3);
}

export interface InvoiceRetentionPurgeOptions {
  dryRun: boolean;
  environment: 'preprod' | 'production';
  referenceDate?: Date;
  logger?: Logger;
  withArchiveLock?: <T>(fn: () => Promise<T>) => Promise<T>;
}

export interface InvoiceRetentionPurgeSummary {
  dryRun: boolean;
  environment: 'preprod' | 'production';
  cutoffIso: string;
  scannedExpiredCount: number;
  eligibleCount: number;
  purgedCount: number;
  skippedActiveDependenciesCount: number;
  dbOnlySupersededKeysCount: number;
  orphansRequiringReviewCount: number;
  failedCount: number;
  purgedVersionIds: string[];
  skippedVersionIds: string[];
  orphanKeys: string[];
}

export async function runInvoiceRetentionPurge(
  prisma: WorkerPrismaService,
  storage: StatementArtifactStorage,
  options: InvoiceRetentionPurgeOptions,
): Promise<InvoiceRetentionPurgeSummary> {
  const log = options.logger ?? new Logger('InvoiceRetentionPurge');
  const referenceDate = options.referenceDate ?? new Date();
  const cutoffDate = subtractThreeCalendarMonthsIst(referenceDate);
  const envPrefix = `invoices/${options.environment}/`;
  const targetBucket = storage.defaultInvoiceBucket;

  const expiredVersions = await prisma.patientStatementVersion.findMany({
    where: {
      artifactStatus: StatementArtifactStatus.READY,
      generatedAt: {
        not: null,
        lt: cutoffDate,
      },
      storageBucket: { not: null },
      storageKey: { not: null },
    },
    select: {
      id: true,
      statementId: true,
      versionNumber: true,
      storageBucket: true,
      storageKey: true,
      generatedAt: true,
      statement: {
        select: {
          statementNumber: true,
          latestReadyVersionId: true,
        },
      },
    },
    orderBy: { generatedAt: 'asc' },
  });

  const statementIds = [...new Set(expiredVersions.map((v) => v.statementId))];
  const versionIds = expiredVersions.map((v) => v.id);

  const [activeSiblingVersions, activeInvoiceJobs, activeEmailJobs] =
    statementIds.length === 0
      ? [[], [], []]
      : await Promise.all([
          prisma.patientStatementVersion.findMany({
            where: {
              statementId: { in: statementIds },
              artifactStatus: {
                in: [
                  StatementArtifactStatus.PENDING,
                  StatementArtifactStatus.GENERATING,
                  StatementArtifactStatus.UPLOADING,
                ],
              },
            },
            select: { statementId: true },
          }),
          prisma.invoiceJob.findMany({
            where: {
              statementId: { in: statementIds },
              status: {
                in: [
                  JobQueueStatus.PENDING,
                  JobQueueStatus.PROCESSING,
                  JobQueueStatus.RETRY,
                ],
              },
            },
            select: { statementId: true },
          }),
          prisma.emailDeliveryJob.findMany({
            where: {
              OR: [
                { statementVersionId: { in: versionIds } },
                { statementId: { in: statementIds } },
              ],
              AND: [
                {
                  OR: [
                    {
                      queueStatus: {
                        in: [
                          JobQueueStatus.PENDING,
                          JobQueueStatus.PROCESSING,
                          JobQueueStatus.RETRY,
                        ],
                      },
                    },
                    {
                      deliveryStatus: {
                        in: [
                          EmailDeliveryStatus.PENDING,
                          EmailDeliveryStatus.PROCESSING,
                        ],
                      },
                    },
                  ],
                },
              ],
            },
            select: { statementId: true, statementVersionId: true },
          }),
        ]);

  const busyStatementIds = new Set<string>([
    ...activeSiblingVersions.map((v) => v.statementId),
    ...activeInvoiceJobs.map((j) => j.statementId),
    ...activeEmailJobs.map((e) => e.statementId),
  ]);
  const busyVersionIds = new Set<string>(
    activeEmailJobs
      .map((e) => e.statementVersionId)
      .filter((id): id is string => Boolean(id)),
  );

  // Check if a newer READY version shares the exact same deterministic key (e.g. overwritten)
  const storageKeys = [
    ...new Set(
      expiredVersions
        .map((v) => v.storageKey)
        .filter((k): k is string => Boolean(k)),
    ),
  ];
  const newerSharedReadyVersions =
    storageKeys.length === 0
      ? []
      : await prisma.patientStatementVersion.findMany({
          where: {
            artifactStatus: StatementArtifactStatus.READY,
            storageKey: { in: storageKeys },
            id: { notIn: versionIds },
          },
          select: { id: true, storageKey: true },
        });
  const sharedActiveKeySet = new Set(
    newerSharedReadyVersions
      .map((v) => v.storageKey)
      .filter((k): k is string => Boolean(k)),
  );

  const summary: InvoiceRetentionPurgeSummary = {
    dryRun: options.dryRun,
    environment: options.environment,
    cutoffIso: cutoffDate.toISOString(),
    scannedExpiredCount: expiredVersions.length,
    eligibleCount: 0,
    purgedCount: 0,
    skippedActiveDependenciesCount: 0,
    dbOnlySupersededKeysCount: 0,
    orphansRequiringReviewCount: 0,
    failedCount: 0,
    purgedVersionIds: [],
    skippedVersionIds: [],
    orphanKeys: [],
  };

  for (const ver of expiredVersions) {
    const key = ver.storageKey!;
    const bucket = ver.storageBucket!;

    // Environment isolation guard: never delete production files from preprod run or vice versa
    if (key.startsWith('invoices/') && !key.startsWith(envPrefix)) {
      summary.skippedActiveDependenciesCount += 1;
      summary.skippedVersionIds.push(ver.id);
      continue;
    }

    if (busyStatementIds.has(ver.statementId) || busyVersionIds.has(ver.id)) {
      summary.skippedActiveDependenciesCount += 1;
      summary.skippedVersionIds.push(ver.id);
      continue;
    }

    summary.eligibleCount += 1;
    if (options.dryRun) {
      summary.purgedVersionIds.push(ver.id);
      continue;
    }

    const runPurgeOne = async () => {
      const physicalInUseByNewerReady = sharedActiveKeySet.has(key);
      if (physicalInUseByNewerReady) {
        summary.dbOnlySupersededKeysCount += 1;
      } else {
        if (typeof storage.deleteStatementObject === 'function') {
          await storage.deleteStatementObject(bucket, key);
        }
        const check = await storage.headStatementObject(bucket, key);
        if (check.exists) {
          throw new Error(
            `Storage API deletion verification failed for versionId=${ver.id}`,
          );
        }
      }

      await prisma.$transaction(async (tx) => {
        await tx.patientStatementVersion.update({
          where: { id: ver.id },
          data: { artifactStatus: StatementArtifactStatus.PURGED },
        });
        if (ver.statement.latestReadyVersionId === ver.id) {
          await tx.patientStatement.update({
            where: { id: ver.statementId },
            data: { latestReadyVersionId: null },
          });
        }
      });

      summary.purgedCount += 1;
      summary.purgedVersionIds.push(ver.id);
    };

    try {
      if (options.withArchiveLock) {
        await options.withArchiveLock(runPurgeOne);
      } else {
        await runPurgeOne();
      }
    } catch (error) {
      summary.failedCount += 1;
      const msg = error instanceof Error ? error.message : String(error);
      log.warn(
        `Retention purge failed versionId=${ver.id} statementId=${ver.statementId}: ${msg}`,
      );
    }
  }

  // Reconcile unmapped objects inside this environment prefix for manual review (never blind-delete)
  if (typeof storage.listStatementObjects === 'function') {
    try {
      const objects = await storage.listStatementObjects(
        targetBucket,
        envPrefix,
      );
      const pdfObjects = objects.filter((obj) =>
        obj.key.toLowerCase().endsWith('.pdf'),
      );
      if (pdfObjects.length > 0) {
        const mapped = await prisma.patientStatementVersion.findMany({
          where: {
            storageKey: { in: pdfObjects.map((o) => o.key) },
            artifactStatus: {
              in: [
                StatementArtifactStatus.READY,
                StatementArtifactStatus.UPLOADING,
                StatementArtifactStatus.GENERATING,
                StatementArtifactStatus.PENDING,
              ],
            },
          },
          select: { storageKey: true },
        });
        const mappedKeys = new Set(
          mapped.map((m) => m.storageKey).filter((k): k is string => Boolean(k)),
        );
        for (const obj of pdfObjects) {
          if (!mappedKeys.has(obj.key)) {
            summary.orphansRequiringReviewCount += 1;
            if (summary.orphanKeys.length < 50) {
              summary.orphanKeys.push(obj.key);
            }
          }
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      log.warn(`Orphan scan skipped for bucket=${targetBucket}: ${msg}`);
    }
  }

  if (typeof prisma.auditLog?.create === 'function') {
    await prisma.auditLog
      .create({
        data: {
          actorId: null,
          actorEmail: 'system-worker@bsf.local',
          action: options.dryRun
            ? 'FINANCE_INVOICE_RETENTION_DRY_RUN'
            : 'FINANCE_INVOICE_RETENTION_PURGED',
          resourceType: 'PATIENT_STATEMENT_VERSION',
          resourceId: null,
          metadataJson: {
            dryRun: summary.dryRun,
            environment: summary.environment,
            cutoffIso: summary.cutoffIso,
            scannedExpiredCount: summary.scannedExpiredCount,
            eligibleCount: summary.eligibleCount,
            purgedCount: summary.purgedCount,
            skippedActiveDependenciesCount:
              summary.skippedActiveDependenciesCount,
            orphansRequiringReviewCount: summary.orphansRequiringReviewCount,
            failedCount: summary.failedCount,
          },
        },
      })
      .catch(() => undefined);
  }

  return summary;
}
