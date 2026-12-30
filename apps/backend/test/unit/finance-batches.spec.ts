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
import {
  createSinglePatientStatementJobInDb,
  ensureMonthlyBatchInDb,
  filterTransactionsForStatement,
} from '../../src/modules/finance/statement-queue.util.js';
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
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-catchup-1',
            transactionType: 'ADVANCE',
            category: 'ADMISSION_ADVANCE',
            transactionAmountInr: '5000.00',
            transactionDate: new Date('2026-12-12T00:00:00.000Z'),
            transactionReason: 'Admission Advance',
            paymentMethod: 'CASH',
            referenceNo: null,
            status: 'COMPLETED',
          },
        ]),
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
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-reissue-1',
            transactionType: 'BILL',
            category: 'TREATMENT_FEE',
            transactionAmountInr: '1500.00',
            transactionDate: new Date('2026-12-10T00:00:00.000Z'),
            transactionReason: 'Monthly Treatment',
            paymentMethod: 'N_A',
            referenceNo: null,
            status: 'COMPLETED',
          },
        ]),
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

  it('skips active patients (Admitted, Active, Follow-Up) admitted at month-end with no finance transactions in the monthly batch', async () => {
    const createStatement = vi.fn().mockResolvedValue({
      id: 'stmt-with-tx',
      statementNumber: 'BSF-STMT-202612-0004-AAA111',
    });
    const createVersion = vi.fn().mockResolvedValue({ id: 'ver-with-tx' });
    const createJob = vi.fn().mockResolvedValue({ id: 'job-with-tx' });
    const updateBatch = vi.fn().mockImplementation(async ({ data }) => ({
      id: 'batch-2026-12',
      ...data,
    }));

    const txByPatient = new Map<string, Array<Record<string, unknown>>>([
      ['No Tx Admitted', []],
      ['No Tx Active', []],
      ['No Tx Follow-Up', []],
      [
        'Only Next Month Tx',
        [
          {
            id: 'tx-jan-1',
            transactionType: 'ADVANCE',
            category: 'ADMISSION_ADVANCE',
            transactionAmountInr: '5000.00',
            transactionDate: new Date('2027-01-02T00:00:00.000Z'),
            transactionReason: 'Next month advance',
            paymentMethod: 'CASH',
            referenceNo: null,
            status: 'COMPLETED',
          },
        ],
      ],
      [
        'With Dec Tx',
        [
          {
            id: 'tx-dec-1',
            transactionType: 'ADVANCE',
            category: 'ADMISSION_ADVANCE',
            transactionAmountInr: '10000.00',
            transactionDate: new Date('2026-12-29T00:00:00.000Z'),
            transactionReason: 'Dec end advance',
            paymentMethod: 'UPI',
            referenceNo: 'UPI-99',
            status: 'COMPLETED',
          },
        ],
      ],
    ]);

    const prismaMock = {
      invoiceBatch: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'batch-2026-12',
          billingYearMonth: '2026-12',
          status: StatementBatchStatus.PENDING,
          totalPatients: 0,
        }),
        update: updateBatch,
      },
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([
          {
            patientName: 'No Tx Admitted',
            patientId: 'BSF-PAT-0001',
            admissionDate: new Date('2026-12-30T00:00:00.000Z'),
            admissionStatus: 'Admitted',
            assignedRoomBedNo: 'A-1',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            previousTreatmentPeriods: null,
            createdAt: new Date('2026-12-30T06:00:00.000Z'),
            guardianEmail: 'g1@example.com',
          },
          {
            patientName: 'No Tx Active',
            patientId: 'BSF-PAT-0002',
            admissionDate: new Date('2026-12-29T00:00:00.000Z'),
            admissionStatus: 'ACTIVE',
            assignedRoomBedNo: 'A-2',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            previousTreatmentPeriods: null,
            createdAt: new Date('2026-12-29T06:00:00.000Z'),
            guardianEmail: 'g2@example.com',
          },
          {
            patientName: 'No Tx Follow-Up',
            patientId: 'BSF-PAT-0003',
            admissionDate: new Date('2026-12-31T00:00:00.000Z'),
            admissionStatus: 'FOLLOW-UP',
            assignedRoomBedNo: 'A-3',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            previousTreatmentPeriods: null,
            createdAt: new Date('2026-12-31T06:00:00.000Z'),
            guardianEmail: 'g3@example.com',
          },
          {
            patientName: 'Only Next Month Tx',
            patientId: 'BSF-PAT-0004',
            admissionDate: new Date('2026-12-31T00:00:00.000Z'),
            admissionStatus: 'Admitted',
            assignedRoomBedNo: 'A-4',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            previousTreatmentPeriods: null,
            createdAt: new Date('2026-12-31T06:00:00.000Z'),
            guardianEmail: 'g4@example.com',
          },
          {
            patientName: 'With Dec Tx',
            patientId: 'BSF-PAT-0005',
            admissionDate: new Date('2026-12-29T00:00:00.000Z'),
            admissionStatus: 'Admitted',
            assignedRoomBedNo: 'A-5',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            previousTreatmentPeriods: null,
            createdAt: new Date('2026-12-29T06:00:00.000Z'),
            guardianEmail: 'g5@example.com',
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn(
          async ({ where }: { where: { patientName: string } }) =>
            txByPatient.get(where.patientName) ?? [],
        ),
      },
      patientStatement: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      invoiceJob: {
        count: vi.fn().mockResolvedValue(1),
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
      referenceDate: new Date('2027-01-01T02:30:00.000Z'),
      triggerSource: TriggerSource.CRON,
    });

    expect(res.billingYearMonth).toBe('2026-12');
    expect(res.newlyQueuedJobs).toBe(1);
    expect(res.diagnostics?.skippedNoTransactions).toBe(4);
    expect(createStatement).toHaveBeenCalledTimes(1);
    expect(createStatement).toHaveBeenCalledWith({
      data: expect.objectContaining({ patientName: 'With Dec Tx' }),
    });
  });

  it('excludes past-treatment transactions for archived patients readmitted in the same month of discharge (cron & manual)', async () => {
    const readmittedWithNewTx = {
      patientName: 'Readmitted With New Tx',
      patientId: 'BSF-PAT-R1',
      admissionDate: new Date('2026-12-18T00:00:00.000Z'),
      admissionStatus: 'Active',
      assignedRoomBedNo: 'B-1',
      dischargeDate: null,
      lastSettledCutoffAt: null,
      previousTreatmentPeriods: [
        {
          admissionDate: '2026-10-05',
          dischargeDate: '2026-12-05',
          totalTreatmentDays: 62,
          reasonForDischarge: 'Completed Episode 1',
        },
      ],
      createdAt: new Date('2026-12-18T10:00:00.000Z'),
      guardianEmail: 'r1@example.com',
    };

    const readmittedNoNewTx = {
      patientName: 'Readmitted No New Tx',
      patientId: 'BSF-PAT-R2',
      admissionDate: new Date('2026-12-20T00:00:00.000Z'),
      admissionStatus: 'Follow-Up',
      assignedRoomBedNo: 'B-2',
      dischargeDate: null,
      lastSettledCutoffAt: null,
      previousTreatmentPeriods: [
        {
          admissionDate: '2026-11-01',
          dischargeDate: '2026-12-04',
          totalTreatmentDays: 34,
          reasonForDischarge: 'Completed Episode 1',
        },
      ],
      createdAt: new Date('2026-12-20T09:00:00.000Z'),
      guardianEmail: 'r2@example.com',
    };

    const pastAndNewTxs = [
      {
        id: 'tx-ep1-nov',
        transactionType: 'BILL',
        category: 'ROOM_BOARD',
        transactionAmountInr: '12000.00',
        transactionDate: new Date('2026-11-15T00:00:00.000Z'),
        transactionReason: 'Episode 1 November Room',
        paymentMethod: 'N_A',
        referenceNo: null,
        status: 'COMPLETED',
        createdAt: new Date('2026-11-15T08:00:00.000Z'),
      },
      {
        id: 'tx-ep1-dec-early',
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '8000.00',
        transactionDate: new Date('2026-12-03T00:00:00.000Z'),
        transactionReason: 'Episode 1 Settlement',
        paymentMethod: 'CASH',
        referenceNo: null,
        status: 'COMPLETED',
        createdAt: new Date('2026-12-03T08:00:00.000Z'),
      },
      {
        id: 'tx-ep2-dec',
        transactionType: 'ADVANCE',
        category: 'ADMISSION_ADVANCE',
        transactionAmountInr: '15000.00',
        transactionDate: new Date('2026-12-18T00:00:00.000Z'),
        transactionReason: 'Episode 2 Readmission Advance',
        paymentMethod: 'UPI',
        referenceNo: 'UPI-EP2',
        status: 'COMPLETED',
        createdAt: new Date('2026-12-18T11:00:00.000Z'),
      },
    ];

    const pastOnlyTxs = [
      {
        id: 'tx-r2-ep1',
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '9000.00',
        transactionDate: new Date('2026-12-02T00:00:00.000Z'),
        transactionReason: 'Episode 1 Treatment',
        paymentMethod: 'N_A',
        referenceNo: null,
        status: 'COMPLETED',
        createdAt: new Date('2026-12-02T08:00:00.000Z'),
      },
    ];

    for (const source of [TriggerSource.CRON, TriggerSource.MANUAL]) {
      const createVersion = vi.fn().mockResolvedValue({ id: 'ver-r1' });
      const createStatement = vi.fn().mockResolvedValue({
        id: 'stmt-r1',
        statementNumber: 'BSF-STMT-202612-R1-AAA111',
      });
      const createJob = vi.fn().mockResolvedValue({ id: 'job-r1' });

      const prismaMock = {
        invoiceBatch: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({
            id: `batch-${source}`,
            billingYearMonth: '2026-12',
            status: StatementBatchStatus.PENDING,
            totalPatients: 0,
          }),
          update: vi.fn().mockImplementation(async ({ data }) => ({
            id: `batch-${source}`,
            ...data,
          })),
        },
        patientAdmission: {
          findMany: vi
            .fn()
            .mockResolvedValue([readmittedWithNewTx, readmittedNoNewTx]),
        },
        patientFinancialTransaction: {
          findMany: vi.fn(
            async ({ where }: { where: { patientName: string } }) =>
              where.patientName === readmittedWithNewTx.patientName
                ? pastAndNewTxs
                : pastOnlyTxs,
          ),
        },
        patientStatement: { findUnique: vi.fn().mockResolvedValue(null) },
        invoiceJob: { count: vi.fn().mockResolvedValue(1) },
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
        referenceDate: new Date('2027-01-01T02:30:00.000Z'),
        triggerSource: source,
        reissueExisting: source === TriggerSource.MANUAL,
      });

      expect(res.newlyQueuedJobs).toBe(2);
      expect(res.diagnostics?.skippedNoTransactions).toBe(0);
      expect(createStatement).toHaveBeenCalledWith({
        data: expect.objectContaining({
          patientName: readmittedWithNewTx.patientName,
        }),
      });
      const r1VersionArg = createVersion.mock.calls[0][0].data;
      // Ep #1 (Nov bill 12000 - Dec 3 pay 8000 = 4000 due) carries forward cleanly into Ep #2
      expect(r1VersionArg.openingBalanceInr.toString()).toBe('-4000');
      expect(r1VersionArg.previousOutstandingInr.toString()).toBe('4000');
      expect(r1VersionArg.totalPaymentsInr.toString()).toBe('15000');
      expect(r1VersionArg.totalChargesInr.toString()).toBe('0');
      expect(r1VersionArg.closingBalanceInr.toString()).toBe('11000');
      expect(r1VersionArg.snapshotPayloadJson.receivedEntries).toHaveLength(1);
      expect(r1VersionArg.snapshotPayloadJson.receivedEntries[0].id).toBe(
        'tx-ep2-dec',
      );
      expect(r1VersionArg.snapshotPayloadJson.expenseEntries).toHaveLength(0);

      // Readmitted patient with zero Ep #2 tx still receives carried-over prior due (9000) without leaking Ep #1 line items
      const r2VersionArg = createVersion.mock.calls[1][0].data;
      expect(r2VersionArg.openingBalanceInr.toString()).toBe('-9000');
      expect(r2VersionArg.closingBalanceInr.toString()).toBe('-9000');
      expect(r2VersionArg.snapshotPayloadJson.receivedEntries).toHaveLength(0);
      expect(r2VersionArg.snapshotPayloadJson.expenseEntries).toHaveLength(0);
    }

    // Manual single-patient generation for Readmitted No New Tx MUST reject
    const singleNoTxPrisma = {
      patientAdmission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(readmittedNoNewTx),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue(pastOnlyTxs),
      },
    };
    await expect(
      createSinglePatientStatementJobInDb(singleNoTxPrisma as never, {
        patientName: readmittedNoNewTx.patientName,
        preset: 'previous_month',
        now: new Date('2027-01-02T05:00:00.000Z'),
      }),
    ).rejects.toThrow(/No financial transactions exist/i);
  });

  it('distinguishes same-day discharge + readmission transactions using createdAt and preserves prior-month historical queries', () => {
    const sameDayPatient = {
      admissionDate: new Date('2026-12-18T00:00:00.000Z'),
      admissionStatus: 'Admitted',
      previousTreatmentPeriods: [
        {
          admissionDate: '2026-11-01',
          dischargeDate: '2026-12-18',
          totalTreatmentDays: 48,
          reasonForDischarge: 'Discharged morning',
        },
      ],
      createdAt: new Date('2026-12-18T14:00:00.000Z'),
    };

    const txs = [
      {
        id: 'old-nov',
        transactionDate: new Date('2026-11-10T00:00:00.000Z'),
        createdAt: new Date('2026-11-10T08:00:00.000Z'),
      },
      {
        id: 'old-same-day',
        transactionDate: new Date('2026-12-18T00:00:00.000Z'),
        createdAt: new Date('2026-12-18T06:00:00.000Z'),
      },
      {
        id: 'new-same-day',
        transactionDate: new Date('2026-12-18T00:00:00.000Z'),
        createdAt: new Date('2026-12-18T14:30:00.000Z'),
      },
      {
        id: 'new-next-day',
        transactionDate: new Date('2026-12-19T00:00:00.000Z'),
        createdAt: new Date('2026-12-19T05:00:00.000Z'),
      },
    ];

    const decFiltered = filterTransactionsForStatement(txs, sameDayPatient, {
      periodEnd: new Date('2026-12-31T18:29:59.999Z'),
    });
    expect(decFiltered.map((t) => t.id)).toEqual([
      'new-same-day',
      'new-next-day',
    ]);

    const novHistorical = filterTransactionsForStatement(txs, sameDayPatient, {
      periodEnd: new Date('2026-11-30T18:29:59.999Z'),
    });
    expect(novHistorical.map((t) => t.id)).toEqual([
      'old-nov',
      'old-same-day',
      'new-same-day',
      'new-next-day',
    ]);
  });

  it('reuses an existing MONTHLY statement and bumps versionNumber (v1 -> v2) with FOR UPDATE lock', async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    const statementUpdate = vi.fn().mockResolvedValue({});
    const statementCreate = vi.fn();
    const versionCreate = vi.fn().mockResolvedValue({ id: 'ver-2' });
    const batchCreate = vi.fn().mockResolvedValue({ id: 'batch-2' });
    const jobCreate = vi.fn().mockResolvedValue({ id: 'job-2' });

    const prisma = {
      patientAdmission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          patientName: 'Reuse Monthly Pt',
          patientId: 'BSF-PAT-2026-0991',
          patientAccountId: null,
          currentEpisodeId: null,
          admissionDate: new Date('2026-11-01T00:00:00.000Z'),
          admissionStatus: 'Discharged',
          assignedRoomBedNo: '202',
          dischargeDate: new Date('2026-12-20T00:00:00.000Z'),
          lastSettledCutoffAt: null,
          previousTreatmentPeriods: [],
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-dec-1',
            transactionType: 'BILL',
            transactionAmountInr: '1800.00',
            status: 'PENDING',
            transactionDate: new Date('2026-12-10T05:00:00.000Z'),
            transactionReason: 'Dec ward bill',
            category: 'ROOM_BOARD',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-12-10T05:00:00.000Z'),
          },
        ]),
      },
      invoiceJob: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: jobCreate,
      },
      invoiceBatch: { create: batchCreate },
      patientStatement: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'stmt-existing-1',
          statementNumber: 'BSF-STMT-202612-0991',
          currentVersion: 1,
          episodeId: null,
          versions: [
            {
              id: 'ver-1',
              versionNumber: 1,
              artifactStatus: StatementArtifactStatus.READY,
            },
          ],
          invoiceJobs: [],
        }),
        findUnique: vi.fn().mockResolvedValue({
          id: 'stmt-existing-1',
          statementNumber: 'BSF-STMT-202612-0991',
          currentVersion: 1,
          episodeId: null,
        }),
        create: statementCreate,
        update: statementUpdate,
      },
      patientStatementVersion: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'ver-1',
          versionNumber: 1,
          artifactStatus: StatementArtifactStatus.READY,
        }),
        create: versionCreate,
      },
      $queryRaw: queryRaw,
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const result = await createSinglePatientStatementJobInDb(prisma as never, {
      patientName: 'Reuse Monthly Pt',
      preset: 'previous_month',
      now: new Date('2027-01-02T05:00:00.000Z'),
    });

    expect(result).toMatchObject({
      created: true,
      reusedExistingStatement: true,
      statementId: 'stmt-existing-1',
      statementNumber: 'BSF-STMT-202612-0991',
      versionNumber: 2,
      statementVersionId: 'ver-2',
      batchId: 'batch-2',
      jobId: 'job-2',
    });
    expect(statementCreate).not.toHaveBeenCalled();
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.patientStatement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          patientName: 'Reuse Monthly Pt',
          isFinalSettlement: false,
          periodType: StatementPeriodType.MONTHLY,
          billingYearMonth: '2026-12',
          episodeId: null,
        },
      }),
    );
    expect(versionCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        statementId: 'stmt-existing-1',
        versionNumber: 2,
      }),
    });
    expect(statementUpdate).toHaveBeenCalledWith({
      where: { id: 'stmt-existing-1' },
      data: expect.objectContaining({ currentVersion: 2 }),
    });
    expect(jobCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        jobType: 'REGENERATE_STATEMENT',
        statementId: 'stmt-existing-1',
        statementVersionId: 'ver-2',
      }),
    });
  });

  it('returns alreadyPending instead of bumping version when an existing MONTHLY statement has an active job', async () => {
    const versionCreate = vi.fn();
    const prisma = {
      patientAdmission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          patientName: 'Busy Monthly Pt',
          patientId: 'BSF-PAT-2026-0992',
          patientAccountId: null,
          currentEpisodeId: null,
          admissionDate: new Date('2026-11-01T00:00:00.000Z'),
          admissionStatus: 'Discharged',
          assignedRoomBedNo: null,
          dischargeDate: new Date('2026-12-20T00:00:00.000Z'),
          lastSettledCutoffAt: null,
          previousTreatmentPeriods: [],
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-dec-busy',
            transactionType: 'BILL',
            transactionAmountInr: '900.00',
            status: 'PENDING',
            transactionDate: new Date('2026-12-10T05:00:00.000Z'),
            transactionReason: 'Bill',
            category: 'OTHER',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-12-10T05:00:00.000Z'),
          },
        ]),
      },
      invoiceJob: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(null) // clamped periodEnd differs from original monthly batch
          .mockResolvedValueOnce({
            id: 'job-in-flight',
            batchId: 'batch-in-flight',
            statementVersionId: 'ver-in-flight',
          }),
      },
      patientStatement: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'stmt-busy-1',
          statementNumber: 'BSF-STMT-202612-0992',
          currentVersion: 1,
          episodeId: null,
          versions: [
            {
              id: 'ver-in-flight',
              versionNumber: 1,
              artifactStatus: StatementArtifactStatus.GENERATING,
            },
          ],
          invoiceJobs: [
            {
              id: 'job-in-flight',
              batchId: 'batch-in-flight',
              statementVersionId: 'ver-in-flight',
            },
          ],
        }),
        findUnique: vi.fn().mockResolvedValue({
          id: 'stmt-busy-1',
          statementNumber: 'BSF-STMT-202612-0992',
          currentVersion: 1,
          episodeId: null,
        }),
      },
      patientStatementVersion: { create: versionCreate },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const result = await createSinglePatientStatementJobInDb(prisma as never, {
      patientName: 'Busy Monthly Pt',
      preset: 'previous_month',
      now: new Date('2027-01-02T05:00:00.000Z'),
    });

    expect(result).toMatchObject({
      created: false,
      alreadyPending: true,
      statementId: 'stmt-busy-1',
      jobId: 'job-in-flight',
      batchId: 'batch-in-flight',
    });
    expect(versionCreate).not.toHaveBeenCalled();
  });

  it('reuses an existing CUSTOM split-episode statement and increments versionNumber (v1 -> v2)', async () => {
    const statementCreate = vi.fn();
    const versionCreate = vi.fn().mockResolvedValue({ id: 'ver-split-2' });
    const statementUpdate = vi.fn().mockResolvedValue({});
    const jobCreate = vi.fn().mockResolvedValue({ id: 'job-split-2' });
    const batchCreate = vi.fn().mockResolvedValue({ id: 'batch-split-2' });

    const prisma = {
      patientAdmission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          patientName: 'Reuse Split Pt',
          patientId: 'BSF-PAT-2026-0993',
          patientAccountId: 'acct-rs',
          currentEpisodeId: 'ep-1',
          admissionDate: new Date('2026-12-01T00:00:00.000Z'),
          admissionStatus: 'Active',
          assignedRoomBedNo: null,
          dischargeDate: null,
          lastSettledCutoffAt: null,
          previousTreatmentPeriods: [],
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
        }),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-12-01T00:00:00.000Z'),
            dischargeDate: null,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-rs-1',
            episodeId: 'ep-1',
            transactionType: 'BILL',
            transactionAmountInr: '1200.00',
            status: 'PENDING',
            transactionDate: new Date('2026-12-05T05:00:00.000Z'),
            transactionReason: 'Therapy',
            category: 'TREATMENT_FEE',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-12-05T05:00:00.000Z'),
          },
        ]),
      },
      invoiceJob: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: jobCreate,
      },
      invoiceBatch: { create: batchCreate },
      patientStatement: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'stmt-split-1',
          statementNumber: 'BSF-STMT-202612-0993',
          currentVersion: 1,
          episodeId: 'ep-1',
          versions: [
            {
              id: 'ver-split-1',
              versionNumber: 1,
              artifactStatus: StatementArtifactStatus.READY,
            },
          ],
          invoiceJobs: [],
        }),
        findUnique: vi.fn().mockResolvedValue({
          id: 'stmt-split-1',
          statementNumber: 'BSF-STMT-202612-0993',
          currentVersion: 1,
          episodeId: 'ep-1',
        }),
        create: statementCreate,
        update: statementUpdate,
      },
      patientStatementVersion: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'ver-split-1',
          versionNumber: 1,
          artifactStatus: StatementArtifactStatus.READY,
        }),
        create: versionCreate,
      },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const result = await createSinglePatientStatementJobInDb(prisma as never, {
      patientName: 'Reuse Split Pt',
      preset: 'custom',
      fromDate: '2026-12-01',
      toDate: '2026-12-15',
    });

    expect(result).toMatchObject({
      created: true,
      reusedExistingStatement: true,
      statementId: 'stmt-split-1',
      versionNumber: 2,
      statementVersionId: 'ver-split-2',
      splitCount: 1,
    });
    expect(statementCreate).not.toHaveBeenCalled();
    expect(versionCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        statementId: 'stmt-split-1',
        versionNumber: 2,
      }),
    });
    expect(jobCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        jobType: 'REGENERATE_STATEMENT',
        statementId: 'stmt-split-1',
        statementVersionId: 'ver-split-2',
      }),
    });
  });
});
