import { createHash, createHmac } from 'node:crypto';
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
  let webhookSeq = 0;
  const deletedStorageKeys: string[] = [];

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
    webhookSeq += 1;
    const svixId = `msg_${String(Date.now())}_${String(webhookSeq)}`;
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
        deleteStatementObject: vi.fn(async (_bucket: string, key: string) => {
          deletedStorageKeys.push(key);
        }),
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
          sha256Checksum: createHash('sha256')
            .update(Buffer.from('%PDF-1.4\n%M7-E2E\n%%EOF\n'))
            .digest('hex'),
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
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tags: [{ name: 'category', value: 'statement' }],
      }),
    );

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

    // 11. Completed/sent campaign cannot be deleted (HIGH-U3)
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/finance/campaigns/${campaignId}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .expect(409);

    // 12. Recent statement-tagged unmatched Resend webhook returns 503 without persisting webhookEvent (HIGH-F5, POST-H6)
    const unmatchedMsgId = `re_unmatched_${String(Date.now())}`;
    const unmatchedSigned = signWebhook({
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: unmatchedMsgId, tags: { category: 'statement' } },
    });
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/email/resend')
      .set('svix-id', unmatchedSigned.svixId)
      .set('svix-timestamp', unmatchedSigned.svixTimestamp)
      .set('svix-signature', unmatchedSigned.svixSignature)
      .set('Content-Type', 'application/json')
      .send(unmatchedSigned.raw)
      .expect(503);
    const persistedUnmatched = await prisma.webhookEvent.count({
      where: { eventId: unmatchedSigned.svixId },
    });
    expect(persistedUnmatched).toBe(0);

    // 12b. Non-statement tagged & untagged unmatched webhooks return 200 ignored (POST-H6)
    const authUnmatched = signWebhook({
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: {
        email_id: `re_auth_${String(Date.now())}`,
        tags: { category: 'auth' },
      },
    });
    const authWebhookRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/email/resend')
      .set('svix-id', authUnmatched.svixId)
      .set('svix-timestamp', authUnmatched.svixTimestamp)
      .set('svix-signature', authUnmatched.svixSignature)
      .set('Content-Type', 'application/json')
      .send(authUnmatched.raw)
      .expect(200);
    expect(authWebhookRes.body.data.ignored).toBe(true);

    const untaggedUnmatched = signWebhook({
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: `re_ext_${String(Date.now())}` },
    });
    const extWebhookRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/email/resend')
      .set('svix-id', untaggedUnmatched.svixId)
      .set('svix-timestamp', untaggedUnmatched.svixTimestamp)
      .set('svix-signature', untaggedUnmatched.svixSignature)
      .set('Content-Type', 'application/json')
      .send(untaggedUnmatched.raw)
      .expect(200);
    expect(extWebhookRes.body.data.ignored).toBe(true);

    // 13. email.failed never overwrites DELIVERED; Transient bounce does NOT exclude; Permanent bounce DOES exclude (HIGH-F5)
    const failedOverDelivered = signWebhook({
      type: 'email.failed',
      data: { email_id: 're_e2e_msg_1001', bounce: { message: 'late failure' } },
    });
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/email/resend')
      .set('svix-id', failedOverDelivered.svixId)
      .set('svix-timestamp', failedOverDelivered.svixTimestamp)
      .set('svix-signature', failedOverDelivered.svixSignature)
      .set('Content-Type', 'application/json')
      .send(failedOverDelivered.raw)
      .expect(200);
    const stillDelivered = await prisma.emailDeliveryJob.findUniqueOrThrow({
      where: { id: firstJob.id },
    });
    expect(stillDelivered.deliveryStatus).toBe(EmailDeliveryStatus.DELIVERED);

    const resendJobId = allLogs[1]!.id;
    const resendMsgId = `re_e2e_resend_${String(Date.now())}`;
    await prisma.emailDeliveryJob.update({
      where: { id: resendJobId },
      data: {
        provider: 'resend',
        providerMessageId: resendMsgId,
        deliveryStatus: EmailDeliveryStatus.ACCEPTED,
      },
    });
    const transientBounce = signWebhook({
      type: 'email.bounced',
      data: {
        email_id: resendMsgId,
        bounce: { type: 'Transient', message: 'mailbox busy' },
      },
    });
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/email/resend')
      .set('svix-id', transientBounce.svixId)
      .set('svix-timestamp', transientBounce.svixTimestamp)
      .set('svix-signature', transientBounce.svixSignature)
      .set('Content-Type', 'application/json')
      .send(transientBounce.raw)
      .expect(200);
    const afterTransient = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: p1Name },
      select: { statementEmailExcluded: true },
    });
    expect(afterTransient.statementEmailExcluded).toBe(false);

    const permMsgId = `re_e2e_perm_${String(Date.now())}`;
    const permResend = await prisma.emailDeliveryJob.create({
      data: {
        campaignId,
        statementId: allLogs[0]!.statementId,
        statementVersionId: allLogs[0]!.statementVersionId,
        patientName: p1Name,
        recipientNameSnapshot: 'Guardian One',
        recipientEmailSnapshot: 'updated.verified@example.com',
        guardianVerifiedAtSnapshot: new Date(),
        idempotencyKey: `DELIVERY:${campaignId}:perm-bounce-test`,
        isResend: true,
        resendSequence: 2,
        queueStatus: 'COMPLETED',
        deliveryStatus: EmailDeliveryStatus.ACCEPTED,
        provider: 'resend',
        providerMessageId: permMsgId,
        triggerSource: TriggerSource.MANUAL,
      },
    });
    const permanentBounce = signWebhook({
      type: 'email.bounced',
      data: {
        email_id: permMsgId,
        bounce: { type: 'Permanent', message: 'address does not exist' },
      },
    });
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/email/resend')
      .set('svix-id', permanentBounce.svixId)
      .set('svix-timestamp', permanentBounce.svixTimestamp)
      .set('svix-signature', permanentBounce.svixSignature)
      .set('Content-Type', 'application/json')
      .send(permanentBounce.raw)
      .expect(200);
    const afterPerm = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: p1Name },
      select: { statementEmailExcluded: true },
    });
    expect(afterPerm.statementEmailExcluded).toBe(true);
    await prisma.emailDeliveryJob.delete({ where: { id: permResend.id } });
  });

  it('prunes superseded _v1.pdf after the last in-flight email finishes ACCEPTED without touching _v2.pdf (HIGH-F1)', async () => {
    deletedStorageKeys.length = 0;
    const p1 = await prisma.patientAdmission.update({
      where: { patientName: p1Name },
      data: {
        statementEmailExcluded: false,
        guardianEmailVerified: true,
        guardianEmail: 'updated.verified@example.com',
      },
    });
    const v1Stmt = await prisma.patientStatement.findFirstOrThrow({
      where: { patientName: p1Name },
      include: { versions: { orderBy: { versionNumber: 'asc' } } },
    });
    const v1 = v1Stmt.versions[0]!;
    const v1Key = `invoices/preprod/2022/03/${p1Name.replace(/\s+/g, '_')}_BSF-M7-001/monthly-statement_v1.pdf`;
    const v2Key = `invoices/preprod/2022/03/${p1Name.replace(/\s+/g, '_')}_BSF-M7-001/monthly-statement_v2.pdf`;
    const pdfSha = createHash('sha256')
      .update(Buffer.from('%PDF-1.4\n%M7-E2E\n%%EOF\n'))
      .digest('hex');

    await prisma.patientStatementVersion.update({
      where: { id: v1.id },
      data: {
        artifactStatus: StatementArtifactStatus.READY,
        storageKey: v1Key,
        sha256Checksum: pdfSha,
      },
    });
    const v2 = await prisma.patientStatementVersion.create({
      data: {
        statementId: v1Stmt.id,
        versionNumber: 2,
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
        snapshotPayloadJson: v1.snapshotPayloadJson as object,
        artifactStatus: StatementArtifactStatus.READY,
        storageBucket: 'bsf-preprod-invoices',
        storageKey: v2Key,
        originalFilename: `${v1Stmt.statementNumber}-v2.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 120,
        sha256Checksum: pdfSha,
      },
    });
    await prisma.patientStatement.update({
      where: { id: v1Stmt.id },
      data: { latestReadyVersionId: v2.id },
    });

    // Mark prior resend jobs for v1 COMPLETED so only our in-flight job holds v1 open
    await prisma.emailDeliveryJob.updateMany({
      where: {
        statementVersionId: v1.id,
        queueStatus: { in: ['PENDING', 'PROCESSING', 'RETRY'] },
      },
      data: { queueStatus: 'COMPLETED' },
    });

    const camp = await prisma.emailCampaign.findFirstOrThrow({
      where: { billingYearMonth: '2022-03' },
    });
    const inFlight = await prisma.emailDeliveryJob.create({
      data: {
        campaignId: camp.id,
        statementId: v1Stmt.id,
        statementVersionId: v1.id,
        patientName: p1.patientName,
        recipientNameSnapshot: 'Guardian One',
        recipientEmailSnapshot: 'updated.verified@example.com',
        guardianVerifiedAtSnapshot: new Date(),
        idempotencyKey: `DELIVERY:${camp.id}:high-f1-drain-${String(Date.now())}`,
        isResend: true,
        resendSequence: 3,
        queueStatus: 'PROCESSING',
        deliveryStatus: EmailDeliveryStatus.PROCESSING,
        attemptCount: 1,
        maxAttempts: 3,
        triggerSource: TriggerSource.MANUAL,
      },
    });

    const outcome = await emailDeliveryProcessor.processClaimedEmailJob({
      id: inFlight.id,
      campaignId: camp.id,
      statementId: v1Stmt.id,
      statementVersionId: v1.id,
      patientName: p1.patientName,
      recipientNameSnapshot: 'Guardian One',
      recipientEmailSnapshot: 'updated.verified@example.com',
      idempotencyKey: inFlight.idempotencyKey,
      attemptCount: 1,
      maxAttempts: 3,
    });
    expect(outcome.status).toBe('ACCEPTED');

    const refreshedV1 = await prisma.patientStatementVersion.findUniqueOrThrow({
      where: { id: v1.id },
      select: { artifactStatus: true },
    });
    const refreshedV2 = await prisma.patientStatementVersion.findUniqueOrThrow({
      where: { id: v2.id },
      select: { artifactStatus: true },
    });
    expect(refreshedV1.artifactStatus).toBe(StatementArtifactStatus.PURGED);
    expect(refreshedV2.artifactStatus).toBe(StatementArtifactStatus.READY);
    expect(deletedStorageKeys).toContain(v1Key);
    expect(deletedStorageKeys).not.toContain(v2Key);

    // POST-H3: Delivery logs expose version metadata & manual resend of PURGED v1 upgrades to READY v2
    const logsAfterPurge = await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/delivery-logs?campaignId=${camp.id}`)
      .set('Cookie', adminSession.cookies)
      .expect(200);
    const purgedLog = (
      logsAfterPurge.body.data.items as Array<{
        id: string;
        statementVersionId: string;
        versionNumber: number | null;
        artifactStatus: string | null;
        isSuperseded: boolean;
      }>
    ).find((item) => item.id === inFlight.id);
    expect(purgedLog).toMatchObject({
      statementVersionId: v1.id,
      versionNumber: 1,
      artifactStatus: StatementArtifactStatus.PURGED,
      isSuperseded: true,
    });

    const upgradedResend = await request(app.getHttpServer())
      .post(`/api/v1/admin/finance/deliveries/${inFlight.id}/resend`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ reason: 'Guardian requested statement after v2 regeneration' })
      .expect(201);
    expect(upgradedResend.body.data.statementVersionId).toBe(v2.id);
    expect(upgradedResend.body.data.versionNumber).toBe(2);
    expect(upgradedResend.body.data.upgradedToLatestVersion).toBe(true);
  });

  it('scopes manual resend and campaign worker runs so unrelated leftover PENDING jobs are not drained, and surfaces queued-summary', async () => {
    const p1 = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: p1Name },
    });
    const stmt = await prisma.patientStatement.findFirstOrThrow({
      where: { patientName: p1Name },
      include: { versions: { where: { artifactStatus: StatementArtifactStatus.READY } } },
    });
    const readyVer = stmt.versions[0]!;
    const campA = await prisma.emailCampaign.findFirstOrThrow({
      where: { billingYearMonth: '2022-03' },
    });
    const campB = await prisma.emailCampaign.create({
      data: {
        idempotencyKey: `EMAIL_BATCH:scoped-test-${String(Date.now())}`,
        billingYearMonth: '2022-03',
        triggerSource: TriggerSource.MANUAL,
        status: 'PENDING',
        totalRecipients: 1,
        verifiedRecipients: 1,
        pendingCount: 1,
      },
    });

    try {
      // Clear any leftover pending jobs from earlier tests in this file first
      await prisma.emailDeliveryJob.updateMany({
        where: {
          patientName: p1.patientName,
          queueStatus: { in: ['PENDING', 'RETRY'] },
        },
        data: { queueStatus: 'COMPLETED', deliveryStatus: EmailDeliveryStatus.CANCELLED },
      });

      const oldTime = new Date(Date.now() - 60_000);
      const leftoverJobA = await prisma.emailDeliveryJob.create({
        data: {
          campaignId: campA.id,
          statementId: stmt.id,
          statementVersionId: readyVer.id,
          patientName: p1.patientName,
          recipientNameSnapshot: 'Guardian One',
          recipientEmailSnapshot: 'updated.verified@example.com',
          guardianVerifiedAtSnapshot: new Date(),
          idempotencyKey: `DELIVERY:scope-a-${String(Date.now())}`,
          isResend: true,
          resendSequence: 10,
          queueStatus: 'PENDING',
          deliveryStatus: EmailDeliveryStatus.PENDING,
          triggerSource: TriggerSource.MANUAL,
          nextRunAt: oldTime,
          createdAt: oldTime,
        },
      });
      const newResendJobB = await prisma.emailDeliveryJob.create({
        data: {
          campaignId: campB.id,
          statementId: stmt.id,
          statementVersionId: readyVer.id,
          patientName: p1.patientName,
          recipientNameSnapshot: 'Guardian One',
          recipientEmailSnapshot: 'updated.verified@example.com',
          guardianVerifiedAtSnapshot: new Date(),
          idempotencyKey: `DELIVERY:scope-b-${String(Date.now())}`,
          isResend: true,
          resendSequence: 11,
          queueStatus: 'PENDING',
          deliveryStatus: EmailDeliveryStatus.PENDING,
          triggerSource: TriggerSource.MANUAL,
        },
      });

      sendMock.mockClear();
      const scopedRes = await emailDeliveryProcessor.runEmailLoop({
        workerId: 'e2e-scoped-resend',
        campaignId: campB.id,
        deliveryJobId: newResendJobB.id,
        maxJobs: 10,
      });
      expect(scopedRes.processedCount).toBe(1);
      expect(scopedRes.acceptedCount).toBe(1);
      expect(scopedRes.touchedCampaignIds).toEqual([campB.id]);

      // Leftover job A from yesterday MUST remain untouched in PENDING
      const stillPendingA = await prisma.emailDeliveryJob.findUniqueOrThrow({
        where: { id: leftoverJobA.id },
      });
      expect(stillPendingA.queueStatus).toBe('PENDING');
      expect(stillPendingA.deliveryStatus).toBe(EmailDeliveryStatus.PENDING);

      // Queued summary reports the leftover row clearly
      const summaryRes = await request(app.getHttpServer())
        .get('/api/v1/admin/finance/delivery-logs/queued-summary')
        .set('Cookie', adminSession.cookies)
        .expect(200);
      expect(summaryRes.body.data.pendingOrRetryCount).toBeGreaterThanOrEqual(1);
      expect(summaryRes.body.data.dueNowCount).toBeGreaterThanOrEqual(1);
      expect(summaryRes.body.data.campaignIds).toContain(campA.id);

      // Explicit drain-queued endpoint is RBAC-protected (CONTENT_MANAGER -> 403)
      await request(app.getHttpServer())
        .post('/api/v1/admin/finance/delivery-logs/drain-queued')
        .set('Origin', trustedOrigin)
        .set('Cookie', cmSession.cookies)
        .set('x-csrf-token', cmSession.csrf)
        .send({})
        .expect(403);

      // Scoped campaign run clears campA's leftover job
      const campARun = await emailDeliveryProcessor.runEmailLoop({
        workerId: 'e2e-scoped-camp-a',
        campaignId: campA.id,
        maxJobs: 10,
      });
      expect(campARun.acceptedCount).toBe(1);
      expect(campARun.touchedCampaignIds).toEqual([campA.id]);

      const drainAfter = await request(app.getHttpServer())
        .post('/api/v1/admin/finance/delivery-logs/drain-queued')
        .set('Origin', trustedOrigin)
        .set('Cookie', adminSession.cookies)
        .set('x-csrf-token', adminSession.csrf)
        .send({})
        .expect(201);
      expect(drainAfter.body.data.dueNowCount).toBe(0);
    } finally {
      await prisma.emailDeliveryJob.deleteMany({
        where: { campaignId: campB.id },
      });
      await prisma.emailCampaign.delete({ where: { id: campB.id } }).catch(() => undefined);
    }
  });
});
