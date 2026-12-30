import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JobQueueStatus,
  StatementArtifactStatus,
  StatementBatchStatus,
} from '../../src/generated/prisma/client.js';
import { calculatePatientStatementSnapshot } from '../../src/modules/finance/financial-statement-calculator.util.js';
import type { PlaywrightPdfRendererService } from '../../src/modules/finance/playwright-pdf-renderer.service.js';
import { resolveStatementPeriod } from '../../src/modules/finance/statement-period.util.js';
import { EmailCampaignProcessor } from '../../src/workers/email-campaign.processor.js';
import { EmailDeliveryProcessor } from '../../src/workers/email-delivery.processor.js';
import { InvoiceBatchProcessor } from '../../src/workers/invoice-batch.processor.js';
import {
  computeNextRetryAt,
  computeRetryBackoffMinutes,
  sanitizeWorkerError,
} from '../../src/workers/queue-backoff.util.js';
import {
  ReconciliationProcessor,
  resolveInvoiceBatchStatus,
} from '../../src/workers/reconciliation.processor.js';
import type { StatementArtifactStorage } from '../../src/workers/statement-artifact-storage.interface.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';
import {
  deserializeStatementSnapshotJson,
  serializeStatementSnapshotJson,
} from '../../src/workers/statement-snapshot-json.util.js';
import { WorkerModule } from '../../src/workers/worker.module.js';
import { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

function createSyntheticSnapshot() {
  const period = resolveStatementPeriod({
    preset: 'previous_month',
    admissionDate: new Date('2027-01-02T00:00:00.000Z'),
    referenceDate: new Date('2027-02-01T02:30:00.000Z'),
  });
  return calculatePatientStatementSnapshot({
    statementNumber: 'BSF-STMT-202701-P001-ABC123',
    versionNumber: 1,
    generatedAt: new Date('2027-02-01T03:00:00.000Z'),
    isFinalSettlement: false,
    patient: {
      patientId: 'BSF-SYN-001',
      patientName: 'Synthetic Unit Patient',
      admissionDate: new Date('2027-01-02T00:00:00.000Z'),
      admissionStatus: 'Admitted',
      assignedRoomBedNo: 'W-101',
      dischargeDate: null,
    },
    period,
    transactions: [
      {
        id: 'tx-1',
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '15000.00',
        transactionDate: new Date('2027-01-05T06:00:00.000Z'),
        transactionReason: 'Monthly residency & clinical care',
        paymentMethod: null,
        referenceNo: 'INV-001',
        status: 'COMPLETED',
      },
      {
        id: 'tx-2',
        transactionType: 'ADVANCE',
        category: 'ADMISSION_ADVANCE',
        transactionAmountInr: '5000.00',
        transactionDate: new Date('2027-01-06T06:00:00.000Z'),
        transactionReason: 'Guardian advance deposit',
        paymentMethod: 'UPI',
        referenceNo: 'UPI-001',
        status: 'COMPLETED',
      },
    ],
  });
}

describe('Step 64 Milestone 5 — Worker Queue Backoff, Snapshot Serialization & StatementJobProcessor', () => {
  beforeEach(() => {
    vi.stubEnv(
      'DATABASE_URL',
      'postgresql://bsf:test@127.0.0.1:5432/bsf_test_db',
    );
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('BSF_SUPABASE_INVOICE_BUCKET', 'bsf-preprod-invoices');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('computes controlled exponential backoff capped at 60 minutes and next retry dates', () => {
    expect(computeRetryBackoffMinutes(0)).toBe(2);
    expect(computeRetryBackoffMinutes(1)).toBe(2);
    expect(computeRetryBackoffMinutes(2)).toBe(4);
    expect(computeRetryBackoffMinutes(3)).toBe(8);
    expect(computeRetryBackoffMinutes(4)).toBe(16);
    expect(computeRetryBackoffMinutes(5)).toBe(32);
    expect(computeRetryBackoffMinutes(6)).toBe(60);
    expect(computeRetryBackoffMinutes(99)).toBe(60);

    const base = new Date('2027-02-01T00:00:00.000Z');
    expect(computeNextRetryAt(3, base).toISOString()).toBe(
      '2027-02-01T00:08:00.000Z',
    );
  });

  it('sanitizes PostgreSQL URLs, guardian emails, signed query tokens, and newlines from worker errors', () => {
    const dirty = new Error(
      'Failed connecting to postgresql://user:secret@db.host:5432/prod?sslmode=require for guardian.test@example.com on https://s3.host/obj?X-Amz-Signature=deadbeef\nline2',
    );
    const cleaned = sanitizeWorkerError(dirty);

    expect(cleaned).not.toContain('secret');
    expect(cleaned).not.toContain('guardian.test@example.com');
    expect(cleaned).not.toContain('deadbeef');
    expect(cleaned).not.toContain('\n');
    expect(cleaned).toContain('[REDACTED_DB_URL]');
    expect(cleaned).toContain('[REDACTED_EMAIL]');
    expect(cleaned).toContain('?[REDACTED_QUERY]');
    expect(cleaned.length).toBeLessThanOrEqual(500);
  });

  it('maps queue count rollups cleanly via resolveInvoiceBatchStatus', () => {
    expect(
      resolveInvoiceBatchStatus({
        total: 0,
        completed: 0,
        failed: 0,
        active: 0,
      }),
    ).toBe(StatementBatchStatus.COMPLETED);
    expect(
      resolveInvoiceBatchStatus({
        total: 5,
        completed: 2,
        failed: 1,
        active: 2,
      }),
    ).toBe(StatementBatchStatus.PROCESSING);
    expect(
      resolveInvoiceBatchStatus({
        total: 5,
        completed: 5,
        failed: 0,
        active: 0,
      }),
    ).toBe(StatementBatchStatus.COMPLETED);
    expect(
      resolveInvoiceBatchStatus({
        total: 5,
        completed: 3,
        failed: 2,
        active: 0,
      }),
    ).toBe(StatementBatchStatus.PARTIAL_FAILURE);
    expect(
      resolveInvoiceBatchStatus({
        total: 3,
        completed: 0,
        failed: 3,
        active: 0,
      }),
    ).toBe(StatementBatchStatus.FAILED);
  });

  it('round-trips BigInt paise financial snapshots across JSONB serialization losslessly', () => {
    const snapshot = createSyntheticSnapshot();
    const serialized = serializeStatementSnapshotJson(snapshot);
    const parsed = JSON.parse(JSON.stringify(serialized));
    const roundTripped = deserializeStatementSnapshotJson(parsed);

    expect(roundTripped.statementNumber).toBe(snapshot.statementNumber);
    expect(roundTripped.totals.billsChargesPaise).toBe(1500000n);
    expect(roundTripped.totals.advancesPaise).toBe(500000n);
    expect(roundTripped.totals.outstandingAmountPaise).toBe(1000000n);
    expect(roundTripped.period.periodStartIso).toBe(
      snapshot.period.periodStartIso,
    );
    expect(roundTripped.expenseEntries).toHaveLength(1);
    expect(roundTripped.receivedEntries).toHaveLength(1);
    expect(roundTripped.expenseEntries[0]?.amountPaise).toBe('1500000');
  });

  it('processes a claimed job end-to-end, uploads artifact, updates discharge cutoff, and cleans temp PDF', async () => {
    const snapshot = createSyntheticSnapshot();
    const serializedSnapshot = serializeStatementSnapshotJson({
      ...snapshot,
      isFinalSettlement: true,
    });

    const versionUpdateMock = vi.fn().mockResolvedValue({});
    const statementUpdateMock = vi.fn().mockResolvedValue({});
    const admissionUpdateMock = vi.fn().mockResolvedValue({});
    const jobUpdateMock = vi.fn().mockResolvedValue({});

    const periodEndDate = new Date(snapshot.period.periodEndIso);

    const fakePrisma = {
      patientStatementVersion: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'ver-1',
          statementId: 'stmt-1',
          versionNumber: 1,
          artifactStatus: StatementArtifactStatus.PENDING,
          storageBucket: null,
          storageKey: null,
          originalFilename: null,
          sha256Checksum: null,
          fileSizeBytes: null,
          snapshotPayloadJson: serializedSnapshot,
          statement: {
            statementNumber: snapshot.statementNumber,
            billingYearMonth: '2027-01',
            isFinalSettlement: true,
            periodEnd: periodEndDate,
            patient: {
              patientName: 'Synthetic Unit Patient',
              patientPhotoKey: null,
              patientPhotoUrl: null,
            },
          },
        }),
        update: versionUpdateMock,
      },
      $transaction: vi.fn(async (arg: unknown) => {
        if (typeof arg === 'function') {
          return arg({
            patientStatementVersion: { update: versionUpdateMock },
            patientStatement: { update: statementUpdateMock },
            patientAdmission: { updateMany: admissionUpdateMock },
            patientFinanceProfile: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
            invoiceJob: { update: jobUpdateMock },
          });
        }
        return Promise.all(arg as Promise<unknown>[]);
      }),
    } as unknown as WorkerPrismaService;

    const cleanupMock = vi.fn().mockResolvedValue(undefined);
    const renderMock = vi.fn().mockResolvedValue({
      pdfPath: '/tmp/synthetic-stmt.pdf',
      fileSizeBytes: 42100,
      sha256Checksum: 'a'.repeat(64),
      cleanup: cleanupMock,
    });
    const uploadMock = vi.fn().mockResolvedValue(undefined);

    const storage: StatementArtifactStorage = {
      defaultInvoiceBucket: 'bsf-preprod-invoices',
      buildStatementObjectKey: ({ statementId, versionNumber }) =>
        `invoices/preprod/2027/01/${statementId}/version-${String(versionNumber)}.pdf`,
      headStatementObject: vi.fn().mockResolvedValue({ exists: false }),
      uploadStatementPdfFile: uploadMock,
      fetchPatientPhotoDataUri: vi.fn().mockResolvedValue(null),
    };

    const processor = new StatementJobProcessor(
      fakePrisma,
      {
        renderStatementPdfToTempFile: renderMock,
      } as unknown as PlaywrightPdfRendererService,
      new ReconciliationProcessor(fakePrisma),
      storage,
    );

    const outcome = await processor.processClaimedJob({
      id: 'job-1',
      jobType: 'DISCHARGE_SETTLEMENT',
      batchId: 'batch-1',
      statementId: 'stmt-1',
      statementVersionId: 'ver-1',
      attemptCount: 1,
      maxAttempts: 5,
    });

    expect(outcome).toEqual({
      jobId: 'job-1',
      batchId: 'batch-1',
      status: 'COMPLETED',
      recoveredFromUpload: false,
    });
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(uploadMock).toHaveBeenCalledWith(
      expect.objectContaining({
        bucket: 'bsf-preprod-invoices',
        key: 'invoices/preprod/2027/01/stmt-1/version-1.pdf',
        sha256Checksum: 'a'.repeat(64),
        contentType: 'application/pdf',
      }),
    );
    expect(admissionUpdateMock).toHaveBeenCalledWith({
      where: {
        patientName: 'Synthetic Unit Patient',
        OR: [
          { lastSettledCutoffAt: null },
          { lastSettledCutoffAt: { lt: periodEndDate } },
        ],
      },
      data: { lastSettledCutoffAt: periodEndDate },
    });
    expect(jobUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-1' },
        data: expect.objectContaining({ status: JobQueueStatus.COMPLETED }),
      }),
    );
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });

  it('recovers UPLOADING artifacts via HeadObject checksum verification without re-running Playwright', async () => {
    const snapshot = createSyntheticSnapshot();
    const versionUpdateMock = vi.fn().mockResolvedValue({});
    const statementUpdateMock = vi.fn().mockResolvedValue({});
    const jobUpdateMock = vi.fn().mockResolvedValue({});

    const fakePrisma = {
      patientStatementVersion: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'ver-rec',
          statementId: 'stmt-rec',
          versionNumber: 2,
          artifactStatus: StatementArtifactStatus.UPLOADING,
          storageBucket: 'bsf-preprod-invoices',
          storageKey: 'invoices/preprod/2027/01/stmt-rec/version-2.pdf',
          originalFilename: 'BSF-STMT-v2.pdf',
          sha256Checksum: 'b'.repeat(64),
          fileSizeBytes: 51200,
          snapshotPayloadJson: serializeStatementSnapshotJson(snapshot),
          statement: {
            statementNumber: snapshot.statementNumber,
            billingYearMonth: '2027-01',
            isFinalSettlement: false,
            periodEnd: new Date(snapshot.period.periodEndIso),
            patient: {
              patientName: 'Synthetic Unit Patient',
              patientPhotoKey: null,
              patientPhotoUrl: null,
            },
          },
        }),
      },
      $transaction: vi.fn(async (arg: unknown) => {
        if (typeof arg === 'function') {
          return arg({
            patientStatementVersion: { update: versionUpdateMock },
            patientStatement: { update: statementUpdateMock },
            patientAdmission: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
            patientFinanceProfile: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
            invoiceJob: { update: jobUpdateMock },
          });
        }
        return Promise.all(arg as Promise<unknown>[]);
      }),
    } as unknown as WorkerPrismaService;

    const renderMock = vi.fn();
    const uploadMock = vi.fn();

    const storage: StatementArtifactStorage = {
      defaultInvoiceBucket: 'bsf-preprod-invoices',
      buildStatementObjectKey: () => 'unused',
      headStatementObject: vi.fn().mockResolvedValue({
        exists: true,
        sizeBytes: 51200,
        sha256Checksum: 'b'.repeat(64),
      }),
      uploadStatementPdfFile: uploadMock,
    };

    const processor = new StatementJobProcessor(
      fakePrisma,
      {
        renderStatementPdfToTempFile: renderMock,
      } as unknown as PlaywrightPdfRendererService,
      new ReconciliationProcessor(fakePrisma),
      storage,
    );

    const outcome = await processor.processClaimedJob({
      id: 'job-rec',
      jobType: 'GENERATE_STATEMENT',
      batchId: 'batch-rec',
      statementId: 'stmt-rec',
      statementVersionId: 'ver-rec',
      attemptCount: 2,
      maxAttempts: 5,
    });

    expect(outcome).toEqual({
      jobId: 'job-rec',
      batchId: 'batch-rec',
      status: 'COMPLETED',
      recoveredFromUpload: true,
    });
    expect(renderMock).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
    expect(versionUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          artifactStatus: StatementArtifactStatus.READY,
        }),
      }),
    );
  });

  it('transitions failed jobs to RETRY with sanitized error & cleanup, and marks FAILED on maxAttempts', async () => {
    const snapshot = createSyntheticSnapshot();
    const cleanupMock = vi.fn().mockResolvedValue(undefined);
    const jobUpdateMock = vi.fn().mockResolvedValue({});
    const versionUpdateMock = vi.fn().mockResolvedValue({});

    const fakePrisma = {
      patientStatementVersion: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'ver-fail',
          statementId: 'stmt-fail',
          versionNumber: 1,
          artifactStatus: StatementArtifactStatus.PENDING,
          storageBucket: null,
          storageKey: null,
          originalFilename: null,
          sha256Checksum: null,
          fileSizeBytes: null,
          snapshotPayloadJson: serializeStatementSnapshotJson(snapshot),
          statement: {
            statementNumber: snapshot.statementNumber,
            billingYearMonth: '2027-01',
            isFinalSettlement: false,
            periodEnd: new Date(snapshot.period.periodEndIso),
            patient: {
              patientName: 'Synthetic Unit Patient',
              patientPhotoKey: null,
              patientPhotoUrl: null,
            },
          },
        }),
        update: versionUpdateMock,
      },
      invoiceJob: { update: jobUpdateMock },
      $transaction: vi.fn(async (arg: unknown) => {
        if (Array.isArray(arg)) {
          return Promise.all(arg);
        }
        return undefined;
      }),
    } as unknown as WorkerPrismaService;

    const processor = new StatementJobProcessor(
      fakePrisma,
      {
        renderStatementPdfToTempFile: vi.fn().mockResolvedValue({
          pdfPath: '/tmp/fail.pdf',
          fileSizeBytes: 1000,
          sha256Checksum: 'c'.repeat(64),
          cleanup: cleanupMock,
        }),
      } as unknown as PlaywrightPdfRendererService,
      new ReconciliationProcessor(fakePrisma),
      {
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        buildStatementObjectKey: () => 'invoices/preprod/2027/01/s/v1.pdf',
        headStatementObject: vi.fn().mockResolvedValue({ exists: false }),
        uploadStatementPdfFile: vi
          .fn()
          .mockRejectedValue(
            new Error(
              'S3 PUT denied for guardian@secret.org postgresql://u:p@h/db?token=xyz',
            ),
          ),
      },
    );

    const retryOutcome = await processor.processClaimedJob({
      id: 'job-retry',
      jobType: 'GENERATE_STATEMENT',
      batchId: 'batch-1',
      statementId: 'stmt-fail',
      statementVersionId: 'ver-fail',
      attemptCount: 2,
      maxAttempts: 5,
    });

    expect(retryOutcome.status).toBe('RETRY');
    expect(cleanupMock).toHaveBeenCalledTimes(1);
    const retryUpdateCall = jobUpdateMock.mock.calls[0]?.[0] as {
      data: { status: JobQueueStatus; lastError: string };
    };
    expect(retryUpdateCall.data.status).toBe(JobQueueStatus.RETRY);
    expect(retryUpdateCall.data.lastError).not.toContain('guardian@secret.org');
    expect(retryUpdateCall.data.lastError).toContain('[REDACTED_DB_URL]');

    jobUpdateMock.mockClear();

    const exhaustedOutcome = await processor.processClaimedJob({
      id: 'job-exhausted',
      jobType: 'GENERATE_STATEMENT',
      batchId: 'batch-1',
      statementId: 'stmt-fail',
      statementVersionId: 'ver-fail',
      attemptCount: 5,
      maxAttempts: 5,
    });

    expect(exhaustedOutcome.status).toBe('FAILED');
    const finalUpdateCall = jobUpdateMock.mock.calls[0]?.[0] as {
      data: { status: JobQueueStatus };
    };
    expect(finalUpdateCall.data.status).toBe(JobQueueStatus.FAILED);
  });

  it('compiles WorkerModule cleanly under esbuild/tsx without emitDecoratorMetadata (all processors resolve)', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(WorkerPrismaService)
      .useValue({ $connect: vi.fn(), $disconnect: vi.fn() })
      .compile();

    try {
      expect(moduleRef.get(InvoiceBatchProcessor)).toBeInstanceOf(
        InvoiceBatchProcessor,
      );
      expect(moduleRef.get(EmailCampaignProcessor)).toBeInstanceOf(
        EmailCampaignProcessor,
      );
      expect(moduleRef.get(EmailDeliveryProcessor)).toBeInstanceOf(
        EmailDeliveryProcessor,
      );
      expect(moduleRef.get(ReconciliationProcessor)).toBeInstanceOf(
        ReconciliationProcessor,
      );
      expect(moduleRef.get(StatementJobProcessor)).toBeInstanceOf(
        StatementJobProcessor,
      );
    } finally {
      await moduleRef.close();
    }
  });
});
