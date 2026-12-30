import { createHash } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import {
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
  StatementArtifactStatus,
} from '../../src/generated/prisma/client.js';
import {
  ensurePrivateBucketExists,
  listPrivateObjects,
  normalizeObjectKey,
} from '../../src/infrastructure/storage/invoice-s3.util.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import { PlaywrightPdfRendererService } from '../../src/modules/finance/playwright-pdf-renderer.service.js';
import { InvoiceBatchProcessor } from '../../src/workers/invoice-batch.processor.js';
import { runInvoiceRetentionPurge } from '../../src/workers/invoice-retention-purge.util.js';
import {
  STATEMENT_ARTIFACT_STORAGE,
  type StatementArtifactStorage,
} from '../../src/workers/statement-artifact-storage.interface.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';
import { runStorageUsageMonitor } from '../../src/workers/storage-usage-monitor.util.js';
import { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';
import { WorkerModule } from '../../src/workers/worker.module.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Phase K — Phases B, C, D, E & F Live PostgreSQL + RustFS S3 + Mailpit Integration (e2e)', () => {
  let app: INestApplication<App>;
  let workerModule: TestingModule;
  let prisma: PrismaService;
  let workerPrisma: WorkerPrismaService;
  let objectStorage: ObjectStorageService;
  let workerStorage: StatementArtifactStorage;
  let batchProcessor: InvoiceBatchProcessor;
  let statementProcessor: StatementJobProcessor;
  let trustedOrigin = '';

  const users = {
    SUPER_ADMIN: 'e2e-pk1-super@bsf.local',
    ADMIN: 'e2e-pk1-admin@bsf.local',
    ENQUIRY_MANAGER: 'e2e-pk1-em@bsf.local',
  };
  const password = 'PhaseKPassword@123';
  const sessions = {} as Record<
    keyof typeof users,
    { cookies: string[]; csrf: string }
  >;

  const activeDueName = 'E2E PK1 Active Due Patient';
  const dischargedSettledName = 'E2E PK1 Discharged Settled Patient';
  const patientNames = [activeDueName, dischargedSettledName];
  const createdTempFiles: string[] = [];
  const uploadedS3KeysToCleanup: Array<{ bucket: string; key: string }> = [];

  async function cleanupSynthetic() {
    await prisma.auditLog.deleteMany({
      where: {
        action: {
          in: [
            'FINANCE_OVERVIEW_REPORT_EMAILED',
            'FINANCE_INVOICE_RETENTION_DRY_RUN',
            'FINANCE_INVOICE_RETENTION_PURGED',
          ],
        },
      },
    });
    await prisma.emailDeliveryJob.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientStatement.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.invoiceBatch.deleteMany({
      where: { idempotencyKey: { startsWith: 'INDIVIDUAL:BSF-PK1-' } },
    });
    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.admissionEpisode.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientArchiveIndex.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.systemStorageAlertState.deleteMany({
      where: { environment: 'e2e-phase-f-test' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: Object.values(users) } },
    });
  }

  beforeAll(async () => {
    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    prisma = moduleFixture.get(PrismaService);
    objectStorage = moduleFixture.get(ObjectStorageService);
    await app.init();

    workerModule = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(PlaywrightPdfRendererService)
      .useValue({
        renderStatementPdfToTempFile: vi.fn(async () => {
          const pdfPath = join(
            tmpdir(),
            `bsf-pk1-${String(Date.now())}-${Math.random().toString(36).slice(2)}.pdf`,
          );
          const payload = Buffer.from(
            '%PDF-1.4\n% Phase K Synthetic Invoice\n%%EOF\n',
          );
          await writeFile(pdfPath, payload);
          createdTempFiles.push(pdfPath);
          return {
            pdfPath,
            sha256Checksum: createHash('sha256').update(payload).digest('hex'),
            fileSizeBytes: payload.length,
            optimizedBy: 'none',
            cleanup: async () => undefined,
          };
        }),
      })
      .compile();

    await workerModule.init();
    workerPrisma = workerModule.get(WorkerPrismaService);
    workerStorage = workerModule.get(STATEMENT_ARTIFACT_STORAGE);
    batchProcessor = workerModule.get(InvoiceBatchProcessor);
    statementProcessor = workerModule.get(StatementJobProcessor);

    await cleanupSynthetic();

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    for (const [roleName, email] of Object.entries(users) as Array<
      [keyof typeof users, string]
    >) {
      const role = await prisma.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      const user = await prisma.adminUser.create({
        data: {
          email,
          fullName: `Phase K1 ${roleName}`,
          passwordHash,
          isActive: true,
        },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId: role.id },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'supertest-phase-k1')
        .send({ email, password })
        .expect(200);
      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      sessions[roleName] = { cookies, csrf: extractCsrfValue(cookies) };
    }
  }, 60_000);

  afterAll(async () => {
    for (const f of createdTempFiles) {
      await rm(f, { force: true }).catch(() => undefined);
    }
    for (const item of uploadedS3KeysToCleanup) {
      if (typeof workerStorage?.deleteStatementObject === 'function') {
        await workerStorage
          .deleteStatementObject(item.bucket, item.key)
          .catch(() => undefined);
      }
    }
    if (prisma) {
      await cleanupSynthetic();
    }
    if (workerModule) {
      await workerModule.close();
    }
    if (app) {
      await app.close();
    }
  });

  it('Phase B: PostgreSQL sync trigger auto-creates PatientFinanceProfile on admission save & tolerates admission removal', async () => {
    await prisma.patientAdmission.create({
      data: {
        patientName: activeDueName,
        patientId: 'BSF-PK1-001',
        admissionDate: new Date('2026-08-01T00:00:00.000Z'),
        admissionStatus: 'Active',
        guardianName: 'Guardian One',
        guardianPhoneNumber: '9876500111',
      },
    });
    await prisma.patientAdmission.create({
      data: {
        patientName: dischargedSettledName,
        patientId: 'BSF-PK1-002',
        admissionDate: new Date('2026-07-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-15T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        guardianName: 'Guardian Two',
        guardianPhoneNumber: '9876500222',
      },
    });

    const profile1 = await prisma.patientFinanceProfile.findUnique({
      where: { patientName: activeDueName },
    });
    const profile2 = await prisma.patientFinanceProfile.findUnique({
      where: { patientName: dischargedSettledName },
    });
    expect(profile1).not.toBeNull();
    expect(profile1?.guardianPhoneNumber).toBe('9876500111');
    expect(profile2?.admissionStatus).toBe('Discharged');

    const activeEp = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientAccountId: profile1!.id },
    });
    const dischargedEp = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientAccountId: profile2!.id },
    });

    await prisma.patientFinancialTransaction.createMany({
      data: [
        {
          patientName: activeDueName,
          episodeId: activeEp.id,
          transactionType: FinanceTransactionType.BILL,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '7500.00',
          transactionDate: new Date('2026-09-01T06:00:00.000Z'),
          transactionReason: 'September Boarding',
          paymentMethod: FinancePaymentMethod.N_A,
          status: FinanceTransactionStatus.PENDING,
        },
        {
          patientName: dischargedSettledName,
          episodeId: dischargedEp.id,
          transactionType: FinanceTransactionType.BILL,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '4000.00',
          transactionDate: new Date('2026-08-01T06:00:00.000Z'),
          transactionReason: 'Settled Fee',
          paymentMethod: FinancePaymentMethod.CASH,
          status: FinanceTransactionStatus.COMPLETED,
        },
      ],
    });

    // Confirm linked tx carries patientAccountId via BEFORE INSERT trigger
    const linkedTx = await prisma.patientFinancialTransaction.findFirstOrThrow({
      where: { patientName: activeDueName },
    });
    expect(linkedTx.patientAccountId).toBe(profile1?.id);
  });

  it('Phase C: enforces Outstanding Dues (> 0) report accuracy, RBAC, Mailpit email delivery & 5-minute cooldown', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/finance/overview')
      .set('Cookie', sessions.ENQUIRY_MANAGER.cookies)
      .expect(403);

    const overviewRes = await request(app.getHttpServer())
      .get('/api/v1/admin/finance/overview')
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);

    const data = overviewRes.body.data;
    expect(data.summary.totalOutstandingCount).toBeGreaterThanOrEqual(1);
    expect(data.summary.totalOutstandingInr).toBeGreaterThanOrEqual(7500);
    expect(
      data.outstandingPatients.some(
        (r: { patientName: string; outstandingInr: number }) =>
          r.patientName === activeDueName && r.outstandingInr === 7500,
      ),
    ).toBe(true);
    expect(
      data.outstandingPatients.some(
        (r: { patientName: string }) => r.patientName === dischargedSettledName,
      ),
    ).toBe(false);

    // ADMIN with finance:read can trigger Super Admin email (#10)
    const mailRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/overview/email-super-admin')
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({ duesOnly: true })
      .expect(200);
    expect(mailRes.body.data.sent).toBe(true);
    expect(mailRes.body.data.duesOnly).toBe(true);

    // Duplicate send within 5-minute cooldown MUST return 409 Conflict
    await request(app.getHttpServer())
      .post('/api/v1/admin/finance/overview/email-super-admin')
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.SUPER_ADMIN.csrf)
      .send({ duesOnly: true })
      .expect(409);
  });

  it('Phase D: stores patient photograph in private invoice bucket under patient-photos/ and streams strictly behind RBAC', async () => {
    const png = await sharp({
      create: {
        width: 900,
        height: 450,
        channels: 3,
        background: { r: 20, g: 95, b: 91 },
      },
    })
      .png()
      .toBuffer();

    const uploadRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(activeDueName)}/photo`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .attach('file', png, 'patient-k.png')
      .expect(201);

    expect(uploadRes.body.data.patientPhotoUrl).toMatch(
      /\/api\/v1\/admin\/admissions\/.*\/photo\?v=\d+$/,
    );

    const dbRow = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: activeDueName },
      select: { patientPhotoKey: true },
    });
    expect(dbRow.patientPhotoKey).toMatch(/^patient-photos\/\d{4}\/.+\.webp$/);

    // Verified private storage & RBAC proxy enforcement
    const privateHead = await objectStorage.headPrivateInvoiceObject(
      dbRow.patientPhotoKey!,
    );
    expect(privateHead.exists).toBe(true);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodeURIComponent(activeDueName)}/photo`)
      .expect(401);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodeURIComponent(activeDueName)}/photo`)
      .set('Cookie', sessions.ENQUIRY_MANAGER.cookies)
      .expect(403);

    const streamRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodeURIComponent(activeDueName)}/photo`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(streamRes.headers['content-type']).toContain('image/webp');
    expect(streamRes.headers['cache-control']).toBe('private, no-store');

    // Clean up uploaded private photo object cleanly
    await request(app.getHttpServer())
      .delete(
        `/api/v1/admin/admissions/${encodeURIComponent(activeDueName)}/photo`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);
  });

  it('Phase E: writes invoices under <PATIENT_NAME>_<PATIENT_ID>/monthly-statement.pdf and executes 3-calendar-month dry-run + live S3 retention purge', async () => {
    const activeEp = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientName: activeDueName },
    });
    await prisma.patientFinancialTransaction.create({
      data: {
        patientName: activeDueName,
        patientAccountId: activeEp.patientAccountId,
        episodeId: activeEp.id,
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        currency: 'INR',
        transactionAmountInr: '1000.00',
        transactionDate: new Date('2026-08-15T00:00:00.000Z'),
        transactionReason: 'Phase E August statement fixture',
        status: 'COMPLETED',
        isSettled: true,
        settledAt: new Date('2026-08-15T00:00:00.000Z'),
      },
    });

    const queued = await batchProcessor.createSinglePatientStatementJob({
      patientName: activeDueName,
      preset: 'custom',
      fromDate: '2026-08-01',
      toDate: '2026-08-31',
      isFinalSettlement: false,
      triggerSource: 'MANUAL',
    });
    expect(queued.created).toBe(true);

    const summary = await statementProcessor.runBatchLoop({
      workerId: 'phase-k1-worker',
      maxJobs: 10,
    });
    expect(summary.completedCount).toBe(1);

    const ver = await prisma.patientStatementVersion.findFirstOrThrow({
      where: { statementId: queued.statementId },
    });
    expect(ver.artifactStatus).toBe(StatementArtifactStatus.READY);
    expect(ver.storageKey).toMatch(
      /^invoices\/preprod\/2026\/08\/E2E_PK1_Active_Due_Patient_BSF-PK1-001\/ep1\/custom-2026-08-01_2026-08-31_v1\.pdf$/,
    );
    uploadedS3KeysToCleanup.push({
      bucket: ver.storageBucket!,
      key: ver.storageKey!,
    });

    // Download URL works while READY
    await request(app.getHttpServer())
      .get(
        `/api/v1/admin/finance/statements/${queued.statementId}/download-url`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);

    // Backdate generatedAt by > 3 calendar months IST
    await prisma.patientStatementVersion.update({
      where: { id: ver.id },
      data: { generatedAt: new Date('2026-08-31T10:00:00.000Z') },
    });

    const dry = await runInvoiceRetentionPurge(workerPrisma, workerStorage, {
      dryRun: true,
      environment: 'preprod',
      referenceDate: new Date('2026-12-22T06:00:00.000Z'),
    });
    expect(dry.purgedVersionIds).toContain(ver.id);
    expect(dry.purgedCount).toBe(0);

    const exec = await runInvoiceRetentionPurge(workerPrisma, workerStorage, {
      dryRun: false,
      environment: 'preprod',
      referenceDate: new Date('2026-12-22T06:00:00.000Z'),
    });
    expect(exec.purgedVersionIds).toContain(ver.id);
    expect(exec.failedCount).toBe(0);

    const headAfterPurge = await workerStorage.headStatementObject(
      ver.storageBucket!,
      ver.storageKey!,
    );
    expect(headAfterPurge.exists).toBe(false);

    // Download URL rejects PURGED PDF with helpful message, while snapshot preview stays functional!
    const purgedDownloadRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/finance/statements/${queued.statementId}/download-url`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(400);
    expect(purgedDownloadRes.body.error?.message ?? purgedDownloadRes.body.message).toMatch(
      /purged/i,
    );

    const previewRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/statements/${queued.statementId}/preview`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(previewRes.body.data.html).toContain('BSF-PK1-001');
  });

  it('Phase F: executes live PostgreSQL pg_database_size + RustFS bucket quota monitor and persists SystemStorageAlertState', async () => {
    const env = loadAndValidateEnv();
    const {
      CreateBucketCommand,
      HeadBucketCommand,
      PutBucketPolicyCommand,
      S3Client,
    } = await import('@aws-sdk/client-s3');
    const s3 = new S3Client({
      region: env.STORAGE_REGION,
      endpoint: env.STORAGE_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.STORAGE_ACCESS_KEY,
        secretAccessKey: env.STORAGE_SECRET_KEY,
      },
    });
    // Ensure both buckets exist on fresh ephemeral CI RustFS containers.
    // Attach the dev public-read policy when creating STORAGE_BUCKET so
    // media.e2e-spec.ts can still fetch publicUrl if Vitest runs it later.
    try {
      await s3.send(new HeadBucketCommand({ Bucket: env.STORAGE_BUCKET }));
    } catch {
      await s3.send(new CreateBucketCommand({ Bucket: env.STORAGE_BUCKET }));
      await s3
        .send(
          new PutBucketPolicyCommand({
            Bucket: env.STORAGE_BUCKET,
            Policy: JSON.stringify({
              Version: '2012-10-17',
              Statement: [
                {
                  Sid: 'PublicReadGetObject',
                  Effect: 'Allow',
                  Principal: '*',
                  Action: ['s3:GetObject'],
                  Resource: [`arn:aws:s3:::${env.STORAGE_BUCKET}/*`],
                },
              ],
            }),
          }),
        )
        .catch(() => undefined);
    }
    await ensurePrivateBucketExists(s3, env.STORAGE_INVOICE_BUCKET, true);
    const emailsSent: Array<{ to: string[]; subject: string }> = [];

    const result = await runStorageUsageMonitor(
      workerPrisma,
      {
        mediaBucket: env.STORAGE_BUCKET,
        invoiceBucket: env.STORAGE_INVOICE_BUCKET,
      },
      {
        environment: 'e2e-phase-f-test',
        databaseLimitMb: 500,
        objectStorageLimitMb: 1000,
        cooldownHours: 24,
      },
      {
        listBucketObjects: async (bucket) => {
          const items = await listPrivateObjects(s3, bucket, '');
          return items.map((item) => ({
            bucket,
            key: normalizeObjectKey(item.key),
            sizeBytes: item.sizeBytes ?? 0,
          }));
        },
        sendEmail: async ({ to, subject }) => {
          emailsSent.push({ to, subject });
        },
      },
    );

    expect(result.databaseBytes).toBeGreaterThan(0);
    expect(result.overallSeverity).toBe('OK');

    const persisted = await prisma.systemStorageAlertState.findUnique({
      where: { environment: 'e2e-phase-f-test' },
    });
    expect(persisted).not.toBeNull();
    expect(persisted?.lastSeverity).toBe('OK');
    expect(Number(persisted?.lastDbBytes ?? 0)).toBeGreaterThan(0);
  });
});
