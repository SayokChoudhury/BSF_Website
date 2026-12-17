import { BadRequestException } from '@nestjs/common';
import {
  JobQueueStatus,
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementBatchType,
  TriggerSource,
} from '../../src/generated/prisma/client.js';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { FinanceStatementsService } from '../../src/modules/finance/finance-statements.service.js';
import type { GithubActionsDispatchService } from '../../src/modules/finance/github-actions-dispatch.service.js';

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
});
