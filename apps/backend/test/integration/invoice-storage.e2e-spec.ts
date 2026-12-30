import { createHash } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import {
  EmailDeliveryStatus,
  StatementArtifactStatus,
  TriggerSource,
} from '../../src/generated/prisma/client.js';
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

  it('reuses existing MONTHLY statement (v1 -> v2 -> v3), preserves v1 S3 bytes while email is queued, blocks in-flight duplicates, and prunes superseded PDFs cleanly', async () => {
    const reuseName = 'E2E M6 Reuse Version Patient';
    const reuseId = 'BSF-M6-REUSE-001';
    const bucket = workerStorage.defaultInvoiceBucket;
    const uploadedKeys: string[] = [];
    const createdCampaignIds: string[] = [];

    const makeStubPdfRenderer = (marker: string) => {
      renderSpy.mockImplementationOnce(async () => {
        const bytes = Buffer.from(`%PDF-1.4\n%${marker}\n%%EOF\n`);
        const pdfPath = join(
          tmpdir(),
          `bsf-m6-reuse-${marker}-${String(Date.now())}.pdf`,
        );
        await writeFile(pdfPath, bytes);
        return {
          pdfPath,
          fileSizeBytes: bytes.length,
          sha256Checksum: createHash('sha256').update(bytes).digest('hex'),
          cleanup: () => rm(pdfPath, { force: true }),
        };
      });
    };

    const cleanupReuse = async () => {
      for (const key of uploadedKeys) {
        await workerStorage.deleteStatementObject(bucket, key).catch(() => undefined);
      }
      if (createdCampaignIds.length > 0) {
        await prisma.emailDeliveryJob.deleteMany({
          where: { campaignId: { in: createdCampaignIds } },
        });
        await prisma.emailCampaign.deleteMany({
          where: { id: { in: createdCampaignIds } },
        });
      }
      await prisma.invoiceBatch.deleteMany({
        where: { idempotencyKey: { startsWith: `INDIVIDUAL:${reuseId}` } },
      });
      await prisma.patientStatement.deleteMany({
        where: { patientName: reuseName },
      });
      await prisma.patientFinancialTransaction.deleteMany({
        where: { patientName: reuseName },
      });
      await prisma.patientAdmission.deleteMany({
        where: { patientName: reuseName },
      });
      await prisma.patientFinanceProfile.deleteMany({
        where: { patientName: reuseName },
      });
    };

    await cleanupReuse();
    renderSpy.mockReset();

    try {
      await prisma.patientAdmission.create({
        data: {
          patientName: reuseName,
          patientId: reuseId,
          admissionDate: new Date('2021-02-01'),
          admissionStatus: 'Admitted',
        },
      });
      const ep = await prisma.admissionEpisode.findFirstOrThrow({
        where: { patientId: reuseId },
      });
      await prisma.patientFinancialTransaction.create({
        data: {
          patientName: reuseName,
          patientAccountId: ep.patientAccountId,
          episodeId: ep.id,
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          currency: 'INR',
          transactionAmountInr: '2200.00',
          transactionDate: new Date('2021-03-10T00:00:00.000Z'),
          transactionReason: 'E2E M6 reuse v1 bill',
          status: 'PENDING',
        },
      });

      const refNow = new Date('2021-04-02T05:00:00.000Z');

      // 1. First Queue PDF creates statement at v1 -> uploads _v1.pdf
      const q1 = await batchProcessor.createSinglePatientStatementJob({
        patientName: reuseName,
        preset: 'previous_month',
        now: refNow,
      });
      expect(q1.created).toBe(true);
      expect(q1.versionNumber).toBe(1);
      expect(q1.reusedExistingStatement).toBe(false);

      makeStubPdfRenderer('REUSE-V1');
      const c1 = await statementProcessor.claimNextInvoiceJob('m6-reuse-w1', 5);
      expect(c1?.id).toBe(q1.jobId);
      const o1 = await statementProcessor.processClaimedJob(c1!);
      expect(o1.status).toBe('COMPLETED');

      const v1 = await prisma.patientStatementVersion.findUniqueOrThrow({
        where: { id: q1.statementVersionId },
      });
      expect(v1.versionNumber).toBe(1);
      expect(v1.artifactStatus).toBe(StatementArtifactStatus.READY);
      expect(v1.storageKey).toContain('_v1.pdf');
      uploadedKeys.push(v1.storageKey!);

      // Attach an active PENDING email job holding v1
      const camp = await prisma.emailCampaign.create({
        data: {
          idempotencyKey: `EMAIL_BATCH:m6-reuse-${String(Date.now())}`,
          billingYearMonth: '2021-03',
          triggerSource: TriggerSource.MANUAL,
          status: 'PENDING',
          totalRecipients: 1,
          verifiedRecipients: 1,
          pendingCount: 1,
        },
      });
      createdCampaignIds.push(camp.id);
      const emailJob = await prisma.emailDeliveryJob.create({
        data: {
          campaignId: camp.id,
          statementId: q1.statementId,
          statementVersionId: v1.id,
          patientName: reuseName,
          recipientNameSnapshot: 'Reuse Guardian',
          recipientEmailSnapshot: 'reuse-guardian@example.com',
          guardianVerifiedAtSnapshot: new Date(),
          idempotencyKey: `DELIVERY:m6-reuse-${String(Date.now())}`,
          queueStatus: 'PENDING',
          deliveryStatus: EmailDeliveryStatus.PENDING,
          triggerSource: TriggerSource.MANUAL,
          nextRunAt: new Date(),
        },
      });

      // 2. Second Queue PDF reuses the exact same statement row and bumps to v2
      const q2 = await batchProcessor.createSinglePatientStatementJob({
        patientName: reuseName,
        preset: 'previous_month',
        now: refNow,
      });
      expect(q2.created).toBe(true);
      expect(q2.reusedExistingStatement).toBe(true);
      expect(q2.statementId).toBe(q1.statementId);
      expect(q2.versionNumber).toBe(2);

      // In-flight guard blocks creating v3 while v2 is still PENDING
      const q2Dup = await batchProcessor.createSinglePatientStatementJob({
        patientName: reuseName,
        preset: 'previous_month',
        now: refNow,
      });
      expect(q2Dup.created).toBe(false);
      expect(q2Dup.alreadyPending).toBe(true);
      expect(q2Dup.jobId).toBe(q2.jobId);

      makeStubPdfRenderer('REUSE-V2');
      const c2 = await statementProcessor.claimNextInvoiceJob('m6-reuse-w2', 5);
      expect(c2?.id).toBe(q2.jobId);
      const o2 = await statementProcessor.processClaimedJob(c2!);
      expect(o2.status).toBe('COMPLETED');

      const v2 = await prisma.patientStatementVersion.findUniqueOrThrow({
        where: { id: q2.statementVersionId },
      });
      expect(v2.versionNumber).toBe(2);
      expect(v2.artifactStatus).toBe(StatementArtifactStatus.READY);
      expect(v2.storageKey).toContain('_v2.pdf');
      expect(v2.storageKey).not.toBe(v1.storageKey);
      uploadedKeys.push(v2.storageKey!);

      // v1 MUST stay READY and retain its exact S3 checksum while email job holds v1
      const v1WhileHeld = await prisma.patientStatementVersion.findUniqueOrThrow({
        where: { id: v1.id },
      });
      expect(v1WhileHeld.artifactStatus).toBe(StatementArtifactStatus.READY);
      const v1HeadHeld = await objectStorage.headPrivateInvoiceObject(
        v1.storageKey!,
        bucket,
      );
      expect(v1HeadHeld.exists).toBe(true);
      expect(v1HeadHeld.sha256Checksum).toBe(v1.sha256Checksum);

      // 3. Complete email holding v1, then Queue PDF a third time -> v3 prunes both v1 and v2
      await prisma.emailDeliveryJob.update({
        where: { id: emailJob.id },
        data: {
          queueStatus: 'COMPLETED',
          deliveryStatus: EmailDeliveryStatus.ACCEPTED,
          acceptedAt: new Date(),
        },
      });

      const q3 = await batchProcessor.createSinglePatientStatementJob({
        patientName: reuseName,
        preset: 'previous_month',
        now: refNow,
      });
      expect(q3.created).toBe(true);
      expect(q3.reusedExistingStatement).toBe(true);
      expect(q3.statementId).toBe(q1.statementId);
      expect(q3.versionNumber).toBe(3);

      makeStubPdfRenderer('REUSE-V3');
      const c3 = await statementProcessor.claimNextInvoiceJob('m6-reuse-w3', 5);
      expect(c3?.id).toBe(q3.jobId);
      const o3 = await statementProcessor.processClaimedJob(c3!);
      expect(o3.status).toBe('COMPLETED');

      const v3 = await prisma.patientStatementVersion.findUniqueOrThrow({
        where: { id: q3.statementVersionId },
      });
      expect(v3.storageKey).toContain('_v3.pdf');
      uploadedKeys.push(v3.storageKey!);

      const allStmts = await prisma.patientStatement.findMany({
        where: { patientName: reuseName },
      });
      expect(allStmts).toHaveLength(1);
      expect(allStmts[0]!.currentVersion).toBe(3);
      expect(allStmts[0]!.latestReadyVersionId).toBe(v3.id);

      const allVers = await prisma.patientStatementVersion.findMany({
        where: { statementId: q1.statementId },
        orderBy: { versionNumber: 'asc' },
      });
      expect(allVers.map((v) => [v.versionNumber, v.artifactStatus])).toEqual([
        [1, StatementArtifactStatus.PURGED],
        [2, StatementArtifactStatus.PURGED],
        [3, StatementArtifactStatus.READY],
      ]);

      expect(
        (await objectStorage.headPrivateInvoiceObject(v1.storageKey!, bucket)).exists,
      ).toBe(false);
      expect(
        (await objectStorage.headPrivateInvoiceObject(v2.storageKey!, bucket)).exists,
      ).toBe(false);
      expect(
        (await objectStorage.headPrivateInvoiceObject(v3.storageKey!, bucket)).exists,
      ).toBe(true);
    } finally {
      await cleanupReuse();
    }
  });
});
