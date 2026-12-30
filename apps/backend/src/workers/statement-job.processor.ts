import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  JobQueueStatus,
  StatementArtifactStatus,
} from '../generated/prisma/client.js';
import { buildInvoiceStatementPdfFilename } from '../infrastructure/storage/invoice-s3.util.js';
import { PlaywrightPdfRendererService } from '../modules/finance/playwright-pdf-renderer.service.js';
import { loadStatementBrandingData } from '../modules/finance/statement-queue.util.js';
import {
  computeNextRetryAt,
  DEFAULT_LOCK_TTL_MINUTES,
  sanitizeWorkerError,
  startWorkerLeaseHeartbeat,
} from './queue-backoff.util.js';
import { ReconciliationProcessor } from './reconciliation.processor.js';
import {
  DeferredStatementArtifactStorage,
  STATEMENT_ARTIFACT_STORAGE,
  type StatementArtifactStorage,
} from './statement-artifact-storage.interface.js';
import { deserializeStatementSnapshotJson } from './statement-snapshot-json.util.js';
import { loadWorkerEnv } from './worker-env.js';
import { WorkerPrismaService } from './worker-prisma.service.js';

export interface ClaimedInvoiceJob {
  id: string;
  jobType: string;
  batchId: string;
  statementId: string;
  statementVersionId: string;
  attemptCount: number;
  maxAttempts: number;
  workerId?: string | null;
}

export interface StatementJobOutcome {
  jobId: string;
  batchId: string;
  status: 'COMPLETED' | 'RETRY' | 'FAILED';
  recoveredFromUpload: boolean;
}

export interface WorkerLoopSummary {
  workerId: string;
  processedCount: number;
  completedCount: number;
  retriedCount: number;
  failedCount: number;
  touchedBatchIds: string[];
}

/**
 * Sequential CONCURRENCY=1 processor claiming PostgreSQL InvoiceJobs via FOR UPDATE SKIP LOCKED,
 * rendering SF-REP-04 PDFs off-VPS, recovering crashed UPLOADING states via HeadObject, and
 * updating DB with zero PII written to console logs.
 */
@Injectable()
export class StatementJobProcessor {
  private readonly logger = new Logger(StatementJobProcessor.name);
  private readonly storage: StatementArtifactStorage;

  constructor(
    @Inject(WorkerPrismaService)
    private readonly prisma: WorkerPrismaService,
    @Inject(PlaywrightPdfRendererService)
    private readonly pdfRenderer: PlaywrightPdfRendererService,
    @Inject(ReconciliationProcessor)
    private readonly reconciliation: ReconciliationProcessor,
    @Optional()
    @Inject(STATEMENT_ARTIFACT_STORAGE)
    storage?: StatementArtifactStorage,
  ) {
    this.storage = storage ?? new DeferredStatementArtifactStorage();
  }

  async claimNextInvoiceJob(
    workerId: string,
    lockTtlMinutes = DEFAULT_LOCK_TTL_MINUTES,
  ): Promise<ClaimedInvoiceJob | null> {
    const rows = await this.prisma.$transaction((tx) =>
      tx.$queryRaw<ClaimedInvoiceJob[]>`
        WITH next_job AS (
          SELECT id
          FROM invoice_jobs
          WHERE (
            status IN ('PENDING', 'RETRY') AND next_run_at <= NOW()
          ) OR (
            status = 'PROCESSING' AND lock_expires_at IS NOT NULL AND lock_expires_at < NOW()
          )
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE invoice_jobs j
        SET
          status = 'PROCESSING',
          attempt_count = j.attempt_count + 1,
          locked_at = NOW(),
          lock_expires_at = NOW() + (${lockTtlMinutes}::int * INTERVAL '1 minute'),
          worker_id = ${workerId},
          updated_at = NOW()
        FROM next_job
        WHERE j.id = next_job.id
        RETURNING
          j.id,
          j.job_type AS "jobType",
          j.batch_id AS "batchId",
          j.statement_id AS "statementId",
          j.statement_version_id AS "statementVersionId",
          j.attempt_count AS "attemptCount",
          j.max_attempts AS "maxAttempts",
          j.worker_id AS "workerId"
      `,
    );

    return rows[0] ?? null;
  }

  async renewJobLease(
    jobId: string,
    workerId: string,
    lockTtlMinutes = DEFAULT_LOCK_TTL_MINUTES,
  ): Promise<boolean> {
    if (typeof this.prisma.invoiceJob?.updateMany !== 'function') {
      return true;
    }
    const nextExpires = new Date(Date.now() + lockTtlMinutes * 60_000);
    const res = await this.prisma.invoiceJob.updateMany({
      where: {
        id: jobId,
        status: JobQueueStatus.PROCESSING,
        workerId,
      },
      data: {
        lockExpiresAt: nextExpires,
      },
    });
    return res.count > 0;
  }

  async processClaimedJob(
    job: ClaimedInvoiceJob,
    lockTtlMinutes = DEFAULT_LOCK_TTL_MINUTES,
  ): Promise<StatementJobOutcome> {
    const startedMs = Date.now();
    let cleanupPdf: (() => Promise<void>) | null = null;
    const heartbeat = job.workerId
      ? startWorkerLeaseHeartbeat(
        () => this.renewJobLease(job.id, job.workerId!, lockTtlMinutes),
        { lockTtlMinutes },
      )
      : null;

    try {
      const version =
        await this.prisma.patientStatementVersion.findUniqueOrThrow({
          where: { id: job.statementVersionId },
          include: {
            statement: {
              include: {
                episode: {
                  select: {
                    id: true,
                    episodeSequence: true,
                  },
                },
                patient: {
                  select: {
                    patientName: true,
                    patientId: true,
                    patientPhotoKey: true,
                    patientPhotoUrl: true,
                  },
                },
              },
            },
          },
        });

      const env = loadWorkerEnv();
      const targetBucket =
        version.storageBucket ??
        env.invoiceBucket ??
        this.storage.defaultInvoiceBucket;
      const episodeSequence =
        version.statement.episode?.episodeSequence ?? null;
      const targetKey =
        version.storageKey ??
        this.storage.buildStatementObjectKey({
          environment: env.nodeEnv === 'production' ? 'production' : 'preprod',
          billingYearMonth: version.statement.billingYearMonth,
          periodStart: version.statement.periodStart,
          periodEnd: version.statement.periodEnd,
          periodType: version.statement.periodType,
          statementId: version.statementId,
          patientName: version.statement.patient.patientName,
          patientId: version.statement.patient.patientId,
          episodeSequence,
          versionNumber: version.versionNumber,
          isFinalSettlement: version.statement.isFinalSettlement,
        });

      // Partial failure recovery: if previous attempt already uploaded the exact PDF cleanly,
      // skip expensive Chromium render and simply finalize PostgreSQL metadata.
      if (
        (version.artifactStatus === StatementArtifactStatus.UPLOADING ||
          version.artifactStatus === StatementArtifactStatus.FAILED) &&
        version.storageBucket &&
        version.storageKey &&
        version.sha256Checksum &&
        version.fileSizeBytes
      ) {
        const head = await this.storage.headStatementObject(
          version.storageBucket,
          version.storageKey,
        );
        const sizeMatches =
          head.sizeBytes === undefined ||
          head.sizeBytes === version.fileSizeBytes;
        const hashMatches =
          !head.sha256Checksum ||
          head.sha256Checksum === version.sha256Checksum;

        if (head.exists && sizeMatches && hashMatches) {
          await this.finalizeReadyJob(job, {
            statementId: version.statementId,
            statementVersionId: version.id,
            episodeId: version.statement.episodeId ?? null,
            periodType: version.statement.periodType,
            isFinalSettlement: version.statement.isFinalSettlement,
            billingYearMonth: version.statement.billingYearMonth,
            patientName: version.statement.patient.patientName,
            periodStart: version.statement.periodStart,
            periodEnd: version.statement.periodEnd,
            storageBucket: version.storageBucket,
            storageKey: version.storageKey,
            originalFilename:
              version.originalFilename ??
              `${version.statement.statementNumber}-v${String(version.versionNumber)}.pdf`,
            sha256Checksum: version.sha256Checksum,
            fileSizeBytes: version.fileSizeBytes,
          });

          this.logger.log(
            `Recovered S3 artifact without re-render jobId=${job.id} status=COMPLETED durationMs=${String(Date.now() - startedMs)}`,
          );

          return {
            jobId: job.id,
            batchId: job.batchId,
            status: 'COMPLETED',
            recoveredFromUpload: true,
          };
        }
      }

      await this.prisma.patientStatementVersion.update({
        where: { id: version.id },
        data: { artifactStatus: StatementArtifactStatus.GENERATING },
      });

      const snapshot = deserializeStatementSnapshotJson(
        version.snapshotPayloadJson,
      );

      let patientPhotoDataUri: string | null = null;
      let branding: {
        faviconLogoDataUri: string | null;
        authorityName: string | null;
        authorityDesignation: string | null;
        authoritySignatureDataUri: string | null;
        documentWatermarkDataUri: string | null;
        documentWatermarkOpacity: number;
      } = {
        faviconLogoDataUri: null,
        authorityName: null,
        authorityDesignation: null,
        authoritySignatureDataUri: null,
        documentWatermarkDataUri: null,
        documentWatermarkOpacity: 8,
      };
      if (this.storage.fetchPatientPhotoDataUri) {
        const fetchPhoto = this.storage.fetchPatientPhotoDataUri.bind(
          this.storage,
        );
        [patientPhotoDataUri, branding] = await Promise.all([
          fetchPhoto(
            version.statement.patient.patientPhotoKey,
            version.statement.patient.patientPhotoUrl,
          ).catch(() => null),
          loadStatementBrandingData(this.prisma, fetchPhoto),
        ]);
      }

      const artifact = await this.pdfRenderer.renderStatementPdfToTempFile({
        snapshot,
        patientPhotoDataUri,
        faviconLogoDataUri: branding.faviconLogoDataUri,
        authorityName: branding.authorityName,
        authorityDesignation: branding.authorityDesignation,
        authoritySignatureDataUri: branding.authoritySignatureDataUri,
        documentWatermarkDataUri: branding.documentWatermarkDataUri,
        documentWatermarkOpacity: branding.documentWatermarkOpacity,
      });
      cleanupPdf = artifact.cleanup;

      const filename =
        version.statement.patient.patientName &&
          version.statement.patient.patientId
          ? buildInvoiceStatementPdfFilename({
            patientName: version.statement.patient.patientName,
            patientId: version.statement.patient.patientId,
            episodeSequence,
            billingYearMonth: version.statement.billingYearMonth,
            periodEnd: version.statement.periodEnd,
            periodType: version.statement.periodType,
            isFinalSettlement: version.statement.isFinalSettlement,
            versionNumber: version.versionNumber,
          })
          : `${version.statement.statementNumber}-v${String(version.versionNumber)}.pdf`;

      await this.prisma.patientStatementVersion.update({
        where: { id: version.id },
        data: {
          artifactStatus: StatementArtifactStatus.UPLOADING,
          storageBucket: targetBucket,
          storageKey: targetKey,
          originalFilename: filename,
          mimeType: 'application/pdf',
          fileSizeBytes: artifact.fileSizeBytes,
          sha256Checksum: artifact.sha256Checksum,
        },
      });

      await this.storage.uploadStatementPdfFile({
        bucket: targetBucket,
        key: targetKey,
        filePath: artifact.pdfPath,
        sha256Checksum: artifact.sha256Checksum,
        contentType: 'application/pdf',
      });

      await this.finalizeReadyJob(job, {
        statementId: version.statementId,
        statementVersionId: version.id,
        episodeId: version.statement.episodeId ?? null,
        periodType: version.statement.periodType,
        isFinalSettlement: version.statement.isFinalSettlement,
        billingYearMonth: version.statement.billingYearMonth,
        patientName: version.statement.patient.patientName,
        periodStart: version.statement.periodStart,
        periodEnd: version.statement.periodEnd,
        storageBucket: targetBucket,
        storageKey: targetKey,
        originalFilename: filename,
        sha256Checksum: artifact.sha256Checksum,
        fileSizeBytes: artifact.fileSizeBytes,
      });

      this.logger.log(
        `Processed jobId=${job.id} batchId=${job.batchId} status=COMPLETED bytes=${String(artifact.fileSizeBytes)} durationMs=${String(Date.now() - startedMs)}`,
      );

      return {
        jobId: job.id,
        batchId: job.batchId,
        status: 'COMPLETED',
        recoveredFromUpload: false,
      };
    } catch (error) {
      if (heartbeat?.isOwnershipLost()) {
        throw new Error(
          'Invoice job lease ownership lost before finalization; aborting state update.',
        );
      }

      const sanitizedError = sanitizeWorkerError(error);
      const isExhausted = job.attemptCount >= job.maxAttempts;
      const nextStatus = isExhausted
        ? JobQueueStatus.FAILED
        : JobQueueStatus.RETRY;

      if (
        job.workerId &&
        typeof this.prisma.invoiceJob?.updateMany === 'function'
      ) {
        const updated = await this.prisma.invoiceJob.updateMany({
          where: {
            id: job.id,
            status: JobQueueStatus.PROCESSING,
            workerId: job.workerId,
          },
          data: {
            status: nextStatus,
            nextRunAt: isExhausted
              ? new Date()
              : computeNextRetryAt(job.attemptCount),
            lockedAt: null,
            lockExpiresAt: null,
            lastError: sanitizedError,
          },
        });
        if (updated.count === 0) {
          this.logger.warn(
            `Skipped failure update for jobId=${job.id} because worker ownership was lost.`,
          );
          return {
            jobId: job.id,
            batchId: job.batchId,
            status: nextStatus,
            recoveredFromUpload: false,
          };
        }
        await this.prisma.patientStatementVersion.update({
          where: { id: job.statementVersionId },
          data: { artifactStatus: StatementArtifactStatus.FAILED },
        });
      } else {
        await this.prisma.$transaction([
          this.prisma.invoiceJob.update({
            where: { id: job.id },
            data: {
              status: nextStatus,
              nextRunAt: isExhausted
                ? new Date()
                : computeNextRetryAt(job.attemptCount),
              lockedAt: null,
              lockExpiresAt: null,
              lastError: sanitizedError,
            },
          }),
          this.prisma.patientStatementVersion.update({
            where: { id: job.statementVersionId },
            data: { artifactStatus: StatementArtifactStatus.FAILED },
          }),
        ]);
      }

      this.logger.warn(
        `Statement job failed jobId=${job.id} batchId=${job.batchId} nextStatus=${nextStatus} attempt=${String(job.attemptCount)}/${String(job.maxAttempts)} durationMs=${String(Date.now() - startedMs)}`,
      );

      return {
        jobId: job.id,
        batchId: job.batchId,
        status: nextStatus,
        recoveredFromUpload: false,
      };
    } finally {
      heartbeat?.stop();
      if (cleanupPdf) {
        await cleanupPdf();
      }
    }
  }

  async runBatchLoop(options: {
    workerId: string;
    maxJobs?: number;
    lockTtlMinutes?: number;
    abortSignal?: AbortSignal;
  }): Promise<WorkerLoopSummary> {
    const maxJobs = options.maxJobs ?? 500;
    const lockTtlMinutes = options.lockTtlMinutes ?? DEFAULT_LOCK_TTL_MINUTES;

    await this.reconciliation.recoverExpiredLocks();

    let processedCount = 0;
    let completedCount = 0;
    let retriedCount = 0;
    let failedCount = 0;
    const touchedBatches = new Set<string>();

    while (processedCount < maxJobs) {
      if (options.abortSignal?.aborted) {
        break;
      }
      const claimed = await this.claimNextInvoiceJob(
        options.workerId,
        lockTtlMinutes,
      );
      if (!claimed) {
        break;
      }
      touchedBatches.add(claimed.batchId);
      const outcome = await this.processClaimedJob(claimed, lockTtlMinutes);
      processedCount += 1;
      if (outcome.status === 'COMPLETED') completedCount += 1;
      else if (outcome.status === 'RETRY') retriedCount += 1;
      else failedCount += 1;
    }

    for (const batchId of touchedBatches) {
      await this.reconciliation.reconcileInvoiceBatch(batchId);
    }

    return {
      workerId: options.workerId,
      processedCount,
      completedCount,
      retriedCount,
      failedCount,
      touchedBatchIds: [...touchedBatches],
    };
  }

  private async finalizeReadyJob(
    job: ClaimedInvoiceJob,
    meta: {
      statementId: string;
      statementVersionId: string;
      episodeId?: string | null;
      periodType?: string;
      isFinalSettlement: boolean;
      billingYearMonth?: string | null;
      patientName: string;
      periodStart: Date;
      periodEnd: Date;
      storageBucket: string;
      storageKey: string;
      originalFilename: string;
      sha256Checksum: string;
      fileSizeBytes: number;
    },
  ): Promise<void> {
    const now = new Date();
    const supersededToDelete: Array<{ bucket: string; key: string }> = [];

    await this.prisma.$transaction(async (tx) => {
      await tx.patientStatementVersion.update({
        where: { id: meta.statementVersionId },
        data: {
          artifactStatus: StatementArtifactStatus.READY,
          storageBucket: meta.storageBucket,
          storageKey: meta.storageKey,
          originalFilename: meta.originalFilename,
          mimeType: 'application/pdf',
          fileSizeBytes: meta.fileSizeBytes,
          sha256Checksum: meta.sha256Checksum,
          generatedAt: now,
        },
      });

      await tx.patientStatement.update({
        where: { id: meta.statementId },
        data: { latestReadyVersionId: meta.statementVersionId },
      });

      // Prune prior READY PDFs strictly matching statement kind + episode + period
      // so CUSTOM/OVERALL statements never purge MONTHLY statements (or sibling episodes).
      if (typeof tx.patientStatementVersion.findMany === 'function') {
        const episodeScope =
          meta.episodeId !== undefined ? { episodeId: meta.episodeId } : {};
        const periodTypeScope = meta.periodType
          ? { periodType: meta.periodType as never }
          : {};
        const isMonthlyKind =
          Boolean(meta.billingYearMonth) &&
          (!meta.periodType || meta.periodType === 'MONTHLY') &&
          !meta.isFinalSettlement;
        const priorReady = await tx.patientStatementVersion.findMany({
          where: {
            id: { not: meta.statementVersionId },
            artifactStatus: StatementArtifactStatus.READY,
            OR: [
              { statementId: meta.statementId },
              ...(isMonthlyKind
                ? [
                  {
                    statement: {
                      patientName: meta.patientName,
                      billingYearMonth: meta.billingYearMonth,
                      isFinalSettlement: false,
                      ...periodTypeScope,
                      ...episodeScope,
                    },
                  },
                ]
                : [
                  {
                    statement: {
                      patientName: meta.patientName,
                      isFinalSettlement: meta.isFinalSettlement,
                      ...periodTypeScope,
                      periodStart: meta.periodStart,
                      periodEnd: meta.periodEnd,
                      ...episodeScope,
                    },
                  },
                ]),
            ],
          },
          select: {
            id: true,
            statementId: true,
            storageBucket: true,
            storageKey: true,
          },
        });

        if (priorReady.length > 0) {
          const activeEmailVersionIds = new Set<string>();
          if (typeof tx.emailDeliveryJob?.findMany === 'function') {
            const activeEmails = await tx.emailDeliveryJob.findMany({
              where: {
                statementVersionId: { in: priorReady.map((v) => v.id) },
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
                      in: ['PENDING', 'PROCESSING'],
                    },
                  },
                ],
              },
              select: { statementVersionId: true },
            });
            for (const item of activeEmails) {
              if (item.statementVersionId) {
                activeEmailVersionIds.add(item.statementVersionId);
              }
            }
          }

          const prunable = priorReady.filter(
            (v) => !activeEmailVersionIds.has(v.id),
          );
          if (prunable.length > 0) {
            await tx.patientStatementVersion.updateMany({
              where: { id: { in: prunable.map((v) => v.id) } },
              data: { artifactStatus: StatementArtifactStatus.PURGED },
            });
            for (const oldVer of prunable) {
              if (
                oldVer.storageBucket &&
                oldVer.storageKey &&
                oldVer.storageKey !== meta.storageKey
              ) {
                supersededToDelete.push({
                  bucket: oldVer.storageBucket,
                  key: oldVer.storageKey,
                });
              }
            }
          }
        }
      }

      if (meta.isFinalSettlement) {
        const cutoffWhere = {
          patientName: meta.patientName,
          OR: [
            { lastSettledCutoffAt: null },
            { lastSettledCutoffAt: { lt: meta.periodEnd } },
          ],
        };
        if (typeof tx.patientAdmission?.updateMany === 'function') {
          await tx.patientAdmission.updateMany({
            where: cutoffWhere,
            data: { lastSettledCutoffAt: meta.periodEnd },
          });
        }
        if (typeof tx.patientFinanceProfile?.updateMany === 'function') {
          await tx.patientFinanceProfile.updateMany({
            where: cutoffWhere,
            data: { lastSettledCutoffAt: meta.periodEnd },
          });
        }
      }

      if (
        job.workerId &&
        typeof tx.invoiceJob?.updateMany === 'function'
      ) {
        const fenced = await tx.invoiceJob.updateMany({
          where: {
            id: job.id,
            status: JobQueueStatus.PROCESSING,
            workerId: job.workerId,
          },
          data: {
            status: JobQueueStatus.COMPLETED,
            lockedAt: null,
            lockExpiresAt: null,
            lastError: null,
            completedAt: now,
          },
        });
        if (fenced.count === 0) {
          throw new Error(
            'Invoice job ownership lost during finalization; rolling back completion write.',
          );
        }
      } else {
        await tx.invoiceJob.update({
          where: { id: job.id },
          data: {
            status: JobQueueStatus.COMPLETED,
            lockedAt: null,
            lockExpiresAt: null,
            lastError: null,
            completedAt: now,
          },
        });
      }
    });

    // Only delete obsolete physical objects AFTER DB transaction commits & new HeadObject passed.
    const deleteObsolete =
      typeof this.storage.deleteAndVerifyStatementObject === 'function'
        ? (bucket: string, key: string) =>
          this.storage.deleteAndVerifyStatementObject!(bucket, key)
        : typeof this.storage.deleteStatementObject === 'function'
          ? (bucket: string, key: string) =>
            this.storage.deleteStatementObject!(bucket, key)
          : null;
    if (supersededToDelete.length > 0 && deleteObsolete) {
      const pendingPdfDeletes: Array<{
        bucket: string;
        key: string;
        error: string;
      }> = [];
      for (const obsolete of supersededToDelete) {
        let deleted = false;
        let lastErrMsg = '';
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            await deleteObsolete(obsolete.bucket, obsolete.key);
            deleted = true;
            this.logger.log(
              `Pruned superseded invoice PDF key=${obsolete.key} after new version READY`,
            );
            break;
          } catch (err) {
            lastErrMsg = err instanceof Error ? err.message : String(err);
            if (attempt < 3) {
              await new Promise<void>((resolve) =>
                setTimeout(resolve, 200 * attempt),
              );
            }
          }
        }
        if (!deleted) {
          this.logger.warn(
            `Failed to prune superseded invoice object key=${obsolete.key} after 3 attempts: ${lastErrMsg}`,
          );
          pendingPdfDeletes.push({
            bucket: obsolete.bucket,
            key: obsolete.key,
            error: lastErrMsg.slice(0, 240),
          });
        }
      }
      if (
        pendingPdfDeletes.length > 0 &&
        typeof this.prisma.auditLog?.create === 'function'
      ) {
        await this.prisma.auditLog
          .create({
            data: {
              actorId: null,
              actorEmail: 'system-worker@bsf.local',
              action: 'FINANCE_STATEMENT_PDF_CLEANUP_PENDING',
              resourceType: 'PATIENT_STATEMENT',
              resourceId: meta.statementId,
              metadataJson: {
                statementVersionId: meta.statementVersionId,
                pendingPdfDeletes,
              },
            },
          })
          .catch(() => undefined);
      }
    }
  }
}
