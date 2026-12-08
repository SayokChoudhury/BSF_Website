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
});
