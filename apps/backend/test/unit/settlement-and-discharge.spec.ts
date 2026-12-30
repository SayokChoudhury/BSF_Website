import { describe, expect, it, vi } from 'vitest';
import {
  JobQueueStatus,
  StatementArtifactStatus,
} from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { FinanceStatementsService } from '../../src/modules/finance/finance-statements.service.js';
import type { GithubActionsDispatchService } from '../../src/modules/finance/github-actions-dispatch.service.js';
import type { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';

const ACTOR: AuthenticatedUserView = {
  id: 'admin-1',
  email: 'admin@bsf.local',
  fullName: 'Admin User',
  lastLoginAt: null,
  roles: ['ADMIN'],
  permissions: ['finance:statements:generate'],
};

describe('Final Discharge Settlement & Invoice Pruning', () => {
  it('rejects Final Discharge Settlement for non-Discharged patients without mutating admission status (HIGH-F3)', async () => {
    const updateMock = vi.fn();
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Active Patient',
          patientId: 'BSF-PAT-2026-001',
          admissionDate: new Date('2026-01-10T00:00:00.000Z'),
          admissionStatus: 'Admitted',
          dischargeDate: null,
          previousTreatmentPeriods: null,
        }),
        update: updateMock,
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;

    const service = new FinanceStatementsService(
      prisma,
      {} as ObjectStorageService,
      {} as GithubActionsDispatchService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      service.triggerDischargeSettlement(
        'Active Patient',
        { dischargeDate: '2026-02-01', dispatchWorker: false },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/only available for patients who are already marked Discharged/i);

    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects Final Discharge Settlement when discharged patient lacks dischargeDate or date is earlier than admissionDate (HIGH-F3)', async () => {
    const prisma = {
      patientAdmission: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({
            patientName: 'Missing Date Patient',
            patientId: 'BSF-PAT-2026-002',
            admissionDate: new Date('2026-01-10T00:00:00.000Z'),
            admissionStatus: 'Discharged',
            dischargeDate: null,
            previousTreatmentPeriods: null,
          })
          .mockResolvedValueOnce({
            patientName: 'Early Date Patient',
            patientId: 'BSF-PAT-2026-003',
            admissionDate: new Date('2026-06-10T00:00:00.000Z'),
            admissionStatus: 'Discharged',
            dischargeDate: new Date('2026-06-20T00:00:00.000Z'),
            previousTreatmentPeriods: null,
          }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-1',
            transactionDate: new Date('2026-06-12T00:00:00.000Z'),
            transactionType: 'BILL',
            transactionAmountInr: '1000.00',
            status: 'PENDING',
          },
        ]),
      },
    } as unknown as PrismaService;

    const service = new FinanceStatementsService(
      prisma,
      {} as ObjectStorageService,
      {} as GithubActionsDispatchService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      service.triggerDischargeSettlement(
        'Missing Date Patient',
        { dispatchWorker: false },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/already marked Discharged with a Discharge Date/i);

    await expect(
      service.triggerDischargeSettlement(
        'Early Date Patient',
        { dischargeDate: '2026-06-01', dispatchWorker: false },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/cannot be earlier than Admission Date/i);
  });

  it('scopes Final Discharge Settlement transaction check to the current episode for a re-admitted discharged patient', async () => {
    const txFindManyMock = vi.fn().mockResolvedValue([]);
    const updateMock = vi.fn();
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Readmitted Patient',
          patientId: 'BSF-PAT-2025-050',
          admissionDate: new Date('2026-06-01T00:00:00.000Z'),
          admissionStatus: 'Discharged',
          dischargeDate: new Date('2026-07-01T00:00:00.000Z'),
          previousTreatmentPeriods: [
            {
              admissionDate: '2025-01-01',
              dischargeDate: '2025-03-01',
              totalTreatmentDays: 60,
              reasonForDischarge: 'Completed',
            },
          ],
        }),
        update: updateMock,
      },
      patientFinancialTransaction: {
        findMany: txFindManyMock,
      },
    } as unknown as PrismaService;

    const service = new FinanceStatementsService(
      prisma,
      {} as ObjectStorageService,
      {} as GithubActionsDispatchService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      service.triggerDischargeSettlement(
        'Readmitted Patient',
        { dischargeDate: '2026-07-01', dispatchWorker: false },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/current treatment period/i);

    expect(txFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patientName: 'Readmitted Patient' },
      }),
    );
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('retries deleting superseded invoice PDF objects including period-matched statements without billingYearMonth', async () => {
    const deleteObjectMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('transient storage error'))
      .mockResolvedValueOnce(undefined);

    const oldVersion = {
      id: 'ver-old',
      statementId: 'stmt-old',
      storageBucket: 'bsf-preprod-invoices',
      storageKey: 'invoices/preprod/2026/06/stmt-old/version-1.pdf',
    };

    const tx = {
      patientStatementVersion: {
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([oldVersion]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      patientStatement: {
        update: vi.fn().mockResolvedValue({}),
      },
      emailDeliveryJob: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      patientAdmission: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      patientFinanceProfile: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      invoiceJob: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const prisma = {
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
        cb(tx),
      ),
    } as unknown as PrismaService;

    const processor = new StatementJobProcessor(
      prisma,
      {} as never,
      {} as never,
      { deleteStatementObject: deleteObjectMock } as never,
    );

    const periodStart = new Date('2026-06-01T00:00:00.000Z');
    const periodEnd = new Date('2026-06-30T23:59:59.999Z');

    await (
      processor as unknown as {
        finalizeReadyJob: (job: unknown, meta: unknown) => Promise<void>;
      }
    ).finalizeReadyJob(
      { id: 'job-2', batchId: 'batch-2' },
      {
        statementId: 'stmt-new',
        statementVersionId: 'ver-new',
        isFinalSettlement: false,
        billingYearMonth: null,
        patientName: 'Test Patient',
        periodStart,
        periodEnd,
        storageBucket: 'bsf-preprod-invoices',
        storageKey: 'invoices/preprod/2026/06/Test_Patient_BSF-1/monthly-statement.pdf',
        originalFilename: 'Test_Patient_BSF-1_2026-06_v2.pdf',
        sha256Checksum: 'sha256',
        fileSizeBytes: 1234,
      },
    );

    expect(tx.patientStatementVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          artifactStatus: StatementArtifactStatus.READY,
          OR: expect.arrayContaining([
            {
              statement: {
                patientName: 'Test Patient',
                isFinalSettlement: false,
                periodStart,
                periodEnd,
              },
            },
          ]),
        }),
      }),
    );
    expect(deleteObjectMock).toHaveBeenCalledTimes(2);
    expect(deleteObjectMock).toHaveBeenCalledWith(
      'bsf-preprod-invoices',
      'invoices/preprod/2026/06/stmt-old/version-1.pdf',
    );
    expect(tx.invoiceJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: JobQueueStatus.COMPLETED }),
      }),
    );
  });
});
