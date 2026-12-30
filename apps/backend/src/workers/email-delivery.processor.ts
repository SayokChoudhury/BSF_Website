import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import {
  EmailDeliveryStatus,
  JobQueueStatus,
  Prisma,
  StatementArtifactStatus,
} from '../generated/prisma/client.js';
import type {
  MailMessage,
  MailSendResult,
  MailTransportProvider,
} from '../infrastructure/mailer/mail-transport.interface.js';
import {
  buildGuardianStatementEmailContent,
  MAX_STATEMENT_EMAIL_ATTACHMENT_BYTES,
} from '../infrastructure/mailer/mailer.service.js';
import { formatIstDateDdMmYyyy } from '../modules/finance/statement-period.util.js';
import {
  computeNextRetryAt,
  DEFAULT_LOCK_TTL_MINUTES,
  sanitizeWorkerError,
  startWorkerLeaseHeartbeat,
} from './queue-backoff.util.js';
import { ReconciliationProcessor } from './reconciliation.processor.js';
import {
  STATEMENT_ARTIFACT_STORAGE,
  type StatementArtifactStorage,
} from './statement-artifact-storage.interface.js';
import { loadWorkerEnv, type WorkerEnvConfig } from './worker-env.js';
import { WorkerPrismaService } from './worker-prisma.service.js';

export const WORKER_MAIL_TRANSPORT = Symbol('WORKER_MAIL_TRANSPORT');

export interface ClaimedEmailDeliveryJob {
  id: string;
  campaignId: string;
  statementId: string;
  statementVersionId: string;
  patientName: string;
  recipientNameSnapshot: string;
  recipientEmailSnapshot: string;
  idempotencyKey: string;
  attemptCount: number;
  maxAttempts: number;
  workerId?: string | null;
}

export interface EmailDeliveryOutcome {
  jobId: string;
  campaignId: string;
  status: 'ACCEPTED' | 'CANCELLED' | 'DEFERRED_QUOTA' | 'RETRY' | 'FAILED';
  providerMessageId?: string;
}

export interface EmailWorkerLoopSummary {
  workerId: string;
  processedCount: number;
  acceptedCount: number;
  cancelledCount: number;
  deferredQuotaCount: number;
  retriedCount: number;
  failedCount: number;
  touchedCampaignIds: string[];
}

export function computeStartOfUtcDay(now = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );
}

export function computeNextUtcMidnightPlusDelay(
  now = new Date(),
  delayMinutes = 5,
): Date {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
      0,
      delayMinutes,
      0,
      0,
    ),
  );
}

function createWorkerMailTransport(
  env: WorkerEnvConfig,
): MailTransportProvider {
  const provider =
    env.mailProvider ?? (env.resendApiKey ? 'resend' : 'smtp');
  if (provider === 'resend') {
    const apiKey = env.resendApiKey?.trim();
    if (!apiKey) {
      throw new Error(
        '[Worker Mail Config Blocked] BSF_RESEND_API_KEY (or RESEND_API_KEY) is required when provider is resend.',
      );
    }
    const client = new Resend(apiKey);
    return {
      providerName: 'resend',
      async send(message: MailMessage): Promise<MailSendResult> {
        const attachments =
          message.attachments && message.attachments.length > 0
            ? message.attachments.map((att) => ({
                filename: att.filename,
                content: att.content,
                contentType: att.contentType,
              }))
            : undefined;
        const payload = {
          from: message.from,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
          ...(message.replyTo ? { replyTo: message.replyTo } : {}),
          ...(attachments ? { attachments } : {}),
          ...(message.tags && message.tags.length > 0
            ? { tags: message.tags }
            : {}),
        };
        const { data, error } = message.idempotencyKey
          ? await client.emails.send(payload, {
              idempotencyKey: message.idempotencyKey,
            })
          : await client.emails.send(payload);
        if (error) {
          throw new Error(`Resend API error: ${error.message}`);
        }
        if (!data?.id) {
          throw new Error('Resend API did not return a message ID.');
        }
        return { provider: 'resend', messageId: data.id };
      },
    };
  }

  const smtpHost = env.smtpHost?.trim() || 'localhost';
  const smtpPort = env.smtpPort ?? 1025;
  const smtpUser = env.smtpUser?.trim() || '';
  const smtpPass = env.smtpPass?.trim() || '';
  const hasCreds = smtpUser.length > 0 && smtpPass.length > 0;
  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    requireTLS: smtpPort === 587,
    ...(hasCreds ? { auth: { user: smtpUser, pass: smtpPass } } : {}),
  });

  return {
    providerName: 'smtp',
    async send(message: MailMessage): Promise<MailSendResult> {
      const attachments =
        message.attachments && message.attachments.length > 0
          ? message.attachments.map((att) => ({
              filename: att.filename,
              content: att.content,
              contentType: att.contentType,
            }))
          : undefined;
      const info: unknown = await transporter.sendMail({
        from: message.from,
        to: message.to,
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(attachments ? { attachments } : {}),
      });
      const messageId =
        typeof info === 'object' &&
        info !== null &&
        'messageId' in info &&
        typeof (info as { messageId?: unknown }).messageId === 'string'
          ? (info as { messageId: string }).messageId
          : undefined;
      return { provider: 'smtp', messageId };
    },
  };
}

export async function runEmailWorkerStep(deps: {
  reconciliation: Pick<
    ReconciliationProcessor,
    'recoverExpiredLocks' | 'reconcileAllActiveBatches'
  >;
  campaignProcessor: {
    ensureCampaignsForReadyMonthlyBatches: (options: {
      billingYearMonth?: string;
    }) => Promise<unknown[]>;
  };
  emailProcessor: Pick<EmailDeliveryProcessor, 'runEmailLoop'>;
  skipCampaignEnsure: boolean;
  billingYearMonth?: string;
  campaignId?: string;
  deliveryJobId?: string;
  workerId: string;
  maxJobs: number;
  lockTtlMinutes: number;
  abortSignal?: AbortSignal;
}) {
  const locks = await deps.reconciliation.recoverExpiredLocks();
  const ensuredCampaigns = deps.skipCampaignEnsure
    ? []
    : await deps.campaignProcessor.ensureCampaignsForReadyMonthlyBatches({
        billingYearMonth: deps.billingYearMonth,
      });
  const emailWorker = await deps.emailProcessor.runEmailLoop({
    workerId: deps.workerId,
    maxJobs: deps.maxJobs,
    lockTtlMinutes: deps.lockTtlMinutes,
    abortSignal: deps.abortSignal,
    ...(deps.campaignId ? { campaignId: deps.campaignId } : {}),
    ...(deps.deliveryJobId ? { deliveryJobId: deps.deliveryJobId } : {}),
  });
  const reconciled = await deps.reconciliation.reconcileAllActiveBatches();
  return { locks, ensuredCampaigns, emailWorker, reconciled };
}

@Injectable()
export class EmailDeliveryProcessor {
  private readonly logger = new Logger(EmailDeliveryProcessor.name);
  private lazyTransport: MailTransportProvider | null = null;

  constructor(
    @Inject(WorkerPrismaService)
    private readonly prisma: WorkerPrismaService,
    @Inject(ReconciliationProcessor)
    private readonly reconciliation: ReconciliationProcessor,
    @Inject(STATEMENT_ARTIFACT_STORAGE)
    private readonly storage: StatementArtifactStorage,
    @Optional()
    @Inject(WORKER_MAIL_TRANSPORT)
    private readonly injectedTransport?: MailTransportProvider,
  ) {}

  async claimNextEmailDeliveryJob(
    workerId: string,
    lockTtlMinutes = DEFAULT_LOCK_TTL_MINUTES,
    scope?: { campaignId?: string; deliveryJobId?: string },
  ): Promise<ClaimedEmailDeliveryJob | null> {
    const campaignFilter = scope?.campaignId
      ? Prisma.sql`AND campaign_id = ${scope.campaignId}::uuid`
      : Prisma.empty;
    const jobFilter = scope?.deliveryJobId
      ? Prisma.sql`AND id = ${scope.deliveryJobId}::uuid`
      : Prisma.empty;

    const rows = await this.prisma.$transaction((tx) =>
      tx.$queryRaw<ClaimedEmailDeliveryJob[]>`
        WITH next_job AS (
          SELECT id
          FROM email_delivery_jobs
          WHERE (
            (
              queue_status IN ('PENDING', 'RETRY')
              AND delivery_status = 'PENDING'
              AND next_run_at <= NOW()
            ) OR (
              queue_status = 'PROCESSING'
              AND lock_expires_at IS NOT NULL
              AND lock_expires_at < NOW()
            )
          )
          ${campaignFilter}
          ${jobFilter}
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE email_delivery_jobs j
        SET
          queue_status = 'PROCESSING',
          delivery_status = 'PROCESSING',
          attempt_count = j.attempt_count + 1,
          locked_at = NOW(),
          lock_expires_at = NOW() + (${lockTtlMinutes}::int * INTERVAL '1 minute'),
          worker_id = ${workerId},
          updated_at = NOW()
        FROM next_job
        WHERE j.id = next_job.id
        RETURNING
          j.id,
          j.campaign_id AS "campaignId",
          j.statement_id AS "statementId",
          j.statement_version_id AS "statementVersionId",
          j.patient_name AS "patientName",
          j.recipient_name_snapshot AS "recipientNameSnapshot",
          j.recipient_email_snapshot AS "recipientEmailSnapshot",
          j.idempotency_key AS "idempotencyKey",
          j.attempt_count AS "attemptCount",
          j.max_attempts AS "maxAttempts",
          j.worker_id AS "workerId"
      `,
    );

    return rows[0] ?? null;
  }

  async renewEmailJobLease(
    jobId: string,
    workerId: string,
    lockTtlMinutes = DEFAULT_LOCK_TTL_MINUTES,
  ): Promise<boolean> {
    if (typeof this.prisma.emailDeliveryJob?.updateMany !== 'function') {
      return true;
    }
    const nextExpires = new Date(Date.now() + lockTtlMinutes * 60_000);
    const res = await this.prisma.emailDeliveryJob.updateMany({
      where: {
        id: jobId,
        queueStatus: JobQueueStatus.PROCESSING,
        workerId,
      },
      data: {
        lockExpiresAt: nextExpires,
      },
    });
    return res.count > 0;
  }

  async processClaimedEmailJob(
    job: ClaimedEmailDeliveryJob,
    now = new Date(),
    lockTtlMinutes = DEFAULT_LOCK_TTL_MINUTES,
  ): Promise<EmailDeliveryOutcome> {
    const startedMs = Date.now();
    const heartbeat = job.workerId
      ? startWorkerLeaseHeartbeat(
          () => this.renewEmailJobLease(job.id, job.workerId!, lockTtlMinutes),
          { lockTtlMinutes },
        )
      : null;
    try {
      const record = await this.prisma.emailDeliveryJob.findUniqueOrThrow({
        where: { id: job.id },
        include: {
          patient: {
            select: {
              patientName: true,
              guardianName: true,
              guardianEmail: true,
              guardianEmailVerified: true,
              statementEmailExcluded: true,
            },
          },
          statement: {
            select: {
              statementNumber: true,
              patientName: true,
              episodeId: true,
              periodType: true,
              billingYearMonth: true,
              isFinalSettlement: true,
              periodStart: true,
              periodEnd: true,
              latestReadyVersionId: true,
            },
          },
          statementVersion: {
            select: {
              artifactStatus: true,
              storageBucket: true,
              storageKey: true,
              originalFilename: true,
              sha256Checksum: true,
            },
          },
        },
      });

      const currentGuardianEmail =
        record.patient.guardianEmail?.trim().toLowerCase() ?? '';
      const emailStillMatches =
        currentGuardianEmail === job.recipientEmailSnapshot.trim().toLowerCase();

      if (
        record.patient.statementEmailExcluded ||
        !record.patient.guardianEmailVerified ||
        !emailStillMatches ||
        record.statementVersion.artifactStatus !== 'READY' ||
        !record.statementVersion.storageBucket ||
        !record.statementVersion.storageKey
      ) {
        await this.prisma.emailDeliveryJob.update({
          where: { id: job.id },
          data: {
            queueStatus: JobQueueStatus.COMPLETED,
            deliveryStatus: EmailDeliveryStatus.CANCELLED,
            lockedAt: null,
            lockExpiresAt: null,
            failureReason:
              'Cancelled prior to send: guardian eligibility or statement artifact readiness changed.',
          },
        });
        this.logger.log(
          `Cancelled email jobId=${job.id} campaignId=${job.campaignId} status=CANCELLED`,
        );
        if (record.statementVersion.artifactStatus === StatementArtifactStatus.READY) {
          await this.pruneSupersededVersionIfIdle({
            statementId: job.statementId,
            statementVersionId: job.statementVersionId,
            latestReadyVersionId: record.statement.latestReadyVersionId ?? null,
            storageBucket: record.statementVersion.storageBucket,
            storageKey: record.statementVersion.storageKey,
            patientName: record.statement.patientName,
            episodeId: record.statement.episodeId ?? null,
            periodType: record.statement.periodType ?? null,
            billingYearMonth: record.statement.billingYearMonth ?? null,
            isFinalSettlement: record.statement.isFinalSettlement,
            periodStart: record.statement.periodStart,
            periodEnd: record.statement.periodEnd,
          });
        }
        return {
          jobId: job.id,
          campaignId: job.campaignId,
          status: 'CANCELLED',
        };
      }

      const env = loadWorkerEnv();
      const transport = this.getTransport(env);

      // Respect daily Resend free-tier send ceiling (default 90/day) before touching S3 or Resend.
      if (transport.providerName === 'resend') {
        const sentToday = await this.prisma.emailDeliveryJob.count({
          where: {
            provider: 'resend',
            acceptedAt: { gte: computeStartOfUtcDay(now) },
          },
        });
        if (sentToday >= env.resendDailySendLimit) {
          const deferUntil = computeNextUtcMidnightPlusDelay(now, 5);
          await this.prisma.$transaction([
            this.prisma.emailDeliveryJob.update({
              where: { id: job.id },
              data: {
                queueStatus: JobQueueStatus.RETRY,
                deliveryStatus: EmailDeliveryStatus.PENDING,
                attemptCount: Math.max(0, job.attemptCount - 1),
                nextRunAt: deferUntil,
                lockedAt: null,
                lockExpiresAt: null,
                failureReason:
                  'Deferred cleanly until next UTC day due to Resend daily send limit.',
              },
            }),
            this.prisma.emailDeliveryJob.updateMany({
              where: {
                queueStatus: {
                  in: [JobQueueStatus.PENDING, JobQueueStatus.RETRY],
                },
                deliveryStatus: EmailDeliveryStatus.PENDING,
                nextRunAt: { lte: now },
              },
              data: {
                queueStatus: JobQueueStatus.RETRY,
                nextRunAt: deferUntil,
                failureReason:
                  'Deferred cleanly until next UTC day due to Resend daily send limit.',
              },
            }),
          ]);
          this.logger.warn(
            `Daily Resend quota limit reached sentToday=${String(sentToday)} limit=${String(env.resendDailySendLimit)} jobId=${job.id} deferredTo=${deferUntil.toISOString()}`,
          );
          return {
            jobId: job.id,
            campaignId: job.campaignId,
            status: 'DEFERRED_QUOTA',
          };
        }
      }

      if (!this.storage.downloadStatementPdfBuffer) {
        throw new Error(
          '[Worker Email Blocked] Storage adapter does not support downloading private statement PDFs.',
        );
      }

      const pdfBuffer = await this.storage.downloadStatementPdfBuffer(
        record.statementVersion.storageBucket,
        record.statementVersion.storageKey,
      );

      if (pdfBuffer.byteLength > MAX_STATEMENT_EMAIL_ATTACHMENT_BYTES) {
        throw new Error(
          `Statement PDF (${String(pdfBuffer.byteLength)} bytes) exceeds 5 MB attachment cap.`,
        );
      }

      const expectedSha256 = record.statementVersion.sha256Checksum
        ?.trim()
        .toLowerCase();
      if (expectedSha256) {
        const actualSha256 = createHash('sha256')
          .update(pdfBuffer)
          .digest('hex');
        if (actualSha256 !== expectedSha256) {
          throw new Error(
            `Statement PDF integrity check failed: SHA-256 mismatch for version ${job.statementVersionId}.`,
          );
        }
      }

      const snapshotName = job.recipientNameSnapshot?.trim() ?? '';
      const patientNameNormalized =
        record.patient.patientName?.trim().toLowerCase() ?? '';
      const resolvedGuardianName =
        record.patient.guardianName?.trim() ||
        (snapshotName &&
        snapshotName.toLowerCase() !== patientNameNormalized
          ? snapshotName
          : 'Parent / Guardian');

      const periodLabel = `${formatIstDateDdMmYyyy(record.statement.periodStart)} – ${formatIstDateDdMmYyyy(record.statement.periodEnd)}`;
      const content = buildGuardianStatementEmailContent({
        recipientName: resolvedGuardianName,
        statementNumber: record.statement.statementNumber,
        periodLabel,
        isFinalSettlement: record.statement.isFinalSettlement,
      });

      const fromAddress = env.mailFrom?.trim();
      if (!fromAddress) {
        throw new Error(
          '[Worker Mail Config Blocked] BSF_MAIL_FROM (or MAIL_FROM) is required.',
        );
      }

      const filename =
        record.statementVersion.originalFilename ??
        `${record.statement.statementNumber}.pdf`;

      const sendResult = await transport.send({
        from: fromAddress,
        to: job.recipientEmailSnapshot,
        ...(env.mailReplyTo ? { replyTo: env.mailReplyTo } : {}),
        subject: content.subject,
        text: content.text,
        html: content.html,
        attachments: [
          {
            filename,
            content: pdfBuffer,
            contentType: 'application/pdf',
          },
        ],
        idempotencyKey: job.idempotencyKey,
        tags: [{ name: 'category', value: 'statement' }],
      });

      if (heartbeat?.isOwnershipLost()) {
        throw new Error(
          'Email delivery job lease ownership lost prior to finalization.',
        );
      }

      const completedAt = new Date();
      if (
        job.workerId &&
        typeof this.prisma.emailDeliveryJob?.updateMany === 'function'
      ) {
        const fenced = await this.prisma.emailDeliveryJob.updateMany({
          where: {
            id: job.id,
            queueStatus: JobQueueStatus.PROCESSING,
            workerId: job.workerId,
          },
          data: {
            queueStatus: JobQueueStatus.COMPLETED,
            deliveryStatus: EmailDeliveryStatus.ACCEPTED,
            provider: sendResult.provider,
            providerMessageId: sendResult.messageId ?? null,
            lastAttemptedAt: completedAt,
            acceptedAt: completedAt,
            lockedAt: null,
            lockExpiresAt: null,
            failureReason: null,
          },
        });
        if (fenced.count === 0) {
          this.logger.warn(
            `Skipped ACCEPTED write for email jobId=${job.id} because worker ownership was lost.`,
          );
          return {
            jobId: job.id,
            campaignId: job.campaignId,
            status: 'ACCEPTED',
            providerMessageId: sendResult.messageId,
          };
        }
      } else {
        await this.prisma.emailDeliveryJob.update({
          where: { id: job.id },
          data: {
            queueStatus: JobQueueStatus.COMPLETED,
            deliveryStatus: EmailDeliveryStatus.ACCEPTED,
            provider: sendResult.provider,
            providerMessageId: sendResult.messageId ?? null,
            lastAttemptedAt: completedAt,
            acceptedAt: completedAt,
            lockedAt: null,
            lockExpiresAt: null,
            failureReason: null,
          },
        });
      }

      await this.pruneSupersededVersionIfIdle({
        statementId: job.statementId,
        statementVersionId: job.statementVersionId,
        latestReadyVersionId: record.statement.latestReadyVersionId ?? null,
        storageBucket: record.statementVersion.storageBucket,
        storageKey: record.statementVersion.storageKey,
        patientName: record.statement.patientName,
        episodeId: record.statement.episodeId ?? null,
        periodType: record.statement.periodType ?? null,
        billingYearMonth: record.statement.billingYearMonth ?? null,
        isFinalSettlement: record.statement.isFinalSettlement,
        periodStart: record.statement.periodStart,
        periodEnd: record.statement.periodEnd,
      });

      this.logger.log(
        `Email accepted jobId=${job.id} campaignId=${job.campaignId} provider=${sendResult.provider} messageId=${sendResult.messageId ?? 'none'} bytes=${String(pdfBuffer.byteLength)} durationMs=${String(Date.now() - startedMs)}`,
      );

      return {
        jobId: job.id,
        campaignId: job.campaignId,
        status: 'ACCEPTED',
        providerMessageId: sendResult.messageId,
      };
    } catch (error) {
      const sanitized = sanitizeWorkerError(error);
      const isExhausted = job.attemptCount >= job.maxAttempts;
      const nextQueueStatus = isExhausted
        ? JobQueueStatus.FAILED
        : JobQueueStatus.RETRY;
      const nextDeliveryStatus = isExhausted
        ? EmailDeliveryStatus.FAILED
        : EmailDeliveryStatus.PENDING;

      if (
        job.workerId &&
        typeof this.prisma.emailDeliveryJob?.updateMany === 'function'
      ) {
        await this.prisma.emailDeliveryJob.updateMany({
          where: {
            id: job.id,
            queueStatus: JobQueueStatus.PROCESSING,
            workerId: job.workerId,
          },
          data: {
            queueStatus: nextQueueStatus,
            deliveryStatus: nextDeliveryStatus,
            nextRunAt: isExhausted
              ? new Date()
              : computeNextRetryAt(job.attemptCount),
            lastAttemptedAt: new Date(),
            lockedAt: null,
            lockExpiresAt: null,
            failureReason: sanitized,
          },
        });
      } else {
        await this.prisma.emailDeliveryJob.update({
          where: { id: job.id },
          data: {
            queueStatus: nextQueueStatus,
            deliveryStatus: nextDeliveryStatus,
            nextRunAt: isExhausted
              ? new Date()
              : computeNextRetryAt(job.attemptCount),
            lastAttemptedAt: new Date(),
            lockedAt: null,
            lockExpiresAt: null,
            failureReason: sanitized,
          },
        });
      }

      this.logger.warn(
        `Email delivery failed jobId=${job.id} campaignId=${job.campaignId} nextQueueStatus=${nextQueueStatus} attempt=${String(job.attemptCount)}/${String(job.maxAttempts)} durationMs=${String(Date.now() - startedMs)}`,
      );

      return {
        jobId: job.id,
        campaignId: job.campaignId,
        status: isExhausted ? 'FAILED' : 'RETRY',
      };
    } finally {
      heartbeat?.stop();
    }
  }

  async runEmailLoop(options: {
    workerId: string;
    maxJobs?: number;
    lockTtlMinutes?: number;
    abortSignal?: AbortSignal;
    campaignId?: string;
    deliveryJobId?: string;
  }): Promise<EmailWorkerLoopSummary> {
    const maxJobs = options.maxJobs ?? 500;
    const lockTtlMinutes = options.lockTtlMinutes ?? DEFAULT_LOCK_TTL_MINUTES;
    const claimScope =
      options.campaignId || options.deliveryJobId
        ? {
            ...(options.campaignId ? { campaignId: options.campaignId } : {}),
            ...(options.deliveryJobId
              ? { deliveryJobId: options.deliveryJobId }
              : {}),
          }
        : undefined;

    await this.reconciliation.recoverExpiredLocks();

    let processedCount = 0;
    let acceptedCount = 0;
    let cancelledCount = 0;
    let deferredQuotaCount = 0;
    let retriedCount = 0;
    let failedCount = 0;
    const touchedCampaigns = new Set<string>();

    while (processedCount < maxJobs) {
      if (options.abortSignal?.aborted) {
        break;
      }
      const claimed = await this.claimNextEmailDeliveryJob(
        options.workerId,
        lockTtlMinutes,
        claimScope,
      );
      if (!claimed) {
        break;
      }
      touchedCampaigns.add(claimed.campaignId);
      const outcome = await this.processClaimedEmailJob(
        claimed,
        new Date(),
        lockTtlMinutes,
      );
      processedCount += 1;

      if (outcome.status === 'ACCEPTED') acceptedCount += 1;
      else if (outcome.status === 'CANCELLED') cancelledCount += 1;
      else if (outcome.status === 'DEFERRED_QUOTA') {
        deferredQuotaCount += 1;
        break;
      } else if (outcome.status === 'RETRY') retriedCount += 1;
      else failedCount += 1;
    }

    for (const campaignId of touchedCampaigns) {
      await this.reconciliation.reconcileEmailCampaign(campaignId);
    }

    return {
      workerId: options.workerId,
      processedCount,
      acceptedCount,
      cancelledCount,
      deferredQuotaCount,
      retriedCount,
      failedCount,
      touchedCampaignIds: [...touchedCampaigns],
    };
  }

  private async pruneSupersededVersionIfIdle(input: {
    statementId: string;
    statementVersionId: string;
    latestReadyVersionId: string | null;
    storageBucket: string | null;
    storageKey: string | null;
    patientName?: string | null;
    episodeId?: string | null;
    periodType?: string | null;
    billingYearMonth?: string | null;
    isFinalSettlement?: boolean;
    periodStart?: Date | null;
    periodEnd?: Date | null;
  }): Promise<void> {
    if (
      typeof this.prisma.patientStatementVersion?.updateMany !== 'function' ||
      typeof this.prisma.patientStatementVersion?.findUnique !== 'function' ||
      typeof this.prisma.emailDeliveryJob?.count !== 'function'
    ) {
      return;
    }

    try {
      let supersedingVersion: {
        artifactStatus: StatementArtifactStatus;
        storageKey: string | null;
      } | null = null;

      if (
        input.latestReadyVersionId &&
        input.latestReadyVersionId !== input.statementVersionId
      ) {
        const latestVersion =
          await this.prisma.patientStatementVersion.findUnique({
            where: { id: input.latestReadyVersionId },
            select: { artifactStatus: true, storageKey: true },
          });
        if (latestVersion?.artifactStatus === StatementArtifactStatus.READY) {
          supersedingVersion = latestVersion;
        }
      }

      // POST-M12: even when latestReadyVersionId === statementVersionId on Statement A,
      // a newer READY sibling Statement B (e.g. manual regen) may have superseded Statement A.
      if (
        !supersedingVersion &&
        input.patientName &&
        typeof this.prisma.patientStatementVersion?.findFirst === 'function'
      ) {
        const isMonthlyKind =
          Boolean(input.billingYearMonth) &&
          (!input.periodType || input.periodType === 'MONTHLY') &&
          !input.isFinalSettlement;
        const currentMeta =
          await this.prisma.patientStatementVersion.findUnique({
            where: { id: input.statementVersionId },
            select: { generatedAt: true, createdAt: true },
          });
        const currentRefTime =
          currentMeta?.generatedAt ?? currentMeta?.createdAt ?? null;
        if (
          currentRefTime &&
          (isMonthlyKind || (input.periodStart && input.periodEnd))
        ) {
          const siblingWhere = isMonthlyKind
            ? {
                patientName: input.patientName,
                billingYearMonth: input.billingYearMonth,
                isFinalSettlement: false,
                episodeId: input.episodeId ?? null,
                ...(input.periodType
                  ? { periodType: input.periodType as never }
                  : {}),
              }
            : {
                patientName: input.patientName,
                isFinalSettlement: Boolean(input.isFinalSettlement),
                episodeId: input.episodeId ?? null,
                periodStart: input.periodStart!,
                periodEnd: input.periodEnd!,
                ...(input.periodType
                  ? { periodType: input.periodType as never }
                  : {}),
              };
          const newerSibling =
            await this.prisma.patientStatementVersion.findFirst({
              where: {
                id: { not: input.statementVersionId },
                statementId: { not: input.statementId },
                artifactStatus: StatementArtifactStatus.READY,
                generatedAt: { gt: currentRefTime },
                statement: siblingWhere,
              },
              orderBy: { generatedAt: 'desc' },
              select: { artifactStatus: true, storageKey: true },
            });
          if (newerSibling?.artifactStatus === StatementArtifactStatus.READY) {
            supersedingVersion = newerSibling;
          }
        }
      }

      if (!supersedingVersion) {
        return;
      }

      const purgeIfIdle = async (
        tx: Pick<
          WorkerPrismaService,
          'emailDeliveryJob' | 'patientStatementVersion'
        >,
      ): Promise<boolean> => {
        const activeRefs = await tx.emailDeliveryJob.count({
          where: {
            statementVersionId: input.statementVersionId,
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
        });
        if (activeRefs > 0) {
          return false;
        }

        const purged = await tx.patientStatementVersion.updateMany({
          where: {
            id: input.statementVersionId,
            artifactStatus: StatementArtifactStatus.READY,
          },
          data: { artifactStatus: StatementArtifactStatus.PURGED },
        });
        return purged.count > 0;
      };

      const didPurge =
        typeof this.prisma.$transaction === 'function'
          ? await this.prisma.$transaction((tx) => purgeIfIdle(tx))
          : await purgeIfIdle(this.prisma);
      if (!didPurge) {
        return;
      }

      if (
        !input.storageBucket ||
        !input.storageKey ||
        supersedingVersion.storageKey === input.storageKey
      ) {
        return;
      }

      const deleteObsolete =
        typeof this.storage.deleteAndVerifyStatementObject === 'function'
          ? (bucket: string, key: string) =>
              this.storage.deleteAndVerifyStatementObject!(bucket, key)
          : typeof this.storage.deleteStatementObject === 'function'
            ? (bucket: string, key: string) =>
                this.storage.deleteStatementObject!(bucket, key)
            : null;
      if (!deleteObsolete) {
        return;
      }

      let deleted = false;
      let lastErrMsg = '';
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          await deleteObsolete(input.storageBucket, input.storageKey);
          deleted = true;
          this.logger.log(
            `Pruned superseded invoice PDF key=${input.storageKey} after last email completed`,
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

      if (!deleted && typeof this.prisma.auditLog?.create === 'function') {
        await this.prisma.auditLog
          .create({
            data: {
              actorId: null,
              actorEmail: 'system-worker@bsf.local',
              action: 'FINANCE_STATEMENT_PDF_CLEANUP_PENDING',
              resourceType: 'PATIENT_STATEMENT',
              resourceId: input.statementId,
              metadataJson: {
                statementVersionId: input.statementVersionId,
                pendingPdfDeletes: [
                  {
                    bucket: input.storageBucket,
                    key: input.storageKey,
                    error: lastErrMsg.slice(0, 240),
                  },
                ],
              },
            },
          })
          .catch(() => undefined);
      }
    } catch (err) {
      this.logger.warn(
        `Failed to prune superseded statementVersionId=${input.statementVersionId} after email completion: ${sanitizeWorkerError(err)}`,
      );
    }
  }

  private getTransport(env: WorkerEnvConfig): MailTransportProvider {
    if (this.injectedTransport) {
      return this.injectedTransport;
    }
    if (!this.lazyTransport) {
      this.lazyTransport = createWorkerMailTransport(env);
    }
    return this.lazyTransport;
  }
}
