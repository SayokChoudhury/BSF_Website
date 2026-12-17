import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  EmailCampaignStatus,
  EmailDeliveryStatus,
  JobQueueStatus,
  Prisma,
  StatementBatchStatus,
  StatementBatchType,
  TriggerSource,
} from '../generated/prisma/client.js';
import {
  evaluateBatchJobsEligibility,
  selectLatestVersionJobsPerStatement,
  type EmailEligibilityExclusionCode,
} from '../modules/finance/email-eligibility.util.js';
import { WorkerPrismaService } from './worker-prisma.service.js';

export interface EmailCampaignCreationResult {
  campaignId: string;
  batchId: string | null;
  billingYearMonth: string | null;
  created: boolean;
  totalRecipients: number;
  verifiedRecipients: number;
  excludedRecipients: number;
  status: EmailCampaignStatus;
}

export interface BatchRecipientPreviewItem {
  statementId: string;
  statementNumber: string;
  patientId: string;
  eligible: boolean;
  exclusionCode?: EmailEligibilityExclusionCode;
  exclusionReason?: string;
}

export interface BatchRecipientPreviewResult {
  batchId: string;
  billingYearMonth: string | null;
  totalStatements: number;
  eligibleCount: number;
  excludedCount: number;
  items: BatchRecipientPreviewItem[];
}

function isUniqueViolation(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

const BATCH_JOB_ELIGIBILITY_INCLUDE = {
  statement: {
    select: {
      statementNumber: true,
      isFinalSettlement: true,
      periodType: true,
      patient: {
        select: {
          patientName: true,
          patientId: true,
          admissionStatus: true,
          guardianName: true,
          guardianEmail: true,
          guardianEmailVerified: true,
          guardianEmailVerifiedAt: true,
          statementEmailExcluded: true,
        },
      },
    },
  },
  statementVersion: {
    select: {
      id: true,
      versionNumber: true,
      artifactStatus: true,
      storageBucket: true,
      storageKey: true,
      outstandingAmountInr: true,
    },
  },
} as const;

@Injectable()
export class EmailCampaignProcessor {
  private readonly logger = new Logger(EmailCampaignProcessor.name);

  constructor(
    @Inject(WorkerPrismaService)
    private readonly prisma: WorkerPrismaService,
  ) {}

  async previewRecipientsForBatch(
    batchId: string,
  ): Promise<BatchRecipientPreviewResult> {
    const batch = await this.prisma.invoiceBatch.findUnique({
      where: { id: batchId },
      select: { id: true, billingYearMonth: true },
    });
    if (!batch) {
      throw new NotFoundException(`Invoice batch "${batchId}" was not found.`);
    }

    const rawJobs = await this.prisma.invoiceJob.findMany({
      where: { batchId },
      include: BATCH_JOB_ELIGIBILITY_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    const jobs = selectLatestVersionJobsPerStatement(rawJobs);

    const summary = evaluateBatchJobsEligibility(jobs);

    return {
      batchId: batch.id,
      billingYearMonth: batch.billingYearMonth,
      totalStatements: summary.totalRecipients,
      eligibleCount: summary.verifiedRecipients,
      excludedCount: summary.excludedRecipients,
      items: summary.evaluated.map((entry) =>
        entry.decision.eligible
          ? {
              statementId: entry.statementId,
              statementNumber: entry.statementNumber,
              patientId: entry.patientId,
              eligible: true,
            }
          : {
              statementId: entry.statementId,
              statementNumber: entry.statementNumber,
              patientId: entry.patientId,
              eligible: false,
              exclusionCode: entry.decision.reasonCode,
              exclusionReason: entry.decision.reasonLabel,
            },
      ),
    };
  }

  /**
   * Idempotently creates an EmailCampaign + snapshot-locked EmailDeliveryJob rows
   * for every eligible, verified, non-excluded guardian in the batch.
   */
  async createCampaignForBatch(input: {
    batchId: string;
    triggerSource?: TriggerSource;
    createdById?: string | null;
  }): Promise<EmailCampaignCreationResult> {
    const triggerSource = input.triggerSource ?? TriggerSource.CRON;
    const createdById = input.createdById ?? null;

    const batch = await this.prisma.invoiceBatch.findUnique({
      where: { id: input.batchId },
      select: { id: true, billingYearMonth: true },
    });
    if (!batch) {
      throw new NotFoundException(
        `Invoice batch "${input.batchId}" was not found.`,
      );
    }

    const campaignIdempotencyKey = `EMAIL_BATCH:${batch.id}`;
    const existing = await this.prisma.emailCampaign.findUnique({
      where: { idempotencyKey: campaignIdempotencyKey },
      include: {
        deliveries: {
          select: { statementVersionId: true },
        },
      },
    });
    if (existing) {
      const existingVersionIds = new Set(
        existing.deliveries.map((d) => d.statementVersionId),
      );
      const rawJobs = await this.prisma.invoiceJob.findMany({
        where: { batchId: batch.id },
        include: BATCH_JOB_ELIGIBILITY_INCLUDE,
        orderBy: { createdAt: 'asc' },
      });
      const jobs = selectLatestVersionJobsPerStatement(rawJobs);
      const summary = evaluateBatchJobsEligibility(jobs);

      let addedCount = 0;
      for (const entry of summary.evaluated) {
        if (!entry.decision.eligible) continue;
        if (existingVersionIds.has(entry.statementVersionId)) continue;

        const jobKey = `DELIVERY:${existing.id}:${entry.statementVersionId}:${entry.decision.recipientEmail}:resend0`;
        try {
          await this.prisma.emailDeliveryJob.create({
            data: {
              campaignId: existing.id,
              statementId: entry.statementId,
              statementVersionId: entry.statementVersionId,
              patientName: entry.patientName,
              recipientNameSnapshot: entry.decision.recipientName,
              recipientEmailSnapshot: entry.decision.recipientEmail,
              guardianVerifiedAtSnapshot: entry.decision.verifiedAt,
              idempotencyKey: jobKey,
              isResend: false,
              resendSequence: 0,
              queueStatus: JobQueueStatus.PENDING,
              deliveryStatus: EmailDeliveryStatus.PENDING,
              triggerSource,
              initiatedById: createdById,
            },
          });
          addedCount += 1;
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
        }
      }

      if (addedCount > 0) {
        const pendingNow = await this.prisma.emailDeliveryJob.count({
          where: {
            campaignId: existing.id,
            queueStatus: { in: [JobQueueStatus.PENDING, JobQueueStatus.RETRY] },
          },
        });
        const totalDeliveries = await this.prisma.emailDeliveryJob.count({
          where: { campaignId: existing.id },
        });
        const updatedExisting = await this.prisma.emailCampaign.update({
          where: { id: existing.id },
          data: {
            totalRecipients: summary.totalRecipients,
            verifiedRecipients: totalDeliveries,
            excludedRecipients: summary.excludedRecipients,
            pendingCount: pendingNow,
            status: EmailCampaignStatus.PENDING,
            completedAt: null,
          },
        });
        this.logger.log(
          `Synced existing email campaignId=${updatedExisting.id} batchId=${batch.id} added=${String(addedCount)} pending=${String(pendingNow)}`,
        );
        return {
          campaignId: updatedExisting.id,
          batchId: updatedExisting.batchId,
          billingYearMonth: updatedExisting.billingYearMonth,
          created: false,
          totalRecipients: updatedExisting.totalRecipients,
          verifiedRecipients: updatedExisting.verifiedRecipients,
          excludedRecipients: updatedExisting.excludedRecipients,
          status: updatedExisting.status,
        };
      }

      return {
        campaignId: existing.id,
        batchId: existing.batchId,
        billingYearMonth: existing.billingYearMonth,
        created: false,
        totalRecipients: existing.totalRecipients,
        verifiedRecipients: existing.verifiedRecipients,
        excludedRecipients: existing.excludedRecipients,
        status: existing.status,
      };
    }

    let campaign;
    try {
      campaign = await this.prisma.emailCampaign.create({
        data: {
          idempotencyKey: campaignIdempotencyKey,
          batchId: batch.id,
          billingYearMonth: batch.billingYearMonth,
          triggerSource,
          createdById,
          status: EmailCampaignStatus.PENDING,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const concurrent = await this.prisma.emailCampaign.findUniqueOrThrow({
          where: { idempotencyKey: campaignIdempotencyKey },
        });
        return {
          campaignId: concurrent.id,
          batchId: concurrent.batchId,
          billingYearMonth: concurrent.billingYearMonth,
          created: false,
          totalRecipients: concurrent.totalRecipients,
          verifiedRecipients: concurrent.verifiedRecipients,
          excludedRecipients: concurrent.excludedRecipients,
          status: concurrent.status,
        };
      }
      throw error;
    }

    const rawJobs = await this.prisma.invoiceJob.findMany({
      where: { batchId: batch.id },
      include: BATCH_JOB_ELIGIBILITY_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    const jobs = selectLatestVersionJobsPerStatement(rawJobs);
    const summary = evaluateBatchJobsEligibility(jobs);

    let queuedCount = 0;
    for (const entry of summary.evaluated) {
      if (!entry.decision.eligible) continue;
      const jobKey = `DELIVERY:${campaign.id}:${entry.statementVersionId}:${entry.decision.recipientEmail}:resend0`;
      try {
        await this.prisma.emailDeliveryJob.create({
          data: {
            campaignId: campaign.id,
            statementId: entry.statementId,
            statementVersionId: entry.statementVersionId,
            patientName: entry.patientName,
            recipientNameSnapshot: entry.decision.recipientName,
            recipientEmailSnapshot: entry.decision.recipientEmail,
            guardianVerifiedAtSnapshot: entry.decision.verifiedAt,
            idempotencyKey: jobKey,
            isResend: false,
            resendSequence: 0,
            queueStatus: JobQueueStatus.PENDING,
            deliveryStatus: EmailDeliveryStatus.PENDING,
            triggerSource,
            initiatedById: createdById,
          },
        });
        queuedCount += 1;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }

    const finalStatus =
      queuedCount === 0
        ? EmailCampaignStatus.COMPLETED
        : EmailCampaignStatus.PENDING;

    const updated = await this.prisma.emailCampaign.update({
      where: { id: campaign.id },
      data: {
        totalRecipients: summary.totalRecipients,
        verifiedRecipients: queuedCount,
        excludedRecipients: summary.excludedRecipients,
        pendingCount: queuedCount,
        status: finalStatus,
        ...(queuedCount === 0 ? { completedAt: new Date() } : {}),
      },
    });

    this.logger.log(
      `Created email campaignId=${updated.id} batchId=${batch.id} total=${String(summary.totalRecipients)} verified=${String(queuedCount)} excluded=${String(summary.excludedRecipients)}`,
    );

    return {
      campaignId: updated.id,
      batchId: updated.batchId,
      billingYearMonth: updated.billingYearMonth,
      created: true,
      totalRecipients: updated.totalRecipients,
      verifiedRecipients: updated.verifiedRecipients,
      excludedRecipients: updated.excludedRecipients,
      status: updated.status,
    };
  }

  /**
   * Scans completed monthly batches (or a specific billingYearMonth when supplied)
   * and ensures an EmailCampaign + missing verified-guardian delivery jobs exist idempotently.
   */
  async ensureCampaignsForReadyMonthlyBatches(input?: {
    billingYearMonth?: string;
  }): Promise<EmailCampaignCreationResult[]> {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const trimmedMonth = input?.billingYearMonth?.trim();
    const readyBatches = await this.prisma.invoiceBatch.findMany({
      where: {
        batchType: {
          in: [
            StatementBatchType.MONTHLY_SCHEDULED,
            StatementBatchType.MONTHLY_MANUAL,
          ],
        },
        status: {
          in: [
            StatementBatchStatus.COMPLETED,
            StatementBatchStatus.PARTIAL_FAILURE,
          ],
        },
        ...(trimmedMonth
          ? { billingYearMonth: trimmedMonth }
          : {
              OR: [
                { createdAt: { gte: sevenDaysAgo } },
                { completedAt: { gte: sevenDaysAgo } },
              ],
            }),
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    const results: EmailCampaignCreationResult[] = [];
    for (const batch of readyBatches) {
      results.push(
        await this.createCampaignForBatch({
          batchId: batch.id,
          triggerSource: TriggerSource.CRON,
        }),
      );
    }
    return results;
  }
}
