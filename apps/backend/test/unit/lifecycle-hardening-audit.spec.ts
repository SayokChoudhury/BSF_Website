import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AdmissionArchiveStatus, JobQueueStatus } from '../../src/generated/prisma/client.js';
import { AdmissionEpisodesService } from '../../src/modules/admissions/admission-episodes.service.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { FinanceStatementsService } from '../../src/modules/finance/finance-statements.service.js';
import { FinanceService } from '../../src/modules/finance/finance.service.js';
import { runFinanceRetentionCleanup } from '../../src/workers/finance-retention-cleanup.util.js';
import { runInvoiceRetentionPurge } from '../../src/workers/invoice-retention-purge.util.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';

const CLIENT = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
const ADMIN_ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Admin',
  lastLoginAt: null,
  roles: ['ADMIN'],
  permissions: ['admission:read', 'admission:write', 'finance:write'],
};
const SUPER_ADMIN_ACTOR: AuthenticatedUserView = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'super@bsf.local',
  fullName: 'Super Admin',
  lastLoginAt: null,
  roles: ['SUPER_ADMIN'],
  permissions: ['admission:read', 'admission:write', 'admission:delete'],
};

function makePassThroughLock() {
  return {
    withLockOrThrow: vi.fn((_op: string, fn: (lock: unknown) => unknown) =>
      fn({
        abortSignal: undefined,
        assertOwned: vi.fn(),
        setStage: vi.fn().mockResolvedValue(undefined),
      }),
    ),
  };
}

describe('Lifecycle Hardening Audit (Q1–Q5)', () => {
  it('Q1: deleteStatement commits DB delete first and returns cleanupPending=true when S3 PDF delete fails', async () => {
    const auditRecord = vi.fn();
    const deleteAndVerifyPrivateInvoiceObject = vi
      .fn()
      .mockRejectedValue(new Error('S3 timeout'));
    const prisma = {
      patientStatement: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'stmt-1',
          patientName: 'Test Patient',
          statementNumber: 'BSF-STMT-001',
          patient: { patientId: 'BSF-PAT-2026-0001' },
          versions: [
            {
              id: 'ver-1',
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'invoices/preprod/2026/01/Test_Patient/ep1/monthly-statement.pdf',
            },
          ],
          invoiceJobs: [{ id: 'job-1', batchId: 'batch-1', status: JobQueueStatus.COMPLETED }],
          emailDeliveries: [],
        }),
      },
      patientArchiveIndex: { findFirst: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn().mockImplementation((fn: (tx: unknown) => unknown) =>
        fn({
          emailDeliveryJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
          patientStatement: { delete: vi.fn().mockResolvedValue({}) },
          invoiceBatch: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
        }),
      ),
    };
    const service = new FinanceStatementsService(
      prisma as never,
      {
        getInvoiceBucket: () => 'bsf-preprod-invoices',
        deleteAndVerifyPrivateInvoiceObject,
      } as never,
      { record: auditRecord } as never,
      {} as never,
    );

    const res = await service.deleteStatement('stmt-1', SUPER_ADMIN_ACTOR, CLIENT);
    expect(res).toMatchObject({
      deleted: true,
      completed: false,
      cleanupPending: true,
      deletedPdfObjectsCount: 0,
      failedPdfDeletesCount: 1,
    });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_STATEMENT_PDF_CLEANUP_PENDING',
      }),
    );
  });

  it('Q1: deletePatientPhoto throws BadGatewayException if strict S3 photo delete fails', async () => {
    const auditRecord = vi.fn();
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Photo Patient',
          patientId: 'BSF-PAT-2026-0010',
          patientPhotoKey: 'patient-photos/2026/abc.webp',
          patientPhotoUrl: '/api/v1/admin/admissions/Photo%20Patient/photo',
          admissionDate: new Date('2026-01-01T00:00:00Z'),
          dischargeDate: null,
          followUpAppointmentDate: null,
          initialAssessmentDate: null,
          dateOfBirth: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
        update: vi.fn().mockResolvedValue({
          patientName: 'Photo Patient',
          patientId: 'BSF-PAT-2026-0010',
          patientPhotoKey: null,
          patientPhotoUrl: null,
          admissionDate: new Date('2026-01-01T00:00:00Z'),
          dischargeDate: null,
          followUpAppointmentDate: null,
          initialAssessmentDate: null,
          dateOfBirth: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
    };
    const lock = makePassThroughLock();
    const service = new AdmissionsService(
      prisma as never,
      {
        deletePatientPhotoObjectStrict: vi
          .fn()
          .mockRejectedValue(new Error('B2/S3 503')),
      } as never,
      { record: auditRecord } as never,
      lock as never,
    );

    await expect(
      service.deletePatientPhoto('Photo Patient', SUPER_ADMIN_ACTOR, CLIENT),
    ).rejects.toThrow(BadGatewayException);
    expect(lock.withLockOrThrow).toHaveBeenCalledTimes(1);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ADMISSION_PHOTO_DELETE_CLEANUP_FAILED',
      }),
    );
  });

  it('Q1 + Q4: runFinanceRetentionCleanup locks per profile, tracks cleanupPendingCount on PDF failure, and retries prior pendingPdfDeletes', async () => {
    const withArchiveLock = vi.fn((fn: () => Promise<unknown>) => fn());
    const deleteStatementObject = vi
      .fn()
      .mockRejectedValueOnce(new Error('transient S3 error'))
      .mockResolvedValueOnce(undefined);
    const dischargeDate = new Date('2025-01-01T00:00:00Z');
    const profile = {
      id: 'prof-1',
      patientId: 'BSF-PAT-2025-0001',
      patientName: 'Settled Patient',
      admissionStatus: 'Discharged',
      admissionDate: new Date('2024-12-01T00:00:00Z'),
      dischargeDate,
      lastSettledCutoffAt: null,
      admissions: [],
      transactions: [
        {
          id: 'tx-1',
          transactionType: 'BILL',
          transactionAmountInr: '1000.00',
          status: 'COMPLETED',
          transactionDate: new Date('2024-12-10T05:00:00Z'),
          createdAt: new Date('2024-12-10T05:00:00Z'),
          updatedAt: new Date('2024-12-10T05:00:00Z'),
        },
      ],
      statements: [
        {
          id: 'stmt-1',
          updatedAt: new Date('2024-12-15T05:00:00Z'),
          versions: [
            {
              id: 'ver-1',
              versionNumber: 1,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'invoices/preprod/2024/12/Settled/ep1/monthly-statement.pdf',
            },
          ],
          invoiceJobs: [],
        },
      ],
      emailDeliveries: [],
    };
    const prisma = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([profile]),
        findUnique: vi.fn().mockResolvedValue(profile),
      },
      emailDeliveryJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientStatement: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      patientFinancialTransaction: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      auditLog: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'aud-prev',
            metadataJson: {
              pendingPdfDeletes: [
                {
                  profileId: 'prof-old',
                  bucket: 'bsf-preprod-invoices',
                  key: 'invoices/preprod/2024/10/Old/ep1/monthly-statement.pdf',
                },
              ],
            },
          },
        ]),
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn().mockImplementation((fn: (tx: unknown) => unknown) =>
        fn(prisma),
      ),
    };
    const summary = await runFinanceRetentionCleanup(
      prisma as never,
      {
        bucket: 'bsf-archive-preprod',
        encryptionKey: Buffer.alloc(32, 7),
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        deleteStatementObject,
        uploadAndVerifyArchive: vi.fn().mockResolvedValue(undefined),
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-06-01T00:00:00Z'),
        withArchiveLock,
      },
    );

    expect(withArchiveLock).toHaveBeenCalledTimes(2);
    expect(summary.cleanedCount).toBe(0);
    expect(summary.cleanupPendingCount).toBe(1);
    expect(summary.pdfCleanupFailedCount).toBe(1);
    expect(summary.retriedPendingPdfsCleanedCount).toBe(1);
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          action: expect.objectContaining({
            in: expect.arrayContaining(['FINANCE_RETENTION_CLEANUP_PENDING']),
          }),
        }),
      }),
    );
  });

  it('Q4: runInvoiceRetentionPurge invokes withArchiveLock per expired version', async () => {
    const withArchiveLock = vi.fn((fn: () => Promise<unknown>) => fn());
    const prisma = {
      patientStatementVersion: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            {
              id: 'ver-exp-1',
              statementId: 'stmt-exp-1',
              versionNumber: 1,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'invoices/preprod/2025/01/A/ep1/monthly-statement.pdf',
              generatedAt: new Date('2025-01-01T00:00:00Z'),
              statement: { statementNumber: 'S-1', latestReadyVersionId: 'ver-exp-1' },
            },
          ])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([]),
        update: vi.fn().mockResolvedValue({}),
      },
      patientStatement: { update: vi.fn().mockResolvedValue({}) },
      invoiceJob: { findMany: vi.fn().mockResolvedValue([]) },
      emailDeliveryJob: { findMany: vi.fn().mockResolvedValue([]) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn().mockImplementation((fn: (tx: unknown) => unknown) =>
        fn(prisma),
      ),
    };
    const storage = {
      defaultInvoiceBucket: 'bsf-preprod-invoices',
      deleteStatementObject: vi.fn().mockResolvedValue(undefined),
      headStatementObject: vi.fn().mockResolvedValue({ exists: false }),
    };

    const res = await runInvoiceRetentionPurge(prisma as never, storage as never, {
      dryRun: false,
      environment: 'preprod',
      referenceDate: new Date('2026-06-01T00:00:00Z'),
      withArchiveLock,
    });

    expect(withArchiveLock).toHaveBeenCalledTimes(1);
    expect(res.purgedCount).toBe(1);
  });

  it('Q3 + Q4: FinanceService rejects missing patientAccountId, re-links legacy NULL episodeId on edit, and blocks during ARCHIVING', async () => {
    const prismaNullAcc = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'No Profile',
          patientId: 'BSF-PAT-2026-0090',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: null,
          admissionStatus: 'Active',
        }),
      },
      patientArchiveIndex: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const svcNull = new FinanceService(
      prismaNullAcc as never,
      { record: vi.fn() } as never,
    );
    await expect(
      svcNull.createTransaction(
        {
          patientName: 'No Profile',
          transactionType: 'ADVANCE',
          category: 'OTHER',
          transactionAmountInr: 100,
          transactionDate: '2026-01-02',
          transactionReason: 'Test',
          status: 'COMPLETED',
        },
        ADMIN_ACTOR,
        CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);

    // Re-link legacy NULL episodeId even when transactionDate is omitted
    const updateMock = vi.fn().mockResolvedValue({
      id: 'tx-legacy',
      patientName: 'Legacy Pt',
      patientAccountId: 'acct-leg',
      episodeId: 'ep-leg-1',
      transactionType: 'ADVANCE',
      category: 'OTHER',
      currency: 'INR',
      transactionAmountInr: { toString: () => '500.00' },
      transactionDate: new Date('2026-01-10T05:00:00Z'),
      transactionReason: 'Updated note',
      paymentMethod: null,
      referenceNo: null,
      status: 'COMPLETED',
      isSettled: true,
      settledAt: new Date(),
      cancelledOrRefundedAt: null,
      statusNote: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      patient: { patientId: 'BSF-PAT-2026-0091' },
      episode: {
        episodeSequence: 1,
        admissionDate: new Date('2026-01-01'),
        dischargeDate: null,
      },
    });
    const prismaRelink = {
      patientFinancialTransaction: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'tx-legacy',
          patientName: 'Legacy Pt',
          patientAccountId: 'acct-leg',
          episodeId: null,
          transactionDate: new Date('2026-01-10T05:00:00Z'),
          status: 'PENDING',
          patient: { patientId: 'BSF-PAT-2026-0091' },
        }),
        update: updateMock,
      },
      patientArchiveIndex: { findFirst: vi.fn().mockResolvedValue(null) },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-leg-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-01-01'),
            dischargeDate: null,
          },
        ]),
      },
    };
    const svcRelink = new FinanceService(
      prismaRelink as never,
      { record: vi.fn() } as never,
    );
    await svcRelink.updateTransaction(
      'tx-legacy',
      { transactionReason: 'Updated note' },
      ADMIN_ACTOR,
      CLIENT,
    );
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ episodeId: 'ep-leg-1' }),
      }),
    );

    // Block transaction creation during ARCHIVING
    const prismaArchiving = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-arch',
          patientName: 'Archiving Pt',
          patientId: 'BSF-PAT-2026-0092',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: new Date('2026-01-20'),
          admissionStatus: 'Discharged',
        }),
      },
      patientArchiveIndex: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'arch-1',
          archiveStatus: AdmissionArchiveStatus.ARCHIVING,
        }),
      },
    };
    const svcArch = new FinanceService(
      prismaArchiving as never,
      { record: vi.fn() } as never,
    );
    await expect(
      svcArch.createTransaction(
        {
          patientName: 'Archiving Pt',
          transactionType: 'ADVANCE',
          category: 'OTHER',
          transactionAmountInr: 100,
          transactionDate: '2026-01-05',
          transactionReason: 'Test',
          status: 'COMPLETED',
        },
        ADMIN_ACTOR,
        CLIENT,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('Q5: deleting the only remaining episode enforces admission:delete, requires exact confirmation, and delegates to PatientDeletionService', async () => {
    const permanentlyDeletePatientUnlocked = vi.fn().mockResolvedValue({
      deleted: true,
      verified: true,
      storageVerified: true,
      databaseVerified: true,
      deletedCounts: {
        admissions: 1,
        financeProfiles: 1,
        episodes: 1,
        archiveIndexes: 0,
        archiveOperations: 0,
        financialTransactions: 2,
        statements: 1,
        statementVersions: 1,
        invoiceJobs: 1,
        emailDeliveries: 0,
        webhookEvents: 0,
      },
      storageDeletedCounts: {
        b2ArchiveObjects: 0,
        b2ArchiveVersions: 0,
        invoicePdfObjects: 1,
        photoObjects: 1,
      },
      batchesDeleted: 0,
      batchesUpdated: 0,
      campaignsDeleted: 0,
      campaignsUpdated: 0,
    });
    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-only',
          patientAccountId: 'acct-only',
          patientId: 'BSF-PAT-2026-0777',
          patientName: 'Solo Patient',
          episodeSequence: 1,
          admissionDate: new Date('2026-01-01'),
          dischargeDate: null,
          archiveRecord: null,
        }),
        count: vi.fn().mockResolvedValue(0),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Solo Patient',
          currentEpisodeId: 'ep-only',
        }),
      },
    };
    const lock = makePassThroughLock();
    const service = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      lock as never,
      {} as never,
      { permanentlyDeletePatientUnlocked } as never,
    );

    // Non-SUPER_ADMIN -> 403 Forbidden
    await expect(
      service.deleteEpisodeById('ep-only', ADMIN_ACTOR, CLIENT, {
        confirmPatientName: 'Solo Patient',
        acknowledged: true,
      }),
    ).rejects.toThrow(ForbiddenException);

    // SUPER_ADMIN without confirmation -> 400 BadRequest
    await expect(
      service.deleteEpisodeById('ep-only', SUPER_ADMIN_ACTOR, CLIENT),
    ).rejects.toThrow(BadRequestException);

    // SUPER_ADMIN with exact confirmation -> delegates cleanly
    const res = await service.deleteEpisodeById(
      'ep-only',
      SUPER_ADMIN_ACTOR,
      CLIENT,
      { confirmPatientName: 'Solo Patient', acknowledged: true },
    );
    expect(permanentlyDeletePatientUnlocked).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({
      deleted: true,
      completed: true,
      cleanupPending: false,
      deletedEntirePatient: true,
      remainingEpisodesCount: 0,
      deletedTransactionsCount: 2,
      deletedStatementsCount: 1,
      deletedPdfObjectsCount: 1,
    });
  });

  it('verifies post-delete HeadObject in runFinanceRetentionCleanup (marks cleanupPending when object still exists)', async () => {
    const dischargeDate = new Date('2025-01-01T00:00:00Z');
    const profile = {
      id: 'prof-head-fail',
      patientId: 'BSF-PAT-2025-0088',
      patientName: 'Head Fail Pt',
      admissionStatus: 'Discharged',
      admissionDate: new Date('2024-12-01T00:00:00Z'),
      dischargeDate,
      lastSettledCutoffAt: null,
      admissions: [],
      transactions: [
        {
          id: 'tx-hf-1',
          transactionType: 'BILL',
          transactionAmountInr: '500.00',
          status: 'COMPLETED',
          transactionDate: new Date('2024-12-10T05:00:00Z'),
          createdAt: new Date('2024-12-10T05:00:00Z'),
          updatedAt: new Date('2024-12-10T05:00:00Z'),
        },
      ],
      statements: [
        {
          id: 'stmt-hf-1',
          updatedAt: new Date('2024-12-15T05:00:00Z'),
          versions: [
            {
              id: 'ver-hf-1',
              versionNumber: 1,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'invoices/preprod/2024/12/HeadFail/ep1/monthly-statement.pdf',
            },
          ],
          invoiceJobs: [],
        },
      ],
      emailDeliveries: [],
    };
    const deleteStatementObject = vi.fn().mockResolvedValue(undefined);
    const headStatementObject = vi.fn().mockResolvedValue({ exists: true });
    const createAudit = vi.fn().mockResolvedValue({});
    const prisma = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([profile]),
        findUnique: vi.fn().mockResolvedValue(profile),
      },
      emailDeliveryJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientStatement: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      patientFinancialTransaction: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      auditLog: {
        findMany: vi.fn().mockResolvedValue([]),
        create: createAudit,
      },
      $transaction: vi.fn().mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const summary = await runFinanceRetentionCleanup(
      prisma as never,
      {
        bucket: 'bsf-archive-preprod',
        encryptionKey: Buffer.alloc(32, 9),
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        deleteStatementObject,
        headStatementObject,
        uploadAndVerifyArchive: vi.fn().mockResolvedValue(undefined),
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-06-01T00:00:00Z'),
      },
    );

    expect(deleteStatementObject).toHaveBeenCalledTimes(1);
    expect(headStatementObject).toHaveBeenCalledWith(
      'bsf-preprod-invoices',
      'invoices/preprod/2024/12/HeadFail/ep1/monthly-statement.pdf',
    );
    expect(summary.cleanedCount).toBe(0);
    expect(summary.cleanupPendingCount).toBe(1);
    expect(summary.pdfCleanupFailedCount).toBe(1);
    expect(createAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'FINANCE_RETENTION_CLEANUP_PENDING',
        }),
      }),
    );
  });

  it('prefers deleteAndVerifyStatementObject in StatementJobProcessor.finalizeReadyJob and records pending delete on failure', async () => {
    const deleteAndVerifyStatementObject = vi
      .fn()
      .mockRejectedValue(new Error('Post-delete verification failed: still exists'));
    const deleteStatementObject = vi.fn().mockResolvedValue(undefined);
    const auditCreate = vi.fn().mockResolvedValue({});
    const prisma = {
      patientStatementVersion: {
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ver-old',
            statementId: 'stmt-1',
            storageBucket: 'bsf-preprod-invoices',
            storageKey: 'invoices/preprod/2026/12/old.pdf',
          },
        ]),
      },
      patientStatement: { update: vi.fn().mockResolvedValue({}) },
      emailDeliveryJob: { findMany: vi.fn().mockResolvedValue([]) },
      invoiceJob: { update: vi.fn().mockResolvedValue({}), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      auditLog: { create: auditCreate },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    const processor = new StatementJobProcessor(
      prisma as never,
      {} as never,
      {} as never,
      { deleteAndVerifyStatementObject, deleteStatementObject } as never,
    );

    await (
      processor as unknown as {
        finalizeReadyJob: (job: unknown, meta: unknown) => Promise<void>;
      }
    ).finalizeReadyJob(
      { id: 'job-v', batchId: 'batch-v', attemptCount: 1, maxAttempts: 3 },
      {
        statementId: 'stmt-1',
        statementVersionId: 'ver-new',
        episodeId: 'ep-1',
        periodType: 'MONTHLY',
        isFinalSettlement: false,
        billingYearMonth: '2026-12',
        patientName: 'Test Pt',
        periodStart: new Date('2026-12-01T00:00:00Z'),
        periodEnd: new Date('2026-12-31T23:59:59Z'),
        storageBucket: 'bsf-preprod-invoices',
        storageKey: 'invoices/preprod/2026/12/new.pdf',
        originalFilename: 'new.pdf',
        sha256Checksum: 'abc',
        fileSizeBytes: 100,
      },
    );

    expect(deleteAndVerifyStatementObject).toHaveBeenCalledTimes(3);
    expect(deleteStatementObject).not.toHaveBeenCalled();
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'FINANCE_STATEMENT_PDF_CLEANUP_PENDING',
        }),
      }),
    );
  });
});
