import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  EmailCampaignStatus,
  EmailDeliveryStatus,
  JobQueueStatus,
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementBatchType,
  StatementPeriodType,
  TriggerSource,
} from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { FinanceEmailService } from '../../src/modules/finance/finance-email.service.js';
import { FinanceStatementsService } from '../../src/modules/finance/finance-statements.service.js';
import type { GithubActionsDispatchService } from '../../src/modules/finance/github-actions-dispatch.service.js';
import { ensureMonthlyBatchInDb } from '../../src/modules/finance/statement-queue.util.js';
import { EmailCampaignProcessor } from '../../src/workers/email-campaign.processor.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

function makeBatchRow(
  id: string,
  status: StatementBatchStatus,
  createdAtIso: string,
  overrides?: {
    batchType?: StatementBatchType;
    totalPatients?: number;
    jobs?: Array<{
      statement: {
        patientName: string;
        statementNumber: string;
        periodType: string;
        patient?: { patientId: string | null } | null;
      };
    }>;
  },
) {
  const totalPatients = overrides?.totalPatients ?? 2;
  return {
    id,
    batchType: overrides?.batchType ?? StatementBatchType.MONTHLY,
    billingYearMonth: '2026-11',
    periodStart: new Date('2026-11-01T00:00:00.000Z'),
    periodEnd: new Date('2026-11-30T23:59:59.999Z'),
    triggerSource: TriggerSource.MANUAL,
    status,
    totalPatients,
    completedCount: status === StatementBatchStatus.COMPLETED ? totalPatients : 0,
    failedCount: status === StatementBatchStatus.FAILED ? totalPatients : 0,
    createdAt: new Date(createdAtIso),
    completedAt:
      status === StatementBatchStatus.COMPLETED
        ? new Date(createdAtIso)
        : null,
    jobs: overrides?.jobs ?? [],
  };
}

const actor: AuthenticatedUserView = {
  id: 'admin-1',
  email: 'admin@bsf.local',
  fullName: 'Test Admin',
  isActive: true,
  roles: ['ADMIN'],
  permissions: ['finance:statements:read', 'finance:statements:generate'],
};

const clientInfo = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('Statement Batches List, Non-Completed Delete & Detail Inspection', () => {
  it('lists all non-COMPLETED batches plus the 5 latest COMPLETED batches sorted chronologically with patient context', async () => {
    const nonCompleted = [
      makeBatchRow('proc-1', StatementBatchStatus.PROCESSING, '2026-12-17T08:00:00.000Z', {
        batchType: StatementBatchType.INDIVIDUAL_MANUAL,
        totalPatients: 1,
        jobs: [
          {
            statement: {
              patientName: 'Rohan Chatterjee',
              statementNumber: 'BSF-STMT-202611-0001-9C14C7',
              periodType: 'CUSTOM',
              patient: { patientId: 'BSF-PAT-2026-0412' },
            },
          },
        ],
      }),
      makeBatchRow('pend-1', StatementBatchStatus.PENDING, '2026-12-15T08:00:00.000Z'),
    ];
    const latestFiveCompleted = [
      makeBatchRow('comp-1', StatementBatchStatus.COMPLETED, '2026-12-16T08:00:00.000Z'),
      makeBatchRow('comp-2', StatementBatchStatus.COMPLETED, '2026-12-14T08:00:00.000Z'),
      makeBatchRow('comp-3', StatementBatchStatus.COMPLETED, '2026-12-13T08:00:00.000Z'),
      makeBatchRow('comp-4', StatementBatchStatus.COMPLETED, '2026-12-12T08:00:00.000Z'),
      makeBatchRow('comp-5', StatementBatchStatus.COMPLETED, '2026-12-11T08:00:00.000Z'),
    ];

    const findMany = vi
      .fn()
      .mockResolvedValueOnce(nonCompleted)
      .mockResolvedValueOnce(latestFiveCompleted);

    const service = new FinanceStatementsService(
      { invoiceBatch: { findMany } } as unknown as PrismaService,
      {} as ObjectStorageService,
      {} as AuditLogsService,
      {} as GithubActionsDispatchService,
    );

    const res = await service.listBatches({ page: 1, limit: 100 });

    expect(findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { status: { not: StatementBatchStatus.COMPLETED } },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { status: StatementBatchStatus.COMPLETED },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    );
    expect(res.items.map((b) => b.id)).toEqual([
      'proc-1',
      'comp-1',
      'pend-1',
      'comp-2',
      'comp-3',
      'comp-4',
      'comp-5',
    ]);
    expect(res.items[0]).toMatchObject({
      patientName: 'Rohan Chatterjee',
      patientId: 'BSF-PAT-2026-0412',
      statementNumber: 'BSF-STMT-202611-0001-9C14C7',
      periodType: 'CUSTOM',
    });
    expect(res.items[1]).toMatchObject({
      patientName: null,
      patientId: null,
      statementNumber: null,
    });
    expect(res.meta.total).toBe(7);
  });

  it('allows deleting PROCESSING / FAILED batches cleanly while rejecting COMPLETED batches', async () => {
    const deleteBatch = vi.fn().mockResolvedValue({});
    const deleteManyVersions = vi.fn().mockResolvedValue({ count: 1 });
    const deleteManyStatements = vi.fn().mockResolvedValue({ count: 1 });
    const recordAudit = vi.fn().mockResolvedValue(undefined);

    const prismaMock = {
      invoiceBatch: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'batch-proc',
            status: StatementBatchStatus.PROCESSING,
            billingYearMonth: '2026-11',
            batchType: StatementBatchType.MONTHLY,
            jobs: [
              {
                id: 'job-1',
                status: JobQueueStatus.PROCESSING,
                statementId: 'stmt-1',
                statementVersionId: 'ver-1',
              },
            ],
          })
          .mockResolvedValueOnce({
            id: 'batch-done',
            status: StatementBatchStatus.COMPLETED,
            billingYearMonth: '2026-11',
            batchType: StatementBatchType.MONTHLY,
            jobs: [],
          }),
      },
      $transaction: vi.fn(
        async (
          cb: (tx: {
            invoiceBatch: { delete: typeof deleteBatch };
            patientStatementVersion: { deleteMany: typeof deleteManyVersions };
            patientStatement: { deleteMany: typeof deleteManyStatements };
          }) => Promise<number>,
        ) =>
          cb({
            invoiceBatch: { delete: deleteBatch },
            patientStatementVersion: { deleteMany: deleteManyVersions },
            patientStatement: { deleteMany: deleteManyStatements },
          }),
      ),
    } as unknown as PrismaService;

    const service = new FinanceStatementsService(
      prismaMock,
      {} as ObjectStorageService,
      { record: recordAudit } as unknown as AuditLogsService,
      {} as GithubActionsDispatchService,
    );

    const deleted = await service.deletePendingBatch(
      'batch-proc',
      actor,
      clientInfo,
    );
    expect(deleted).toEqual({
      deleted: true,
      batchId: 'batch-proc',
      removedJobsCount: 1,
    });
    expect(deleteBatch).toHaveBeenCalledWith({ where: { id: 'batch-proc' } });
    expect(deleteManyVersions).toHaveBeenCalledWith({
      where: {
        id: { in: ['ver-1'] },
        artifactStatus: { not: StatementArtifactStatus.READY },
        invoiceJobs: { none: {} },
        emailDeliveries: { none: {} },
      },
    });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_PENDING_BATCH_DELETED',
        resourceId: 'batch-proc',
        metadata: expect.objectContaining({
          previousStatus: StatementBatchStatus.PROCESSING,
        }),
      }),
    );

    await expect(
      service.deletePendingBatch('batch-done', actor, clientInfo),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns workerId, lock timestamps, and error metadata from getBatchDetail for non-COMPLETED batches', async () => {
    const now = new Date('2026-12-17T07:00:00.000Z');
    const lockExpires = new Date('2026-12-17T07:05:00.000Z');

    const prismaMock = {
      invoiceBatch: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-proc',
          batchType: StatementBatchType.MONTHLY,
          billingYearMonth: '2026-11',
          periodStart: new Date('2026-11-01T00:00:00.000Z'),
          periodEnd: new Date('2026-11-30T23:59:59.999Z'),
          triggerSource: TriggerSource.MANUAL,
          status: StatementBatchStatus.PROCESSING,
          totalPatients: 1,
          completedCount: 0,
          failedCount: 0,
          createdAt: now,
          completedAt: null,
          jobs: [
            {
              id: 'job-1',
              jobType: 'MONTHLY_STATEMENT',
              statementId: 'stmt-1',
              statementVersionId: 'ver-1',
              status: JobQueueStatus.PROCESSING,
              attemptCount: 1,
              maxAttempts: 5,
              lastError: null,
              workerId: 'gha-12345-1',
              lockedAt: now,
              lockExpiresAt: lockExpires,
              nextRunAt: now,
              completedAt: null,
              statement: {
                statementNumber: 'BSF-STMT-202611-0001-AAA111',
                patientName: 'Synthetic Patient',
                isFinalSettlement: false,
              },
              statementVersion: {
                versionNumber: 1,
                artifactStatus: StatementArtifactStatus.GENERATING,
              },
            },
          ],
        }),
      },
    } as unknown as PrismaService;

    const service = new FinanceStatementsService(
      prismaMock,
      {} as ObjectStorageService,
      {} as AuditLogsService,
      {} as GithubActionsDispatchService,
    );

    const detail = await service.getBatchDetail('batch-proc');
    expect(detail.status).toBe(StatementBatchStatus.PROCESSING);
    expect(detail.jobs[0]).toMatchObject({
      workerId: 'gha-12345-1',
      lockedAt: now.toISOString(),
      lockExpiresAt: lockExpires.toISOString(),
      status: JobQueueStatus.PROCESSING,
    });
  });

  it('catches up newly verified patients on an existing monthly batch and supports billingYearMonth override', async () => {
    const updateBatch = vi.fn().mockResolvedValue({
      id: 'batch-2026-12',
      status: StatementBatchStatus.PENDING,
      totalPatients: 2,
    });
    const createStatement = vi.fn().mockResolvedValue({
      id: 'stmt-new',
      statementNumber: 'BSF-STMT-202612-0002-111111',
    });
    const createVersion = vi.fn().mockResolvedValue({ id: 'ver-new' });
    const createJob = vi.fn().mockResolvedValue({ id: 'job-new' });

    const prismaMock = {
      invoiceBatch: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'batch-2026-12',
          billingYearMonth: '2026-12',
          status: StatementBatchStatus.COMPLETED,
          totalPatients: 1,
        }),
        update: updateBatch,
      },
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([
          {
            patientName: 'Already Billed Patient',
            patientId: 'BSF-PAT-0001',
            admissionDate: new Date('2026-12-05T00:00:00.000Z'),
            admissionStatus: 'Active',
            assignedRoomBedNo: 'A-1',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            guardianEmail: 'g1@example.com',
          },
          {
            patientName: 'Newly Verified Patient',
            patientId: 'BSF-PAT-0002',
            admissionDate: new Date('2026-12-10T00:00:00.000Z'),
            admissionStatus: 'Admitted',
            assignedRoomBedNo: 'A-2',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            guardianEmail: 'g2@example.com',
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      patientStatement: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ id: 'stmt-existing' })
          .mockResolvedValueOnce(null),
      },
      invoiceJob: {
        count: vi.fn().mockResolvedValue(2),
      },
      $transaction: vi.fn(
        async (
          cb: (tx: {
            patientStatement: { create: typeof createStatement };
            patientStatementVersion: { create: typeof createVersion };
            invoiceJob: { create: typeof createJob };
          }) => Promise<unknown>,
        ) =>
          cb({
            patientStatement: { create: createStatement },
            patientStatementVersion: { create: createVersion },
            invoiceJob: { create: createJob },
          }),
      ),
    } as unknown as Parameters<typeof ensureMonthlyBatchInDb>[0];

    const res = await ensureMonthlyBatchInDb(prismaMock, {
      billingYearMonth: '2026-12',
      triggerSource: TriggerSource.CRON,
    });

    expect(res.billingYearMonth).toBe('2026-12');
    expect(res.created).toBe(false);
    expect(res.newlyQueuedJobs).toBe(1);
    expect(res.totalQueuedJobs).toBe(2);
    expect(res.status).toBe(StatementBatchStatus.PENDING);
    expect(createJob).toHaveBeenCalledTimes(1);
    expect(updateBatch).toHaveBeenCalledWith({
      where: { id: 'batch-2026-12' },
      data: {
        totalPatients: 2,
        status: StatementBatchStatus.PENDING,
        completedAt: null,
      },
    });
  });

  it('syncs newly ready statements onto an existing monthly email campaign without duplicating prior deliveries', async () => {
    const createDelivery = vi.fn().mockResolvedValue({ id: 'edj-2' });
    const updateCampaign = vi.fn().mockResolvedValue({
      id: 'camp-1',
      batchId: 'batch-1',
      billingYearMonth: '2026-12',
      totalRecipients: 2,
      verifiedRecipients: 2,
      excludedRecipients: 0,
      status: EmailCampaignStatus.PENDING,
    });

    const prismaMock = {
      invoiceBatch: {
        findMany: vi.fn().mockResolvedValue([{ id: 'batch-1' }]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-1',
          billingYearMonth: '2026-12',
        }),
      },
      emailCampaign: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'camp-1',
          batchId: 'batch-1',
          billingYearMonth: '2026-12',
          totalRecipients: 1,
          verifiedRecipients: 1,
          excludedRecipients: 0,
          status: EmailCampaignStatus.COMPLETED,
          deliveries: [{ statementVersionId: 'ver-already' }],
        }),
        update: updateCampaign,
      },
      invoiceJob: {
        findMany: vi.fn().mockResolvedValue([
          {
            statementId: 'stmt-1',
            statementVersionId: 'ver-already',
            statement: {
              statementNumber: 'BSF-STMT-202612-0001-AAA111',
              isFinalSettlement: false,
              periodType: StatementPeriodType.MONTHLY,
              patient: {
                patientName: 'Patient One',
                patientId: 'BSF-PAT-0001',
                admissionStatus: 'Admitted',
                guardianName: 'Guardian One',
                guardianEmail: 'g1@example.com',
                guardianEmailVerified: true,
                guardianEmailVerifiedAt: new Date(),
                statementEmailExcluded: false,
              },
            },
            statementVersion: {
              id: 'ver-already',
              artifactStatus: StatementArtifactStatus.READY,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'k1',
              outstandingAmountInr: '100.00',
            },
          },
          {
            statementId: 'stmt-2',
            statementVersionId: 'ver-new',
            statement: {
              statementNumber: 'BSF-STMT-202612-0002-BBB222',
              isFinalSettlement: false,
              periodType: StatementPeriodType.MONTHLY,
              patient: {
                patientName: 'Patient Two',
                patientId: 'BSF-PAT-0002',
                admissionStatus: 'Active',
                guardianName: 'Guardian Two',
                guardianEmail: 'g2@example.com',
                guardianEmailVerified: true,
                guardianEmailVerifiedAt: new Date(),
                statementEmailExcluded: false,
              },
            },
            statementVersion: {
              id: 'ver-new',
              artifactStatus: StatementArtifactStatus.READY,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'k2',
              outstandingAmountInr: '200.00',
            },
          },
        ]),
      },
      emailDeliveryJob: {
        create: createDelivery,
        count: vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2),
      },
    } as unknown as WorkerPrismaService;

    const processor = new EmailCampaignProcessor(prismaMock);
    const results = await processor.ensureCampaignsForReadyMonthlyBatches({
      billingYearMonth: '2026-12',
    });

    expect(createDelivery).toHaveBeenCalledTimes(1);
    expect(createDelivery).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campaignId: 'camp-1',
        statementVersionId: 'ver-new',
        recipientEmailSnapshot: 'g2@example.com',
        queueStatus: JobQueueStatus.PENDING,
        deliveryStatus: EmailDeliveryStatus.PENDING,
      }),
    });
    expect(updateCampaign).toHaveBeenCalled();
    expect(results[0].status).toBe(EmailCampaignStatus.PENDING);
  });

  it('creates a brand-new monthly batch and reissues newer version (v2) when reissueExisting=true even after cron batch completed', async () => {
    const createBatch = vi.fn().mockResolvedValue({
      id: 'batch-2026-12-reissued',
      billingYearMonth: '2026-12',
      status: StatementBatchStatus.PENDING,
      totalPatients: 0,
    });
    const createVersion = vi.fn().mockResolvedValue({ id: 'ver-v2' });
    const updateStatement = vi.fn().mockResolvedValue({ id: 'stmt-existing' });
    const createJob = vi.fn().mockResolvedValue({ id: 'job-v2' });
    const updateBatch = vi.fn().mockResolvedValue({
      id: 'batch-2026-12-reissued',
      status: StatementBatchStatus.PENDING,
      totalPatients: 1,
    });

    const queuePrismaMock = {
      invoiceBatch: {
        // No PENDING/PROCESSING batch currently active (prior cron batch is COMPLETED)
        findFirst: vi.fn().mockResolvedValue(null),
        create: createBatch,
        update: updateBatch,
      },
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([
          {
            patientName: 'Reissued Patient',
            patientId: 'BSF-PAT-0001',
            admissionDate: new Date('2026-12-05T00:00:00.000Z'),
            admissionStatus: 'Active',
            assignedRoomBedNo: 'A-1',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            guardianEmail: 'g1@example.com',
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      patientStatement: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'stmt-existing',
          statementNumber: 'BSF-STMT-202612-0001-AAA111',
          currentVersion: 1,
          versions: [
            { versionNumber: 1, artifactStatus: StatementArtifactStatus.READY },
          ],
          invoiceJobs: [],
        }),
      },
      invoiceJob: {
        count: vi.fn().mockResolvedValue(1),
      },
      $transaction: vi.fn(
        async (
          cb: (tx: {
            patientStatementVersion: { create: typeof createVersion };
            patientStatement: { update: typeof updateStatement };
            invoiceJob: { create: typeof createJob };
          }) => Promise<unknown>,
        ) =>
          cb({
            patientStatementVersion: { create: createVersion },
            patientStatement: { update: updateStatement },
            invoiceJob: { create: createJob },
          }),
      ),
    } as unknown as Parameters<typeof ensureMonthlyBatchInDb>[0];

    const queueRes = await ensureMonthlyBatchInDb(queuePrismaMock, {
      billingYearMonth: '2026-12',
      reissueExisting: true,
      triggerSource: TriggerSource.MANUAL,
    });

    expect(queueRes.created).toBe(true);
    expect(queueRes.batchId).toBe('batch-2026-12-reissued');
    expect(queueRes.newlyQueuedJobs).toBe(1);
    expect(queueRes.reissuedExistingStatements).toBe(1);
    expect(createBatch).toHaveBeenCalledWith({
      data: expect.objectContaining({
        idempotencyKey: expect.stringMatching(/^MONTHLY:2026-12:[0-9a-f]{8}$/),
        batchType: StatementBatchType.MONTHLY_MANUAL,
      }),
    });
    expect(createVersion).toHaveBeenCalledWith({
      data: expect.objectContaining({
        statementId: 'stmt-existing',
        versionNumber: 2,
      }),
    });
    expect(updateStatement).toHaveBeenCalledWith({
      where: { id: 'stmt-existing' },
      data: { currentVersion: 2 },
    });

    // When both v1 and v2 jobs exist in batch, fresh campaign sends ONLY v2
    const createDelivery = vi.fn().mockResolvedValue({ id: 'edj-v2' });
    const emailPrismaMock = {
      invoiceBatch: {
        findMany: vi.fn().mockResolvedValue([{ id: 'batch-2026-12-reissued' }]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-2026-12-reissued',
          billingYearMonth: '2026-12',
        }),
      },
      emailCampaign: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'camp-fresh',
          batchId: 'batch-2026-12-reissued',
          billingYearMonth: '2026-12',
        }),
        update: vi.fn().mockResolvedValue({
          id: 'camp-fresh',
          batchId: 'batch-2026-12-reissued',
          billingYearMonth: '2026-12',
          totalRecipients: 1,
          verifiedRecipients: 1,
          excludedRecipients: 0,
          status: EmailCampaignStatus.PENDING,
        }),
      },
      invoiceJob: {
        findMany: vi.fn().mockResolvedValue([
          {
            statementId: 'stmt-existing',
            statementVersionId: 'ver-v1',
            statement: {
              statementNumber: 'BSF-STMT-202612-0001-AAA111',
              isFinalSettlement: false,
              periodType: StatementPeriodType.MONTHLY,
              patient: {
                patientName: 'Reissued Patient',
                patientId: 'BSF-PAT-0001',
                admissionStatus: 'Active',
                guardianName: 'Guardian One',
                guardianEmail: 'g1@example.com',
                guardianEmailVerified: true,
                guardianEmailVerifiedAt: new Date(),
                statementEmailExcluded: false,
              },
            },
            statementVersion: {
              id: 'ver-v1',
              versionNumber: 1,
              artifactStatus: StatementArtifactStatus.READY,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'v1.pdf',
              outstandingAmountInr: '100.00',
            },
          },
          {
            statementId: 'stmt-existing',
            statementVersionId: 'ver-v2',
            statement: {
              statementNumber: 'BSF-STMT-202612-0001-AAA111',
              isFinalSettlement: false,
              periodType: StatementPeriodType.MONTHLY,
              patient: {
                patientName: 'Reissued Patient',
                patientId: 'BSF-PAT-0001',
                admissionStatus: 'Active',
                guardianName: 'Guardian One',
                guardianEmail: 'g1@example.com',
                guardianEmailVerified: true,
                guardianEmailVerifiedAt: new Date(),
                statementEmailExcluded: false,
              },
            },
            statementVersion: {
              id: 'ver-v2',
              versionNumber: 2,
              artifactStatus: StatementArtifactStatus.READY,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'v2.pdf',
              outstandingAmountInr: '150.00',
            },
          },
        ]),
      },
      emailDeliveryJob: {
        create: createDelivery,
      },
    } as unknown as WorkerPrismaService;

    const processor = new EmailCampaignProcessor(emailPrismaMock);
    await processor.ensureCampaignsForReadyMonthlyBatches({
      billingYearMonth: '2026-12',
    });

    expect(createDelivery).toHaveBeenCalledTimes(1);
    expect(createDelivery).toHaveBeenCalledWith({
      data: expect.objectContaining({
        statementVersionId: 'ver-v2',
      }),
    });
  });

  it('creates a new campaign (resendSequence+1) and re-dispatches completed campaigns cleanly from Admin UI triggers', async () => {
    const createCampaignMock = vi.fn().mockResolvedValue({ id: 'camp-manual-2' });
    const updateCampaignMock = vi.fn().mockResolvedValue({
      id: 'camp-manual-2',
      status: EmailCampaignStatus.PENDING,
      totalRecipients: 1,
      verifiedRecipients: 1,
      excludedRecipients: 0,
    });
    const createDeliveryMock = vi.fn().mockResolvedValue({ id: 'edj-manual-resend' });
    const dispatchEmailMock = vi.fn().mockResolvedValue({
      configured: true,
      dispatched: true,
      workflowFile: 'financial-email-worker.yml',
      targetEnvironment: 'preprod',
      message: 'Dispatched',
    });

    const jobCandidate = {
      statementId: 'stmt-1',
      statementVersionId: 'ver-1',
      statement: {
        statementNumber: 'BSF-STMT-202612-0001-AAA111',
        isFinalSettlement: false,
        periodType: StatementPeriodType.MONTHLY,
        patient: {
          patientName: 'Patient One',
          patientId: 'BSF-PAT-0001',
          admissionStatus: 'Active',
          guardianName: 'Guardian One',
          guardianEmail: 'g1@example.com',
          guardianEmailVerified: true,
          guardianEmailVerifiedAt: new Date(),
          statementEmailExcluded: false,
        },
      },
      statementVersion: {
        id: 'ver-1',
        versionNumber: 1,
        artifactStatus: StatementArtifactStatus.READY,
        storageBucket: 'bsf-preprod-invoices',
        storageKey: 'v1.pdf',
        outstandingAmountInr: '100.00',
      },
    };

    const prismaMock = {
      invoiceBatch: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-1',
          billingYearMonth: '2026-12',
          periodStart: new Date('2026-12-01T00:00:00.000Z'),
          periodEnd: new Date('2026-12-31T23:59:59.999Z'),
          batchType: StatementBatchType.MONTHLY_MANUAL,
          jobs: [{ statement: { patientName: 'Patient One' } }],
        }),
      },
      emailCampaign: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'camp-manual-1',
            status: EmailCampaignStatus.COMPLETED,
          })
          .mockResolvedValueOnce({
            id: 'camp-manual-1',
            status: EmailCampaignStatus.COMPLETED,
          }),
        create: createCampaignMock,
        update: updateCampaignMock,
      },
      invoiceJob: {
        findMany: vi.fn().mockResolvedValue([jobCandidate]),
      },
      emailDeliveryJob: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ resendSequence: 0 })
          .mockResolvedValueOnce({ resendSequence: 1 }),
        findMany: vi.fn().mockResolvedValue([jobCandidate]),
        count: vi.fn().mockResolvedValueOnce(0),
        create: createDeliveryMock,
      },
    } as unknown as PrismaService;

    const service = new FinanceEmailService(
      prismaMock,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      { dispatchEmailWorker: dispatchEmailMock } as unknown as GithubActionsDispatchService,
    );

    const createdSecondCampaign = await service.createCampaign(
      { batchId: 'batch-1' },
      actor,
      clientInfo,
    );
    expect(createdSecondCampaign.created).toBe(true);
    expect(createCampaignMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        idempotencyKey: expect.stringMatching(/^EMAIL_BATCH:batch-1:[0-9a-f]{8}$/),
      }),
    });
    expect(createDeliveryMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        resendSequence: 1,
        isResend: true,
        queueStatus: JobQueueStatus.PENDING,
        deliveryStatus: EmailDeliveryStatus.PENDING,
      }),
    });

    const sendAgainRes = await service.sendCampaign('camp-manual-1', actor, clientInfo);
    expect(sendAgainRes.pendingCount).toBe(1);
    expect(dispatchEmailMock).toHaveBeenCalledTimes(1);
    expect(createDeliveryMock).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        campaignId: 'camp-manual-1',
        resendSequence: 2,
        isResend: true,
        queueStatus: JobQueueStatus.PENDING,
      }),
    });
  });

  it('includes batchType, IST period dates, patientName and statementNumber in listCampaigns for unambiguous campaign naming', async () => {
    const prismaMock = {
      emailCampaign: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'camp-monthly-1',
            batchId: 'batch-m1',
            billingYearMonth: '2026-12',
            triggerSource: TriggerSource.MANUAL,
            status: EmailCampaignStatus.COMPLETED,
            totalRecipients: 3,
            verifiedRecipients: 3,
            excludedRecipients: 0,
            pendingCount: 0,
            acceptedCount: 3,
            deliveredCount: 3,
            failedCount: 0,
            bouncedCount: 0,
            createdAt: new Date('2026-12-17T10:00:00.000Z'),
            completedAt: new Date('2026-12-17T10:05:00.000Z'),
            batch: {
              batchType: StatementBatchType.MONTHLY_MANUAL,
              periodStart: new Date('2026-12-01T00:00:00.000Z'),
              periodEnd: new Date('2026-12-31T23:59:59.999Z'),
              totalPatients: 3,
              jobs: [
                {
                  statement: {
                    patientName: 'Patient One',
                    statementNumber: 'S1',
                    periodType: StatementPeriodType.MONTHLY,
                  },
                },
                {
                  statement: {
                    patientName: 'Patient Two',
                    statementNumber: 'S2',
                    periodType: StatementPeriodType.MONTHLY,
                  },
                },
              ],
            },
            deliveries: [],
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    } as unknown as PrismaService;

    const service = new FinanceEmailService(
      prismaMock,
      {} as AuditLogsService,
      {} as GithubActionsDispatchService,
    );

    const listRes = await service.listCampaigns({ page: 1, limit: 5 });
    expect(listRes.items[0]).toMatchObject({
      id: 'camp-monthly-1',
      batchType: StatementBatchType.MONTHLY_MANUAL,
      periodStart: '2026-12-01T00:00:00.000Z',
      periodEnd: '2026-12-31T23:59:59.999Z',
      periodType: StatementPeriodType.MONTHLY,
      patientName: null,
      statementNumber: null,
    });
  });
});
