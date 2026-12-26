import { createHash } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { StatementArtifactStatus } from '../../src/generated/prisma/client.js';
import { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import { StorageModule } from '../../src/infrastructure/storage/storage.module.js';
import { PlaywrightPdfRendererService } from '../../src/modules/finance/playwright-pdf-renderer.service.js';
import { InvoiceBatchProcessor } from '../../src/workers/invoice-batch.processor.js';
import { STATEMENT_ARTIFACT_STORAGE } from '../../src/workers/statement-artifact-storage.interface.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';
import { SupabaseStatementArtifactStorage } from '../../src/workers/supabase-statement-storage.adapter.js';
import { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';
import { WorkerModule } from '../../src/workers/worker.module.js';

describe('Step 64 Milestone 6 — Private S3 Invoice Bucket, Presigned URLs & UPLOADING Recovery (e2e)', () => {
  let moduleRef: TestingModule;
  let prisma: WorkerPrismaService;
  let objectStorage: ObjectStorageService;
  let workerStorage: SupabaseStatementArtifactStorage;
  let batchProcessor: InvoiceBatchProcessor;
  let statementProcessor: StatementJobProcessor;
  let storageEndpoint = '';
  let renderSpy: ReturnType<typeof vi.fn>;

  const syntheticPatientName = 'E2E M6 S3 Patient';
  const syntheticPatientId = 'BSF-M6-001';
  const uploadedPhotoKey = 'e2e-m6/patient-photo.png';
  let tmpPdfPath = '';

  async function cleanupSynthetic() {
    await prisma.invoiceBatch.deleteMany({
      where: { idempotencyKey: { startsWith: 'INDIVIDUAL:BSF-M6-' } },
    });
    await prisma.patientStatement.deleteMany({
      where: { patientName: syntheticPatientName },
    });
    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName: syntheticPatientName },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: syntheticPatientName },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientName: syntheticPatientName },
    });
  }

  beforeAll(async () => {
    const env = loadAndValidateEnv();
    storageEndpoint = env.STORAGE_ENDPOINT.replace(/\/+$/, '');

    renderSpy = vi.fn();

    moduleRef = await Test.createTestingModule({
      imports: [WorkerModule, StorageModule],
    })
      .overrideProvider(PlaywrightPdfRendererService)
      .useValue({ renderStatementPdfToTempFile: renderSpy })
      .compile();

    await moduleRef.init();

    prisma = moduleRef.get(WorkerPrismaService);
    objectStorage = moduleRef.get(ObjectStorageService);
    workerStorage = moduleRef.get(STATEMENT_ARTIFACT_STORAGE);
    batchProcessor = moduleRef.get(InvoiceBatchProcessor);
    statementProcessor = moduleRef.get(StatementJobProcessor);

    await cleanupSynthetic();

    await prisma.patientAdmission.create({
      data: {
        patientName: syntheticPatientName,
        patientId: syntheticPatientId,
        admissionDate: new Date('2021-01-04'),
        admissionStatus: 'Admitted',
        patientPhotoKey: uploadedPhotoKey,
      },
    });

    const ep = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: syntheticPatientId },
    });

    await prisma.patientFinancialTransaction.create({
      data: {
        patientName: syntheticPatientName,
        patientAccountId: ep.patientAccountId,
        episodeId: ep.id,
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        currency: 'INR',
        transactionAmountInr: '1500.00',
        transactionDate: new Date('2021-02-01T00:00:00.000Z'),
        transactionReason: 'E2E M6 treatment charge',
        status: 'COMPLETED',
        isSettled: true,
        settledAt: new Date('2021-02-01T00:00:00.000Z'),
      },
    });
  });

  afterAll(async () => {
    if (tmpPdfPath) {
      await rm(tmpPdfPath, { force: true });
    }
    if (objectStorage) {
      await objectStorage.deleteObject(uploadedPhotoKey);
    }
    if (prisma) {
      await cleanupSynthetic();
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  it('uploads PDF privately, rejects unauthenticated HTTP GET, serves via presigned URL, and recovers UPLOADING state without Playwright', async () => {
    const pdfBytes = Buffer.from(
      '%PDF-1.4\n%BSF-M6-PRIVATE-S3-TEST\n%%EOF\n',
    );
    const pdfSha = createHash('sha256').update(pdfBytes).digest('hex');
    tmpPdfPath = join(tmpdir(), `bsf-m6-e2e-${String(Date.now())}.pdf`);
    await writeFile(tmpPdfPath, pdfBytes);

    const bucket = workerStorage.defaultInvoiceBucket;
    const objectKey = workerStorage.buildStatementObjectKey({
      environment: 'test',
      billingYearMonth: '2021-01',
      statementId: 'stmt-m6-recover',
      versionNumber: 1,
    });

    await workerStorage.uploadStatementPdfFile({
      bucket,
      key: objectKey,
      filePath: tmpPdfPath,
      sha256Checksum: pdfSha,
      contentType: 'application/pdf',
    });

    const head = await objectStorage.headPrivateInvoiceObject(
      objectKey,
      bucket,
    );
    expect(head.exists).toBe(true);
    expect(head.sizeBytes).toBe(pdfBytes.length);
    expect(head.sha256Checksum).toBe(pdfSha);

    // Direct unauthenticated URL MUST NOT return 200 OK (bucket stays strictly private).
    const directRes = await fetch(`${storageEndpoint}/${bucket}/${objectKey}`);
    expect(directRes.status).not.toBe(200);

    // Short-lived presigned URL MUST download exact PDF bytes cleanly.
    const presigned = await objectStorage.createInvoicePresignedDownloadUrl({
      bucket,
      key: objectKey,
      filename: 'BSF-M6-Statement.pdf',
      expiresInSeconds: 90,
    });
    expect(presigned.expiresInSeconds).toBe(90);

    const downloadRes = await fetch(presigned.url);
    expect(downloadRes.status).toBe(200);
    const downloadedBuf = Buffer.from(await downloadRes.arrayBuffer());
    expect(createHash('sha256').update(downloadedBuf).digest('hex')).toBe(
      pdfSha,
    );

    // Simulate UPLOADING DB state prior to crash; worker MUST verify S3 and finalize READY without Playwright.
    const queued = await batchProcessor.createSinglePatientStatementJob({
      patientName: syntheticPatientName,
      preset: 'overall',
    });

    await prisma.patientStatementVersion.update({
      where: { id: queued.statementVersionId },
      data: {
        artifactStatus: StatementArtifactStatus.UPLOADING,
        storageBucket: bucket,
        storageKey: objectKey,
        originalFilename: `${queued.statementNumber}-v1.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: pdfBytes.length,
        sha256Checksum: pdfSha,
      },
    });

    const claimed = await statementProcessor.claimNextInvoiceJob(
      'm6-recovery-worker',
      5,
    );
    expect(claimed?.id).toBe(queued.jobId);

    const outcome = await statementProcessor.processClaimedJob(claimed!);

    expect(outcome).toEqual({
      jobId: queued.jobId,
      batchId: queued.batchId,
      status: 'COMPLETED',
      recoveredFromUpload: true,
    });
    expect(renderSpy).not.toHaveBeenCalled();

    const finalized = await prisma.patientStatementVersion.findUniqueOrThrow({
      where: { id: queued.statementVersionId },
    });
    expect(finalized.artifactStatus).toBe(StatementArtifactStatus.READY);
  });

  it('hydrates patient admission photo directly from S3 media bucket into a base64 data URI', async () => {
    const png = await sharp({
      create: {
        width: 12,
        height: 12,
        channels: 3,
        background: { r: 10, g: 120, b: 90 },
      },
    })
      .png()
      .toBuffer();

    await objectStorage.uploadObject({
      key: uploadedPhotoKey,
      body: png,
      contentType: 'image/png',
    });

    const dataUri = await workerStorage.fetchPatientPhotoDataUri(
      uploadedPhotoKey,
      null,
    );
    expect(dataUri).toMatch(/^data:image\/png;base64,/);

    const apiDataUri =
      await objectStorage.fetchMediaObjectAsDataUri(uploadedPhotoKey);
    expect(apiDataUri).toBe(dataUri);
  });
});
