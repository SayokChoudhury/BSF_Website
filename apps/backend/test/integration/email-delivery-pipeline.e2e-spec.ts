import { createHmac } from 'node:crypto';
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
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementBatchType,
  StatementPeriodType,
  TriggerSource,
} from '../../src/generated/prisma/client.js';
import type { MailTransportProvider } from '../../src/infrastructure/mailer/mail-transport.interface.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { calculatePatientStatementSnapshot } from '../../src/modules/finance/financial-statement-calculator.util.js';
import { resolveStatementPeriod } from '../../src/modules/finance/statement-period.util.js';
import {
  EmailDeliveryProcessor,
  WORKER_MAIL_TRANSPORT,
} from '../../src/workers/email-delivery.processor.js';
import { ReconciliationProcessor } from '../../src/workers/reconciliation.processor.js';
import { STATEMENT_ARTIFACT_STORAGE } from '../../src/workers/statement-artifact-storage.interface.js';
import { serializeStatementSnapshotJson } from '../../src/workers/statement-snapshot-json.util.js';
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

describe('Step 64 Milestone 7 — Guardian Verification, Email Campaigns, Webhooks & Audited Resends (e2e)', () => {
  let app: INestApplication<App>;
  let workerModule: TestingModule;
  let prisma: PrismaService;
  let emailDeliveryProcessor: EmailDeliveryProcessor;
  let trustedOrigin = '';
  let sendMock: ReturnType<typeof vi.fn>;

  const webhookRawKey = Buffer.from(
    'e2e-milestone7-webhook-secret-key',
  ).toString('base64');
  const webhookSecret = `whsec_${webhookRawKey}`;

  const adminEmail = 'e2e-m7-admin@bsf.local';
  const cmEmail = 'e2e-m7-cm@bsf.local';
  const password = 'Milestone7Password@123';
  let adminSession = { cookies: [] as string[], csrf: '' };
  let cmSession = { cookies: [] as string[], csrf: '' };

  const p1Name = 'E2E M7 Verified Guardian Patient';
  const p2Name = 'E2E M7 Unverified Guardian Patient';
  const p3Name = 'E2E M7 Excluded Guardian Patient';

  function signWebhook(bodyObj: unknown): {
    raw: string;
    svixId: string;
    svixTimestamp: string;
    svixSignature: string;
  } {
    const raw = JSON.stringify(bodyObj);
    const svixId = `msg_${String(Date.now())}`;
    const svixTimestamp = String(Math.floor(Date.now() / 1000));
    const digest = createHmac('sha256', Buffer.from(webhookRawKey, 'base64'))
      .update(`${svixId}.${svixTimestamp}.${raw}`)
      .digest('base64');
    return { raw, svixId, svixTimestamp, svixSignature: `v1,${digest}` };
  }

  async function cleanupM7() {
    await prisma.emailDeliveryJob.deleteMany({
      where: { patientName: { in: [p1Name, p2Name, p3Name] } },
    });
    await prisma.emailCampaign.deleteMany({
      where: { idempotencyKey: { startsWith: 'EMAIL_BATCH:' }, billingYearMonth: '2022-03' },
    });
    await prisma.invoiceBatch.deleteMany({
      where: { idempotencyKey: 'M7-EMAIL-TEST-BATCH' },
    });
    await prisma.patientStatement.deleteMany({
      where: { patientName: { in: [p1Name, p2Name, p3Name] } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: { in: [p1Name, p2Name, p3Name] } },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientName: { in: [p1Name, p2Name, p3Name] } },
    });
  }

  beforeAll(async () => {
    process.env.RESEND_WEBHOOK_SECRET = webhookSecret;
    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const appFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = appFixture.createNestApplication({ rawBody: true });
    app.use(cookieParser());
    prisma = appFixture.get(PrismaService);
    await app.init();

    sendMock = vi.fn().mockResolvedValue({
      provider: 'resend',
      messageId: 're_e2e_msg_1001',
    });
    const fakeTransport: MailTransportProvider = {
      providerName: 'resend',
      send: sendMock as unknown as MailTransportProvider['send'],
    };

    workerModule = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(WORKER_MAIL_TRANSPORT)
      .useValue(fakeTransport)
      .overrideProvider(STATEMENT_ARTIFACT_STORAGE)
      .useValue({
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        buildStatementObjectKey: () => 'invoices/preprod/2022/03/s1/v1.pdf',
        headStatementObject: vi.fn().mockResolvedValue({ exists: true }),
        uploadStatementPdfFile: vi.fn(),
        downloadStatementPdfBuffer: vi
          .fn()
          .mockResolvedValue(Buffer.from('%PDF-1.4\n%M7-E2E\n%%EOF\n')),
      })
      .compile();
    await workerModule.init();
    emailDeliveryProcessor = workerModule.get(EmailDeliveryProcessor);

    await cleanupM7();
    await prisma.adminUser.deleteMany({
      where: { email: { in: [adminEmail, cmEmail] } },
    });

    const [passwordHash, adminRole, cmRole] = await Promise.all([
      argon2.hash(password, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
    ]);

    const [adminUser, cmUser] = await Promise.all([
      prisma.adminUser.create({
        data: {
          email: adminEmail,
          fullName: 'E2E M7 Admin',
          passwordHash,
          isActive: true,
        },
      }),
      prisma.adminUser.create({
        data: {
          email: cmEmail,
          fullName: 'E2E M7 CM',
          passwordHash,
          isActive: true,
        },
      }),
    ]);

    await prisma.userRoleAssignment.createMany({
      data: [
        { userId: adminUser.id, roleId: adminRole.id },
        { userId: cmUser.id, roleId: cmRole.id },
      ],
    });

    const loginAdmin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password })
      .expect(200);
    const adminCookies = loginAdmin.headers['set-cookie'] as unknown as string[];
    adminSession = { cookies: adminCookies, csrf: extractCsrfValue(adminCookies) };

    const loginCm = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: cmEmail, password })
      .expect(200);
    const cmCookies = loginCm.headers['set-cookie'] as unknown as string[];
    cmSession = { cookies: cmCookies, csrf: extractCsrfValue(cmCookies) };

    await prisma.patientAdmission.createMany({
      data: [
        {
          patientName: p1Name,
          patientId: 'BSF-M7-001',
          admissionDate: new Date('2022-03-01'),
          admissionStatus: 'Admitted',
          guardianName: 'Verified Guardian One',
          guardianEmail: 'verified.one@example.com',
          guardianEmailVerified: false,
        },
        {
          patientName: p2Name,
          patientId: 'BSF-M7-002',
          admissionDate: new Date('2022-03-01'),
          admissionStatus: 'Active',
          guardianName: 'Unverified Guardian Two',
          guardianEmail: 'unverified.two@example.com',
          guardianEmailVerified: false,
        },
        {
          patientName: p3Name,
          patientId: 'BSF-M7-003',
          admissionDate: new Date('2022-03-01'),
          admissionStatus: 'Follow-Up',
          guardianName: 'Excluded Guardian Three',
          guardianEmail: 'excluded.three@example.com',
          guardianEmailVerified: true,
          guardianEmailVerifiedAt: new Date(),
        },
      ],
    });
  });

  afterAll(async () => {
    if (prisma) {
      await cleanupM7();
      await prisma.adminUser.deleteMany({
        where: { email: { in: [adminEmail, cmEmail] } },
      });
    }
    if (workerModule) {
      await workerModule.close();
    }
    if (app) {
      await app.close();
    }
  });

  it('verifies guardian emails via Admin RBAC, resets verification on email edit, executes email campaign w/ attachments, processes webhooks, and authorizes audited resends', async () => {
    // 1. RBAC guard: CONTENT_MANAGER must get 403
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/guardian-email/verify`)
      .set('Origin', trustedOrigin)
      .set('Cookie', cmSession.cookies)
      .set('x-csrf-token', cmSession.csrf)
      .send({ verified: true, note: 'Phone verified' })
      .expect(403);

    // 2. ADMIN verifies guardian 1 -> true, and excludes guardian 3
    const verifyRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/guardian-email/verify`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ verified: true, note: 'Verified during family desk call' })
      .expect(201);
    expect(verifyRes.body.data.guardianEmailVerified).toBe(true);

    const excludeRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p3Name)}/guardian-email/preferences`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ statementEmailExcluded: true, reason: 'Guardian prefers WhatsApp desk copies' })
      .expect(200);
    expect(excludeRes.body.data.statementEmailExcluded).toBe(true);

    // 3. Updating guardianEmail MUST atomically reset verification -> then re-verify
    const editRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ guardianEmail: 'updated.verified@example.com' })
      .expect(200);
    expect(editRes.body.data.guardianEmailVerified).toBe(false);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/guardian-email/verify`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ verified: true, note: 'Re-verified updated address' })
      .expect(201);

    // 4. Create synthetic COMPLETED batch w/ READY statement versions for p1, p2, p3
    const period = resolveStatementPeriod({
      preset: 'previous_month',
      admissionDate: new Date('2022-03-01'),
      referenceDate: new Date('2022-04-01T02:30:00.000Z'),
    });
    const batch = await prisma.invoiceBatch.create({
      data: {
        idempotencyKey: 'M7-EMAIL-TEST-BATCH',
        batchType: StatementBatchType.MONTHLY_MANUAL,
        billingYearMonth: '2022-03',
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        triggerSource: TriggerSource.MANUAL,
        status: StatementBatchStatus.COMPLETED,
        totalPatients: 3,
        completedCount: 3,
      },
    });

    for (const [idx, patient] of [
      { name: p1Name, id: 'BSF-M7-001' },
      { name: p2Name, id: 'BSF-M7-002' },
      { name: p3Name, id: 'BSF-M7-003' },
    ].entries()) {
      const stmtNum = `BSF-STMT-202203-M70${String(idx + 1)}`;
      const snap = calculatePatientStatementSnapshot({
        statementNumber: stmtNum,
        versionNumber: 1,
        generatedAt: new Date(),
        isFinalSettlement: false,
        patient: {
          patientName: patient.name,
          patientId: patient.id,
          admissionDate: new Date('2022-03-01'),
          admissionStatus: 'Admitted',
          assignedRoomBedNo: null,
          dischargeDate: null,
        },
        period,
        transactions: [],
      });
      const stmt = await prisma.patientStatement.create({
        data: {
          idempotencyKey: `STMT:M7:${patient.id}`,
          patientName: patient.name,
          statementNumber: stmtNum,
          periodType: StatementPeriodType.MONTHLY,
          billingYearMonth: '2022-03',
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
        },
      });
      const ver = await prisma.patientStatementVersion.create({
        data: {
          statementId: stmt.id,
          versionNumber: 1,
          triggerSource: TriggerSource.MANUAL,
          openingBalanceInr: '0.00',
          previousOutstandingInr: '0.00',
          paymentsReceivedInr: '0.00',
          billsChargesInr: '0.00',
          expensesInr: '0.00',
          advancesInr: '0.00',
          adjustmentsInr: '0.00',
          refundsInr: '0.00',
          totalChargesInr: '0.00',
          totalPaymentsInr: '0.00',
          closingBalanceInr: '0.00',
          pendingAmountInr: '0.00',
          outstandingAmountInr: '0.00',
          snapshotPayloadJson: serializeStatementSnapshotJson(snap) as unknown as object,
          artifactStatus: StatementArtifactStatus.READY,
          storageBucket: 'bsf-preprod-invoices',
          storageKey: `invoices/preprod/2022/03/${stmt.id}/version-1.pdf`,
          originalFilename: `${stmtNum}-v1.pdf`,
          mimeType: 'application/pdf',
          fileSizeBytes: 120,
          sha256Checksum: 'd'.repeat(64),
        },
      });
      await prisma.patientStatement.update({
        where: { id: stmt.id },
        data: { latestReadyVersionId: ver.id },
      });
      await prisma.invoiceJob.create({
        data: {
          idempotencyKey: `JOB:M7:${patient.id}`,
          jobType: 'GENERATE_STATEMENT',
          batchId: batch.id,
          statementId: stmt.id,
          statementVersionId: ver.id,
          status: 'COMPLETED',
          attemptCount: 1,
          maxAttempts: 5,
        },
      });
    }

    // 5. Preview recipients: 1 eligible (p1), 2 excluded (p2 unverified, p3 opted-out)
    const previewRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/batches/${batch.id}/email-preview`)
      .set('Cookie', adminSession.cookies)
      .expect(200);
    expect(previewRes.body.data.verifiedRecipients).toBe(1);
    expect(previewRes.body.data.excludedRecipients).toBe(2);

    // 6. Create campaign idempotently
    const campRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/campaigns')
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ batchId: batch.id })
      .expect(201);
    const campaignId = campRes.body.data.campaignId as string;
    expect(campRes.body.data.created).toBe(true);
    expect(campRes.body.data.verifiedRecipients).toBe(1);

    const dupCampRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/campaigns')
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ batchId: batch.id })
      .expect(201);
    expect(dupCampRes.body.data.created).toBe(false);
    expect(dupCampRes.body.data.campaignId).toBe(campaignId);

    // 7. Run EmailDeliveryProcessor -> sends strictly to verified p1 -> status ACCEPTED
    const loopRes = await emailDeliveryProcessor.runEmailLoop({
      workerId: 'e2e-m7-email-worker',
      maxJobs: 10,
    });
    expect(loopRes.acceptedCount).toBe(1);
    expect(sendMock).toHaveBeenCalledTimes(1);

    // 8. Check delivery log is ACCEPTED with snapshot email
    const logsRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/delivery-logs?campaignId=${campaignId}`)
      .set('Cookie', adminSession.cookies)
      .expect(200);
    expect(logsRes.body.data.items).toHaveLength(1);
    const firstJob = logsRes.body.data.items[0] as {
      id: string;
      deliveryStatus: EmailDeliveryStatus;
      recipientEmailSnapshot: string;
    };
    expect(firstJob.deliveryStatus).toBe(EmailDeliveryStatus.ACCEPTED);
    expect(firstJob.recipientEmailSnapshot).toBe('updated.verified@example.com');

    // 9. Bad webhook signature rejected (401); valid signed email.delivered updates -> DELIVERED
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/email/resend')
      .send({ type: 'email.delivered', data: { email_id: 're_e2e_msg_1001' } })
      .expect(401);

    const signed = signWebhook({
      type: 'email.delivered',
      data: { email_id: 're_e2e_msg_1001' },
    });
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/email/resend')
      .set('svix-id', signed.svixId)
      .set('svix-timestamp', signed.svixTimestamp)
      .set('svix-signature', signed.svixSignature)
      .set('Content-Type', 'application/json')
      .send(signed.raw)
      .expect(200);

    const deliveredJob = await prisma.emailDeliveryJob.findUniqueOrThrow({
      where: { id: firstJob.id },
    });
    expect(deliveredJob.deliveryStatus).toBe(EmailDeliveryStatus.DELIVERED);
    expect(deliveredJob.deliveredAt).not.toBeNull();

    // 10. Audited manual resend creates brand-new row resendSequence=1 while preserving sequence 0
    const resendRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/finance/deliveries/${firstJob.id}/resend`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ reason: 'Guardian requested a fresh email copy on updated inbox' })
      .expect(201);
    expect(resendRes.body.data.resendSequence).toBe(1);

    const allLogs = await prisma.emailDeliveryJob.findMany({
      where: { campaignId },
      orderBy: { resendSequence: 'asc' },
    });
    expect(allLogs).toHaveLength(2);
    expect(allLogs[0]?.deliveryStatus).toBe(EmailDeliveryStatus.DELIVERED);
    expect(allLogs[1]?.isResend).toBe(true);
    expect(allLogs[1]?.resendSequence).toBe(1);

    // Ensure WorkerModule reconciler ref compiles cleanly too
    expect(workerModule.get(ReconciliationProcessor)).toBeDefined();
    expect(workerModule.get(WorkerPrismaService)).toBeDefined();
  });
});
