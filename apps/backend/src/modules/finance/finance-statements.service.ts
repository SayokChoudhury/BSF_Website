import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  JobQueueStatus,
  Prisma,
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementBatchType,
  TriggerSource,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ObjectStorageService } from '../../infrastructure/storage/object-storage.service.js';
import { deserializeStatementSnapshotJson } from '../../workers/statement-snapshot-json.util.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import type { RequestClientInfo } from '../auth/auth.service.js';
import { computeFinanceSummary } from './finance-summary.util.js';
import type {
  AdHocStatementPreviewInput,
  GenerateStatementInput,
  ListBatchesQuery,
  ListStatementsQuery,
  RegenerateStatementInput,
  TriggerDischargeSettlementInput,
  TriggerMonthlyBatchInput,
} from './dto/finance-statements.dto.js';
import { calculatePatientStatementSnapshot } from './financial-statement-calculator.util.js';
import { GithubActionsDispatchService } from './github-actions-dispatch.service.js';
import {
  formatIstDateDdMmYyyy,
  formatIstDateMedium,
  formatIstYyyyMmDd,
  parseIstDateBoundary,
  resolveStatementPeriod,
} from './statement-period.util.js';
import { normalizePreviousTreatmentPeriods } from '../admissions/dto/admissions.dto.js';
import {
  buildStatementVersionDecimalFields,
  createSinglePatientStatementJobInDb,
  ensureMonthlyBatchInDb,
  filterTransactionsForStatement,
  loadStatementBrandingData,
  resolveSameMonthReadmissionCutoff,
} from './statement-queue.util.js';
import { compileStatementHtml } from './statement-template.util.js';

@Injectable()
export class FinanceStatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorageService,
    private readonly auditLogs: AuditLogsService,
    private readonly dispatch: GithubActionsDispatchService,
  ) {}

  async listStatements(query: ListStatementsQuery) {
    const where: Prisma.PatientStatementWhereInput = {
      ...(query.patientName ? { patientName: query.patientName } : {}),
      ...(query.billingYearMonth
        ? { billingYearMonth: query.billingYearMonth }
        : {}),
      ...(query.isFinalSettlement !== undefined
        ? { isFinalSettlement: query.isFinalSettlement }
        : {}),
    };
    const skip = (query.page - 1) * query.limit;

    const [items, total] = await Promise.all([
      this.prisma.patientStatement.findMany({
        where,
        include: {
          patient: {
            select: {
              patientId: true,
              admissionStatus: true,
              guardianEmail: true,
              guardianEmailVerified: true,
              statementEmailExcluded: true,
            },
          },
          versions: {
            orderBy: { versionNumber: 'desc' },
            select: {
              id: true,
              versionNumber: true,
              artifactStatus: true,
              regenerationReason: true,
              triggerSource: true,
              totalChargesInr: true,
              totalPaymentsInr: true,
              closingBalanceInr: true,
              outstandingAmountInr: true,
              generatedAt: true,
              createdAt: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.patientStatement.count({ where }),
    ]);

    return {
      items: items.map((s) => ({
        id: s.id,
        statementNumber: s.statementNumber,
        patientName: s.patientName,
        patientId: s.patient.patientId,
        admissionStatus: s.patient.admissionStatus,
        guardianEmail: s.patient.guardianEmail,
        guardianEmailVerified: s.patient.guardianEmailVerified,
        statementEmailExcluded: s.patient.statementEmailExcluded,
        periodType: s.periodType,
        billingYearMonth: s.billingYearMonth,
        periodStart: s.periodStart.toISOString(),
        periodEnd: s.periodEnd.toISOString(),
        isFinalSettlement: s.isFinalSettlement,
        currentVersion: s.currentVersion,
        latestReadyVersionId: s.latestReadyVersionId,
        hasReadyPdf: Boolean(
          s.latestReadyVersionId &&
            s.versions.some(
              (v) =>
                v.id === s.latestReadyVersionId &&
                v.artifactStatus === StatementArtifactStatus.READY,
            ),
        ),
        createdAt: s.createdAt.toISOString(),
        versions: s.versions.map((v) => ({
          id: v.id,
          versionNumber: v.versionNumber,
          artifactStatus: v.artifactStatus,
          regenerationReason: v.regenerationReason,
          triggerSource: v.triggerSource,
          totalChargesInr: v.totalChargesInr.toString(),
          totalPaymentsInr: v.totalPaymentsInr.toString(),
          closingBalanceInr: v.closingBalanceInr.toString(),
          outstandingAmountInr: v.outstandingAmountInr.toString(),
          generatedAt: v.generatedAt?.toISOString() ?? null,
          createdAt: v.createdAt.toISOString(),
        })),
      })),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async listBatches(query: ListBatchesQuery) {
    const skip = (query.page - 1) * query.limit;
    const batchJobsInclude = {
      jobs: {
        take: 3,
        orderBy: { createdAt: 'asc' as const },
        select: {
          statement: {
            select: {
              patientName: true,
              statementNumber: true,
              periodType: true,
              patient: { select: { patientId: true } },
            },
          },
        },
      },
    };

    type BatchListRow = {
      id: string;
      batchType: StatementBatchType;
      billingYearMonth: string | null;
      periodStart: Date;
      periodEnd: Date;
      triggerSource: TriggerSource;
      status: StatementBatchStatus;
      totalPatients: number;
      completedCount: number;
      failedCount: number;
      createdAt: Date;
      completedAt: Date | null;
      jobs?: Array<{
        statement: {
          patientName: string;
          statementNumber: string;
          periodType: string;
          patient?: { patientId: string | null } | null;
        };
      }>;
    };

    let pageItems: BatchListRow[];
    let total: number;

    if (query.status === StatementBatchStatus.COMPLETED) {
      const completed = await this.prisma.invoiceBatch.findMany({
        where: { status: StatementBatchStatus.COMPLETED },
        include: batchJobsInclude,
        orderBy: { createdAt: 'desc' },
        take: 5,
      });
      total = completed.length;
      pageItems = completed.slice(skip, skip + query.limit);
    } else if (query.status) {
      const where: Prisma.InvoiceBatchWhereInput = { status: query.status };
      const [items, count] = await Promise.all([
        this.prisma.invoiceBatch.findMany({
          where,
          include: batchJobsInclude,
          orderBy: { createdAt: 'desc' },
          skip,
          take: query.limit,
        }),
        this.prisma.invoiceBatch.count({ where }),
      ]);
      pageItems = items;
      total = count;
    } else {
      const [nonCompleted, latestCompleted] = await Promise.all([
        this.prisma.invoiceBatch.findMany({
          where: { status: { not: StatementBatchStatus.COMPLETED } },
          include: batchJobsInclude,
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.invoiceBatch.findMany({
          where: { status: StatementBatchStatus.COMPLETED },
          include: batchJobsInclude,
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
      ]);
      const combined = [...nonCompleted, ...latestCompleted].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      );
      total = combined.length;
      pageItems = combined.slice(skip, skip + query.limit);
    }

    return {
      items: pageItems.map((b) => {
        const jobs = b.jobs ?? [];
        const uniquePatientNames = [
          ...new Set(jobs.map((j) => j.statement.patientName).filter(Boolean)),
        ];
        const uniquePatientIds = [
          ...new Set(
            jobs
              .map((j) => j.statement.patient?.patientId ?? null)
              .filter((v): v is string => Boolean(v)),
          ),
        ];

        return {
          id: b.id,
          batchType: b.batchType,
          billingYearMonth: b.billingYearMonth,
          periodStart: b.periodStart.toISOString(),
          periodEnd: b.periodEnd.toISOString(),
          triggerSource: b.triggerSource,
          status: b.status,
          totalPatients: b.totalPatients,
          completedCount: b.completedCount,
          failedCount: b.failedCount,
          createdAt: b.createdAt.toISOString(),
          completedAt: b.completedAt?.toISOString() ?? null,
          patientName:
            uniquePatientNames.length === 1 && b.totalPatients <= 1
              ? uniquePatientNames[0]
              : null,
          patientId:
            uniquePatientIds.length === 1 && b.totalPatients <= 1
              ? uniquePatientIds[0]
              : null,
          statementNumber:
            jobs.length === 1 && b.totalPatients <= 1
              ? jobs[0].statement.statementNumber
              : null,
          periodType: jobs[0]?.statement.periodType ?? null,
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

  async getBatchDetail(batchId: string) {
    const batch = await this.prisma.invoiceBatch.findUnique({
      where: { id: batchId },
      include: {
        jobs: {
          orderBy: { createdAt: 'asc' },
          include: {
            statement: {
              select: {
                statementNumber: true,
                patientName: true,
                isFinalSettlement: true,
              },
            },
            statementVersion: {
              select: {
                versionNumber: true,
                artifactStatus: true,
              },
            },
          },
        },
      },
    });
    if (!batch) {
      throw new NotFoundException(`Invoice batch "${batchId}" was not found.`);
    }

    return {
      id: batch.id,
      batchType: batch.batchType,
      billingYearMonth: batch.billingYearMonth,
      periodStart: batch.periodStart.toISOString(),
      periodEnd: batch.periodEnd.toISOString(),
      triggerSource: batch.triggerSource,
      status: batch.status,
      totalPatients: batch.totalPatients,
      completedCount: batch.completedCount,
      failedCount: batch.failedCount,
      createdAt: batch.createdAt.toISOString(),
      completedAt: batch.completedAt?.toISOString() ?? null,
      jobs: batch.jobs.map((j) => ({
        id: j.id,
        jobType: j.jobType,
        statementId: j.statementId,
        statementVersionId: j.statementVersionId,
        statementNumber: j.statement.statementNumber,
        patientName: j.statement.patientName,
        isFinalSettlement: j.statement.isFinalSettlement,
        versionNumber: j.statementVersion.versionNumber,
        artifactStatus: j.statementVersion.artifactStatus,
        status: j.status,
        attemptCount: j.attemptCount,
        maxAttempts: j.maxAttempts,
        lastError: j.lastError,
        workerId: j.workerId ?? null,
        lockedAt: j.lockedAt?.toISOString() ?? null,
        lockExpiresAt: j.lockExpiresAt?.toISOString() ?? null,
        nextRunAt: j.nextRunAt.toISOString(),
        completedAt: j.completedAt?.toISOString() ?? null,
      })),
    };
  }

  async triggerMonthlyBatch(
    input: TriggerMonthlyBatchInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const referenceDate = input.referenceDate
      ? new Date(`${input.referenceDate}T06:00:00.000Z`)
      : new Date();

    const batchResult = await ensureMonthlyBatchInDb(this.prisma, {
      referenceDate,
      reissueExisting: true,
      triggerSource: TriggerSource.MANUAL,
      triggeredById: actor.id,
    });

    const pendingInBatch = await this.prisma.invoiceJob.count({
      where: {
        batchId: batchResult.batchId,
        status: { in: [JobQueueStatus.PENDING, JobQueueStatus.RETRY] },
      },
    });

    const dispatch =
      input.dispatchWorker && pendingInBatch > 0
        ? await this.dispatch.dispatchStatementWorker()
        : null;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_MONTHLY_BATCH_TRIGGERED',
      resourceType: 'INVOICE_BATCH',
      resourceId: batchResult.batchId,
      metadata: {
        billingYearMonth: batchResult.billingYearMonth,
        created: batchResult.created,
        totalQueuedJobs: batchResult.totalQueuedJobs,
        pendingInBatch,
        dispatched: dispatch?.dispatched ?? false,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      ...batchResult,
      pendingInBatch,
      dispatch,
    };
  }

  async generateSingleStatement(
    input: GenerateStatementInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const exists = await this.prisma.patientAdmission.findUnique({
      where: { patientName: input.patientName },
      select: {
        patientName: true,
        patientId: true,
        admissionDate: true,
        admissionStatus: true,
        dischargeDate: true,
        lastSettledCutoffAt: true,
        previousTreatmentPeriods: true,
        createdAt: true,
        guardianEmail: true,
        guardianEmailVerified: true,
      },
    });
    if (!exists) {
      throw new NotFoundException(
        `Admission record for patient "${input.patientName}" was not found.`,
      );
    }

    if (
      input.preset === 'discharge_final' &&
      exists.admissionStatus !== 'Discharged'
    ) {
      throw new BadRequestException(
        `Patient "${exists.patientName}" is not marked as Discharged yet (current status: ${exists.admissionStatus}). Final Discharge Cut-Off statements are only available after discharge.`,
      );
    }

    if (input.preset !== 'discharge_final') {
      const resolvedPeriod = resolveStatementPeriod({
        preset: input.preset,
        fromDate: input.fromDate,
        toDate: input.toDate,
        admissionDate: exists.admissionDate,
        dischargeDate: exists.dischargeDate,
        lastSettledCutoffAt: exists.lastSettledCutoffAt,
      });
      const admissionDateOnly = exists.admissionDate.toISOString().slice(0, 10);
      const periodStartDateOnly = formatIstYyyyMmDd(resolvedPeriod.periodStart);
      const periodEndDateOnly = formatIstYyyyMmDd(resolvedPeriod.periodEnd);
      const readmissionCutoff = resolveSameMonthReadmissionCutoff(exists);
      const txCountInPeriod =
        readmissionCutoff &&
        periodEndDateOnly >= readmissionCutoff.currentAdmissionIso
          ? filterTransactionsForStatement(
              await this.prisma.patientFinancialTransaction.findMany({
                where: {
                  patientName: exists.patientName,
                  transactionDate: {
                    gte: resolvedPeriod.periodStart,
                    lte: resolvedPeriod.periodEnd,
                  },
                },
                select: { transactionDate: true, createdAt: true },
              }),
              exists,
              resolvedPeriod,
            ).length
          : await this.prisma.patientFinancialTransaction.count({
              where: {
                patientName: exists.patientName,
                transactionDate: {
                  gte: resolvedPeriod.periodStart,
                  lte: resolvedPeriod.periodEnd,
                },
              },
            });
      if (txCountInPeriod === 0) {
        if (admissionDateOnly > periodEndDateOnly) {
          throw new BadRequestException(
            `Patient "${exists.patientName}" was admitted on ${admissionDateOnly}, which is after the selected statement period ending ${periodEndDateOnly}, and has no financial transactions in that period. Only patients admitted on or before the selected month/period (or with prior transactions in that period) can be queued.`,
          );
        }
        throw new BadRequestException(
          `No financial transactions exist for patient "${exists.patientName}" in the selected period (${periodStartDateOnly} to ${periodEndDateOnly}). Queue PDF requires at least 1 transaction in the selected period.`,
        );
      }
    }

    const queued = await createSinglePatientStatementJobInDb(this.prisma, {
      patientName: exists.patientName,
      preset: input.preset,
      fromDate: input.fromDate,
      toDate: input.toDate,
      isFinalSettlement: input.preset === 'discharge_final',
      triggerSource: TriggerSource.MANUAL,
      triggeredById: actor.id,
    });

    if (queued.alreadyPending) {
      return {
        ...queued,
        alreadyPending: true,
        dispatch: null,
        message:
          'A pending batch job already exists for this patient and time period. Duplicate batch request was ignored.',
      };
    }

    const dispatch = input.dispatchWorker
      ? await this.dispatch.dispatchStatementWorker({ maxJobs: 20 })
      : null;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_STATEMENT_GENERATED',
      resourceType: 'PATIENT_STATEMENT',
      resourceId: queued.statementId,
      metadata: {
        patientId: exists.patientId,
        batchId: queued.batchId,
        statementNumber: queued.statementNumber,
        preset: input.preset,
        dispatched: dispatch?.dispatched ?? false,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { ...queued, dispatch };
  }

  async regenerateStatement(
    statementId: string,
    input: RegenerateStatementInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const statement = await this.prisma.patientStatement.findUnique({
      where: { id: statementId },
      include: {
        patient: {
          select: {
            patientName: true,
            patientId: true,
            admissionDate: true,
            admissionStatus: true,
            assignedRoomBedNo: true,
            dischargeDate: true,
          },
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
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
        },
      },
    });
    if (!statement) {
      throw new NotFoundException(`Statement "${statementId}" was not found.`);
    }

    const latestArtifactStatus = statement.versions[0]?.artifactStatus;
    const isCurrentPending =
      statement.invoiceJobs.length > 0 ||
      latestArtifactStatus === StatementArtifactStatus.PENDING ||
      latestArtifactStatus === StatementArtifactStatus.GENERATING ||
      latestArtifactStatus === StatementArtifactStatus.UPLOADING;

    const samePeriodPending = isCurrentPending
      ? null
      : await this.prisma.invoiceJob.findFirst({
          where: {
            statement: {
              patientName: statement.patient.patientName,
              periodStart: statement.periodStart,
              periodEnd: statement.periodEnd,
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
          select: { id: true, batchId: true, statementId: true, statementVersionId: true },
        });

    if (isCurrentPending || samePeriodPending) {
      return {
        ignored: true,
        alreadyPending: true,
        created: false,
        statementId: samePeriodPending?.statementId ?? statement.id,
        batchId: samePeriodPending?.batchId ?? statement.invoiceJobs[0]?.batchId ?? null,
        message:
          'A pending statement for this patient and time period is already queued. No duplicate record or invoice was created.',
      };
    }

    const nextVersionNumber =
      (statement.versions[0]?.versionNumber ?? statement.currentVersion) + 1;
    const rawTransactions =
      await this.prisma.patientFinancialTransaction.findMany({
        where: { patientName: statement.patient.patientName },
        orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
      });
    const activeAdmission = statement.isFinalSettlement
      ? null
      : await this.prisma.patientAdmission.findUnique({
          where: { patientName: statement.patient.patientName },
          select: {
            admissionDate: true,
            admissionStatus: true,
            previousTreatmentPeriods: true,
            createdAt: true,
          },
        });
    const transactions =
      activeAdmission && !statement.isFinalSettlement
        ? filterTransactionsForStatement(rawTransactions, activeAdmission, {
            periodEnd: statement.periodEnd,
          })
        : rawTransactions;

    const periodLabel = `${formatIstDateDdMmYyyy(statement.periodStart)} – ${formatIstDateDdMmYyyy(statement.periodEnd)}`;
    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: statement.statementNumber,
      versionNumber: nextVersionNumber,
      generatedAt: new Date(),
      isFinalSettlement: statement.isFinalSettlement,
      patient: statement.patient,
      period: {
        preset: 'custom',
        billingYearMonth: statement.billingYearMonth,
        periodStart: statement.periodStart,
        periodEnd: statement.periodEnd,
        periodLabel,
        pillLabel: statement.isFinalSettlement
          ? 'Final Discharge Settlement'
          : `Regenerated (${periodLabel})`,
      },
      transactions,
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const batch = await tx.invoiceBatch.create({
        data: {
          idempotencyKey: `REGEN:${statement.id}:v${String(nextVersionNumber)}:${randomUUID().slice(0, 8)}`,
          batchType: StatementBatchType.INDIVIDUAL_MANUAL,
          billingYearMonth: statement.billingYearMonth,
          periodStart: statement.periodStart,
          periodEnd: statement.periodEnd,
          triggerSource: TriggerSource.MANUAL,
          triggeredById: actor.id,
          status: StatementBatchStatus.PENDING,
          totalPatients: 1,
        },
      });

      const version = await tx.patientStatementVersion.create({
        data: {
          statementId: statement.id,
          versionNumber: nextVersionNumber,
          regenerationReason: input.reason.trim(),
          triggerSource: TriggerSource.MANUAL,
          generatedById: actor.id,
          ...buildStatementVersionDecimalFields(snapshot),
        },
      });

      await tx.patientStatement.update({
        where: { id: statement.id },
        data: { currentVersion: nextVersionNumber },
      });

      const job = await tx.invoiceJob.create({
        data: {
          jobType: 'REGENERATE_STATEMENT',
          batchId: batch.id,
          statementId: statement.id,
          statementVersionId: version.id,
          idempotencyKey: `JOB:STATEMENT:${version.id}`,
        },
      });

      return {
        batchId: batch.id,
        statementId: statement.id,
        statementVersionId: version.id,
        versionNumber: version.versionNumber,
        jobId: job.id,
      };
    });

    const dispatch = input.dispatchWorker
      ? await this.dispatch.dispatchStatementWorker({ maxJobs: 20 })
      : null;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_STATEMENT_REGENERATED',
      resourceType: 'PATIENT_STATEMENT',
      resourceId: statement.id,
      metadata: {
        patientId: statement.patient.patientId,
        versionNumber: created.versionNumber,
        batchId: created.batchId,
        dispatched: dispatch?.dispatched ?? false,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { ...created, dispatch };
  }

  async previewStoredStatement(statementId: string) {
    const statement = await this.prisma.patientStatement.findUnique({
      where: { id: statementId },
      include: {
        patient: { select: { patientPhotoKey: true, patientPhotoUrl: true } },
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
        },
      },
    });
    const latestVersion = statement?.versions[0];
    if (!statement || !latestVersion) {
      throw new NotFoundException(`Statement "${statementId}" was not found.`);
    }

    const snapshot = deserializeStatementSnapshotJson(
      latestVersion.snapshotPayloadJson,
    );
    const [patientPhotoDataUri, branding] = await Promise.all([
      this.storage.fetchMediaObjectAsDataUri(statement.patient.patientPhotoKey, {
        fallbackUrl: statement.patient.patientPhotoUrl,
      }),
      loadStatementBrandingData(this.prisma, (key, url) =>
        this.storage.fetchMediaObjectAsDataUri(key, {
          allowIcon: true,
          fallbackUrl: url,
        }),
      ),
    ]);
    const { html } = compileStatementHtml({
      snapshot,
      patientPhotoDataUri,
      faviconLogoDataUri: branding.faviconLogoDataUri,
      chairmanName: branding.chairmanName,
      chairmanSignatureDataUri: branding.chairmanSignatureDataUri,
    });

    return {
      statementId: statement.id,
      statementNumber: statement.statementNumber,
      versionNumber: latestVersion.versionNumber,
      artifactStatus: latestVersion.artifactStatus,
      snapshot: latestVersion.snapshotPayloadJson,
      html,
    };
  }

  /**
   * DEC-07 Unstored Ad-Hoc Admin Print/Preview: computes live SF-REP-04 HTML & JSON cleanly
   * without persisting S3 files or database statement batches.
   */
  async buildAdHocPreview(
    input: AdHocStatementPreviewInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const patient = await this.prisma.patientAdmission.findUnique({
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
        patientPhotoKey: true,
        patientPhotoUrl: true,
      },
    });
    if (!patient) {
      throw new NotFoundException(
        `Admission record for patient "${input.patientName}" was not found.`,
      );
    }

    if (
      input.preset === 'discharge_final' &&
      patient.admissionStatus !== 'Discharged'
    ) {
      throw new BadRequestException(
        `Patient "${patient.patientName}" is not marked as Discharged yet (current status: ${patient.admissionStatus}). Final Discharge Cut-Off statements are only available after discharge.`,
      );
    }

    const period = resolveStatementPeriod({
      preset: input.preset,
      fromDate: input.fromDate,
      toDate: input.toDate,
      admissionDate: patient.admissionDate,
      dischargeDate: patient.dischargeDate,
      lastSettledCutoffAt: patient.lastSettledCutoffAt,
    });

    const isReadmittedPreview =
      normalizePreviousTreatmentPeriods(patient.previousTreatmentPeriods).length > 0;
    const previewEpisodeStart = parseIstDateBoundary(
      patient.admissionDate.toISOString().slice(0, 10),
      false,
    );
    const effectivePreviewPeriod =
      input.preset === 'discharge_final' &&
      isReadmittedPreview &&
      period.periodStart.getTime() < previewEpisodeStart.getTime()
        ? {
            ...period,
            periodStart: previewEpisodeStart,
            periodLabel: `${formatIstDateMedium(previewEpisodeStart)} – ${formatIstDateMedium(period.periodEnd)}`,
          }
        : period;

    const rawTransactions =
      await this.prisma.patientFinancialTransaction.findMany({
        where: { patientName: patient.patientName },
        orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
      });
    const transactions =
      input.preset === 'discharge_final'
        ? isReadmittedPreview
          ? rawTransactions.filter(
              (tx) => tx.transactionDate.getTime() >= previewEpisodeStart.getTime(),
            )
          : rawTransactions
        : filterTransactionsForStatement(rawTransactions, patient, effectivePreviewPeriod);

    const snapshot = calculatePatientStatementSnapshot({
      statementNumber: `PREVIEW-${patient.patientId}`,
      versionNumber: 1,
      generatedAt: new Date(),
      isFinalSettlement: input.preset === 'discharge_final',
      patient,
      period: effectivePreviewPeriod,
      transactions,
    });

    const [patientPhotoDataUri, branding] = await Promise.all([
      this.storage.fetchMediaObjectAsDataUri(patient.patientPhotoKey, {
        fallbackUrl: patient.patientPhotoUrl,
      }),
      loadStatementBrandingData(this.prisma, (key, url) =>
        this.storage.fetchMediaObjectAsDataUri(key, {
          allowIcon: true,
          fallbackUrl: url,
        }),
      ),
    ]);
    const { html } = compileStatementHtml({
      snapshot,
      patientPhotoDataUri,
      faviconLogoDataUri: branding.faviconLogoDataUri,
      chairmanName: branding.chairmanName,
      chairmanSignatureDataUri: branding.chairmanSignatureDataUri,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_STATEMENT_PREVIEWED',
      resourceType: 'PATIENT_ADMISSION',
      resourceId: patient.patientId,
      metadata: {
        patientId: patient.patientId,
        preset: input.preset,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      statementNumber: snapshot.statementNumber,
      periodLabel: snapshot.period.periodLabel,
      html,
    };
  }

  async mintStatementDownloadUrl(
    statementId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const statement = await this.prisma.patientStatement.findUnique({
      where: { id: statementId },
      include: {
        patient: { select: { patientId: true } },
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: { artifactStatus: true },
        },
      },
    });
    if (!statement) {
      throw new NotFoundException(`Statement "${statementId}" was not found.`);
    }

    const ready = statement.latestReadyVersionId
      ? await this.prisma.patientStatementVersion.findUnique({
          where: { id: statement.latestReadyVersionId },
        })
      : null;
    if (
      !ready ||
      ready.artifactStatus !== StatementArtifactStatus.READY ||
      !ready.storageBucket ||
      !ready.storageKey
    ) {
      const latestStatus =
        ready?.artifactStatus ?? statement.versions[0]?.artifactStatus;
      if (latestStatus === StatementArtifactStatus.PURGED) {
        throw new BadRequestException(
          'The stored PDF for this statement has been purged under retention policy. The financial snapshot remains preserved for preview or regeneration.',
        );
      }
      throw new BadRequestException(
        'PDF artifact for this statement is not ready in private storage yet.',
      );
    }

    const filename =
      ready.originalFilename ??
      `${statement.statementNumber}-v${String(ready.versionNumber)}.pdf`;

    const signed = await this.storage.createInvoicePresignedDownloadUrl({
      bucket: ready.storageBucket,
      key: ready.storageKey,
      filename,
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_STATEMENT_DOWNLOADED',
      resourceType: 'PATIENT_STATEMENT',
      resourceId: statement.id,
      metadata: {
        patientId: statement.patient.patientId,
        statementNumber: statement.statementNumber,
        versionNumber: ready.versionNumber,
        expiresInSeconds: signed.expiresInSeconds,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      statementId: statement.id,
      statementNumber: statement.statementNumber,
      versionNumber: ready.versionNumber,
      filename,
      sha256Checksum: ready.sha256Checksum,
      url: signed.url,
      expiresInSeconds: signed.expiresInSeconds,
    };
  }

  async retryFailedBatchJobs(
    batchId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const batch = await this.prisma.invoiceBatch.findUnique({
      where: { id: batchId },
    });
    if (!batch) {
      throw new NotFoundException(`Invoice batch "${batchId}" was not found.`);
    }

    const now = new Date();
    const retriedCount = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.invoiceJob.updateMany({
        where: { batchId, status: JobQueueStatus.FAILED },
        data: {
          status: JobQueueStatus.PENDING,
          attemptCount: 0,
          nextRunAt: now,
          lockedAt: null,
          lockExpiresAt: null,
          lastError: null,
        },
      });

      if (updated.count > 0) {
        await tx.invoiceBatch.update({
          where: { id: batchId },
          data: {
            status: StatementBatchStatus.PROCESSING,
            failedCount: 0,
            completedAt: null,
          },
        });
      }
      return updated.count;
    });

    const dispatch =
      retriedCount > 0 ? await this.dispatch.dispatchStatementWorker() : null;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_BATCH_FAILED_RETRIED',
      resourceType: 'INVOICE_BATCH',
      resourceId: batchId,
      metadata: {
        retriedCount,
        dispatched: dispatch?.dispatched ?? false,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { batchId, retriedCount, dispatch };
  }

  async deletePendingBatch(
    batchId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const batch = await this.prisma.invoiceBatch.findUnique({
      where: { id: batchId },
      include: {
        jobs: {
          select: {
            id: true,
            status: true,
            statementId: true,
            statementVersionId: true,
          },
        },
      },
    });
    if (!batch) {
      throw new NotFoundException(`Invoice batch "${batchId}" was not found.`);
    }

    if (batch.status === StatementBatchStatus.COMPLETED) {
      throw new BadRequestException(
        'Completed invoice batches cannot be deleted.',
      );
    }

    const removedJobsCount = await this.prisma.$transaction(async (tx) => {
      const statementIds = [...new Set(batch.jobs.map((j) => j.statementId))];
      const versionIds = [
        ...new Set(batch.jobs.map((j) => j.statementVersionId)),
      ];

      await tx.invoiceBatch.delete({ where: { id: batchId } });

      if (versionIds.length > 0) {
        await tx.patientStatementVersion.deleteMany({
          where: {
            id: { in: versionIds },
            artifactStatus: { not: StatementArtifactStatus.READY },
            invoiceJobs: { none: {} },
            emailDeliveries: { none: {} },
          },
        });
      }

      if (statementIds.length > 0) {
        await tx.patientStatement.deleteMany({
          where: {
            id: { in: statementIds },
            versions: { none: {} },
          },
        });
      }

      return batch.jobs.length;
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_PENDING_BATCH_DELETED',
      resourceType: 'INVOICE_BATCH',
      resourceId: batchId,
      metadata: {
        previousStatus: batch.status,
        billingYearMonth: batch.billingYearMonth,
        batchType: batch.batchType,
        removedJobsCount,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      deleted: true,
      batchId,
      removedJobsCount,
    };
  }

  async triggerDischargeSettlement(
    patientName: string,
    input: TriggerDischargeSettlementInput,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const patient = await this.prisma.patientAdmission.findUnique({
      where: { patientName },
      select: {
        patientName: true,
        patientId: true,
        admissionDate: true,
        admissionStatus: true,
        dischargeDate: true,
        previousTreatmentPeriods: true,
      },
    });
    if (!patient) {
      throw new NotFoundException(
        `Admission record for patient "${patientName}" was not found.`,
      );
    }

    const admissionDateOnly = patient.admissionDate.toISOString().slice(0, 10);
    const isReadmittedPatient =
      normalizePreviousTreatmentPeriods(patient.previousTreatmentPeriods).length > 0;
    const currentEpisodeStart = isReadmittedPatient
      ? parseIstDateBoundary(admissionDateOnly, false)
      : null;

    const scopedTransactions =
      await this.prisma.patientFinancialTransaction.findMany({
        where: {
          patientName: patient.patientName,
          ...(currentEpisodeStart
            ? { transactionDate: { gte: currentEpisodeStart } }
            : {}),
        },
        select: {
          transactionType: true,
          transactionAmountInr: true,
          status: true,
        },
      });

    if (scopedTransactions.length === 0) {
      throw new BadRequestException(
        isReadmittedPatient
          ? `No financial transactions found for "${patient.patientName}" in the current treatment period (from ${admissionDateOnly}). Final Discharge Settlement requires at least 1 transaction in the current treatment episode.`
          : `No financial transactions found for "${patient.patientName}". Final Discharge Settlement requires at least 1 transaction stored in the database.`,
      );
    }

    if (patient.admissionStatus !== 'Discharged') {
      const financeSummary = computeFinanceSummary(scopedTransactions);
      if (financeSummary.balanceDueInr > 0) {
        const formattedDue = financeSummary.balanceDueInr.toLocaleString(
          'en-IN',
          { minimumFractionDigits: 2, maximumFractionDigits: 2 },
        );
        throw new BadRequestException(
          `Patient "${patient.patientName}" has pending outstanding dues of ₹${formattedDue} and cannot be marked Discharged. Please clear pending dues first (advance credit is permitted).`,
        );
      }
    }

    const dischargeIso =
      input.dischargeDate ??
      patient.dischargeDate?.toISOString().slice(0, 10) ??
      formatIstYyyyMmDd(new Date());

    // Queue the settlement statement BEFORE mutating admission status so a
    // failed queue check never leaves the patient prematurely marked Discharged.
    let queued: Awaited<ReturnType<typeof createSinglePatientStatementJobInDb>>;
    try {
      queued = await createSinglePatientStatementJobInDb(this.prisma, {
        patientName: patient.patientName,
        preset: 'discharge_final',
        toDate: dischargeIso,
        isFinalSettlement: true,
        triggerSource: TriggerSource.DISCHARGE,
        triggeredById: actor.id,
      });
    } catch (err) {
      if (
        err instanceof BadRequestException ||
        err instanceof NotFoundException
      ) {
        throw err;
      }
      throw new BadRequestException(
        err instanceof Error
          ? err.message
          : 'Unable to generate final discharge settlement PDF.',
      );
    }

    if (patient.admissionStatus !== 'Discharged' || !patient.dischargeDate) {
      await this.prisma.patientAdmission.update({
        where: { patientName: patient.patientName },
        data: {
          admissionStatus: 'Discharged',
          dischargeDate: new Date(`${dischargeIso}T00:00:00.000Z`),
          updatedById: actor.id,
        },
      });
    }

    const dispatch =
      queued.created && input.dispatchWorker
        ? await this.dispatch.dispatchStatementWorker({ maxJobs: 20 })
        : null;

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_DISCHARGE_SETTLEMENT_CREATED',
      resourceType: 'PATIENT_STATEMENT',
      resourceId: queued.statementId,
      metadata: {
        patientId: patient.patientId,
        statementNumber: queued.statementNumber,
        batchId: queued.batchId,
        created: queued.created,
        dischargeDate: dischargeIso,
        dispatched: dispatch?.dispatched ?? false,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return { ...queued, dischargeDate: dischargeIso, dispatch };
  }

  async deleteStatement(
    statementId: string,
    actor: AuthenticatedUserView,
    clientInfo: RequestClientInfo,
  ) {
    const statement = await this.prisma.patientStatement.findUnique({
      where: { id: statementId },
      include: {
        patient: { select: { patientId: true } },
        invoiceJobs: {
          select: { id: true, batchId: true, status: true },
        },
        emailDeliveries: {
          select: { id: true, queueStatus: true },
        },
      },
    });
    if (!statement) {
      throw new NotFoundException(`Statement "${statementId}" was not found.`);
    }

    const hasActiveProcessing =
      statement.invoiceJobs.some(
        (j) => j.status === JobQueueStatus.PROCESSING,
      ) ||
      statement.emailDeliveries.some(
        (d) => d.queueStatus === JobQueueStatus.PROCESSING,
      );
    if (hasActiveProcessing) {
      throw new BadRequestException(
        'Cannot remove this statement while a PDF or email worker job is actively processing.',
      );
    }

    const candidateBatchIds = [
      ...new Set(statement.invoiceJobs.map((j) => j.batchId)),
    ];

    await this.prisma.$transaction(async (tx) => {
      await tx.emailDeliveryJob.deleteMany({
        where: { statementId },
      });
      await tx.patientStatement.delete({
        where: { id: statementId },
      });

      if (candidateBatchIds.length > 0) {
        await tx.invoiceBatch.deleteMany({
          where: {
            id: { in: candidateBatchIds },
            batchType: StatementBatchType.INDIVIDUAL_MANUAL,
            jobs: { none: {} },
            emailCampaigns: { none: {} },
          },
        });
      }
    });

    await this.auditLogs.record({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'FINANCE_STATEMENT_DELETED',
      resourceType: 'PATIENT_STATEMENT',
      resourceId: statementId,
      metadata: {
        patientId: statement.patient.patientId,
        statementNumber: statement.statementNumber,
        removedEmailDeliveries: statement.emailDeliveries.length,
        removedInvoiceJobs: statement.invoiceJobs.length,
      },
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });

    return {
      deleted: true,
      statementId,
      statementNumber: statement.statementNumber,
    };
  }
}
