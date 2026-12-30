import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EmailCampaignStatus,
  EmailDeliveryStatus,
  JobQueueStatus,
  Prisma,
  StatementArtifactStatus,
  StatementBatchType,
  TriggerSource,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import {
  EMAIL_CAMPAIGN_RETENTION_MONTHS,
  pruneOldCompletedEmailCampaigns,
  resolveEmailCampaignStatus,
} from '../../workers/reconciliation.processor.js';
import { loadWorkerEnv } from '../../workers/worker-env.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import type {
  CreateEmailCampaignInput,
  GuardianEmailReadinessQuery,
  ListEmailCampaignsQuery,
  ListEmailDeliveryLogsQuery,
  ResendEmailDeliveryInput,
} from './dto/finance-email.dto.js';
import {
  evaluateBatchJobsEligibility,
  selectLatestVersionJobsPerStatement,
} from './email-eligibility.util.js';
import { GithubActionsDispatchService } from './github-actions-dispatch.service.js';

function isUniqueViolation(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

const BATCH_JOB_INCLUDE = {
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
export class FinanceEmailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly dispatch: GithubActionsDispatchService,
  ) {}

  async listCampaigns(query: ListEmailCampaignsQuery) {
    await pruneOldCompletedEmailCampaigns(this.prisma);
    const where: Prisma.EmailCampaignWhereInput = query.billingYearMonth
      ? { billingYearMonth: query.billingYearMonth }
      : {};
    const skip = (query.page - 1) * query.limit;

    const [items, total] = await Promise.all([
      this.prisma.emailCampaign.findMany({
        where,
        include: {
          batch: {
            select: {
              batchType: true,
              periodStart: true,
              periodEnd: true,
              totalPatients: true,
              jobs: {
                take: 2,
                orderBy: { createdAt: 'asc' },
                select: {
                  statement: {
                    select: {
                      patientName: true,
                      statementNumber: true,
                      periodType: true,
                    },
                  },
                },
              },
            },
          },
          deliveries: {
            take: 2,
            orderBy: { createdAt: 'asc' },
            select: {
              patientName: true,
              statement: {
                select: {
                  statementNumber: true,
                  periodType: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.emailCampaign.count({ where }),
    ]);

    const acceptedCampaignIds = new Set<string>();
    if (
      items.length > 0 &&
      typeof this.prisma.emailDeliveryJob?.findMany === 'function'
    ) {
      const acceptedRows = await this.prisma.emailDeliveryJob.findMany({
        where: {
          campaignId: { in: items.map((c) => c.id) },
          OR: [
            { providerMessageId: { not: null } },
            { acceptedAt: { not: null } },
          ],
        },
        select: { campaignId: true },
        distinct: ['campaignId'],
      });
      for (const row of acceptedRows) {
        acceptedCampaignIds.add(row.campaignId);
      }
    }

    return {
      items: items.map((c) => {
        const jobPatients = [
          ...new Set(
            (c.batch?.jobs ?? [])
              .map((j) => j.statement.patientName)
              .filter(Boolean),
          ),
        ];
        const delivPatients = [
          ...new Set(
            (c.deliveries ?? []).map((d) => d.patientName).filter(Boolean),
          ),
        ];
        const singlePatientName =
          jobPatients.length === 1 && (c.batch?.totalPatients ?? 0) <= 1
            ? jobPatients[0]
            : delivPatients.length === 1 && c.totalRecipients <= 1
              ? delivPatients[0]
              : null;

        const singleStatementNumber =
          (c.batch?.jobs?.length ?? 0) === 1
            ? c.batch!.jobs[0].statement.statementNumber
            : (c.deliveries?.length ?? 0) === 1
              ? c.deliveries[0].statement.statementNumber
              : null;

        return {
          id: c.id,
          batchId: c.batchId,
          batchType: c.batch?.batchType ?? null,
          billingYearMonth: c.billingYearMonth,
          periodStart: c.batch?.periodStart.toISOString() ?? null,
          periodEnd: c.batch?.periodEnd.toISOString() ?? null,
          periodType:
            c.batch?.jobs?.[0]?.statement.periodType ??
            c.deliveries?.[0]?.statement.periodType ??
            null,
          patientName: singlePatientName,
          statementNumber: singleStatementNumber,
          triggerSource: c.triggerSource,
          status: c.status,
          totalRecipients: c.totalRecipients,
          verifiedRecipients: c.verifiedRecipients,
          excludedRecipients: c.excludedRecipients,
          pendingCount: c.pendingCount,
          acceptedCount: c.acceptedCount,
          deliveredCount: c.deliveredCount,
          failedCount: c.failedCount,
          bouncedCount: c.bouncedCount,
          hasProviderAccepted: acceptedCampaignIds.has(c.id),
          createdAt: c.createdAt.toISOString(),
          completedAt: c.completedAt?.toISOString() ?? null,
        };
      }),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
        completedRetentionMonths: EMAIL_CAMPAIGN_RETENTION_MONTHS,
      },
    };
  }

  async getDailyEmailQuotaStatus(now = new Date()) {
    const env = loadWorkerEnv();
    const dailyLimit = env.resendDailySendLimit;
    const utcDayStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const resetsAtUtc = new Date(utcDayStart.getTime() + 24 * 60 * 60 * 1000);

    const usedToday = await this.prisma.emailDeliveryJob.count({
      where: {
        acceptedAt: { gte: utcDayStart },
      },
    });

    const remainingToday = Math.max(0, dailyLimit - usedToday);

    return {
      provider: env.mailProvider ?? 'resend',
      dailyLimit,
      usedToday,
      remainingToday,
      utcDate: utcDayStart.toISOString().slice(0, 10),
      resetsAtUtcIso: resetsAtUtc.toISOString(),
    };
  }

  async previewBatchRecipients(batchId: string) {
    const batch = await this.prisma.invoiceBatch.findUnique({
      where: { id: batchId },
      select: { id: true, billingYearMonth: true },
    });
    if (!batch) {
      throw new NotFoundException(`Invoice batch "${batchId}" was not found.`);
    }

    const rawJobs = await this.prisma.invoiceJob.findMany({
      where: { batchId: batch.id },
      include: BATCH_JOB_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    const jobs = selectLatestVersionJobsPerStatement(rawJobs);
    const summary = evaluateBatchJobsEligibility(jobs);

    return {
      batchId: batch.id,
      billingYearMonth: batch.billingYearMonth,
      totalRecipients: summary.totalRecipients,
      verifiedRecipients: summary.verifiedRecipients,
      excludedRecipients: summary.excludedRecipients,
      items: summary.evaluated.map((entry) =>
        entry.decision.eligible
          ? {
              statementId: entry.statementId,
              statementNumber: entry.statementNumber,
              patientId: entry.patientId,
              patientName: entry.patientName,
              guardianEmail: entry.decision.recipientEmail,
              eligible: true as const,
            }
          : {
              statementId: entry.statementId,
              statementNumber: entry.statementNumber,
              patientId: entry.patientId,
              patientName: entry.patientName,
              guardianEmail: entry.guardianEmail,
              eligible: false as const,
              exclusionCode: entry.decision.reasonCode,
              exclusionReason: entry.decision.reasonLabel,
            },
      ),
    };
  }

  async createCampaign(
    input: CreateEmailCampaignInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const batch = await this.prisma.invoiceBatch.findUnique({
      where: { id: input.batchId },
      select: {
        id: true,
        billingYearMonth: true,
        periodStart: true,
        periodEnd: true,
        batchType: true,
        jobs: {
          select: {
            statement: { select: { patientName: true } },
          },
        },
      },
    });
    if (!batch) {
      throw new NotFoundException(
        `Invoice batch "${input.batchId}" was not found.`,
      );
    }

    if (batch.batchType === StatementBatchType.INDIVIDUAL_MANUAL) {
      const patientNames = [
        ...new Set(batch.jobs.map((j) => j.statement.patientName)),
      ];
      if (patientNames.length > 0) {
        const activeSamePeriodCampaigns =
          await this.prisma.emailCampaign.count({
            where: {
              batchId: { not: batch.id },
              status: {
                in: [
                  EmailCampaignStatus.DRAFT,
                  EmailCampaignStatus.PENDING,
                  EmailCampaignStatus.PROCESSING,
                ],
              },
              batch: {
                is: {
                  periodStart: batch.periodStart,
                  periodEnd: batch.periodEnd,
                  jobs: {
                    some: {
                      statement: {
                        patientName: { in: patientNames },
                      },
                    },
                  },
                },
              },
            },
          });
        if (activeSamePeriodCampaigns > 0) {
          throw new BadRequestException(
            'An active or queued email campaign already exists for this patient and billing period.',
          );
        }
      }
    }

    const baseKey = `EMAIL_BATCH:${batch.id}`;
    const existing = await this.prisma.emailCampaign.findUnique({
      where: { idempotencyKey: baseKey },
    });
    if (
      existing &&
      (existing.status === EmailCampaignStatus.DRAFT ||
        existing.status === EmailCampaignStatus.PENDING ||
        existing.status === EmailCampaignStatus.PROCESSING)
    ) {
      return {
        campaignId: existing.id,
        created: false,
        status: existing.status,
        verifiedRecipients: existing.verifiedRecipients,
        excludedRecipients: existing.excludedRecipients,
      };
    }

    const campaignIdempotencyKey = existing
      ? `${baseKey}:${randomUUID().slice(0, 8)}`
      : baseKey;

    let campaign;
    try {
      campaign = await this.prisma.emailCampaign.create({
        data: {
          idempotencyKey: campaignIdempotencyKey,
          batchId: batch.id,
          billingYearMonth: batch.billingYearMonth,
          triggerSource: TriggerSource.MANUAL,
          createdById: actor.id,
          status: EmailCampaignStatus.PENDING,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const retryKey = `${baseKey}:${randomUUID().slice(0, 8)}`;
        campaign = await this.prisma.emailCampaign.create({
          data: {
            idempotencyKey: retryKey,
            batchId: batch.id,
            billingYearMonth: batch.billingYearMonth,
            triggerSource: TriggerSource.MANUAL,
            createdById: actor.id,
            status: EmailCampaignStatus.PENDING,
          },
        });
      } else {
        throw error;
      }
    }

    const rawJobs = await this.prisma.invoiceJob.findMany({
      where: { batchId: batch.id },
      include: BATCH_JOB_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    const jobs = selectLatestVersionJobsPerStatement(rawJobs);
    const summary = evaluateBatchJobsEligibility(jobs);

    let verifiedCount = 0;
    for (const entry of summary.evaluated) {
      if (!entry.decision.eligible) continue;

      const maxSeqRow = await this.prisma.emailDeliveryJob.findFirst({
        where: {
          statementVersionId: entry.statementVersionId,
          recipientEmailSnapshot: entry.decision.recipientEmail,
        },
        orderBy: { resendSequence: 'desc' },
        select: { resendSequence: true },
      });
      const nextSequence = maxSeqRow ? maxSeqRow.resendSequence + 1 : 0;
      const jobKey = `DELIVERY:${campaign.id}:${entry.statementVersionId}:${entry.decision.recipientEmail}:resend${String(nextSequence)}`;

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
            isResend: nextSequence > 0,
            resendSequence: nextSequence,
            resendReason:
              nextSequence > 0
                ? 'Manual Admin Portal batch campaign dispatch'
                : null,
            queueStatus: JobQueueStatus.PENDING,
            deliveryStatus: EmailDeliveryStatus.PENDING,
            triggerSource: TriggerSource.MANUAL,
            initiatedById: actor.id,
          },
        });
        verifiedCount += 1;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }

    const updated = await this.prisma.emailCampaign.update({
      where: { id: campaign.id },
      data: {
        totalRecipients: summary.totalRecipients,
        verifiedRecipients: verifiedCount,
        excludedRecipients: summary.excludedRecipients,
        pendingCount: verifiedCount,
        status:
          verifiedCount === 0
            ? EmailCampaignStatus.COMPLETED
            : EmailCampaignStatus.PENDING,
        ...(verifiedCount === 0 ? { completedAt: new Date() } : {}),
      },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_EMAIL_CAMPAIGN_CREATED',
      resourceType: 'EMAIL_CAMPAIGN',
      resourceId: updated.id,
      metadata: {
        batchId: batch.id,
        totalRecipients: updated.totalRecipients,
        verifiedRecipients: updated.verifiedRecipients,
        excludedRecipients: updated.excludedRecipients,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      campaignId: updated.id,
      created: true,
      status: updated.status,
      verifiedRecipients: updated.verifiedRecipients,
      excludedRecipients: updated.excludedRecipients,
    };
  }

  async listDeliveryLogs(query: ListEmailDeliveryLogsQuery) {
    const where: Prisma.EmailDeliveryJobWhereInput = {
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.deliveryStatus ? { deliveryStatus: query.deliveryStatus } : {}),
      ...(query.patientName ? { patientName: query.patientName } : {}),
    };
    const skip = (query.page - 1) * query.limit;

    const [items, total] = await Promise.all([
      this.prisma.emailDeliveryJob.findMany({
        where,
        include: {
          statement: {
            select: {
              statementNumber: true,
              billingYearMonth: true,
              latestReadyVersionId: true,
            },
          },
          statementVersion: {
            select: {
              versionNumber: true,
              artifactStatus: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { resendSequence: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.emailDeliveryJob.count({ where }),
    ]);

    return {
      items: items.map((d) => {
        const latestReadyVersionId = d.statement.latestReadyVersionId ?? null;
        return {
          id: d.id,
          campaignId: d.campaignId,
          statementId: d.statementId,
          statementVersionId: d.statementVersionId,
          versionNumber: d.statementVersion?.versionNumber ?? null,
          artifactStatus: d.statementVersion?.artifactStatus ?? null,
          latestReadyVersionId,
          isSuperseded: Boolean(
            latestReadyVersionId && latestReadyVersionId !== d.statementVersionId,
          ),
          statementNumber: d.statement.statementNumber,
        billingYearMonth: d.statement.billingYearMonth,
        patientName: d.patientName,
        recipientNameSnapshot: d.recipientNameSnapshot,
        recipientEmailSnapshot: d.recipientEmailSnapshot,
        isResend: d.isResend,
        resendSequence: d.resendSequence,
        resendReason: d.resendReason,
        queueStatus: d.queueStatus,
        deliveryStatus: d.deliveryStatus,
        provider: d.provider,
        providerMessageId: d.providerMessageId,
        attemptCount: d.attemptCount,
        triggerSource: d.triggerSource,
        lastAttemptedAt: d.lastAttemptedAt?.toISOString() ?? null,
        acceptedAt: d.acceptedAt?.toISOString() ?? null,
        deliveredAt: d.deliveredAt?.toISOString() ?? null,
        failureReason: d.failureReason,
        createdAt: d.createdAt.toISOString(),
        };
      }),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async retryFailedCampaignDeliveries(
    campaignId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const campaign = await this.prisma.emailCampaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign) {
      throw new NotFoundException(
        `Email campaign "${campaignId}" was not found.`,
      );
    }

    const now = new Date();
    let skippedSupersededCount = 0;
    const updated = await this.prisma.$transaction(async (tx) => {
      let retryWhere: Prisma.EmailDeliveryJobWhereInput = {
        campaignId,
        deliveryStatus: EmailDeliveryStatus.FAILED,
        patient: { statementEmailExcluded: false },
      };

      if (typeof tx.emailDeliveryJob?.findMany === 'function') {
        const failedJobs = await tx.emailDeliveryJob.findMany({
          where: retryWhere,
          select: {
            id: true,
            statementVersionId: true,
            statement: { select: { latestReadyVersionId: true } },
            statementVersion: { select: { artifactStatus: true } },
          },
        });
        const retryableIds: string[] = [];
        for (const job of failedJobs) {
          const latestId = job.statement?.latestReadyVersionId ?? null;
          const isReady =
            !job.statementVersion ||
            job.statementVersion.artifactStatus ===
              StatementArtifactStatus.READY;
          const isCurrent = !latestId || latestId === job.statementVersionId;
          if (isReady && isCurrent) {
            retryableIds.push(job.id);
          } else {
            skippedSupersededCount += 1;
          }
        }
        if (retryableIds.length === 0) {
          return 0;
        }
        retryWhere = {
          ...retryWhere,
          id: { in: retryableIds },
        };
      }

      const retried = await tx.emailDeliveryJob.updateMany({
        where: retryWhere,
        data: {
          queueStatus: JobQueueStatus.PENDING,
          deliveryStatus: EmailDeliveryStatus.PENDING,
          nextRunAt: now,
          lockedAt: null,
          lockExpiresAt: null,
          failureReason: null,
        },
      });

      if (retried.count > 0) {
        await tx.emailCampaign.update({
          where: { id: campaignId },
          data: {
            status: EmailCampaignStatus.PROCESSING,
            completedAt: null,
          },
        });
      }
      return retried.count;
    });

    const dispatch =
      updated > 0
        ? await this.dispatch.dispatchEmailWorker({
            skipCampaignEnsure: true,
            campaignId,
          })
        : null;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_EMAIL_FAILED_RETRIED',
      resourceType: 'EMAIL_CAMPAIGN',
      resourceId: campaignId,
      metadata: {
        retriedCount: updated,
        skippedSupersededCount,
        dispatched: dispatch?.dispatched ?? false,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { campaignId, retriedCount: updated, skippedSupersededCount, dispatch };
  }

  async sendCampaign(
    campaignId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const campaign = await this.prisma.emailCampaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign) {
      throw new NotFoundException(
        `Email campaign "${campaignId}" was not found.`,
      );
    }

    let pendingCount = await this.prisma.emailDeliveryJob.count({
      where: {
        campaignId,
        queueStatus: { in: [JobQueueStatus.PENDING, JobQueueStatus.RETRY] },
        deliveryStatus: EmailDeliveryStatus.PENDING,
      },
    });

    if (pendingCount === 0) {
      const priorDeliveries = await this.prisma.emailDeliveryJob.findMany({
        where: { campaignId },
        include: BATCH_JOB_INCLUDE,
        orderBy: { createdAt: 'asc' },
      });
      const latestCandidates =
        selectLatestVersionJobsPerStatement(priorDeliveries);
      const summary = evaluateBatchJobsEligibility(latestCandidates);

      let queuedFreshCount = 0;
      for (const entry of summary.evaluated) {
        if (!entry.decision.eligible) continue;

        const maxSeqRow = await this.prisma.emailDeliveryJob.findFirst({
          where: {
            statementVersionId: entry.statementVersionId,
            recipientEmailSnapshot: entry.decision.recipientEmail,
          },
          orderBy: { resendSequence: 'desc' },
          select: { resendSequence: true },
        });
        const nextSequence = maxSeqRow ? maxSeqRow.resendSequence + 1 : 1;
        const jobKey = `DELIVERY:${campaignId}:${entry.statementVersionId}:${entry.decision.recipientEmail}:resend${String(nextSequence)}`;

        try {
          await this.prisma.emailDeliveryJob.create({
            data: {
              campaignId,
              statementId: entry.statementId,
              statementVersionId: entry.statementVersionId,
              patientName: entry.patientName,
              recipientNameSnapshot: entry.decision.recipientName,
              recipientEmailSnapshot: entry.decision.recipientEmail,
              guardianVerifiedAtSnapshot: entry.decision.verifiedAt,
              idempotencyKey: jobKey,
              isResend: true,
              resendSequence: nextSequence,
              resendReason: 'Manual Admin Portal Send Campaign re-dispatch',
              queueStatus: JobQueueStatus.PENDING,
              deliveryStatus: EmailDeliveryStatus.PENDING,
              triggerSource: TriggerSource.MANUAL,
              initiatedById: actor.id,
            },
          });
          queuedFreshCount += 1;
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
        }
      }

      if (queuedFreshCount > 0) {
        pendingCount = queuedFreshCount;
        await this.prisma.emailCampaign.update({
          where: { id: campaignId },
          data: {
            pendingCount: queuedFreshCount,
            status: EmailCampaignStatus.PENDING,
            completedAt: null,
          },
        });
      }
    }

    const dispatch =
      pendingCount > 0
        ? await this.dispatch.dispatchEmailWorker({
            skipCampaignEnsure: true,
            campaignId,
          })
        : null;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_EMAIL_CAMPAIGN_DISPATCHED',
      resourceType: 'EMAIL_CAMPAIGN',
      resourceId: campaignId,
      metadata: {
        pendingCount,
        dispatched: dispatch?.dispatched ?? false,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { campaignId, pendingCount, dispatch };
  }

  /**
   * Authorizes an audited explicit resend by creating a brand-new immutable EmailDeliveryJob
   * with resend_sequence = max + 1 without modifying or deleting the original delivery row.
   */
  async authorizeManualResend(
    deliveryJobId: string,
    input: ResendEmailDeliveryInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const original = await this.prisma.emailDeliveryJob.findUnique({
      where: { id: deliveryJobId },
      include: {
        patient: {
          select: {
            patientName: true,
            patientId: true,
            guardianName: true,
            guardianEmail: true,
            guardianEmailVerified: true,
            guardianEmailVerifiedAt: true,
            statementEmailExcluded: true,
          },
        },
        statement: {
          select: {
            id: true,
            statementNumber: true,
            latestReadyVersionId: true,
          },
        },
        statementVersion: {
          select: {
            id: true,
            versionNumber: true,
            artifactStatus: true,
          },
        },
      },
    });
    if (!original) {
      throw new NotFoundException(
        `Email delivery record "${deliveryJobId}" was not found.`,
      );
    }

    if (
      original.deliveryStatus === EmailDeliveryStatus.PENDING ||
      original.deliveryStatus === EmailDeliveryStatus.PROCESSING
    ) {
      throw new ConflictException(
        'Cannot authorize resend while a delivery attempt is already queued or processing.',
      );
    }

    if (original.patient.statementEmailExcluded) {
      throw new BadRequestException(
        'Cannot resend because this guardian is excluded from statement email delivery.',
      );
    }
    const email = original.patient.guardianEmail?.trim().toLowerCase() ?? '';
    if (!email || !original.patient.guardianEmailVerified) {
      throw new BadRequestException(
        'Cannot resend because guardian email is missing or not verified by an Administrator.',
      );
    }

    // Never queue a PURGED or superseded statement version (POST-H3). Automatically
    // retarget to statement.latestReadyVersionId if it is READY; otherwise fail closed.
    let targetVersionId = original.statementVersionId;
    let targetVersionNumber: number | null =
      original.statementVersion?.versionNumber ?? null;
    let upgradedToLatestVersion = false;
    let resendReasonText = input.reason.trim();

    if (original.statementVersion) {
      const latestReadyId = original.statement?.latestReadyVersionId ?? null;
      const isOriginalReady =
        original.statementVersion.artifactStatus ===
        StatementArtifactStatus.READY;
      const isOriginalCurrent =
        !latestReadyId || latestReadyId === original.statementVersionId;

      if (!isOriginalReady || !isOriginalCurrent) {
        const latestVersion =
          latestReadyId &&
          typeof this.prisma.patientStatementVersion?.findUnique === 'function'
            ? await this.prisma.patientStatementVersion.findUnique({
                where: { id: latestReadyId },
                select: {
                  id: true,
                  versionNumber: true,
                  artifactStatus: true,
                },
              })
            : null;

        if (
          !latestVersion ||
          latestVersion.artifactStatus !== StatementArtifactStatus.READY
        ) {
          throw new ConflictException(
            'Cannot resend because this statement has no READY PDF artifact available. Please regenerate the statement first.',
          );
        }

        targetVersionId = latestVersion.id;
        targetVersionNumber = latestVersion.versionNumber;
        upgradedToLatestVersion = targetVersionId !== original.statementVersionId;
        if (upgradedToLatestVersion) {
          const suffix = ` [Upgraded to ready v${String(latestVersion.versionNumber)} from v${String(original.statementVersion.versionNumber)}]`;
          const maxBase = Math.max(0, 300 - suffix.length);
          resendReasonText = `${resendReasonText.slice(0, maxBase)}${suffix}`;

          const existingInFlight =
            typeof this.prisma.emailDeliveryJob?.findFirst === 'function'
              ? await this.prisma.emailDeliveryJob.findFirst({
                  where: {
                    statementVersionId: targetVersionId,
                    recipientEmailSnapshot: email,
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
                  select: { id: true },
                })
              : null;
          if (existingInFlight) {
            throw new ConflictException(
              `A delivery for the latest ready version (v${String(latestVersion.versionNumber)}) is already queued or processing for this guardian.`,
            );
          }
        }
      }
    }

    const latestSeqRow = await this.prisma.emailDeliveryJob.findFirst({
      where: {
        statementVersionId: targetVersionId,
        recipientEmailSnapshot: email,
      },
      orderBy: { resendSequence: 'desc' },
      select: { resendSequence: true },
    });
    const nextSequence = (latestSeqRow?.resendSequence ?? 0) + 1;
    const recipientNameSnapshot =
      original.patient.guardianName?.trim() || 'Parent / Guardian';

    const newJob = await this.prisma.$transaction(async (tx) => {
      const created = await tx.emailDeliveryJob.create({
        data: {
          campaignId: original.campaignId,
          statementId: original.statementId,
          statementVersionId: targetVersionId,
          patientName: original.patientName,
          recipientNameSnapshot,
          recipientEmailSnapshot: email,
          guardianVerifiedAtSnapshot:
            original.patient.guardianEmailVerifiedAt ?? new Date(),
          idempotencyKey: `DELIVERY:${original.campaignId}:${targetVersionId}:${email}:resend${String(nextSequence)}`,
          isResend: true,
          resendSequence: nextSequence,
          resendReason: resendReasonText.slice(0, 300),
          resendAuthorizedById: actor.id,
          queueStatus: JobQueueStatus.PENDING,
          deliveryStatus: EmailDeliveryStatus.PENDING,
          triggerSource: TriggerSource.MANUAL,
          initiatedById: actor.id,
        },
      });

      const campaignJobs = await tx.emailDeliveryJob.findMany({
        where: { campaignId: original.campaignId },
        select: { deliveryStatus: true },
      });
      const pending = campaignJobs.filter(
        (j) =>
          j.deliveryStatus === EmailDeliveryStatus.PENDING ||
          j.deliveryStatus === EmailDeliveryStatus.PROCESSING,
      ).length;

      await tx.emailCampaign.update({
        where: { id: original.campaignId },
        data: {
          pendingCount: pending,
          status: resolveEmailCampaignStatus({
            totalJobs: campaignJobs.length,
            pending,
            acceptedOrDelivered: campaignJobs.filter(
              (j) =>
                j.deliveryStatus === EmailDeliveryStatus.ACCEPTED ||
                j.deliveryStatus === EmailDeliveryStatus.SENT ||
                j.deliveryStatus === EmailDeliveryStatus.DELIVERED,
            ).length,
            failedOrBounced: campaignJobs.filter(
              (j) =>
                j.deliveryStatus === EmailDeliveryStatus.FAILED ||
                j.deliveryStatus === EmailDeliveryStatus.BOUNCED,
            ).length,
          }),
          completedAt: null,
        },
      });

      return created;
    });

    const dispatch = await this.dispatch.dispatchEmailWorker({
      skipCampaignEnsure: true,
      campaignId: newJob.campaignId,
      deliveryJobId: newJob.id,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_EMAIL_RESENT',
      resourceType: 'EMAIL_DELIVERY_JOB',
      resourceId: newJob.id,
      metadata: {
        originalDeliveryJobId: original.id,
        originalStatementVersionId: original.statementVersionId,
        campaignId: newJob.campaignId,
        statementVersionId: newJob.statementVersionId,
        upgradedToLatestVersion,
        patientId: original.patient.patientId,
        resendSequence: nextSequence,
        dispatched: dispatch.dispatched,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      deliveryJobId: newJob.id,
      campaignId: newJob.campaignId,
      statementVersionId: newJob.statementVersionId,
      versionNumber: targetVersionNumber,
      upgradedToLatestVersion,
      resendSequence: newJob.resendSequence,
      queueStatus: newJob.queueStatus,
      deliveryStatus: newJob.deliveryStatus,
      dispatch,
    };
  }

  async getQueuedDeliverySummary() {
    const now = new Date();
    const queuedRows = await this.prisma.emailDeliveryJob.findMany({
      where: {
        queueStatus: { in: [JobQueueStatus.PENDING, JobQueueStatus.RETRY] },
        deliveryStatus: EmailDeliveryStatus.PENDING,
      },
      select: {
        campaignId: true,
        nextRunAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const distinctCampaignIds: string[] = [];
    const seen = new Set<string>();
    let dueNowCount = 0;

    for (const row of queuedRows) {
      if (row.nextRunAt <= now) {
        dueNowCount += 1;
      }
      if (!seen.has(row.campaignId)) {
        seen.add(row.campaignId);
        distinctCampaignIds.push(row.campaignId);
      }
    }

    return {
      pendingOrRetryCount: queuedRows.length,
      dueNowCount,
      distinctCampaignCount: distinctCampaignIds.length,
      oldestQueuedAt: queuedRows[0]?.createdAt.toISOString() ?? null,
      campaignIds: distinctCampaignIds.slice(0, 10),
    };
  }

  async drainQueuedDeliveries(
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const summary = await this.getQueuedDeliverySummary();
    const dispatch =
      summary.dueNowCount > 0
        ? await this.dispatch.dispatchEmailWorker({ skipCampaignEnsure: true })
        : null;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_EMAIL_QUEUED_DRAIN_DISPATCHED',
      resourceType: 'EMAIL_DELIVERY_JOB',
      resourceId: null,
      metadata: {
        dueNowCount: summary.dueNowCount,
        pendingOrRetryCount: summary.pendingOrRetryCount,
        distinctCampaignCount: summary.distinctCampaignCount,
        dispatched: dispatch?.dispatched ?? false,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      ...summary,
      dispatch,
    };
  }

  async getGuardianEmailReadiness(query: GuardianEmailReadinessQuery) {
    const skip = (query.page - 1) * query.limit;
    const [
      items,
      totalPatients,
      verifiedCount,
      unverifiedWithEmailCount,
      excludedCount,
    ] = await Promise.all([
      this.prisma.patientAdmission.findMany({
        orderBy: { patientName: 'asc' },
        skip,
        take: query.limit,
        select: {
          patientName: true,
          patientId: true,
          admissionStatus: true,
          guardianEmail: true,
          guardianEmailVerified: true,
          statementEmailExcluded: true,
        },
      }),
      this.prisma.patientAdmission.count(),
      this.prisma.patientAdmission.count({
        where: {
          guardianEmailVerified: true,
          statementEmailExcluded: false,
        },
      }),
      this.prisma.patientAdmission.count({
        where: {
          guardianEmail: { not: null },
          NOT: { guardianEmail: '' },
          guardianEmailVerified: false,
        },
      }),
      this.prisma.patientAdmission.count({
        where: { statementEmailExcluded: true },
      }),
    ]);

    return {
      items,
      meta: {
        page: query.page,
        limit: query.limit,
        total: totalPatients,
        totalPages: Math.max(1, Math.ceil(totalPatients / query.limit)),
      },
      summary: {
        totalPatients,
        verifiedCount,
        unverifiedWithEmailCount,
        excludedCount,
      },
    };
  }

  async deleteQueuedCampaign(
    campaignId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const campaign = await this.prisma.emailCampaign.findUnique({
      where: { id: campaignId },
      include: {
        deliveries: {
          select: {
            id: true,
            deliveryStatus: true,
            queueStatus: true,
            lockExpiresAt: true,
            providerMessageId: true,
            acceptedAt: true,
          },
        },
      },
    });
    if (!campaign) {
      throw new NotFoundException(
        `Email campaign "${campaignId}" was not found.`,
      );
    }

    const now = new Date();
    const hasInFlightDelivery = campaign.deliveries.some(
      (d) =>
        (d.queueStatus === JobQueueStatus.PROCESSING ||
          d.deliveryStatus === EmailDeliveryStatus.PROCESSING) &&
        (!d.lockExpiresAt || d.lockExpiresAt > now),
    );
    if (hasInFlightDelivery) {
      throw new BadRequestException(
        'Cannot remove this email campaign while a delivery job is actively processing.',
      );
    }

    const hasNonRemovableStatus =
      campaign.status === EmailCampaignStatus.COMPLETED ||
      campaign.status === EmailCampaignStatus.PARTIAL_FAILURE ||
      campaign.status === EmailCampaignStatus.PROCESSING;
    const hasSentOrTerminalDeliveries = campaign.deliveries.some(
      (d) =>
        d.deliveryStatus === EmailDeliveryStatus.ACCEPTED ||
        d.deliveryStatus === EmailDeliveryStatus.SENT ||
        d.deliveryStatus === EmailDeliveryStatus.DELIVERED ||
        d.deliveryStatus === EmailDeliveryStatus.BOUNCED ||
        Boolean(d.providerMessageId) ||
        Boolean(d.acceptedAt),
    );
    if (hasNonRemovableStatus || hasSentOrTerminalDeliveries) {
      throw new ConflictException(
        'Completed, partially completed, processing, or already-sent email campaigns cannot be removed because their delivery audit history must be preserved.',
      );
    }

    await this.prisma.emailCampaign.delete({
      where: { id: campaignId },
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_EMAIL_CAMPAIGN_DELETED',
      resourceType: 'EMAIL_CAMPAIGN',
      resourceId: campaignId,
      metadata: {
        billingYearMonth: campaign.billingYearMonth,
        removedDeliveriesCount: campaign.deliveries.length,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      deleted: true,
      campaignId,
      removedDeliveriesCount: campaign.deliveries.length,
    };
  }
}
