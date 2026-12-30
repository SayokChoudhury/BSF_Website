import { Test } from '@nestjs/testing';

const { resendSendMock, resendCtorArgs } = vi.hoisted(() => ({
  resendSendMock: vi.fn(),
  resendCtorArgs: [] as string[],
}));

vi.mock('resend', () => ({
  Resend: class MockResend {
    emails = {
      send: resendSendMock,
    };

    constructor(apiKey: string) {
      resendCtorArgs.push(apiKey);
    }
  },
}));

function seedResendEnv(overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string> = {
    NODE_ENV: 'test',
    PORT: '4000',
    APP_URL: 'https://bsf-api-preprod.up.railway.app',
    DATABASE_URL: 'postgresql://bsf:bsf_dev_pass@localhost:5432/bsf_test_db',
    FRONTEND_ORIGIN: 'https://bsf-preprod.vercel.app',
    SESSION_SECRET: 'test_session_secret_minimum_32_characters_long',
    PREVIEW_SECRET: 'test_preview_secret_minimum_32_characters_long',
    REVALIDATE_WEBHOOK_URL: 'https://bsf-preprod.vercel.app/api/revalidate',
    REVALIDATE_SECRET: 'test_revalidate_secret_min_32_characters_long',
    STORAGE_ENDPOINT: 'https://example.supabase.co/storage/v1/s3',
    STORAGE_REGION: 'ap-south-1',
    STORAGE_BUCKET: 'bsf-preprod-media',
    STORAGE_ACCESS_KEY: 'test_access_key',
    STORAGE_SECRET_KEY: 'test_secret_key',
    STORAGE_PUBLIC_BASE_URL:
      'https://example.supabase.co/storage/v1/object/public/bsf-preprod-media',
    MAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 're_test_railway_key_12345',
    MAIL_FROM: 'Bolpur Shanti Foundation <onboarding@resend.dev>',
    ADMIN_NOTIFICATION_EMAIL: 'owner@gmail.com',
    INITIAL_SUPER_ADMIN_EMAIL: 'superadmin@bsf.local',
    INITIAL_SUPER_ADMIN_PASSWORD: 'DevAdmin@12345',
  };

  for (const [key, value] of Object.entries(base)) {
    process.env[key] = value;
  }
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  delete process.env.MAIL_REPLY_TO;

  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

describe('Resend HTTPS Email Provider & NestJS DI Integration', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    resendSendMock.mockReset();
    resendCtorArgs.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value !== undefined) {
        process.env[key] = value;
      }
    }
  });

  it('initializes ResendMailProvider via MailerModule DI without SMTP credentials', async () => {
    seedResendEnv();
    const { default: nodemailer } = await import('nodemailer');
    const smtpSpy = vi.spyOn(nodemailer, 'createTransport');

    const { MailerModule } = await import(
      '../../src/infrastructure/mailer/mailer.module.js'
    );
    const { MailerService } = await import(
      '../../src/infrastructure/mailer/mailer.service.js'
    );
    const { MAIL_TRANSPORT_PROVIDER } = await import(
      '../../src/infrastructure/mailer/mail-transport.interface.js'
    );

    const moduleRef = await Test.createTestingModule({
      imports: [MailerModule],
    }).compile();

    const mailer = moduleRef.get(MailerService);
    const transport = moduleRef.get<{ providerName: string }>(
      MAIL_TRANSPORT_PROVIDER,
    );

    expect(mailer).toBeDefined();
    expect(transport.providerName).toBe('resend');
    expect(resendCtorArgs).toEqual(['re_test_railway_key_12345']);
    expect(smtpSpy).not.toHaveBeenCalled();

    await moduleRef.close();
  }, 15000);

  it('throws clear error if ResendMailProvider is constructed without RESEND_API_KEY', async () => {
    seedResendEnv({ MAIL_PROVIDER: 'smtp', SMTP_HOST: 'localhost', SMTP_PORT: '1025' });
    process.env.RESEND_API_KEY = '';

    const { MailConfigService } = await import(
      '../../src/infrastructure/mailer/mail-config.service.js'
    );
    const { ResendMailProvider } = await import(
      '../../src/infrastructure/mailer/resend-mail.provider.js'
    );

    const config = new MailConfigService();
    expect(() => new ResendMailProvider(config)).toThrow(/RESEND_API_KEY/);
  });

  it('selects SmtpMailProvider via MailerModule DI when MAIL_PROVIDER=smtp', async () => {
    seedResendEnv({
      MAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'localhost',
      SMTP_PORT: '1025',
      RESEND_API_KEY: undefined,
    });
    const { default: nodemailer } = await import('nodemailer');
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-id-1' });
    const smtpSpy = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail,
    } as never);

    const { MailerModule } = await import(
      '../../src/infrastructure/mailer/mailer.module.js'
    );
    const { MailerService } = await import(
      '../../src/infrastructure/mailer/mailer.service.js'
    );
    const { MAIL_TRANSPORT_PROVIDER } = await import(
      '../../src/infrastructure/mailer/mail-transport.interface.js'
    );

    const moduleRef = await Test.createTestingModule({
      imports: [MailerModule],
    }).compile();

    const transport = moduleRef.get<{ providerName: string }>(
      MAIL_TRANSPORT_PROVIDER,
    );
    const mailer = moduleRef.get(MailerService);
    await mailer.sendNewEnquiryAlert('BSF-2026-000010', 'COUNSELLING');

    expect(transport.providerName).toBe('smtp');
    expect(smtpSpy).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(resendSendMock).not.toHaveBeenCalled();

    await moduleRef.close();
  }, 15000);

  it('sends password reset and enquiry alert emails via Resend SDK preserving templates, Reply-To, and returned email ID', async () => {
    seedResendEnv({ MAIL_REPLY_TO: 'reply@bsf.local' });
    resendSendMock.mockResolvedValue({ data: { id: 're_email_abc123' }, error: null });

    const { MailerService } = await import(
      '../../src/infrastructure/mailer/mailer.service.js'
    );
    const mailer = new MailerService();

    await mailer.sendPasswordResetEmail(
      'owner@gmail.com',
      'https://bsf-api-preprod.up.railway.app/admin/reset-password?token=tok_123&mode=1',
    );

    expect(resendSendMock).toHaveBeenCalledWith({
      from: 'Bolpur Shanti Foundation <onboarding@resend.dev>',
      to: ['owner@gmail.com'],
      replyTo: 'reply@bsf.local',
      subject: 'Password Reset Request — Bolpur Shanti Foundation Admin',
      text: expect.stringContaining('token=tok_123&mode=1'),
      html: expect.stringContaining('token=tok_123&amp;mode=1'),
      tags: [{ name: 'category', value: 'auth' }],
    });

    const ok = await mailer.sendNewEnquiryAlert(
      'BSF-2026-000077',
      'ADMISSION',
      'visitor@example.com',
    );
    expect(ok).toBe(true);
    expect(resendSendMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        from: 'Bolpur Shanti Foundation <onboarding@resend.dev>',
        to: ['owner@gmail.com'],
        replyTo: 'visitor@example.com',
        subject: 'New ADMISSION Enquiry Received (BSF-2026-000077)',
        html: expect.stringContaining('/admin/enquiries'),
        tags: [{ name: 'category', value: 'enquiry' }],
      }),
    );
  });

  it('handles Resend API error responses explicitly without reporting false success or falling back to SMTP', async () => {
    seedResendEnv();
    resendSendMock.mockResolvedValue({
      data: null,
      error: {
        name: 'validation_error',
        statusCode: 403,
        message: 'You can only send testing emails to your own email address.',
      },
    });

    const { MailerService } = await import(
      '../../src/infrastructure/mailer/mailer.service.js'
    );
    const mailer = new MailerService();

    await expect(
      mailer.sendPasswordResetEmail(
        'other-user@gmail.com',
        'https://bsf-api-preprod.up.railway.app/admin/reset-password?token=tok_999',
      ),
    ).rejects.toThrow(/You can only send testing emails/);

    const alertOk = await mailer.sendNewEnquiryAlert('BSF-2026-000088', 'GENERAL');
    expect(alertOk).toBe(false);
  });

  it('integrates EnquiriesService and AuthService with Resend MailerModule without leaking PII or failing DB save on email error', async () => {
    seedResendEnv();
    const { MailerModule } = await import(
      '../../src/infrastructure/mailer/mailer.module.js'
    );
    const { PrismaService } = await import(
      '../../src/infrastructure/prisma/prisma.service.js'
    );
    const { AuditLogsService } = await import(
      '../../src/modules/audit-logs/audit-logs.service.js'
    );
    const { EnquiriesService } = await import(
      '../../src/modules/enquiries/enquiries.service.js'
    );
    const { AuthService } = await import(
      '../../src/modules/auth/auth.service.js'
    );

    const createdAt = new Date('2026-12-09T10:00:00.000Z');
    const prismaMock = {
      $transaction: vi.fn(async (arg: unknown) => {
        if (typeof arg === 'function') {
          return arg({
            enquiry: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockResolvedValue({
                referenceCode: 'BSF-2026-000001',
                createdAt,
              }),
            },
          });
        }
        return [];
      }),
      adminUser: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'user-uuid-1',
          email: 'owner@gmail.com',
          deletedAt: null,
          isActive: true,
        }),
      },
      passwordResetToken: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockResolvedValue({ id: 'prt-1' }),
      },
    };
    const auditLogsMock = { record: vi.fn().mockResolvedValue(undefined) };

    const moduleRef = await Test.createTestingModule({
      imports: [MailerModule],
      providers: [
        EnquiriesService,
        AuthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditLogsService, useValue: auditLogsMock },
      ],
    }).compile();

    const enquiriesService = moduleRef.get(EnquiriesService);
    const authService = moduleRef.get(AuthService);

    // 1. Even if Resend rejects delivery, enquiry submission succeeds and returns saved reference code without PII in email
    resendSendMock.mockResolvedValueOnce({
      data: null,
      error: { name: 'application_error', statusCode: 500, message: 'Resend temporary outage' },
    });

    const receipt = await enquiriesService.submitPublicEnquiry({
      enquirerName: 'Confidential Patient Guardian',
      relationship: 'Parent',
      phone: '+919876543210',
      email: undefined,
      preferredContactMethod: 'PHONE',
      category: 'ADMISSION',
      message: 'Confidential medical context should never appear in email.',
      consentGiven: true,
      website: '',
    });
    expect(receipt.referenceCode).toBe('BSF-2026-000001');
    const enqPayload = resendSendMock.mock.calls[0][0] as { text: string; html: string };
    expect(enqPayload.text).not.toContain('+919876543210');
    expect(enqPayload.text).not.toContain('Confidential medical context');

    // 2. Password reset uses Resend SDK and preserves generic 200 response
    resendSendMock.mockResolvedValueOnce({
      data: { id: 're_reset_001' },
      error: null,
    });
    const forgotRes = await authService.forgotPassword(
      { email: 'owner@gmail.com' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(forgotRes.message).toContain('If an active administrator account matches');
    const resetPayload = resendSendMock.mock.calls[1][0] as {
      to: string[];
      subject: string;
      text: string;
    };
    expect(resetPayload.to).toEqual(['owner@gmail.com']);
    expect(resetPayload.subject).toBe(
      'Password Reset Request — Bolpur Shanti Foundation Admin',
    );
    expect(resetPayload.text).toMatch(
      /https:\/\/bsf-api-preprod\.up\.railway\.app\/admin\/reset-password\?token=[a-f0-9]{64}/,
    );

    await moduleRef.close();
  }, 15000);
});
