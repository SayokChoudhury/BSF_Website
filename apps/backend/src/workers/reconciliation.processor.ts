import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  EmailCampaignStatus,
  EmailDeliveryStatus,
  JobQueueStatus,
  type PrismaClient,
  StatementBatchStatus,
} from '../generated/prisma/client.js';
import { WorkerPrismaService } from './worker-prisma.service.js';

export const EMAIL_CAMPAIGN_RETENTION_MONTHS = 6;

/**
 * Deletes COMPLETED email campaigns (plus their cascaded delivery job rows)
 * older than 6 months (180 days) to bound campaign table retention.
 */
export async function pruneOldCompletedEmailCampaigns(
  prisma: Pick<PrismaClient, 'emailCampaign'>,
  now = new Date(),
  retentionMonths = EMAIL_CAMPAIGN_RETENTION_MONTHS,
): Promise<number> {
  const cutoff = new Date(
    now.getTime() - retentionMonths * 30 * 24 * 60 * 60 * 1000,
  );
  const result = await prisma.emailCampaign.deleteMany({
    where: {
      status: EmailCampaignStatus.COMPLETED,
      OR: [
        { completedAt: { lt: cutoff } },
        { completedAt: null, updatedAt: { lt: cutoff } },
      ],
    },
  });
  return result.count;
}

export interface ReconcileBatchSummary {
  batchId: string;
  status: StatementBatchStatus;
  totalPatients: number;
  completedCount: number;
  failedCount: number;
}

export interface ExpiredLockRecoveryResult {
  invoiceJobsRequeued: number;
  invoiceJobsFailed: number;
  emailJobsRequeued: number;
  emailJobsFailed: number;
}

/**
 * Pure rollup resolver mapping current job status counts into batch terminal/active status.
 */
export function resolveInvoiceBatchStatus(counts: {
  total: number;
  completed: number;
  failed: number;
  active: number;
}): StatementBatchStatus {
  if (counts.total === 0) return StatementBatchStatus.COMPLETED;
  if (counts.active > 0) return StatementBatchStatus.PROCESSING;
  if (counts.completed === counts.total) return StatementBatchStatus.COMPLETED;
  if (counts.completed > 0 && counts.failed > 0) {
    return StatementBatchStatus.PARTIAL_FAILURE;
  }
  if (counts.failed > 0 && counts.completed === 0) {
    return StatementBatchStatus.FAILED;
  }
  return StatementBatchStatus.PENDING;
}

export interface ReconcileEmailCampaignSummary {
  campaignId: string;
  status: EmailCampaignStatus;
  totalJobs: number;
  pendingCount: number;
  acceptedCount: number;
  deliveredCount: number;
  failedCount: number;
  bouncedCount: number;
}

export function resolveEmailCampaignStatus(counts: {
  totalJobs: number;
  pending: number;
  acceptedOrDelivered: number;
  failedOrBounced: number;
}): EmailCampaignStatus {
  if (counts.totalJobs === 0) return EmailCampaignStatus.COMPLETED;
  if (counts.pending > 0) return EmailCampaignStatus.PROCESSING;
  if (counts.failedOrBounced > 0 && counts.acceptedOrDelivered > 0) {
    return EmailCampaignStatus.PARTIAL_FAILURE;
  }
  if (counts.failedOrBounced > 0 && counts.acceptedOrDelivered === 0) {
    return EmailCampaignStatus.FAILED;
  }
  return EmailCampaignStatus.COMPLETED;
}

@Injectable()
export class ReconciliationProcessor {
  private readonly logger = new Logger(ReconciliationProcessor.name);

  constructor(
    @Inject(WorkerPrismaService)
    private readonly prisma: WorkerPrismaService,
  ) {}

  async recoverExpiredLocks(
    now = new Date(),
  ): Promise<ExpiredLockRecoveryResult> {
    const expiredInvoiceJobs = await this.prisma.invoiceJob.findMany({
      where: {
        status: JobQueueStatus.PROCESSING,
        lockExpiresAt: { lt: now },
      },
      select: { id: true, attemptCount: true, maxAttempts: true },
    });

    let invoiceJobsRequeued = 0;
    let invoiceJobsFailed = 0;
    for (const job of expiredInvoiceJobs) {
      if (job.attemptCount >= job.maxAttempts) {
        const res = await this.prisma.invoiceJob.updateMany({
          where: {
            id: job.id,
            status: JobQueueStatus.PROCESSING,
            lockExpiresAt: { lt: now },
          },
          data: {
            status: JobQueueStatus.FAILED,
            lockedAt: null,
            lockExpiresAt: null,
            lastError: 'Exceeded max attempts after processing lock expired.',
          },
        });
        if (res.count === 1) {
          invoiceJobsFailed += 1;
        }
      } else {
        const res = await this.prisma.invoiceJob.updateMany({
          where: {
            id: job.id,
            status: JobQueueStatus.PROCESSING,
            lockExpiresAt: { lt: now },
          },
          data: {
            status: JobQueueStatus.RETRY,
            nextRunAt: now,
            lockedAt: null,
            lockExpiresAt: null,
            lastError: 'Recovered expired processing lock for retry.',
          },
        });
        if (res.count === 1) {
          invoiceJobsRequeued += 1;
        }
      }
    }

    const expiredEmailJobs = await this.prisma.emailDeliveryJob.findMany({
      where: {
        queueStatus: JobQueueStatus.PROCESSING,
        lockExpiresAt: { lt: now },
      },
      select: { id: true, attemptCount: true, maxAttempts: true },
    });

    let emailJobsRequeued = 0;
    let emailJobsFailed = 0;
    for (const job of expiredEmailJobs) {
      if (job.attemptCount >= job.maxAttempts) {
        const res = await this.prisma.emailDeliveryJob.updateMany({
          where: {
            id: job.id,
            queueStatus: JobQueueStatus.PROCESSING,
            lockExpiresAt: { lt: now },
          },
          data: {
            queueStatus: JobQueueStatus.FAILED,
            deliveryStatus: EmailDeliveryStatus.FAILED,
            lockedAt: null,
            lockExpiresAt: null,
            failureReason:
              'Exceeded max attempts after email lock expiration.',
          },
        });
        if (res.count === 1) {
          emailJobsFailed += 1;
        }
      } else {
        const res = await this.prisma.emailDeliveryJob.updateMany({
          where: {
            id: job.id,
            queueStatus: JobQueueStatus.PROCESSING,
            lockExpiresAt: { lt: now },
          },
          data: {
            queueStatus: JobQueueStatus.RETRY,
            deliveryStatus: EmailDeliveryStatus.PENDING,
            nextRunAt: now,
            lockedAt: null,
            lockExpiresAt: null,
          },
        });
        if (res.count === 1) {
          emailJobsRequeued += 1;
        }
      }
    }

    return {
      invoiceJobsRequeued,
      invoiceJobsFailed,
      emailJobsRequeued,
      emailJobsFailed,
    };
  }

  async reconcileInvoiceBatch(batchId: string): Promise<ReconcileBatchSummary> {
    const jobs = await this.prisma.invoiceJob.findMany({
      where: { batchId },
      select: { status: true },
    });

    let completed = 0;
    let failed = 0;
    let active = 0;
    for (const row of jobs) {
      if (row.status === JobQueueStatus.COMPLETED) completed += 1;
      else if (row.status === JobQueueStatus.FAILED) failed += 1;
      else active += 1;
    }

    const status = resolveInvoiceBatchStatus({
      total: jobs.length,
      completed,
      failed,
      active,
    });

    const isTerminal =
      status === StatementBatchStatus.COMPLETED ||
      status === StatementBatchStatus.PARTIAL_FAILURE ||
      status === StatementBatchStatus.FAILED;

    await this.prisma.invoiceBatch.update({
      where: { id: batchId },
      data: {
        totalPatients: jobs.length,
        completedCount: completed,
        failedCount: failed,
        status,
        completedAt: isTerminal ? new Date() : null,
      },
    });

    return {
      batchId,
      status,
      totalPatients: jobs.length,
      completedCount: completed,
      failedCount: failed,
    };
  }

  async reconcileEmailCampaign(
    campaignId: string,
  ): Promise<ReconcileEmailCampaignSummary> {
    const jobs = await this.prisma.emailDeliveryJob.findMany({
      where: { campaignId },
      select: { queueStatus: true, deliveryStatus: true },
    });

    let pending = 0;
    let accepted = 0;
    let delivered = 0;
    let failed = 0;
    let bounced = 0;

    for (const job of jobs) {
      if (job.deliveryStatus === EmailDeliveryStatus.DELIVERED) {
        delivered += 1;
      } else if (job.deliveryStatus === EmailDeliveryStatus.BOUNCED) {
        bounced += 1;
      } else if (
        job.deliveryStatus === EmailDeliveryStatus.ACCEPTED ||
        job.deliveryStatus === EmailDeliveryStatus.SENT
      ) {
        accepted += 1;
      } else if (job.deliveryStatus === EmailDeliveryStatus.FAILED) {
        failed += 1;
      } else if (
        job.deliveryStatus === EmailDeliveryStatus.PENDING ||
        job.deliveryStatus === EmailDeliveryStatus.PROCESSING
      ) {
        pending += 1;
      }
    }

    const status = resolveEmailCampaignStatus({
      totalJobs: jobs.length,
      pending,
      acceptedOrDelivered: accepted + delivered,
      failedOrBounced: failed + bounced,
    });

    const isTerminal =
      status === EmailCampaignStatus.COMPLETED ||
      status === EmailCampaignStatus.PARTIAL_FAILURE ||
      status === EmailCampaignStatus.FAILED;

    await this.prisma.emailCampaign.update({
      where: { id: campaignId },
      data: {
        pendingCount: pending,
        acceptedCount: accepted,
        deliveredCount: delivered,
        failedCount: failed,
        bouncedCount: bounced,
        status,
        completedAt: isTerminal ? new Date() : null,
      },
    });

    return {
      campaignId,
      status,
      totalJobs: jobs.length,
      pendingCount: pending,
      acceptedCount: accepted,
      deliveredCount: delivered,
      failedCount: failed,
      bouncedCount: bounced,
    };
  }

  async reconcileAllActiveBatches(): Promise<{
    locks: ExpiredLockRecoveryResult;
    batchesReconciled: number;
    campaignsReconciled: number;
    prunedCampaigns: number;
  }> {
    const locks = await this.recoverExpiredLocks();
    const prunedCampaigns = await pruneOldCompletedEmailCampaigns(this.prisma);
    const activeBatches = await this.prisma.invoiceBatch.findMany({
      where: {
        status: {
          in: [
            StatementBatchStatus.PENDING,
            StatementBatchStatus.PROCESSING,
            StatementBatchStatus.PARTIAL_FAILURE,
          ],
        },
      },
      select: { id: true },
    });

    for (const batch of activeBatches) {
      await this.reconcileInvoiceBatch(batch.id);
    }

    const activeCampaigns = await this.prisma.emailCampaign.findMany({
      where: {
        status: {
          in: [
            EmailCampaignStatus.PENDING,
            EmailCampaignStatus.PROCESSING,
            EmailCampaignStatus.PARTIAL_FAILURE,
          ],
        },
      },
      select: { id: true },
    });

    for (const campaign of activeCampaigns) {
      await this.reconcileEmailCampaign(campaign.id);
    }

    this.logger.log(
      `Reconciled activeBatches=${String(activeBatches.length)} activeCampaigns=${String(activeCampaigns.length)} invoiceRequeued=${String(locks.invoiceJobsRequeued)} emailRequeued=${String(locks.emailJobsRequeued)}`,
    );

    return {
      locks,
      batchesReconciled: activeBatches.length,
      campaignsReconciled: activeCampaigns.length,
      prunedCampaigns,
    };
  }
}
