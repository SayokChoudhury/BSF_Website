import nodemailer from 'nodemailer';
import { MailerService } from '../../src/infrastructure/mailer/mailer.service.js';
import { RevalidationService } from '../../src/infrastructure/revalidation/revalidation.service.js';

function seedRequiredTestEnv() {
  process.env.NODE_ENV = 'test';
  process.env.PORT = '4000';
  process.env.APP_URL = 'http://localhost:4000';
  process.env.DATABASE_URL = 'postgresql://bsf:bsf_dev_pass@localhost:5432/bsf_db';
  process.env.FRONTEND_ORIGIN = 'http://localhost:3000';
  process.env.SESSION_SECRET = 'test_session_secret_minimum_32_characters_long';
  process.env.PREVIEW_SECRET = 'test_preview_secret_minimum_32_characters_long';
  process.env.REVALIDATE_WEBHOOK_URL = 'http://localhost:3000/api/revalidate';
  process.env.REVALIDATE_SECRET = 'test_revalidate_secret_min_32_characters_long';
  process.env.STORAGE_ENDPOINT = 'http://localhost:9000';
  process.env.STORAGE_REGION = 'us-east-1';
  process.env.STORAGE_BUCKET = 'bsf-media';
  process.env.STORAGE_ACCESS_KEY = 'bsf_s3_admin';
  process.env.STORAGE_SECRET_KEY = 'bsf_s3_dev_pass';
  process.env.STORAGE_PUBLIC_BASE_URL = 'http://localhost:9000/bsf-media';
  process.env.SMTP_HOST = 'localhost';
  process.env.SMTP_PORT = '1025';
  process.env.SMTP_USER = '';
  process.env.SMTP_PASS = '';
  process.env.MAIL_FROM = 'no-reply@bsf.local';
  process.env.ADMIN_NOTIFICATION_EMAIL = 'notifications@bsf.local';
  process.env.INITIAL_SUPER_ADMIN_EMAIL = 'superadmin@bsf.local';
  process.env.INITIAL_SUPER_ADMIN_PASSWORD = 'DevAdmin@12345';
}

describe('MailerService', () => {
  beforeEach(() => {
    seedRequiredTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends password reset email with escaped link', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'msg-1' });
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail,
    } as never);

    const mailer = new MailerService();
    await mailer.sendPasswordResetEmail(
      'admin@bsf.local',
      'http://localhost:4000/admin/reset-password?token=abc&x=1',
    );

    expect(sendMail).toHaveBeenCalledTimes(1);
    const payload = sendMail.mock.calls[0][0] as Record<string, string>;
    expect(payload.to).toBe('admin@bsf.local');
    expect(payload.from).toBe('no-reply@bsf.local');
    expect(payload.subject).toContain('Password Reset Request');
    expect(payload.html).toContain('token=abc&amp;x=1');
  });

  it('sends enquiry alert with only referenceCode and category (no PII)', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'msg-2' });
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail,
    } as never);

    const mailer = new MailerService();
    const ok = await mailer.sendNewEnquiryAlert('BSF-2026-000042', 'ADMISSION');

    expect(ok).toBe(true);
    const payload = sendMail.mock.calls[0][0] as Record<string, string>;
    expect(payload.to).toBe('notifications@bsf.local');
    expect(payload.subject).toBe('New ADMISSION Enquiry Received (BSF-2026-000042)');
    expect(payload.text).toContain('BSF-2026-000042');
    expect(payload.text).toContain('/admin/enquiries');
  });

  it('catches SMTP error on enquiry alert gracefully', async () => {
    const sendMail = vi.fn().mockRejectedValue(new Error('SMTP down'));
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail,
    } as never);

    const mailer = new MailerService();
    const ok = await mailer.sendNewEnquiryAlert('BSF-2026-000043', 'GENERAL');
    expect(ok).toBe(false);
  });

  it('configures Gmail SSL/TLS and strips spaces from copied Google App Passwords', async () => {
    vi.resetModules();
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_USER = 'bsf.official@gmail.com';
    process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
    process.env.MAIL_FROM = 'Bolpur Shanti Foundation <bsf.official@gmail.com>';

    const { default: freshNodemailer } = await import('nodemailer');
    const { MailerService: FreshMailerService } = await import(
      '../../src/infrastructure/mailer/mailer.service.js'
    );

    const createSpy = vi.spyOn(freshNodemailer, 'createTransport').mockReturnValue({
      sendMail: vi.fn(),
    } as never);

    new FreshMailerService();

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        connectionTimeout: 10_000,
        socketTimeout: 15_000,
        auth: {
          user: 'bsf.official@gmail.com',
          pass: 'abcdefghijklmnop',
        },
      }),
    );
  });
});

describe('RevalidationService', () => {
  beforeEach(() => {
    seedRequiredTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts deduplicated tags with x-revalidate-secret header', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ revalidated: true }), { status: 200 }));

    const service = new RevalidationService();
    const ok = await service.revalidateTags(['services', ' services ', 'home', '']);

    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost:3000/api/revalidate',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-revalidate-secret': 'test_revalidate_secret_min_32_characters_long',
        },
        body: JSON.stringify({ tags: ['services', 'home'] }),
      }),
    );
  });

  it('returns false gracefully when frontend is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));

    const service = new RevalidationService();
    await expect(service.revalidateTags(['announcements'])).resolves.toBe(false);
  });

  it('returns false gracefully when frontend responds with HTTP 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Server error', { status: 500 }),
    );

    const service = new RevalidationService();
    await expect(service.revalidateTags(['blog'])).resolves.toBe(false);
  });
});
