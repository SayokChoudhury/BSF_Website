import { createHmac } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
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
import { verifyResendWebhookSignature } from '../../src/modules/finance/resend-webhook.util.js';
import {
  computeNextUtcMidnightPlusDelay,
  EmailDeliveryProcessor,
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
});
