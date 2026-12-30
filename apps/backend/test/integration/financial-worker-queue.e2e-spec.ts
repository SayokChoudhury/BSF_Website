import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  JobQueueStatus,
  StatementArtifactStatus,
  StatementBatchStatus,
} from '../../src/generated/prisma/client.js';
import { PlaywrightPdfRendererService } from '../../src/modules/finance/playwright-pdf-renderer.service.js';
import { InvoiceBatchProcessor } from '../../src/workers/invoice-batch.processor.js';
import { ReconciliationProcessor } from '../../src/workers/reconciliation.processor.js';
import {
  DeferredStatementArtifactStorage,
  STATEMENT_ARTIFACT_STORAGE,
} from '../../src/workers/statement-artifact-storage.interface.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';
import { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';
import { WorkerModule } from '../../src/workers/worker.module.js';

describe('Step 64 Milestone 5 — Worker Queue, FOR UPDATE SKIP LOCKED & Reconciliation (e2e)', () => {
  let moduleRef: TestingModule;
  let prisma: WorkerPrismaService;
  let batchProcessor: InvoiceBatchProcessor;
  let statementProcessor: StatementJobProcessor;
  let reconciliation: ReconciliationProcessor;
  const uploadedStorageKeys: string[] = [];
  const deletedStorageKeys: string[] = [];

  const syntheticPatientOne = 'E2E M5 Worker Patient One';
  const syntheticPatientTwo = 'E2E M5 Worker Patient Two';
  const syntheticPatientOneId = 'BSF-M5-001';
  const syntheticPatientTwoId = 'BSF-M5-002';
  const targetRefDate = new Date('2020-02-01T02:30:00.000Z'); // Previous IST month = 2020-01
  const createdTempFiles: string[] = [];

  async function cleanupSyntheticData() {
    await prisma.emailDeliveryJob.deleteMany({
      where: {
        patientName: { in: [syntheticPatientOne, syntheticPatientTwo] },
      },
    });
    await prisma.invoiceBatch.deleteMany({
      where: {
        OR: [
          { billingYearMonth: '2020-01' },
          { idempotencyKey: { startsWith: 'DISCHARGE:BSF-M5-' } },
          { idempotencyKey: { startsWith: 'INDIVIDUAL:BSF-M5-' } },
        ],
      },
    });
    await prisma.patientStatement.deleteMany({
      where: {
        patientName: { in: [syntheticPatientOne, syntheticPatientTwo] },
      },
    });
    await prisma.patientFinancialTransaction.deleteMany({
      where: {
        patientName: { in: [syntheticPatientOne, syntheticPatientTwo] },
      },
    });
    await prisma.patientAdmission.deleteMany({
      where: {
        patientName: { in: [syntheticPatientOne, syntheticPatientTwo] },
      },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: {
        patientName: { in: [syntheticPatientOne, syntheticPatientTwo] },
      },
    });
  }

  beforeAll(async () => {
    const stubPdfRenderer = {
      renderStatementPdfToTempFile: vi.fn(async () => {
        const pdfPath = join(
          tmpdir(),
          `bsf-m5-test-${String(Date.now())}-${Math.random().toString(16).slice(2)}.pdf`,
        );
        const bytes = Buffer.from('%PDF-1.4\n%BSF-SYNTHETIC-TEST\n%%EOF\n');
        await writeFile(pdfPath, bytes);
        createdTempFiles.push(pdfPath);
        return {
          pdfPath,
          fileSizeBytes: bytes.length,
          sha256Checksum: createHash('sha256').update(bytes).digest('hex'),
          cleanup: async () => {
            await rm(pdfPath, { force: true });
          },
        };
      }),
    };

    const baseStorage = new DeferredStatementArtifactStorage();
    const trackingStorage = {
      defaultInvoiceBucket: baseStorage.defaultInvoiceBucket,
      buildStatementObjectKey: (
        input: Parameters<DeferredStatementArtifactStorage['buildStatementObjectKey']>[0],
      ) => baseStorage.buildStatementObjectKey(input),
      headStatementObject: () => baseStorage.headStatementObject(),
      uploadStatementPdfFile: async (input: {
        bucket: string;
        key: string;
        filePath: string;
        sha256Checksum: string;
        contentType: 'application/pdf';
      }) => {
        uploadedStorageKeys.push(input.key);
      },
      deleteStatementObject: async (_bucket: string, key: string) => {
        deletedStorageKeys.push(key);
      },
      downloadStatementPdfBuffer: () => baseStorage.downloadStatementPdfBuffer(),
      fetchPatientPhotoDataUri: () => baseStorage.fetchPatientPhotoDataUri(),
    };

    moduleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(PlaywrightPdfRendererService)
      .useValue(stubPdfRenderer)
      .overrideProvider(STATEMENT_ARTIFACT_STORAGE)
      .useValue(trackingStorage)
      .compile();

    await moduleRef.init();

    prisma = moduleRef.get(WorkerPrismaService);
    batchProcessor = moduleRef.get(InvoiceBatchProcessor);
    statementProcessor = moduleRef.get(StatementJobProcessor);
    reconciliation = moduleRef.get(ReconciliationProcessor);

    await cleanupSyntheticData();

    await prisma.patientAdmission.createMany({
      data: [
        {
          patientName: syntheticPatientOne,
          patientId: syntheticPatientOneId,
          admissionDate: new Date('2020-01-05'),
          admissionStatus: 'Admitted',
          guardianName: 'Guardian One',
          guardianEmail: 'm5.one@example.test',
          guardianEmailVerified: true,
          guardianEmailVerifiedAt: new Date('2020-01-05T00:00:00.000Z'),
        },
        {
          patientName: syntheticPatientTwo,
          patientId: syntheticPatientTwoId,
          admissionDate: new Date('2020-01-06'),
          admissionStatus: 'Active',
          guardianName: 'Guardian Two',
          guardianEmail: 'm5.two@example.test',
          guardianEmailVerified: true,
          guardianEmailVerifiedAt: new Date('2020-01-06T00:00:00.000Z'),
        },
      ],
    });

    const epOne = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: syntheticPatientOneId },
    });
    const epTwo = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: syntheticPatientTwoId },
    });

    await prisma.patientFinancialTransaction.createMany({
      data: [
        {
          patientName: syntheticPatientOne,
          patientAccountId: epOne.patientAccountId,
          episodeId: epOne.id,
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '12000.00',
          transactionDate: new Date('2020-01-10T06:00:00.000Z'),
          transactionReason: 'Synthetic Jan care bill',
          status: 'COMPLETED',
          isSettled: true,
        },
        {
          patientName: syntheticPatientTwo,
          patientAccountId: epTwo.patientAccountId,
          episodeId: epTwo.id,
          transactionType: 'EXPENSE',
          category: 'MEDICINE',
          transactionAmountInr: '4500.00',
          transactionDate: new Date('2020-01-11T06:00:00.000Z'),
          transactionReason: 'Synthetic Jan pharmacy',
          status: 'COMPLETED',
          isSettled: true,
        },
      ],
    });
  });

  beforeEach(async () => {
    await prisma.invoiceBatch.deleteMany({
      where: {
        OR: [
          { billingYearMonth: '2020-01' },
          { idempotencyKey: { startsWith: 'DISCHARGE:BSF-M5-' } },
        ],
      },
    });
    await prisma.patientStatement.deleteMany({
      where: {
        patientName: { in: [syntheticPatientOne, syntheticPatientTwo] },
      },
    });
    await prisma.patientAdmission.updateMany({
      where: {
        patientName: { in: [syntheticPatientOne, syntheticPatientTwo] },
      },
      data: {
        admissionStatus: 'Admitted',
        dischargeDate: null,
        lastSettledCutoffAt: null,
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await cleanupSyntheticData();
    }
    for (const filePath of createdTempFiles) {
      await rm(filePath, { force: true });
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  it('creates an idempotent 2020-01 monthly batch even under concurrent calls', async () => {
    const [first, second] = await Promise.all([
      batchProcessor.ensureMonthlyBatchForPreviousMonth({
        referenceDate: targetRefDate,
      }),
      batchProcessor.ensureMonthlyBatchForPreviousMonth({
        referenceDate: targetRefDate,
      }),
    ]);

    expect(first.billingYearMonth).toBe('2020-01');
    expect(second.billingYearMonth).toBe('2020-01');
    expect(first.batchId).toBe(second.batchId);
    expect([first.created, second.created].filter(Boolean)).toHaveLength(1);

    const queuedCount = await prisma.invoiceJob.count({
      where: { batchId: first.batchId },
    });
    expect(queuedCount).toBe(2);
  });

  it('claims disjoint jobs across concurrent workers using FOR UPDATE SKIP LOCKED', async () => {
    const batch = await batchProcessor.ensureMonthlyBatchForPreviousMonth({
      referenceDate: targetRefDate,
    });
    expect(batch.totalQueuedJobs).toBe(2);

    const [claimA, claimB] = await Promise.all([
      statementProcessor.claimNextInvoiceJob('gha-worker-a', 5),
      statementProcessor.claimNextInvoiceJob('gha-worker-b', 5),
    ]);

    expect(claimA).not.toBeNull();
    expect(claimB).not.toBeNull();
    expect(claimA?.id).not.toBe(claimB?.id);

    const claimC = await statementProcessor.claimNextInvoiceJob(
      'gha-worker-c',
      5,
    );
    expect(claimC).toBeNull();

    const dbJobs = await prisma.invoiceJob.findMany({
      where: { batchId: batch.batchId },
      orderBy: { createdAt: 'asc' },
    });
    expect(dbJobs).toHaveLength(2);
    expect(dbJobs.every((j) => j.status === JobQueueStatus.PROCESSING)).toBe(
      true,
    );
    expect(dbJobs.every((j) => j.attemptCount === 1)).toBe(true);
  });

  it('recovers expired locks to RETRY or FAILED and rolls batch status via reconciliation', async () => {
    const batch = await batchProcessor.ensureMonthlyBatchForPreviousMonth({
      referenceDate: targetRefDate,
    });

    const jobA = await statementProcessor.claimNextInvoiceJob('crashed-a', 5);
    const jobB = await statementProcessor.claimNextInvoiceJob('crashed-b', 5);
    expect(jobA).not.toBeNull();
    expect(jobB).not.toBeNull();

    const expiredAt = new Date(Date.now() - 60_000);
    await prisma.invoiceJob.update({
      where: { id: jobA!.id },
      data: { lockExpiresAt: expiredAt, attemptCount: 1 },
    });
    await prisma.invoiceJob.update({
      where: { id: jobB!.id },
      data: { lockExpiresAt: expiredAt, attemptCount: 5, maxAttempts: 5 },
    });

    const recovery = await reconciliation.recoverExpiredLocks();
    expect(recovery.invoiceJobsRequeued).toBe(1);
    expect(recovery.invoiceJobsFailed).toBe(1);

    const refreshedA = await prisma.invoiceJob.findUniqueOrThrow({
      where: { id: jobA!.id },
    });
    const refreshedB = await prisma.invoiceJob.findUniqueOrThrow({
      where: { id: jobB!.id },
    });
    expect(refreshedA.status).toBe(JobQueueStatus.RETRY);
    expect(refreshedA.lockedAt).toBeNull();
    expect(refreshedB.status).toBe(JobQueueStatus.FAILED);

    const loopSummary = await statementProcessor.runBatchLoop({
      workerId: 'recovery-worker',
      maxJobs: 10,
    });
    expect(loopSummary.processedCount).toBe(1);
    expect(loopSummary.completedCount).toBe(1);
    expect(loopSummary.touchedBatchIds).toEqual([batch.batchId]);

    for (const filePath of createdTempFiles) {
      expect(existsSync(filePath)).toBe(false);
    }

    const reconciledBatch = await prisma.invoiceBatch.findUniqueOrThrow({
      where: { id: batch.batchId },
    });
    expect(reconciledBatch.status).toBe(StatementBatchStatus.PARTIAL_FAILURE);
    expect(reconciledBatch.completedCount).toBe(1);
    expect(reconciledBatch.failedCount).toBe(1);

    const readyVersion = await prisma.patientStatementVersion.findUniqueOrThrow({
      where: { id: jobA!.statementVersionId },
    });
    expect(readyVersion.artifactStatus).toBe(StatementArtifactStatus.READY);
    expect(readyVersion.sha256Checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it('updates lastSettledCutoffAt on final settlement and enforces discharge statement idempotency', async () => {
    const dischargeDate = new Date('2020-01-20T00:00:00.000Z');
    await prisma.patientAdmission.update({
      where: { patientName: syntheticPatientOne },
      data: {
        admissionStatus: 'Discharged',
        dischargeDate,
      },
    });

    const first = await batchProcessor.createSinglePatientStatementJob({
      patientName: syntheticPatientOne,
      preset: 'discharge_final',
      toDate: '2020-01-20',
      isFinalSettlement: true,
    });
    const duplicate = await batchProcessor.createSinglePatientStatementJob({
      patientName: syntheticPatientOne,
      preset: 'discharge_final',
      toDate: '2020-01-20',
      isFinalSettlement: true,
    });

    expect(first.created).toBe(true);
    expect(duplicate.created).toBe(false);
    expect(duplicate.statementId).toBe(first.statementId);

    const summary = await statementProcessor.runBatchLoop({
      workerId: 'discharge-worker',
      maxJobs: 5,
    });
    expect(summary.completedCount).toBe(1);

    const updatedAdmission = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: syntheticPatientOne },
    });
    expect(updatedAdmission.lastSettledCutoffAt).not.toBeNull();
  });

  it('writes distinct _v1/_v2 S3 keys on regeneration and keeps at most 1 READY invoice per patient per month (HIGH-F1)', async () => {
    uploadedStorageKeys.length = 0;
    deletedStorageKeys.length = 0;

    const batch = await batchProcessor.ensureMonthlyBatchForPreviousMonth({
      referenceDate: targetRefDate,
    });
    await statementProcessor.runBatchLoop({
      workerId: 'regen-v1-worker',
      maxJobs: 10,
    });

    const stmt = await prisma.patientStatement.findFirstOrThrow({
      where: {
        patientName: syntheticPatientOne,
        billingYearMonth: '2020-01',
        isFinalSettlement: false,
      },
      include: {
        versions: { orderBy: { versionNumber: 'asc' } },
      },
    });
    expect(stmt.versions).toHaveLength(1);
    const v1 = stmt.versions[0]!;
    expect(v1.artifactStatus).toBe(StatementArtifactStatus.READY);
    expect(v1.storageKey).toMatch(/monthly-statement_v1\.pdf$/);

    const v2 = await prisma.patientStatementVersion.create({
      data: {
        statementId: stmt.id,
        versionNumber: 2,
        triggerSource: v1.triggerSource,
        openingBalanceInr: v1.openingBalanceInr,
        previousOutstandingInr: v1.previousOutstandingInr,
        paymentsReceivedInr: v1.paymentsReceivedInr,
        billsChargesInr: v1.billsChargesInr,
        expensesInr: v1.expensesInr,
        advancesInr: v1.advancesInr,
        adjustmentsInr: v1.adjustmentsInr,
        refundsInr: v1.refundsInr,
        totalChargesInr: v1.totalChargesInr,
        totalPaymentsInr: v1.totalPaymentsInr,
        closingBalanceInr: v1.closingBalanceInr,
        pendingAmountInr: v1.pendingAmountInr,
        outstandingAmountInr: v1.outstandingAmountInr,
        snapshotPayloadJson: v1.snapshotPayloadJson as object,
        artifactStatus: StatementArtifactStatus.PENDING,
      },
    });
    await prisma.invoiceJob.create({
      data: {
        idempotencyKey: `JOB:HIGH-F1:REGEN:${v2.id}`,
        jobType: 'GENERATE_STATEMENT',
        batchId: batch.batchId,
        statementId: stmt.id,
        statementVersionId: v2.id,
        status: JobQueueStatus.PENDING,
        attemptCount: 0,
        maxAttempts: 3,
      },
    });

    const v2Loop = await statementProcessor.runBatchLoop({
      workerId: 'regen-v2-worker',
      maxJobs: 5,
    });
    expect(v2Loop.completedCount).toBe(1);

    const allVersions = await prisma.patientStatementVersion.findMany({
      where: { statementId: stmt.id },
      orderBy: { versionNumber: 'asc' },
    });
    expect(allVersions).toHaveLength(2);
    const refreshedV1 = allVersions[0]!;
    const refreshedV2 = allVersions[1]!;

    expect(refreshedV1.artifactStatus).toBe(StatementArtifactStatus.PURGED);
    expect(refreshedV2.artifactStatus).toBe(StatementArtifactStatus.READY);
    expect(refreshedV2.storageKey).toMatch(/monthly-statement_v2\.pdf$/);
    expect(refreshedV2.storageKey).not.toBe(refreshedV1.storageKey);

    // At most 1 READY invoice version exists for this patient + month
    const readyCount = await prisma.patientStatementVersion.count({
      where: {
        artifactStatus: StatementArtifactStatus.READY,
        statement: {
          patientName: syntheticPatientOne,
          billingYearMonth: '2020-01',
          isFinalSettlement: false,
        },
      },
    });
    expect(readyCount).toBe(1);

    // Distinct upload keys & physical delete of superseded _v1.pdf
    expect(uploadedStorageKeys).toContain(refreshedV1.storageKey!);
    expect(uploadedStorageKeys).toContain(refreshedV2.storageKey!);
    expect(deletedStorageKeys).toContain(refreshedV1.storageKey!);
    expect(deletedStorageKeys).not.toContain(refreshedV2.storageKey!);
  });
});
