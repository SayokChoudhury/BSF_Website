import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import {
  EmailDeliveryStatus,
  JobQueueStatus,
  StatementArtifactStatus,
} from '../../src/generated/prisma/client.js';
import type { MailTransportProvider } from '../../src/infrastructure/mailer/mail-transport.interface.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { GithubActionsDispatchService } from '../../src/modules/finance/github-actions-dispatch.service.js';
import { PlaywrightPdfRendererService } from '../../src/modules/finance/playwright-pdf-renderer.service.js';
import { EmailCampaignProcessor } from '../../src/workers/email-campaign.processor.js';
import {
  EmailDeliveryProcessor,
  WORKER_MAIL_TRANSPORT,
} from '../../src/workers/email-delivery.processor.js';
import { InvoiceBatchProcessor } from '../../src/workers/invoice-batch.processor.js';
import { ReconciliationProcessor } from '../../src/workers/reconciliation.processor.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';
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

describe('Step 64 Milestone 10 — 12-Scenario End-to-End Synthetic Verification Matrix (e2e)', () => {
  let app: INestApplication<App>;
  let workerApp: TestingModule;
  let prisma: PrismaService;
  let trustedOrigin = '';

  let batchProcessor: InvoiceBatchProcessor;
  let statementProcessor: StatementJobProcessor;
  let campaignProcessor: EmailCampaignProcessor;
  let emailProcessor: EmailDeliveryProcessor;
  let reconciliation: ReconciliationProcessor;

  let renderCount = 0;
  const createdTempFiles: string[] = [];
  let sendEmailMock: ReturnType<typeof vi.fn>;

  const adminEmail = 'e2e-m10-admin@bsf.local';
  const cmEmail = 'e2e-m10-cm@bsf.local';
  const financeViewerEmail = 'e2e-m10-viewer@bsf.local';
  const password = 'Milestone10Password@123';
  const customViewerRoleName = 'E2E_M10_FINANCE_VIEWER';

  let adminSession = { cookies: [] as string[], csrf: '' };
  let cmSession = { cookies: [] as string[], csrf: '' };
  let viewerSession = { cookies: [] as string[], csrf: '' };

  // Use isolated 2019 calendar dates so seed/other-test patients (2024+) never leak into synthetic batches.
  const cohortPrefix = 'E2E M10 Synthetic Patient';
  const cohortNames = Array.from(
    { length: 10 },
    (_, i) => `${cohortPrefix} ${String(i + 1).padStart(2, '0')}`,
  );
  const unverifiedPatient = 'E2E M10 Synthetic Unverified';
  const dischargedZeroPatient = 'E2E M10 Synthetic DischargedZero';
  const dischargedUnpaidPatient = 'E2E M10 Synthetic DischargedUnpaid';
  const allSyntheticPatients = [
    ...cohortNames,
    unverifiedPatient,
    dischargedZeroPatient,
    dischargedUnpaidPatient,
  ];

  async function cleanupAllSynthetic() {
    await prisma.emailDeliveryJob.deleteMany({
      where: { patientName: { in: allSyntheticPatients } },
    });
    await prisma.emailCampaign.deleteMany({
      where: { billingYearMonth: { in: ['2019-04', '2019-05'] } },
    });
    await prisma.invoiceBatch.deleteMany({
      where: {
        OR: [
          { billingYearMonth: { in: ['2019-04', '2019-05'] } },
          { idempotencyKey: { startsWith: 'DISCHARGE:BSF-M10-' } },
          { idempotencyKey: { startsWith: 'INDIVIDUAL:BSF-M10-' } },
        ],
      },
    });
    await prisma.patientStatement.deleteMany({
      where: { patientName: { in: allSyntheticPatients } },
    });
    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName: { in: allSyntheticPatients } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: { in: allSyntheticPatients } },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientName: { in: allSyntheticPatients } },
    });
  }

  beforeAll(async () => {
    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const appFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GithubActionsDispatchService)
      .useValue({
        dispatchStatementWorker: vi.fn().mockResolvedValue({
          configured: true,
          dispatched: true,
          workflowFile: 'financial-statement-worker.yml',
          targetEnvironment: 'preprod',
          message: 'Mock dispatched',
        }),
        dispatchEmailWorker: vi.fn().mockResolvedValue({
          configured: true,
          dispatched: true,
          workflowFile: 'financial-email-worker.yml',
          targetEnvironment: 'preprod',
          message: 'Mock dispatched',
        }),
      })
      .compile();

    app = appFixture.createNestApplication({ rawBody: true });
    app.use(cookieParser());
    prisma = appFixture.get(PrismaService);
    await app.init();

    sendEmailMock = vi.fn(async () => ({
      provider: 'resend' as const,
      messageId: `re_m10_${String(Math.random()).slice(2, 10)}`,
    }));

    const stubRenderer = {
      renderStatementPdfToTempFile: vi.fn(async () => {
        renderCount += 1;
        const pdfPath = join(
          tmpdir(),
          `bsf-m10-${String(Date.now())}-${String(renderCount)}.pdf`,
        );
        const bytes = Buffer.from(
          `%PDF-1.4\n%BSF-SYNTHETIC-M10-${String(renderCount)}\n%%EOF\n`,
        );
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

    workerApp = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(PlaywrightPdfRendererService)
      .useValue(stubRenderer)
      .overrideProvider(WORKER_MAIL_TRANSPORT)
      .useValue({
        providerName: 'resend',
        send: sendEmailMock as unknown as MailTransportProvider['send'],
      })
      .compile();
    await workerApp.init();

    batchProcessor = workerApp.get(InvoiceBatchProcessor);
    statementProcessor = workerApp.get(StatementJobProcessor);
    campaignProcessor = workerApp.get(EmailCampaignProcessor);
    emailProcessor = workerApp.get(EmailDeliveryProcessor);
    reconciliation = workerApp.get(ReconciliationProcessor);

    await cleanupAllSynthetic();
    await prisma.adminUser.deleteMany({
      where: {
        email: { in: [adminEmail, cmEmail, financeViewerEmail] },
      },
    });
    await prisma.role.deleteMany({ where: { name: customViewerRoleName } });

    const [passwordHash, adminRole, cmRole, readPerms] = await Promise.all([
      argon2.hash(password, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
      prisma.permission.findMany({
        where: {
          code: {
            in: [
              'dashboard:read',
              'finance:read',
              'finance:statements:read',
              'finance:email:read',
            ],
          },
        },
      }),
    ]);

    const viewerRole = await prisma.role.create({
      data: {
        name: customViewerRoleName,
        description: 'Read-only finance viewer without email resend permission',
        rolePermissions: {
          createMany: {
            data: readPerms.map((p) => ({ permissionId: p.id })),
          },
        },
      },
    });

    const [adminUser, cmUser, viewerUser] = await Promise.all([
      prisma.adminUser.create({
        data: {
          email: adminEmail,
          fullName: 'E2E M10 Admin',
          passwordHash,
          isActive: true,
        },
      }),
      prisma.adminUser.create({
        data: {
          email: cmEmail,
          fullName: 'E2E M10 Content Manager',
          passwordHash,
          isActive: true,
        },
      }),
      prisma.adminUser.create({
        data: {
          email: financeViewerEmail,
          fullName: 'E2E M10 Finance Read-Only',
          passwordHash,
          isActive: true,
        },
      }),
    ]);

    await prisma.userRoleAssignment.createMany({
      data: [
        { userId: adminUser.id, roleId: adminRole.id },
        { userId: cmUser.id, roleId: cmRole.id },
        { userId: viewerUser.id, roleId: viewerRole.id },
      ],
    });

    for (const [email, target] of [
      [adminEmail, 'admin'],
      [cmEmail, 'cm'],
      [financeViewerEmail, 'viewer'],
    ] as const) {
      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(200);
      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      const session = { cookies, csrf: extractCsrfValue(cookies) };
      if (target === 'admin') adminSession = session;
      else if (target === 'cm') cmSession = session;
      else viewerSession = session;
    }

    // Seed 10 verified synthetic active patients (Apr 2019) + 1 unverified patient
    const verifiedAt = new Date('2019-04-02T00:00:00.000Z');
    await prisma.patientAdmission.createMany({
      data: [
        ...cohortNames.map((name, idx) => ({
          patientName: name,
          patientId: `BSF-M10-${String(idx + 1).padStart(3, '0')}`,
          admissionDate: new Date('2019-04-01'),
          admissionStatus: 'Admitted',
          guardianName: `Synthetic Guardian ${String(idx + 1)}`,
          guardianEmail: `synthetic.g${String(idx + 1)}@example.test`,
          guardianEmailVerified: true,
          guardianEmailVerifiedAt: verifiedAt,
        })),
        {
          patientName: unverifiedPatient,
          patientId: 'BSF-M10-099',
          admissionDate: new Date('2019-04-01'),
          admissionStatus: 'Active',
          guardianName: 'Unverified Guardian',
          guardianEmail: 'unverified@example.test',
          guardianEmailVerified: false,
        },
      ],
    });

    // Seed Apr 2019 transactions for cohort patients 2..10 (patient 1 is created via HTTP in Scenario 1)
    // so they are eligible for the monthly batch under the active-with-transactions rule.
    const cohortEpisodes = await prisma.admissionEpisode.findMany({
      where: { patientName: { in: cohortNames.slice(1) } },
      select: { id: true, patientName: true, patientAccountId: true },
    });
    const episodeByName = new Map(cohortEpisodes.map((e) => [e.patientName, e]));
    await prisma.patientFinancialTransaction.createMany({
      data: cohortNames.slice(1).map((name, idx) => {
        const ep = episodeByName.get(name);
        if (!ep) throw new Error(`Missing auto-created episode for ${name}`);
        return {
          patientName: name,
          patientAccountId: ep.patientAccountId,
          episodeId: ep.id,
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          transactionAmountInr: `${String(10000 + idx * 500)}.00`,
          transactionDate: new Date('2019-04-10T06:00:00.000Z'),
          transactionReason: `Synthetic Apr 2019 care charge #${String(idx + 2)}`,
          status: 'COMPLETED',
          isSettled: true,
        };
      }),
    });
  });

  afterAll(async () => {
    if (prisma) {
      await cleanupAllSynthetic();
      await prisma.adminUser.deleteMany({
        where: {
          email: { in: [adminEmail, cmEmail, financeViewerEmail] },
        },
      });
      await prisma.role.deleteMany({ where: { name: customViewerRoleName } });
    }
    for (const filePath of createdTempFiles) {
      await rm(filePath, { force: true });
    }
    if (workerApp) {
      await workerApp.close();
    }
    if (app) {
      await app.close();
    }
  });

  it('executes Scenarios 1–12 across ledger entry, batching, sequential S3 PDF processing, recovery, emails, discharge & RBAC', async () => {
    // SCENARIO 1: Admin enters synthetic ledger items, generates manual single statement,
    // worker renders & uploads to private RustFS S3, downloads via presigned URL.
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(cohortNames[0]!)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionDate: '2019-04-05T00:00:00.000Z',
        transactionAmountInr: 14000,
        transactionReason: 'Synthetic Apr 2019 care charge',
        isSettled: true,
      })
      .expect(201);

    const singleRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/statements/generate')
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({
        patientName: cohortNames[0],
        preset: 'custom',
        fromDate: '2019-04-01',
        toDate: '2019-04-30',
        dispatchWorker: true,
      })
      .expect(201);
    const singleStmtId = singleRes.body.data.statementId as string;

    const singleLoop = await statementProcessor.runBatchLoop({
      workerId: 'm10-s1-worker',
      maxJobs: 5,
    });
    expect(singleLoop.completedCount).toBe(1);

    const dlUrlRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/statements/${singleStmtId}/download-url`)
      .set('Cookie', adminSession.cookies)
      .expect(200);
    expect(dlUrlRes.body.data.expiresInSeconds).toBeGreaterThanOrEqual(60);
    expect(dlUrlRes.body.data.expiresInSeconds).toBeLessThanOrEqual(300);

    const fetchedPdf = await fetch(dlUrlRes.body.data.url as string);
    expect(fetchedPdf.status).toBe(200);
    const pdfText = await fetchedPdf.text();
    expect(pdfText).toContain('%PDF-1.4');

    // SCENARIO 2: Monthly scheduler creates idempotent 2019-04 batch (verified guardians only); re-run does not duplicate.
    const aprRefDate = new Date('2019-05-01T02:30:00.000Z');
    const firstBatch = await batchProcessor.ensureMonthlyBatchForPreviousMonth({
      referenceDate: aprRefDate,
    });
    const dupBatch = await batchProcessor.ensureMonthlyBatchForPreviousMonth({
      referenceDate: aprRefDate,
    });
    expect(firstBatch.created).toBe(true);
    expect(firstBatch.billingYearMonth).toBe('2019-04');
    expect(firstBatch.totalQueuedJobs).toBe(10); // 10 verified guardians queued; unverified patient excluded from batch
    expect(dupBatch.created).toBe(false);
    expect(dupBatch.batchId).toBe(firstBatch.batchId);

    const unverifiedStmtCount = await prisma.patientStatement.count({
      where: {
        billingYearMonth: '2019-04',
        patientName: unverifiedPatient,
      },
    });
    expect(unverifiedStmtCount).toBe(0);

    // SCENARIO 3, 4 & 5: Worker processes cohort sequentially (CONCURRENCY=1) ->
    // Test Scenario 4 (UPLOADING crash recovery skipping re-render) & Scenario 5 (expired PROCESSING lock)
    const batchJobs = await prisma.invoiceJob.findMany({
      where: { batchId: firstBatch.batchId },
      orderBy: { createdAt: 'asc' },
    });
    expect(batchJobs).toHaveLength(10);

    // First process all 10 normally once to verify full sequential S3 Ready + /tmp cleanup
    renderCount = 0;
    const batchLoop = await statementProcessor.runBatchLoop({
      workerId: 'm10-s3-worker',
      maxJobs: 20,
    });
    expect(batchLoop.completedCount).toBe(10);
    expect(renderCount).toBe(10);
    for (const f of createdTempFiles) {
      expect(existsSync(f)).toBe(false);
    }

    // Scenario 4: Simulate S3-already-uploaded crash (UPLOADING) on job #0 -> must recover WITHOUT Playwright render
    const job0 = batchJobs[0]!;
    await prisma.patientStatementVersion.update({
      where: { id: job0.statementVersionId },
      data: { artifactStatus: StatementArtifactStatus.UPLOADING },
    });
    await prisma.invoiceJob.update({
      where: { id: job0.id },
      data: { status: JobQueueStatus.RETRY, nextRunAt: new Date(Date.now() - 1000) },
    });

    // Scenario 5: Simulate expired worker crash lock (PROCESSING w/ past lockExpiresAt) on job #1
    const job1 = batchJobs[1]!;
    await prisma.invoiceJob.update({
      where: { id: job1.id },
      data: {
        status: JobQueueStatus.PROCESSING,
        workerId: 'dead-runner',
        lockExpiresAt: new Date(Date.now() - 120_000),
      },
    });
    const recoveredLocks = await reconciliation.recoverExpiredLocks();
    expect(recoveredLocks.invoiceJobsRequeued).toBe(1);

    const beforeRecoveryRenderCount = renderCount;
    const recoveredLoop = await statementProcessor.runBatchLoop({
      workerId: 'm10-s4s5-worker',
      maxJobs: 10,
    });
    expect(recoveredLoop.completedCount).toBe(2);
    // job0 skipped Playwright (+0 renders), job1 rendered once (+1)
    expect(renderCount).toBe(beforeRecoveryRenderCount + 1);

    // SCENARIO 6, 7 & 8: Email campaign -> 10 verified recipients (unverified excluded at batch creation),
    // transient send error retried cleanly (Scenario 7)
    const campRes = await campaignProcessor.createCampaignForBatch({
      batchId: firstBatch.batchId,
    });
    expect(campRes.verifiedRecipients).toBe(10);
    expect(campRes.excludedRecipients).toBe(0);

    let failOnce = true;
    sendEmailMock.mockImplementation(async () => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Transient 500 provider outage');
      }
      return {
        provider: 'resend' as const,
        messageId: `re_m10_${String(Math.random()).slice(2, 10)}`,
      };
    });

    const firstEmailPass = await emailProcessor.runEmailLoop({
      workerId: 'm10-email-1',
      maxJobs: 20,
    });
    expect(firstEmailPass.acceptedCount).toBe(9);
    expect(firstEmailPass.retriedCount).toBe(1);

    // Advance nextRunAt on the retried job & re-run (Scenario 7 retry completes)
    await prisma.emailDeliveryJob.updateMany({
      where: { campaignId: campRes.campaignId, queueStatus: JobQueueStatus.RETRY },
      data: { nextRunAt: new Date(Date.now() - 1000) },
    });
    const secondEmailPass = await emailProcessor.runEmailLoop({
      workerId: 'm10-email-2',
      maxJobs: 10,
    });
    expect(secondEmailPass.acceptedCount).toBe(1);

    const acceptedJobs = await prisma.emailDeliveryJob.findMany({
      where: {
        campaignId: campRes.campaignId,
        deliveryStatus: EmailDeliveryStatus.ACCEPTED,
      },
    });
    expect(acceptedJobs).toHaveLength(10);

    // SCENARIO 9 & 10: Discharge final settlement idempotency & post-discharge monthly activity rules
    await prisma.patientAdmission.createMany({
      data: [
        {
          patientName: dischargedZeroPatient,
          patientId: 'BSF-M10-DZ0',
          admissionDate: new Date('2019-04-02'),
          admissionStatus: 'Discharged',
          dischargeDate: new Date('2019-04-20'),
          guardianName: 'Guardian DZ0',
          guardianEmail: 'dz0@example.test',
          guardianEmailVerified: true,
          guardianEmailVerifiedAt: new Date('2019-04-02T00:00:00.000Z'),
        },
        {
          patientName: dischargedUnpaidPatient,
          patientId: 'BSF-M10-DUP',
          admissionDate: new Date('2019-04-02'),
          admissionStatus: 'Discharged',
          dischargeDate: new Date('2019-04-20'),
          guardianName: 'Guardian DUP',
          guardianEmail: 'dup@example.test',
          guardianEmailVerified: true,
          guardianEmailVerifiedAt: new Date('2019-04-02T00:00:00.000Z'),
        },
      ],
    });
    const dupEp = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: 'BSF-M10-DUP' },
    });
    const zeroEp = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: 'BSF-M10-DZ0' },
    });
    await prisma.patientFinancialTransaction.create({
      data: {
        patientName: dischargedUnpaidPatient,
        patientAccountId: dupEp.patientAccountId,
        episodeId: dupEp.id,
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '3500.00',
        transactionDate: new Date('2019-05-05T06:00:00.000Z'),
        transactionReason: 'Post-discharge follow-up diagnostics',
        status: 'COMPLETED',
        isSettled: true,
      },
    });

    // Reject final discharge settlement when zero transactions exist
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(dischargedZeroPatient)}/discharge-settlement`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ dischargeDate: '2019-04-20', dispatchWorker: false })
      .expect(400);

    // Seed settled April transactions (zero balance) for discharge settlement idempotency
    await prisma.patientFinancialTransaction.createMany({
      data: [
        {
          patientName: dischargedZeroPatient,
          patientAccountId: zeroEp.patientAccountId,
          episodeId: zeroEp.id,
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '5000.00',
          transactionDate: new Date('2019-04-10T06:00:00.000Z'),
          transactionReason: 'Treatment charges',
          status: 'COMPLETED',
          isSettled: true,
        },
        {
          patientName: dischargedZeroPatient,
          patientAccountId: zeroEp.patientAccountId,
          episodeId: zeroEp.id,
          transactionType: 'PAYMENT',
          category: 'TREATMENT_FEE',
          paymentMethod: 'CASH',
          transactionAmountInr: '5000.00',
          transactionDate: new Date('2019-04-15T06:00:00.000Z'),
          transactionReason: 'Full settlement received',
          status: 'COMPLETED',
          isSettled: true,
        },
      ],
    });

    const dsOne = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(dischargedZeroPatient)}/discharge-settlement`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ dischargeDate: '2019-04-20', dispatchWorker: false })
      .expect(201);
    const dsDup = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(dischargedZeroPatient)}/discharge-settlement`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ dischargeDate: '2019-04-20', dispatchWorker: false })
      .expect(201);
    expect(dsOne.body.data.created).toBe(true);
    expect(dsDup.body.data.created).toBe(false);
    expect(dsDup.body.data.statementId).toBe(dsOne.body.data.statementId);

    // Process discharge settlement so lastSettledCutoffAt is set on dischargedZeroPatient
    await statementProcessor.runBatchLoop({
      workerId: 'm10-discharge-worker',
      maxJobs: 5,
    });

    // Scenario 10: Next monthly run (2019-05) skips dischargedZeroPatient, includes dischargedUnpaidPatient
    const mayBatch = await batchProcessor.ensureMonthlyBatchForPreviousMonth({
      referenceDate: new Date('2019-06-01T02:30:00.000Z'),
    });
    expect(mayBatch.billingYearMonth).toBe('2019-05');
    const mayStatements = await prisma.patientStatement.findMany({
      where: { billingYearMonth: '2019-05' },
      select: { patientName: true },
    });
    const mayPatientSet = new Set(mayStatements.map((s) => s.patientName));
    expect(mayPatientSet.has(dischargedZeroPatient)).toBe(false);
    expect(mayPatientSet.has(dischargedUnpaidPatient)).toBe(true);

    // SCENARIO 11: User WITHOUT finance:email:resend (finance viewer role) blocked from manual resend (403)
    const sampleDeliveryId = acceptedJobs[0]!.id;
    await request(app.getHttpServer())
      .post(`/api/v1/admin/finance/deliveries/${sampleDeliveryId}/resend`)
      .set('Origin', trustedOrigin)
      .set('Cookie', viewerSession.cookies)
      .set('x-csrf-token', viewerSession.csrf)
      .send({ reason: 'Unauthorized attempt without resend permission' })
      .expect(403);

    // SCENARIO 12: Unauthenticated (401) & non-finance role (403) blocked across financial automation APIs
    await request(app.getHttpServer())
      .post('/api/v1/admin/finance/batches/monthly')
      .send({})
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/admin/finance/batches/monthly')
      .set('Origin', trustedOrigin)
      .set('Cookie', cmSession.cookies)
      .set('x-csrf-token', cmSession.csrf)
      .send({})
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/statements/${singleStmtId}/download-url`)
      .set('Cookie', cmSession.cookies)
      .expect(403);
  }, 30_000);
});
