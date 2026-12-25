import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

function trimmedOptional(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

const workerEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  BSF_DATABASE_URL: z.preprocess(trimmedOptional, z.string().optional()),
  DIRECT_URL: z.preprocess(trimmedOptional, z.string().optional()),
  ADMISSION_ARCHIVE_LOCK_DATABASE_URL: z.preprocess(
    trimmedOptional,
    z.string().optional(),
  ),
  DATABASE_URL: z.preprocess(trimmedOptional, z.string().optional()),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(20).default(3),
  WORKER_LOCK_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
  WORKER_MAX_JOBS_PER_RUN: z.coerce.number().int().min(1).max(2000).default(500),
  STORAGE_ENDPOINT: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_SUPABASE_S3_ENDPOINT: z.preprocess(trimmedOptional, z.string().optional()),
  STORAGE_REGION: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_SUPABASE_S3_REGION: z.preprocess(trimmedOptional, z.string().optional()),
  STORAGE_MEDIA_BUCKET: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_SUPABASE_MEDIA_BUCKET: z.preprocess(trimmedOptional, z.string().optional()),
  STORAGE_BUCKET: z.preprocess(trimmedOptional, z.string().optional()),
  STORAGE_INVOICE_BUCKET: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_SUPABASE_INVOICE_BUCKET: z.preprocess(trimmedOptional, z.string().optional()),
  STORAGE_ACCESS_KEY: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_SUPABASE_S3_ACCESS_KEY_ID: z.preprocess(
    trimmedOptional,
    z.string().optional(),
  ),
  STORAGE_SECRET_KEY: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_SUPABASE_S3_SECRET_ACCESS_KEY: z.preprocess(
    trimmedOptional,
    z.string().optional(),
  ),
  MAIL_PROVIDER: z.preprocess(trimmedOptional, z.enum(['resend', 'smtp']).optional()),
  BSF_EMAIL_PROVIDER: z.preprocess(trimmedOptional, z.enum(['resend', 'smtp']).optional()),
  RESEND_API_KEY: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_RESEND_API_KEY: z.preprocess(trimmedOptional, z.string().optional()),
  RESEND_DAILY_SEND_LIMIT: z.coerce.number().int().min(1).max(100).optional(),
  BSF_RESEND_DAILY_SEND_LIMIT: z.coerce.number().int().min(1).max(100).optional(),
  SMTP_HOST: z.preprocess(trimmedOptional, z.string().optional()),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_USER: z.preprocess(trimmedOptional, z.string().optional()),
  SMTP_PASS: z.preprocess(trimmedOptional, z.string().optional()),
  MAIL_FROM: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_MAIL_FROM: z.preprocess(trimmedOptional, z.string().optional()),
  MAIL_REPLY_TO: z.preprocess(trimmedOptional, z.string().optional()),
  BSF_MAIL_REPLY_TO: z.preprocess(trimmedOptional, z.string().optional()),
});

export interface WorkerEnvConfig {
  nodeEnv: 'development' | 'test' | 'production';
  databaseUrl: string;
  pgPoolMax: number;
  lockTtlMinutes: number;
  maxJobsPerRun: number;
  s3Endpoint?: string;
  s3Region?: string;
  s3AccessKeyId?: string;
  s3SecretAccessKey?: string;
  mediaBucket?: string;
  invoiceBucket?: string;
  mailProvider?: 'resend' | 'smtp';
  resendApiKey?: string;
  resendDailySendLimit: number;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
  mailFrom?: string;
  mailReplyTo?: string;
}

/**
 * Loads minimal worker configuration so off-VPS GitHub Actions jobs can connect
 * to PostgreSQL without requiring HTTP-server secrets (SESSION_SECRET, FRONTEND_ORIGIN, etc.).
 */
export function loadWorkerEnv(
  source: NodeJS.ProcessEnv = process.env,
): WorkerEnvConfig {
  if (source === process.env) {
    const localEnvPath = resolve(process.cwd(), '.env');
    if (existsSync(localEnvPath)) {
      process.loadEnvFile(localEnvPath);
    }
  }

  const parsed = workerEnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`[Worker Config Blocked] ${issues}`);
  }

  const dbUrl =
    parsed.data.BSF_DATABASE_URL ??
    parsed.data.DIRECT_URL ??
    parsed.data.DATABASE_URL;
  if (
    !dbUrl ||
    (!dbUrl.startsWith('postgresql://') && !dbUrl.startsWith('postgres://'))
  ) {
    throw new Error(
      '[Worker Config Blocked] BSF_DATABASE_URL, DIRECT_URL, or DATABASE_URL must be a valid PostgreSQL connection URI.',
    );
  }

  const resolvedMediaBucket =
    parsed.data.BSF_SUPABASE_MEDIA_BUCKET ??
    parsed.data.STORAGE_MEDIA_BUCKET ??
    parsed.data.STORAGE_BUCKET;

  return {
    nodeEnv: parsed.data.NODE_ENV,
    databaseUrl: dbUrl,
    pgPoolMax: parsed.data.PG_POOL_MAX,
    lockTtlMinutes: parsed.data.WORKER_LOCK_TTL_MINUTES,
    maxJobsPerRun: parsed.data.WORKER_MAX_JOBS_PER_RUN,
    s3Endpoint:
      parsed.data.BSF_SUPABASE_S3_ENDPOINT ?? parsed.data.STORAGE_ENDPOINT,
    s3Region: parsed.data.BSF_SUPABASE_S3_REGION ?? parsed.data.STORAGE_REGION,
    s3AccessKeyId:
      parsed.data.BSF_SUPABASE_S3_ACCESS_KEY_ID ??
      parsed.data.STORAGE_ACCESS_KEY,
    s3SecretAccessKey:
      parsed.data.BSF_SUPABASE_S3_SECRET_ACCESS_KEY ??
      parsed.data.STORAGE_SECRET_KEY,
    mediaBucket: resolvedMediaBucket,
    invoiceBucket:
      parsed.data.BSF_SUPABASE_INVOICE_BUCKET ??
      parsed.data.STORAGE_INVOICE_BUCKET ??
      (resolvedMediaBucket?.endsWith('-media')
        ? `${resolvedMediaBucket.slice(0, -'-media'.length)}-invoices`
        : resolvedMediaBucket
          ? 'bsf-invoices'
          : undefined),
    mailProvider:
      parsed.data.BSF_EMAIL_PROVIDER ?? parsed.data.MAIL_PROVIDER,
    resendApiKey: parsed.data.BSF_RESEND_API_KEY ?? parsed.data.RESEND_API_KEY,
    resendDailySendLimit:
      parsed.data.BSF_RESEND_DAILY_SEND_LIMIT ??
      parsed.data.RESEND_DAILY_SEND_LIMIT ??
      90,
    smtpHost: parsed.data.SMTP_HOST,
    smtpPort: parsed.data.SMTP_PORT,
    smtpUser: parsed.data.SMTP_USER,
    smtpPass: parsed.data.SMTP_PASS,
    mailFrom: parsed.data.BSF_MAIL_FROM ?? parsed.data.MAIL_FROM,
    mailReplyTo: parsed.data.BSF_MAIL_REPLY_TO ?? parsed.data.MAIL_REPLY_TO,
  };
}
