import { createHash, createHmac } from 'node:crypto';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EmailCampaignStatus,
  EmailDeliveryStatus,
  JobQueueStatus,
  StatementArtifactStatus,
  StatementPeriodType,
} from '../../src/generated/prisma/client.js';
import type { MailConfigService } from '../../src/infrastructure/mailer/mail-config.service.js';
import type { MailTransportProvider } from '../../src/infrastructure/mailer/mail-transport.interface.js';
import {
  buildGuardianStatementEmailContent,
  MailerService,
  MAX_STATEMENT_EMAIL_ATTACHMENT_BYTES,
} from '../../src/infrastructure/mailer/mailer.service.js';
import { SmtpMailProvider } from '../../src/infrastructure/mailer/smtp-mail.provider.js';
import { evaluateStatementEmailEligibility } from '../../src/modules/finance/email-eligibility.util.js';
import { FinanceEmailService } from '../../src/modules/finance/finance-email.service.js';
import type { GithubActionsDispatchService } from '../../src/modules/finance/github-actions-dispatch.service.js';
import { verifyResendWebhookSignature } from '../../src/modules/finance/resend-webhook.util.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import {
  computeNextUtcMidnightPlusDelay,
  EmailDeliveryProcessor,
  runEmailWorkerStep,
} from '../../src/workers/email-delivery.processor.js';
import { ReconciliationProcessor } from '../../src/workers/reconciliation.processor.js';
import type { StatementArtifactStorage } from '../../src/workers/statement-artifact-storage.interface.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

describe('Step 64 Milestone 7 — Guardian Eligibility, Attachments, Daily Cap Deferral & Webhooks', () => {
  beforeEach(() => {
    vi.stubEnv(
      'DATABASE_URL',
      'postgresql://bsf:test@127.0.0.1:5432/bsf_test_db',
    );
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MAIL_FROM', 'accounts@bolpurshantifoundation.org');
    vi.stubEnv('RESEND_DAILY_SEND_LIMIT', '90');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('enforces strict fail-closed eligibility (never treats non-empty unverified email as verified)', () => {
    const base = {
      admissionStatus: 'Admitted',
      guardianName: 'A. Guardian',
      patientName: 'Synthetic Patient',
      guardianEmail: 'guardian@example.com',
      guardianEmailVerified: true,
      guardianEmailVerifiedAt: new Date('2027-01-15T00:00:00.000Z'),
      statementEmailExcluded: false,
      isFinalSettlement: false,
      periodType: StatementPeriodType.MONTHLY,
      outstandingInr: '0.00',
      artifactStatus: StatementArtifactStatus.READY,
      storageBucket: 'bsf-preprod-invoices',
      storageKey: 'invoices/preprod/2027/01/stmt/version-1.pdf',
    };

    const ok = evaluateStatementEmailEligibility(base);
    expect(ok).toEqual({
      eligible: true,
      recipientName: 'A. Guardian',
      recipientEmail: 'guardian@example.com',
      verifiedAt: base.guardianEmailVerifiedAt,
    });

    // Unverified MUST be rejected even with non-empty valid email
    const unverified = evaluateStatementEmailEligibility({
      ...base,
      guardianEmailVerified: false,
    });
    expect(unverified.eligible).toBe(false);
    if (!unverified.eligible) expect(unverified.reasonCode).toBe('UNVERIFIED');

    // Excluded MUST be rejected
    const excluded = evaluateStatementEmailEligibility({
      ...base,
      statementEmailExcluded: true,
    });
    expect(excluded.eligible).toBe(false);
    if (!excluded.eligible) expect(excluded.reasonCode).toBe('EXCLUDED');

    // Non-READY PDF MUST be rejected
    const notReady = evaluateStatementEmailEligibility({
      ...base,
      artifactStatus: StatementArtifactStatus.UPLOADING,
    });
    expect(notReady.eligible).toBe(false);
    if (!notReady.eligible) expect(notReady.reasonCode).toBe('NOT_READY');

    // Discharged patient with zero balance & non-final monthly statement rejected
    const settledDischarged = evaluateStatementEmailEligibility({
      ...base,
      admissionStatus: 'Discharged',
      isFinalSettlement: false,
      outstandingInr: '0.00',
    });
    expect(settledDischarged.eligible).toBe(false);
    if (!settledDischarged.eligible) {
      expect(settledDischarged.reasonCode).toBe('INACTIVE_SETTLED');
    }

    // Discharged patient with Final Settlement IS eligible
    const finalSettlement = evaluateStatementEmailEligibility({
      ...base,
      admissionStatus: 'Discharged',
      isFinalSettlement: true,
    });
    expect(finalSettlement.eligible).toBe(true);

    // Blank/missing guardianName must never fall back to patientName
    const missingGuardianName = evaluateStatementEmailEligibility({
      ...base,
      guardianName: null,
    });
    expect(missingGuardianName).toEqual({
      eligible: true,
      recipientName: 'Parent / Guardian',
      recipientEmail: 'guardian@example.com',
      verifiedAt: base.guardianEmailVerifiedAt,
    });
  });

  it('builds privacy-safe email content and delivers PDF attachment within 5 MB cap via transport', async () => {
    const content = buildGuardianStatementEmailContent({
      recipientName: 'Guardian <Test>',
      statementNumber: 'BSF-STMT-202701-001',
      periodLabel: '01/01/2027 – 31/01/2027',
      isFinalSettlement: false,
    });

    expect(content.subject).toContain('BSF-STMT-202701-001');
    expect(content.html).toContain('Dear Guardian &lt;Test&gt;,');
    expect(content.text).toContain("for your ward's account");
    expect(content.text).not.toContain('₹');
    expect(content.text).not.toContain('supabase');

    const sendMock = vi.fn().mockResolvedValue({
      provider: 'resend',
      messageId: 're_msg_123',
    });
    const fakeConfig = {
      mailFrom: 'accounts@bsf.org',
      mailReplyTo: 'help@bsf.org',
    } as unknown as MailConfigService;
    const mailer = new MailerService(fakeConfig, {
      providerName: 'resend',
      send: sendMock,
    });

    const pdfBytes = Buffer.from('%PDF-1.4\n%ATTACH\n%%EOF\n');
    const result = await mailer.sendGuardianStatementEmail({
      to: 'guardian@example.com',
      recipientName: 'Guardian Test',
      statementNumber: 'BSF-STMT-202701-001',
      periodLabel: '01/01/2027 – 31/01/2027',
      isFinalSettlement: false,
      pdfFilename: 'statement.pdf',
      pdfBuffer: pdfBytes,
      idempotencyKey: 'idem-1',
    });

    expect(result).toEqual({ provider: 'resend', messageId: 're_msg_123' });
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          {
            filename: 'statement.pdf',
            content: pdfBytes,
            contentType: 'application/pdf',
          },
        ],
        idempotencyKey: 'idem-1',
      }),
    );

    const oversized = Buffer.alloc(MAX_STATEMENT_EMAIL_ATTACHMENT_BYTES + 1);
    await expect(
      mailer.sendGuardianStatementEmail({
        to: 'guardian@example.com',
        recipientName: 'Guardian Test',
        statementNumber: 'BSF-STMT-202701-001',
        periodLabel: '01/01/2027 – 31/01/2027',
        isFinalSettlement: false,
        pdfFilename: 'huge.pdf',
        pdfBuffer: oversized,
      }),
    ).rejects.toThrow(/5 MB/);
  });

  it('forwards attachments properly in SmtpMailProvider for Mailpit tests', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-att-1' });
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail,
    } as never);

    const smtpProvider = new SmtpMailProvider({
      smtp: { host: 'localhost', port: 1025, user: '', pass: '' },
    } as unknown as MailConfigService);

    const pdfBuf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const res = await smtpProvider.send({
      from: 'accounts@bsf.local',
      to: 'guardian@example.com',
      subject: 'Test',
      text: 'Test',
      html: '<p>Test</p>',
      attachments: [
        {
          filename: 'stmt.pdf',
          content: pdfBuf,
          contentType: 'application/pdf',
        },
      ],
    });

    expect(res).toEqual({ provider: 'smtp', messageId: 'smtp-att-1' });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          {
            filename: 'stmt.pdf',
            content: pdfBuf,
            contentType: 'application/pdf',
          },
        ],
      }),
    );
  });

  it('verifies Svix/Resend HMAC-SHA256 webhook signatures and rejects forged or stale payloads', () => {
    const rawKey = Buffer.from('super-secret-signing-key-32bytes').toString(
      'base64',
    );
    const secret = `whsec_${rawKey}`;
    const rawBody = JSON.stringify({
      type: 'email.delivered',
      data: { email_id: 're_msg_1' },
    });
    const svixId = 'msg_abc123';
    const nowSec = 1_800_000_000;
    const svixTimestamp = String(nowSec);
    const sig = createHmac('sha256', Buffer.from(rawKey, 'base64'))
      .update(`${svixId}.${svixTimestamp}.${rawBody}`)
      .digest('base64');

    expect(() =>
      verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature: `v1,${sig}`,
        secret,
        nowSeconds: nowSec + 10,
      }),
    ).not.toThrow();

    expect(() =>
      verifyResendWebhookSignature({
        rawBody: `${rawBody} `,
        svixId,
        svixTimestamp,
        svixSignature: `v1,${sig}`,
        secret,
        nowSeconds: nowSec + 10,
      }),
    ).toThrow(UnauthorizedException);

    expect(() =>
      verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature: `v1,${sig}`,
        secret,
        nowSeconds: nowSec + 600,
      }),
    ).toThrow(UnauthorizedException);
  });

  it('defers deliveries to next UTC day without burning attempts when Resend daily limit is reached', async () => {
    const jobUpdateMock = vi.fn().mockResolvedValue({});
    const jobUpdateManyMock = vi.fn().mockResolvedValue({ count: 3 });

    const fakePrisma = {
      emailDeliveryJob: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'edj-1',
          campaignId: 'camp-1',
          patient: {
            guardianEmail: 'guardian@example.com',
            guardianEmailVerified: true,
            statementEmailExcluded: false,
          },
          statement: {
            statementNumber: 'BSF-STMT-202701-001',
            isFinalSettlement: false,
            periodStart: new Date('2026-12-31T18:30:00.000Z'),
            periodEnd: new Date('2027-01-31T18:29:59.999Z'),
          },
          statementVersion: {
            artifactStatus: StatementArtifactStatus.READY,
            storageBucket: 'bsf-preprod-invoices',
            storageKey: 'invoices/preprod/2027/01/s1/v1.pdf',
            originalFilename: 'stmt.pdf',
          },
        }),
        count: vi.fn().mockResolvedValue(90),
        update: jobUpdateMock,
        updateMany: jobUpdateManyMock,
      },
      $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as WorkerPrismaService;

    const sendMock = vi.fn();
    const fakeTransport: MailTransportProvider = {
      providerName: 'resend',
      send: sendMock,
    };
    const downloadMock = vi.fn();
    const fakeStorage = {
      defaultInvoiceBucket: 'bsf-preprod-invoices',
      buildStatementObjectKey: () => 'unused',
      headStatementObject: vi.fn(),
      uploadStatementPdfFile: vi.fn(),
      downloadStatementPdfBuffer: downloadMock,
    } as unknown as StatementArtifactStorage;

    const processor = new EmailDeliveryProcessor(
      fakePrisma,
      new ReconciliationProcessor(fakePrisma),
      fakeStorage,
      fakeTransport,
    );

    const now = new Date('2027-02-01T14:20:00.000Z');
    const expectedDefer = computeNextUtcMidnightPlusDelay(now, 5);
    expect(expectedDefer.toISOString()).toBe('2027-02-02T00:05:00.000Z');

    const outcome = await processor.processClaimedEmailJob(
      {
        id: 'edj-1',
        campaignId: 'camp-1',
        statementId: 'stmt-1',
        statementVersionId: 'ver-1',
        patientName: 'Patient One',
        recipientNameSnapshot: 'Guardian One',
        recipientEmailSnapshot: 'guardian@example.com',
        idempotencyKey: 'DELIVERY:1',
        attemptCount: 1,
        maxAttempts: 5,
      },
      now,
    );

    expect(outcome.status).toBe('DEFERRED_QUOTA');
    expect(downloadMock).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
    expect(jobUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'edj-1' },
        data: expect.objectContaining({
          queueStatus: JobQueueStatus.RETRY,
          deliveryStatus: EmailDeliveryStatus.PENDING,
          attemptCount: 0,
          nextRunAt: expectedDefer,
        }),
      }),
    );
  });

  it('records ACCEPTED (never DELIVERED) on Resend success and RETRY on transient send error', async () => {
    const jobUpdateMock = vi.fn().mockResolvedValue({});
    const fakePrisma = {
      emailDeliveryJob: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'edj-2',
          campaignId: 'camp-1',
          patient: {
            guardianEmail: 'guardian@example.com',
            guardianEmailVerified: true,
            statementEmailExcluded: false,
          },
          statement: {
            statementNumber: 'BSF-STMT-202701-002',
            isFinalSettlement: false,
            periodStart: new Date('2026-12-31T18:30:00.000Z'),
            periodEnd: new Date('2027-01-31T18:29:59.999Z'),
          },
          statementVersion: {
            artifactStatus: StatementArtifactStatus.READY,
            storageBucket: 'bsf-preprod-invoices',
            storageKey: 'invoices/preprod/2027/01/s2/v1.pdf',
            originalFilename: 'stmt2.pdf',
          },
        }),
        count: vi.fn().mockResolvedValue(12),
        update: jobUpdateMock,
      },
    } as unknown as WorkerPrismaService;

    const pdfBytes = Buffer.from('%PDF-1.4\n%OK\n%%EOF\n');
    const fakeStorage = {
      defaultInvoiceBucket: 'bsf-preprod-invoices',
      buildStatementObjectKey: () => 'unused',
      headStatementObject: vi.fn(),
      uploadStatementPdfFile: vi.fn(),
      downloadStatementPdfBuffer: vi.fn().mockResolvedValue(pdfBytes),
    } as unknown as StatementArtifactStorage;

    const sendMock = vi.fn().mockResolvedValueOnce({
      provider: 'resend',
      messageId: 're_accept_99',
    });

    const processor = new EmailDeliveryProcessor(
      fakePrisma,
      new ReconciliationProcessor(fakePrisma),
      fakeStorage,
      { providerName: 'resend', send: sendMock },
    );

    const acceptedOutcome = await processor.processClaimedEmailJob({
      id: 'edj-2',
      campaignId: 'camp-1',
      statementId: 'stmt-2',
      statementVersionId: 'ver-2',
      patientName: 'Patient Two',
      recipientNameSnapshot: 'Guardian Two',
      recipientEmailSnapshot: 'guardian@example.com',
      idempotencyKey: 'DELIVERY:2',
      attemptCount: 1,
      maxAttempts: 5,
    });

    expect(acceptedOutcome).toEqual({
      jobId: 'edj-2',
      campaignId: 'camp-1',
      status: 'ACCEPTED',
      providerMessageId: 're_accept_99',
    });
    expect(jobUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          queueStatus: JobQueueStatus.COMPLETED,
          deliveryStatus: EmailDeliveryStatus.ACCEPTED,
          providerMessageId: 're_accept_99',
        }),
      }),
    );

    sendMock.mockRejectedValueOnce(
      new Error('Resend 429 rate_limit_exceeded for guardian@example.com'),
    );
    const retryOutcome = await processor.processClaimedEmailJob({
      id: 'edj-2',
      campaignId: 'camp-1',
      statementId: 'stmt-2',
      statementVersionId: 'ver-2',
      patientName: 'Patient Two',
      recipientNameSnapshot: 'Guardian Two',
      recipientEmailSnapshot: 'guardian@example.com',
      idempotencyKey: 'DELIVERY:2',
      attemptCount: 1,
      maxAttempts: 5,
    });
    expect(retryOutcome.status).toBe('RETRY');
    const failData = jobUpdateMock.mock.calls[1]?.[0] as {
      data: { queueStatus: JobQueueStatus; failureReason: string };
    };
    expect(failData.data.queueStatus).toBe(JobQueueStatus.RETRY);
    expect(failData.data.failureReason).not.toContain('guardian@example.com');
  });

  it('dispatches the email delivery worker immediately when authorizing a manual resend (HIGH-F6)', async () => {
    const newJob = {
      id: 'edj-resend-1',
      campaignId: 'camp-1',
      statementVersionId: 'ver-1',
      resendSequence: 1,
      queueStatus: JobQueueStatus.PENDING,
      deliveryStatus: EmailDeliveryStatus.PENDING,
    };
    const tx = {
      emailDeliveryJob: {
        create: vi.fn().mockResolvedValue(newJob),
        findMany: vi
          .fn()
          .mockResolvedValue([
            { deliveryStatus: EmailDeliveryStatus.DELIVERED },
            { deliveryStatus: EmailDeliveryStatus.PENDING },
          ]),
      },
      emailCampaign: {
        update: vi.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      emailDeliveryJob: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'edj-orig-1',
          campaignId: 'camp-1',
          statementId: 'stmt-1',
          statementVersionId: 'ver-1',
          patientName: 'Synthetic Patient',
          deliveryStatus: EmailDeliveryStatus.FAILED,
          patient: {
            patientName: 'Synthetic Patient',
            patientId: 'BSF-PAT-2026-0001',
            guardianName: 'Guardian One',
            guardianEmail: 'guardian@example.com',
            guardianEmailVerified: true,
            guardianEmailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
            statementEmailExcluded: false,
          },
        }),
        findFirst: vi.fn().mockResolvedValue({ resendSequence: 0 }),
      },
      $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;

    const recordAudit = vi.fn().mockResolvedValue({});
    const dispatchEmailWorker = vi.fn().mockResolvedValue({
      configured: true,
      dispatched: true,
      workflowFile: 'financial-email-worker.yml',
      targetEnvironment: 'production',
      message: 'Dispatched email delivery worker.',
    });

    const service = new FinanceEmailService(
      prisma,
      { record: recordAudit } as unknown as AuditLogsService,
      { dispatchEmailWorker } as unknown as GithubActionsDispatchService,
    );

    const result = await service.authorizeManualResend(
      'edj-orig-1',
      { reason: 'Guardian requested statement resend after inbox cleanup.' },
      {
        id: 'admin-1',
        email: 'admin@bsf.local',
        fullName: 'Admin User',
        lastLoginAt: null,
        roles: ['SUPER_ADMIN'],
        permissions: ['finance:email:resend'],
      },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(dispatchEmailWorker).toHaveBeenCalledTimes(1);
    expect(dispatchEmailWorker).toHaveBeenCalledWith({
      skipCampaignEnsure: true,
      campaignId: 'camp-1',
      deliveryJobId: 'edj-resend-1',
    });
    expect(result).toEqual({
      deliveryJobId: 'edj-resend-1',
      campaignId: 'camp-1',
      statementVersionId: 'ver-1',
      versionNumber: null,
      upgradedToLatestVersion: false,
      resendSequence: 1,
      queueStatus: JobQueueStatus.PENDING,
      deliveryStatus: EmailDeliveryStatus.PENDING,
      dispatch: expect.objectContaining({
        configured: true,
        dispatched: true,
      }),
    });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_EMAIL_RESENT',
        metadata: expect.objectContaining({
          dispatched: true,
          resendSequence: 1,
        }),
      }),
    );
  });

  it('prevents deleting COMPLETED or already-sent email campaigns while allowing pure PENDING removal (HIGH-U3)', async () => {
    const deleteMock = vi.fn().mockResolvedValue({});
    const recordAudit = vi.fn().mockResolvedValue({});
    const actor = {
      id: 'admin-1',
      email: 'admin@bsf.local',
      fullName: 'Admin User',
      lastLoginAt: null,
      roles: ['SUPER_ADMIN'],
      permissions: ['finance:email:send'],
    };
    const clientInfo = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

    const findUnique = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'camp-completed',
        status: EmailCampaignStatus.COMPLETED,
        billingYearMonth: '2026-11',
        deliveries: [
          {
            id: 'd1',
            deliveryStatus: EmailDeliveryStatus.DELIVERED,
            queueStatus: JobQueueStatus.COMPLETED,
            lockExpiresAt: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 'camp-sent-resend',
        status: EmailCampaignStatus.PENDING,
        billingYearMonth: '2026-11',
        deliveries: [
          {
            id: 'd1',
            deliveryStatus: EmailDeliveryStatus.ACCEPTED,
            queueStatus: JobQueueStatus.COMPLETED,
            lockExpiresAt: null,
          },
          {
            id: 'd2',
            deliveryStatus: EmailDeliveryStatus.PENDING,
            queueStatus: JobQueueStatus.PENDING,
            lockExpiresAt: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 'camp-pending',
        status: EmailCampaignStatus.PENDING,
        billingYearMonth: '2026-12',
        deliveries: [
          {
            id: 'd3',
            deliveryStatus: EmailDeliveryStatus.PENDING,
            queueStatus: JobQueueStatus.PENDING,
            lockExpiresAt: null,
          },
        ],
      });

    const service = new FinanceEmailService(
      {
        emailCampaign: { findUnique, delete: deleteMock },
      } as unknown as PrismaService,
      { record: recordAudit } as unknown as AuditLogsService,
      {} as unknown as GithubActionsDispatchService,
    );

    await expect(
      service.deleteQueuedCampaign('camp-completed', actor, clientInfo),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.deleteQueuedCampaign('camp-sent-resend', actor, clientInfo),
    ).rejects.toThrow(ConflictException);
    expect(deleteMock).not.toHaveBeenCalled();

    const deleted = await service.deleteQueuedCampaign(
      'camp-pending',
      actor,
      clientInfo,
    );
    expect(deleted).toEqual({
      deleted: true,
      campaignId: 'camp-pending',
      removedDeliveriesCount: 1,
    });
    expect(deleteMock).toHaveBeenCalledWith({ where: { id: 'camp-pending' } });

    // POST-M13: FAILED campaign with providerMessageId / acceptedAt must stay protected
    findUnique.mockResolvedValueOnce({
      id: 'camp-failed-accepted',
      status: EmailCampaignStatus.FAILED,
      billingYearMonth: '2026-10',
      deliveries: [
        {
          id: 'd-accepted',
          deliveryStatus: EmailDeliveryStatus.FAILED,
          queueStatus: JobQueueStatus.COMPLETED,
          lockExpiresAt: null,
          providerMessageId: 're_msg_123',
          acceptedAt: new Date('2026-10-01T10:00:00.000Z'),
        },
      ],
    });
    await expect(
      service.deleteQueuedCampaign('camp-failed-accepted', actor, clientInfo),
    ).rejects.toThrow(ConflictException);
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('returns full-table KPI counts and paginated rows for guardian email readiness (HIGH-U7)', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        patientName: 'Patient 51',
        patientId: 'BSF-PAT-2026-0051',
        admissionStatus: 'Admitted',
        guardianEmail: 'g51@example.com',
        guardianEmailVerified: true,
        statementEmailExcluded: false,
      },
    ]);
    const count = vi
      .fn()
      .mockResolvedValueOnce(65)
      .mockResolvedValueOnce(40)
      .mockResolvedValueOnce(15)
      .mockResolvedValueOnce(10);

    const service = new FinanceEmailService(
      {
        patientAdmission: { findMany, count },
      } as unknown as PrismaService,
      { record: vi.fn() } as unknown as AuditLogsService,
      {} as unknown as GithubActionsDispatchService,
    );

    const res = await service.getGuardianEmailReadiness({ page: 2, limit: 50 });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 50, take: 50 }),
    );
    expect(res.meta).toEqual({ page: 2, limit: 50, total: 65, totalPages: 2 });
    expect(res.summary).toEqual({
      totalPatients: 65,
      verifiedCount: 40,
      unverifiedWithEmailCount: 15,
      excludedCount: 10,
    });
  });

  it('rejects sending when downloaded PDF SHA-256 mismatches statementVersion.sha256Checksum and accepts when matching (HIGH-F1)', async () => {
    const validBytes = Buffer.from('%PDF-1.4\n%VERIFIED-BYTES\n%%EOF\n');
    const validSha = createHash('sha256').update(validBytes).digest('hex');

    const makeSetup = (downloaded: Buffer) => {
      const updateMock = vi.fn().mockResolvedValue({});
      const sendMock = vi.fn().mockResolvedValue({
        provider: 'resend',
        messageId: 're_sha_ok',
      });
      const fakePrisma = {
        emailDeliveryJob: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            id: 'edj-sha',
            campaignId: 'camp-sha',
            patient: {
              patientName: 'Patient SHA',
              guardianName: 'Guardian SHA',
              guardianEmail: 'guardian@example.com',
              guardianEmailVerified: true,
              statementEmailExcluded: false,
            },
            statement: {
              statementNumber: 'BSF-STMT-202701-010',
              isFinalSettlement: false,
              periodStart: new Date('2026-12-31T18:30:00.000Z'),
              periodEnd: new Date('2027-01-31T18:29:59.999Z'),
              latestReadyVersionId: 'ver-sha',
            },
            statementVersion: {
              artifactStatus: StatementArtifactStatus.READY,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'invoices/preprod/2027/01/Patient_SHA_BSF-1/monthly-statement_v1.pdf',
              originalFilename: 'stmt.pdf',
              sha256Checksum: validSha,
            },
          }),
          count: vi.fn().mockResolvedValue(0),
          update: updateMock,
        },
      } as unknown as WorkerPrismaService;

      const fakeStorage = {
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        buildStatementObjectKey: () => 'unused',
        headStatementObject: vi.fn(),
        uploadStatementPdfFile: vi.fn(),
        downloadStatementPdfBuffer: vi.fn().mockResolvedValue(downloaded),
      } as unknown as StatementArtifactStorage;

      const processor = new EmailDeliveryProcessor(
        fakePrisma,
        new ReconciliationProcessor(fakePrisma),
        fakeStorage,
        { providerName: 'resend', send: sendMock },
      );

      return { processor, sendMock, updateMock };
    };

    const mismatch = makeSetup(Buffer.from('%PDF-1.4\n%CORRUPTED\n%%EOF\n'));
    const mismatchOutcome = await mismatch.processor.processClaimedEmailJob({
      id: 'edj-sha',
      campaignId: 'camp-sha',
      statementId: 'stmt-sha',
      statementVersionId: 'ver-sha',
      patientName: 'Patient SHA',
      recipientNameSnapshot: 'Guardian SHA',
      recipientEmailSnapshot: 'guardian@example.com',
      idempotencyKey: 'DELIVERY:sha',
      attemptCount: 1,
      maxAttempts: 3,
    });
    expect(mismatchOutcome.status).toBe('RETRY');
    expect(mismatch.sendMock).not.toHaveBeenCalled();
    expect(mismatch.updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          queueStatus: JobQueueStatus.RETRY,
          deliveryStatus: EmailDeliveryStatus.PENDING,
          failureReason: expect.stringContaining('SHA-256 mismatch'),
        }),
      }),
    );

    const matched = makeSetup(validBytes);
    const matchedOutcome = await matched.processor.processClaimedEmailJob({
      id: 'edj-sha',
      campaignId: 'camp-sha',
      statementId: 'stmt-sha',
      statementVersionId: 'ver-sha',
      patientName: 'Patient SHA',
      recipientNameSnapshot: 'Guardian SHA',
      recipientEmailSnapshot: 'guardian@example.com',
      idempotencyKey: 'DELIVERY:sha',
      attemptCount: 1,
      maxAttempts: 3,
    });
    expect(matchedOutcome.status).toBe('ACCEPTED');
    expect(matched.sendMock).toHaveBeenCalledTimes(1);
  });

  it('prunes superseded _v1.pdf after last email completes ACCEPTED, without failing send on cleanup error (HIGH-F1)', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\n%V1-EMAIL\n%%EOF\n');
    const pdfSha = createHash('sha256').update(pdfBytes).digest('hex');

    const runScenario = async (opts: {
      activeOthers: number;
      latestStorageKey: string;
      deleteThrows?: boolean;
    }) => {
      const purgedIds: string[] = [];
      const deletedKeys: string[] = [];
      const auditCreates: unknown[] = [];

      const fakePrisma = {
        emailDeliveryJob: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            id: 'edj-v1',
            campaignId: 'camp-v1',
            patient: {
              patientName: 'Patient V1',
              guardianName: 'Guardian V1',
              guardianEmail: 'guardian@example.com',
              guardianEmailVerified: true,
              statementEmailExcluded: false,
            },
            statement: {
              statementNumber: 'BSF-STMT-202701-011',
              isFinalSettlement: false,
              periodStart: new Date('2026-12-31T18:30:00.000Z'),
              periodEnd: new Date('2027-01-31T18:29:59.999Z'),
              latestReadyVersionId: 'ver-2',
            },
            statementVersion: {
              artifactStatus: StatementArtifactStatus.READY,
              storageBucket: 'bsf-preprod-invoices',
              storageKey:
                'invoices/preprod/2027/01/Patient_V1_BSF-2/monthly-statement_v1.pdf',
              originalFilename: 'stmt_v1.pdf',
              sha256Checksum: pdfSha,
            },
          }),
          count: vi.fn(async (args?: { where?: { statementVersionId?: string } }) =>
            args?.where?.statementVersionId === 'ver-1' ? opts.activeOthers : 0,
          ),
          update: vi.fn().mockResolvedValue({}),
        },
        patientStatementVersion: {
          findUnique: vi.fn().mockResolvedValue({
            artifactStatus: StatementArtifactStatus.READY,
            storageKey: opts.latestStorageKey,
          }),
          updateMany: vi.fn(
            async ({ where }: { where: { id: string } }) => {
              purgedIds.push(where.id);
              return { count: 1 };
            },
          ),
        },
        auditLog: {
          create: vi.fn(async (arg: unknown) => {
            auditCreates.push(arg);
            return {};
          }),
        },
      } as unknown as WorkerPrismaService;

      const fakeStorage = {
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        buildStatementObjectKey: () => 'unused',
        headStatementObject: vi.fn(),
        uploadStatementPdfFile: vi.fn(),
        downloadStatementPdfBuffer: vi.fn().mockResolvedValue(pdfBytes),
        deleteAndVerifyStatementObject: vi.fn(async (_bucket, key) => {
          if (opts.deleteThrows) {
            throw new Error('temporary S3 error');
          }
          deletedKeys.push(key);
        }),
      } as unknown as StatementArtifactStorage;

      const processor = new EmailDeliveryProcessor(
        fakePrisma,
        new ReconciliationProcessor(fakePrisma),
        fakeStorage,
        {
          providerName: 'resend',
          send: vi.fn().mockResolvedValue({ provider: 'resend', messageId: 'm1' }),
        },
      );

      const outcome = await processor.processClaimedEmailJob({
        id: 'edj-v1',
        campaignId: 'camp-v1',
        statementId: 'stmt-v1',
        statementVersionId: 'ver-1',
        patientName: 'Patient V1',
        recipientNameSnapshot: 'Guardian V1',
        recipientEmailSnapshot: 'guardian@example.com',
        idempotencyKey: 'DELIVERY:v1',
        attemptCount: 1,
        maxAttempts: 3,
      });

      return { outcome, purgedIds, deletedKeys, auditCreates };
    };

    const drained = await runScenario({
      activeOthers: 0,
      latestStorageKey:
        'invoices/preprod/2027/01/Patient_V1_BSF-2/monthly-statement_v2.pdf',
    });
    expect(drained.outcome.status).toBe('ACCEPTED');
    expect(drained.purgedIds).toEqual(['ver-1']);
    expect(drained.deletedKeys).toEqual([
      'invoices/preprod/2027/01/Patient_V1_BSF-2/monthly-statement_v1.pdf',
    ]);

    const stillActive = await runScenario({
      activeOthers: 1,
      latestStorageKey:
        'invoices/preprod/2027/01/Patient_V1_BSF-2/monthly-statement_v2.pdf',
    });
    expect(stillActive.outcome.status).toBe('ACCEPTED');
    expect(stillActive.purgedIds).toEqual([]);
    expect(stillActive.deletedKeys).toEqual([]);

    const legacySameKey = await runScenario({
      activeOthers: 0,
      latestStorageKey:
        'invoices/preprod/2027/01/Patient_V1_BSF-2/monthly-statement_v1.pdf',
    });
    expect(legacySameKey.outcome.status).toBe('ACCEPTED');
    expect(legacySameKey.purgedIds).toEqual(['ver-1']);
    expect(legacySameKey.deletedKeys).toEqual([]);

    const deleteFails = await runScenario({
      activeOthers: 0,
      latestStorageKey:
        'invoices/preprod/2027/01/Patient_V1_BSF-2/monthly-statement_v2.pdf',
      deleteThrows: true,
    });
    expect(deleteFails.outcome.status).toBe('ACCEPTED');
    expect(deleteFails.purgedIds).toEqual(['ver-1']);
    expect(deleteFails.auditCreates).toHaveLength(1);
  });

  it('retargets manual resend from purged/superseded v1 to latest READY v2, fails closed without READY, and skips superseded jobs on retryFailedCampaignDeliveries (POST-H3)', async () => {
    const actor = {
      id: 'admin-1',
      email: 'admin@bsf.local',
      fullName: 'Admin User',
      lastLoginAt: null,
      roles: ['SUPER_ADMIN'],
      permissions: ['finance:email:resend', 'finance:email:send'],
    };
    const clientInfo = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
    const dispatchEmailWorker = vi.fn().mockResolvedValue({
      configured: true,
      dispatched: true,
      workflowFile: 'financial-email-worker.yml',
      targetEnvironment: 'production',
      message: 'Dispatched.',
    });

    // 1. authorizeManualResend on PURGED v1 upgrades to READY v2
    let createdPayload: Record<string, unknown> | null = null;
    const txUpgrade = {
      emailDeliveryJob: {
        create: vi.fn(async (args: { data: Record<string, unknown> }) => {
          createdPayload = args.data;
          return {
            id: 'edj-v2-resend',
            campaignId: 'camp-1',
            statementVersionId: args.data.statementVersionId,
            resendSequence: args.data.resendSequence,
            queueStatus: JobQueueStatus.PENDING,
            deliveryStatus: EmailDeliveryStatus.PENDING,
          };
        }),
        findMany: vi.fn().mockResolvedValue([{ deliveryStatus: EmailDeliveryStatus.PENDING }]),
      },
      emailCampaign: { update: vi.fn().mockResolvedValue({}) },
    };
    const prismaUpgrade = {
      emailDeliveryJob: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'edj-v1-old',
          campaignId: 'camp-1',
          statementId: 'stmt-1',
          statementVersionId: 'ver-1',
          patientName: 'Synthetic Patient',
          deliveryStatus: EmailDeliveryStatus.FAILED,
          patient: {
            patientName: 'Synthetic Patient',
            patientId: 'BSF-PAT-2026-0001',
            guardianName: 'Guardian One',
            guardianEmail: 'guardian@example.com',
            guardianEmailVerified: true,
            guardianEmailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
            statementEmailExcluded: false,
          },
          statement: {
            id: 'stmt-1',
            statementNumber: 'BSF-STMT-202612-001',
            latestReadyVersionId: 'ver-2',
          },
          statementVersion: {
            id: 'ver-1',
            versionNumber: 1,
            artifactStatus: StatementArtifactStatus.PURGED,
          },
        }),
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(null) // no in-flight delivery for v2
          .mockResolvedValueOnce({ resendSequence: 0 }), // max seq on v2
      },
      patientStatementVersion: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ver-2',
          versionNumber: 2,
          artifactStatus: StatementArtifactStatus.READY,
        }),
      },
      $transaction: vi.fn(async (fn: (client: typeof txUpgrade) => unknown) =>
        fn(txUpgrade),
      ),
    } as unknown as PrismaService;

    const svcUpgrade = new FinanceEmailService(
      prismaUpgrade,
      { record: vi.fn().mockResolvedValue({}) } as unknown as AuditLogsService,
      { dispatchEmailWorker } as unknown as GithubActionsDispatchService,
    );
    const upgraded = await svcUpgrade.authorizeManualResend(
      'edj-v1-old',
      { reason: 'Guardian requested updated invoice copy.' },
      actor,
      clientInfo,
    );
    expect(upgraded.statementVersionId).toBe('ver-2');
    expect(upgraded.versionNumber).toBe(2);
    expect(upgraded.upgradedToLatestVersion).toBe(true);
    expect(createdPayload?.statementVersionId).toBe('ver-2');
    expect(String(createdPayload?.resendReason)).toContain(
      '[Upgraded to ready v2 from v1]',
    );
    expect(dispatchEmailWorker).toHaveBeenCalledWith({
      skipCampaignEnsure: true,
      campaignId: 'camp-1',
      deliveryJobId: 'edj-v2-resend',
    });

    // 2. Fails closed with 409 when no READY version exists
    const prismaNoReady = {
      emailDeliveryJob: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'edj-v1-gone',
          campaignId: 'camp-1',
          statementId: 'stmt-1',
          statementVersionId: 'ver-1',
          patientName: 'Synthetic Patient',
          deliveryStatus: EmailDeliveryStatus.FAILED,
          patient: {
            patientName: 'Synthetic Patient',
            patientId: 'BSF-PAT-2026-0001',
            guardianName: 'Guardian One',
            guardianEmail: 'guardian@example.com',
            guardianEmailVerified: true,
            guardianEmailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
            statementEmailExcluded: false,
          },
          statement: {
            id: 'stmt-1',
            statementNumber: 'BSF-STMT-202612-001',
            latestReadyVersionId: null,
          },
          statementVersion: {
            id: 'ver-1',
            versionNumber: 1,
            artifactStatus: StatementArtifactStatus.PURGED,
          },
        }),
      },
      patientStatementVersion: { findUnique: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const svcNoReady = new FinanceEmailService(
      prismaNoReady,
      { record: vi.fn() } as unknown as AuditLogsService,
      { dispatchEmailWorker } as unknown as GithubActionsDispatchService,
    );
    await expect(
      svcNoReady.authorizeManualResend(
        'edj-v1-gone',
        { reason: 'Retry purged statement' },
        actor,
        clientInfo,
      ),
    ).rejects.toThrow(ConflictException);

    // 3. retryFailedCampaignDeliveries skips superseded/purged jobs
    dispatchEmailWorker.mockClear();
    const updateManyMock = vi.fn().mockResolvedValue({ count: 1 });
    const campaignUpdateMock = vi.fn().mockResolvedValue({});
    const txRetry = {
      emailDeliveryJob: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'job-ready-current',
            statementVersionId: 'ver-10',
            statement: { latestReadyVersionId: 'ver-10' },
            statementVersion: { artifactStatus: StatementArtifactStatus.READY },
          },
          {
            id: 'job-purged-superseded',
            statementVersionId: 'ver-1',
            statement: { latestReadyVersionId: 'ver-2' },
            statementVersion: { artifactStatus: StatementArtifactStatus.PURGED },
          },
        ]),
        updateMany: updateManyMock,
      },
      emailCampaign: { update: campaignUpdateMock },
    };
    const svcRetry = new FinanceEmailService(
      {
        emailCampaign: { findUnique: vi.fn().mockResolvedValue({ id: 'camp-1' }) },
        $transaction: vi.fn(async (fn: (client: typeof txRetry) => unknown) =>
          fn(txRetry),
        ),
      } as unknown as PrismaService,
      { record: vi.fn().mockResolvedValue({}) } as unknown as AuditLogsService,
      { dispatchEmailWorker } as unknown as GithubActionsDispatchService,
    );
    const retryRes = await svcRetry.retryFailedCampaignDeliveries(
      'camp-1',
      actor,
      clientInfo,
    );
    expect(retryRes.retriedCount).toBe(1);
    expect(retryRes.skippedSupersededCount).toBe(1);
    expect(updateManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['job-ready-current'] } }),
      }),
    );
    expect(dispatchEmailWorker).toHaveBeenCalledWith({
      skipCampaignEnsure: true,
      campaignId: 'camp-1',
    });
  });

  it('tags statement emails with category=statement in EmailDeliveryProcessor (POST-H6)', async () => {
    const sendMock = vi.fn().mockResolvedValue({
      provider: 'resend',
      messageId: 're_tagged_1',
    });
    const fakePrisma = {
      emailDeliveryJob: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'edj-tag',
          campaignId: 'camp-tag',
          patient: {
            patientName: 'Tag Patient',
            guardianName: 'Tag Guardian',
            guardianEmail: 'guardian@example.com',
            guardianEmailVerified: true,
            statementEmailExcluded: false,
          },
          statement: {
            statementNumber: 'BSF-STMT-202701-099',
            isFinalSettlement: false,
            periodStart: new Date('2026-12-31T18:30:00.000Z'),
            periodEnd: new Date('2027-01-31T18:29:59.999Z'),
            latestReadyVersionId: 'ver-tag',
          },
          statementVersion: {
            artifactStatus: StatementArtifactStatus.READY,
            storageBucket: 'bsf-preprod-invoices',
            storageKey: 'invoices/preprod/2027/01/t/v1.pdf',
            originalFilename: 'stmt.pdf',
            sha256Checksum: null,
          },
        }),
        count: vi.fn().mockResolvedValue(0),
        update: vi.fn().mockResolvedValue({}),
      },
    } as unknown as WorkerPrismaService;
    const processor = new EmailDeliveryProcessor(
      fakePrisma,
      new ReconciliationProcessor(fakePrisma),
      {
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        buildStatementObjectKey: () => 'unused',
        headStatementObject: vi.fn(),
        uploadStatementPdfFile: vi.fn(),
        downloadStatementPdfBuffer: vi
          .fn()
          .mockResolvedValue(Buffer.from('%PDF-1.4\n%%EOF\n')),
      } as unknown as StatementArtifactStorage,
      { providerName: 'resend', send: sendMock },
    );

    await processor.processClaimedEmailJob({
      id: 'edj-tag',
      campaignId: 'camp-tag',
      statementId: 'stmt-tag',
      statementVersionId: 'ver-tag',
      patientName: 'Tag Patient',
      recipientNameSnapshot: 'Tag Guardian',
      recipientEmailSnapshot: 'guardian@example.com',
      idempotencyKey: 'DELIVERY:tag',
      attemptCount: 1,
      maxAttempts: 3,
    });
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tags: [{ name: 'category', value: 'statement' }],
      }),
    );
  });

  it('honors skipCampaignEnsure in runEmailWorkerStep (POST-H4)', async () => {
    const recoverExpiredLocks = vi.fn().mockResolvedValue({ recovered: 0 });
    const reconcileAllActiveBatches = vi.fn().mockResolvedValue({ batches: 0 });
    const ensureCampaignsForReadyMonthlyBatches = vi
      .fn()
      .mockResolvedValue([{ campaignId: 'camp-auto' }]);
    const runEmailLoop = vi.fn().mockResolvedValue({
      workerId: 'w-1',
      processedCount: 1,
      acceptedCount: 1,
      cancelledCount: 0,
      deferredQuotaCount: 0,
      retriedCount: 0,
      failedCount: 0,
      touchedCampaignIds: ['camp-manual'],
    });

    const skipped = await runEmailWorkerStep({
      reconciliation: { recoverExpiredLocks, reconcileAllActiveBatches },
      campaignProcessor: { ensureCampaignsForReadyMonthlyBatches },
      emailProcessor: { runEmailLoop },
      skipCampaignEnsure: true,
      workerId: 'w-1',
      maxJobs: 50,
      lockTtlMinutes: 5,
    });
    expect(ensureCampaignsForReadyMonthlyBatches).not.toHaveBeenCalled();
    expect(skipped.ensuredCampaigns).toEqual([]);
    expect(runEmailLoop).toHaveBeenCalledTimes(1);

    const ensured = await runEmailWorkerStep({
      reconciliation: { recoverExpiredLocks, reconcileAllActiveBatches },
      campaignProcessor: { ensureCampaignsForReadyMonthlyBatches },
      emailProcessor: { runEmailLoop },
      skipCampaignEnsure: false,
      billingYearMonth: '2026-12',
      workerId: 'w-2',
      maxJobs: 50,
      lockTtlMinutes: 5,
    });
    expect(ensureCampaignsForReadyMonthlyBatches).toHaveBeenCalledWith({
      billingYearMonth: '2026-12',
    });
    expect(ensured.ensuredCampaigns).toEqual([{ campaignId: 'camp-auto' }]);

    runEmailLoop.mockClear();
    await runEmailWorkerStep({
      reconciliation: { recoverExpiredLocks, reconcileAllActiveBatches },
      campaignProcessor: { ensureCampaignsForReadyMonthlyBatches },
      emailProcessor: { runEmailLoop },
      skipCampaignEnsure: true,
      campaignId: '11111111-1111-4111-8111-111111111111',
      deliveryJobId: '22222222-2222-4222-8222-222222222222',
      workerId: 'w-3',
      maxJobs: 10,
      lockTtlMinutes: 5,
    });
    expect(runEmailLoop).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: '11111111-1111-4111-8111-111111111111',
        deliveryJobId: '22222222-2222-4222-8222-222222222222',
      }),
    );
  });

  it('summarizes queued leftovers and dispatches global drain without campaign ensure on drainQueuedDeliveries', async () => {
    const now = Date.now();
    const older = new Date(now - 3600_000);
    const future = new Date(now + 3600_000);
    const dispatchEmailWorker = vi.fn().mockResolvedValue({
      configured: true,
      dispatched: true,
      workflowFile: 'financial-email-worker.yml',
      targetEnvironment: 'preprod',
      message: 'Dispatched.',
    });
    const recordAudit = vi.fn().mockResolvedValue({});
    const findMany = vi.fn().mockResolvedValue([
      { campaignId: 'camp-a', nextRunAt: older, createdAt: older },
      { campaignId: 'camp-b', nextRunAt: future, createdAt: new Date(now - 60_000) },
      { campaignId: 'camp-a', nextRunAt: older, createdAt: new Date(now - 30_000) },
    ]);
    const service = new FinanceEmailService(
      { emailDeliveryJob: { findMany } } as unknown as PrismaService,
      { record: recordAudit } as unknown as AuditLogsService,
      { dispatchEmailWorker } as unknown as GithubActionsDispatchService,
    );

    const summary = await service.getQueuedDeliverySummary();
    expect(summary).toEqual({
      pendingOrRetryCount: 3,
      dueNowCount: 2,
      distinctCampaignCount: 2,
      oldestQueuedAt: older.toISOString(),
      campaignIds: ['camp-a', 'camp-b'],
    });

    const drained = await service.drainQueuedDeliveries(
      {
        id: 'admin-1',
        email: 'admin@bsf.local',
        fullName: 'Admin',
        lastLoginAt: null,
        roles: ['SUPER_ADMIN'],
        permissions: ['finance:email:send'],
      },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(drained.dueNowCount).toBe(2);
    expect(dispatchEmailWorker).toHaveBeenCalledWith({
      skipCampaignEnsure: true,
    });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'FINANCE_EMAIL_QUEUED_DRAIN_DISPATCHED' }),
    );
  });
});
