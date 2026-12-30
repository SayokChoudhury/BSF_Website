const VALID_BASE_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '4000',
  APP_URL: 'http://localhost:4000',
  DATABASE_URL: 'postgresql://bsf:bsf_dev_pass@localhost:5432/bsf_test_db?schema=public',
  FRONTEND_ORIGIN: 'http://localhost:3000',
  SESSION_SECRET: 'a'.repeat(32),
  PREVIEW_SECRET: 'b'.repeat(32),
  REVALIDATE_WEBHOOK_URL: 'http://localhost:3000/api/revalidate',
  REVALIDATE_SECRET: 'c'.repeat(32),
  STORAGE_ENDPOINT: 'http://localhost:9000',
  STORAGE_REGION: 'us-east-1',
  STORAGE_BUCKET: 'bsf-media',
  STORAGE_ACCESS_KEY: 'bsf_s3_admin',
  STORAGE_SECRET_KEY: 'bsf_s3_dev_pass',
  STORAGE_PUBLIC_BASE_URL: 'http://localhost:9000/bsf-media',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_USER: '',
  SMTP_PASS: '',
  MAIL_FROM: 'no-reply@bsf.local',
  ADMIN_NOTIFICATION_EMAIL: 'notifications@bsf.local',
  INITIAL_SUPER_ADMIN_EMAIL: 'superadmin@bsf.local',
  INITIAL_SUPER_ADMIN_PASSWORD: 'StrongDevPassword123!',
};

describe('Backend Env Configuration Validation (env.schema.ts)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    for (const [key, value] of Object.entries(VALID_BASE_ENV)) {
      process.env[key] = value;
    }
  });

  afterEach(() => {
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

  it('fails fast naming DATABASE_URL when DATABASE_URL is missing or invalid', async () => {
    process.env.DATABASE_URL = '';
    const { loadAndValidateEnv } = await import('../../src/config/env.schema.js');

    expect(() => loadAndValidateEnv()).toThrow(/DATABASE_URL/);
  });

  it('fails fast naming SESSION_SECRET when SESSION_SECRET is shorter than 32 chars', async () => {
    process.env.SESSION_SECRET = 'too-short-secret';
    const { loadAndValidateEnv } = await import('../../src/config/env.schema.js');

    expect(() => loadAndValidateEnv()).toThrow(/SESSION_SECRET/);
  });

  it('loads, validates, and caches valid configuration cleanly', async () => {
    const { loadAndValidateEnv, getBackendEnv } = await import(
      '../../src/config/env.schema.js'
    );

    const parsed = loadAndValidateEnv();
    expect(parsed.PORT).toBe(4000);
    expect(parsed.DATABASE_URL).toBe(VALID_BASE_ENV.DATABASE_URL);
    expect(parsed.TRUST_PROXY_HOPS).toBe(1);
    expect(parsed.PG_POOL_MAX).toBe(5);
    expect(parsed.SHARP_MEMORY_CACHE_MB).toBe(20);
    expect(parsed.SHARP_CONCURRENCY).toBe(1);
    expect(getBackendEnv()).toBe(parsed);
  });

  it('accepts display-name MAIL_FROM format for Gmail/SMTP senders', async () => {
    process.env.MAIL_FROM = 'Bolpur Shanti Foundation <bsf@gmail.com>';
    const { loadAndValidateEnv } = await import('../../src/config/env.schema.js');

    const parsed = loadAndValidateEnv();
    expect(parsed.MAIL_FROM).toBe('Bolpur Shanti Foundation <bsf@gmail.com>');
  });

  it('validates MAIL_PROVIDER=resend without requiring any SMTP variables', async () => {
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://admin.bolpurshantifoundation.in';
    process.env.FRONTEND_ORIGIN = 'https://bolpurshantifoundation.in';
    process.env.STORAGE_ENDPOINT =
      'https://example.storage.supabase.co/storage/v1/s3';
    process.env.STORAGE_PUBLIC_BASE_URL =
      'https://example.supabase.co/storage/v1/object/public/bsf-media';
    process.env.REVALIDATE_WEBHOOK_URL = 'http://127.0.0.1:3000/api/revalidate';
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_123456789';
    process.env.MAIL_FROM = 'Bolpur Shanti Foundation <onboarding@resend.dev>';
    process.env.ADMIN_NOTIFICATION_EMAIL = 'owner@gmail.com';
    process.env.MAIL_REPLY_TO = 'owner@gmail.com';
    process.env.SMTP_HOST = '';
    process.env.SMTP_PORT = '';
    process.env.SMTP_USER = '';
    process.env.SMTP_PASS = '';

    const { loadAndValidateEnv } = await import('../../src/config/env.schema.js');
    const parsed = loadAndValidateEnv();

    expect(parsed.MAIL_PROVIDER).toBe('resend');
    expect(parsed.RESEND_API_KEY).toBe('re_test_123456789');
    expect(parsed.MAIL_FROM).toBe('Bolpur Shanti Foundation <onboarding@resend.dev>');
    expect(parsed.MAIL_REPLY_TO).toBe('owner@gmail.com');
    expect(parsed.SMTP_PORT).toBeUndefined();
    expect(parsed.REVALIDATE_WEBHOOK_URL).toBe(
      'http://127.0.0.1:3000/api/revalidate',
    );
  });

  it('fails fast naming RESEND_API_KEY when MAIL_PROVIDER=resend lacks API key', async () => {
    process.env.NODE_ENV = 'production';
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = '   ';
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;

    const { loadAndValidateEnv } = await import('../../src/config/env.schema.js');
    expect(() => loadAndValidateEnv()).toThrow(/RESEND_API_KEY/);
  });

  it('fails fast naming MAIL_FROM and ADMIN_NOTIFICATION_EMAIL when missing or invalid', async () => {
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_123456789';
    process.env.MAIL_FROM = 'invalid-sender';

    const { loadAndValidateEnv } = await import('../../src/config/env.schema.js');
    expect(() => loadAndValidateEnv()).toThrow(/MAIL_FROM/);

    vi.resetModules();
    process.env.MAIL_FROM = 'Bolpur Shanti Foundation <onboarding@resend.dev>';
    process.env.ADMIN_NOTIFICATION_EMAIL = 'not-an-email';
    const { loadAndValidateEnv: loadAgain } = await import('../../src/config/env.schema.js');
    expect(() => loadAgain()).toThrow(/ADMIN_NOTIFICATION_EMAIL/);
  });

  it('requires explicit MAIL_PROVIDER and full SMTP credentials in production when smtp is selected', async () => {
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://admin.bolpurshantifoundation.in';
    process.env.FRONTEND_ORIGIN = 'https://bolpurshantifoundation.in';
    process.env.STORAGE_ENDPOINT =
      'https://example.storage.supabase.co/storage/v1/s3';
    process.env.STORAGE_PUBLIC_BASE_URL =
      'https://example.supabase.co/storage/v1/object/public/bsf-media';
    process.env.REVALIDATE_WEBHOOK_URL = 'http://127.0.0.1:3000/api/revalidate';
    delete process.env.MAIL_PROVIDER;
    const { loadAndValidateEnv } = await import('../../src/config/env.schema.js');
    expect(() => loadAndValidateEnv()).toThrow(/MAIL_PROVIDER/);

    vi.resetModules();
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://admin.bolpurshantifoundation.in';
    process.env.FRONTEND_ORIGIN = 'https://bolpurshantifoundation.in';
    process.env.STORAGE_ENDPOINT =
      'https://example.storage.supabase.co/storage/v1/s3';
    process.env.STORAGE_PUBLIC_BASE_URL =
      'https://example.supabase.co/storage/v1/object/public/bsf-media';
    process.env.REVALIDATE_WEBHOOK_URL = 'http://127.0.0.1:3000/api/revalidate';
    process.env.MAIL_PROVIDER = 'smtp';
    process.env.SMTP_HOST = 'smtp.example.org';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_USER = '';
    process.env.SMTP_PASS = '';
    const { loadAndValidateEnv: loadSmtp } = await import('../../src/config/env.schema.js');
    expect(() => loadSmtp()).toThrow(/SMTP_USER/);
  });

  it('validates optional MAIL_REPLY_TO and rejects invalid mailbox values', async () => {
    process.env.MAIL_REPLY_TO = '   ';
    const { loadAndValidateEnv } = await import('../../src/config/env.schema.js');
    expect(loadAndValidateEnv().MAIL_REPLY_TO).toBeUndefined();

    vi.resetModules();
    process.env.MAIL_REPLY_TO = 'bad-reply-to';
    const { loadAndValidateEnv: loadInvalid } = await import('../../src/config/env.schema.js');
    expect(() => loadInvalid()).toThrow(/MAIL_REPLY_TO/);
  });

  it('blocks E2E_TEST_MODE=true and non-HTTPS URLs in production while allowing loopback REVALIDATE_WEBHOOK_URL (HIGH-S10)', async () => {
    const applyProdBase = () => {
      process.env.NODE_ENV = 'production';
      process.env.APP_URL = 'https://admin.bolpurshantifoundation.in';
      process.env.FRONTEND_ORIGIN = 'https://bolpurshantifoundation.in';
      process.env.STORAGE_ENDPOINT =
        'https://example.storage.supabase.co/storage/v1/s3';
      process.env.STORAGE_PUBLIC_BASE_URL =
        'https://example.supabase.co/storage/v1/object/public/bsf-media';
      process.env.REVALIDATE_WEBHOOK_URL = 'http://127.0.0.1:3000/api/revalidate';
      process.env.MAIL_PROVIDER = 'resend';
      process.env.RESEND_API_KEY = 're_test_123456789';
    };

    applyProdBase();
    process.env.E2E_TEST_MODE = 'true';
    const { loadAndValidateEnv: loadE2e } = await import(
      '../../src/config/env.schema.js'
    );
    expect(() => loadE2e()).toThrow(/E2E_TEST_MODE/);

    vi.resetModules();
    applyProdBase();
    delete process.env.E2E_TEST_MODE;
    process.env.APP_URL = 'http://example.com';
    const { loadAndValidateEnv: loadHttpApp } = await import(
      '../../src/config/env.schema.js'
    );
    expect(() => loadHttpApp()).toThrow(/APP_URL must use https:\/\//);

    vi.resetModules();
    applyProdBase();
    process.env.REVALIDATE_WEBHOOK_URL = 'http://example.com/api/revalidate';
    const { loadAndValidateEnv: loadHttpReval } = await import(
      '../../src/config/env.schema.js'
    );
    expect(() => loadHttpReval()).toThrow(/REVALIDATE_WEBHOOK_URL/);

    vi.resetModules();
    applyProdBase();
    process.env.REVALIDATE_WEBHOOK_URL = 'http://127.0.0.1:3000/api/revalidate';
    const { loadAndValidateEnv: loadLoopbackOk } = await import(
      '../../src/config/env.schema.js'
    );
    expect(loadLoopbackOk().REVALIDATE_WEBHOOK_URL).toBe(
      'http://127.0.0.1:3000/api/revalidate',
    );

    vi.resetModules();
    process.env.STORAGE_ENDPOINT = 'ftp://example.com';
    const { loadAndValidateEnv: loadFtp } = await import(
      '../../src/config/env.schema.js'
    );
    expect(() => loadFtp()).toThrow(/STORAGE_ENDPOINT/);
  });

  it('omits ObserveModule from AppModule imports when OBSERVE_APP_KEY or OBSERVE_APP_SECRET is unset (HIGH-S10)', async () => {
    delete process.env.OBSERVE_APP_KEY;
    delete process.env.OBSERVE_APP_SECRET;
    vi.resetModules();
    const { AppModule, ObserveModule } = await import('../../src/app.module.js');
    const imports = Reflect.getMetadata('imports', AppModule) as unknown[];
    const hasObserve = imports.some(
      (entry) =>
        entry === ObserveModule ||
        (typeof entry === 'object' &&
          entry !== null &&
          'module' in entry &&
          (entry as { module: unknown }).module === ObserveModule),
    );
    expect(hasObserve).toBe(false);
  }, 15_000);
});
