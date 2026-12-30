import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

function isValidMailbox(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return false;
  const angleMatch = trimmed.match(/^[^<>]+<([^<>]+)>$/);
  const candidate = angleMatch ? angleMatch[1].trim() : trimmed;
  return z.email().safeParse(candidate).success;
}

function toTrimmedString(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  return '';
}

const optionalTrimmedString = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim() : val),
  z.string().optional().default(''),
);

const optionalDatabaseUrlSchema = z.preprocess(
  (val) => {
    if (val === undefined || val === null) return undefined;
    const raw = toTrimmedString(val);
    return raw === '' ? undefined : raw;
  },
  z
    .string()
    .refine(
      (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
      'DIRECT_URL must start with postgresql:// or postgres://',
    )
    .optional(),
);

const optionalPortSchema = z.preprocess((val) => {
  if (val === undefined || val === null) return undefined;
  const raw = toTrimmedString(val);
  if (raw === '') return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}, z.number().int('SMTP_PORT must be an integer').min(1, 'SMTP_PORT must be between 1 and 65535').max(65535, 'SMTP_PORT must be between 1 and 65535').optional());

const optionalKeepaliveMinutesSchema = z.preprocess((val) => {
  if (val === undefined || val === null) return 0;
  const raw = toTrimmedString(val);
  if (raw === '') return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}, z.number().int('DB_KEEPALIVE_INTERVAL_MINUTES must be an integer').min(0, 'DB_KEEPALIVE_INTERVAL_MINUTES must be 0 or greater').max(10080, 'DB_KEEPALIVE_INTERVAL_MINUTES must not exceed 10080 (7 days)'));

const optionalMailboxSchema = z.preprocess(
  (val) => {
    if (val === undefined || val === null) return undefined;
    const raw = toTrimmedString(val);
    return raw === '' ? undefined : raw;
  },
  z
    .string()
    .refine(
      isValidMailbox,
      'MAIL_REPLY_TO must be a valid email address or "Name <email@domain>"',
    )
    .optional(),
);

const envBaseSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: optionalTrimmedString,
  APP_URL: z.url({ message: 'APP_URL must be a valid URL' }),

  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine(
      (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
      'DATABASE_URL must start with postgresql:// or postgres://',
    ),
  DIRECT_URL: optionalDatabaseUrlSchema,
  ADMISSION_ARCHIVE_LOCK_DATABASE_URL: optionalDatabaseUrlSchema,
  FRONTEND_ORIGIN: z.url({ message: 'FRONTEND_ORIGIN must be a valid URL' }),

  SESSION_SECRET: z
    .string()
    .min(32, 'SESSION_SECRET must be at least 32 characters long'),
  PREVIEW_SECRET: z
    .string()
    .min(32, 'PREVIEW_SECRET must be at least 32 characters long'),

  REVALIDATE_WEBHOOK_URL: z.url({
    message: 'REVALIDATE_WEBHOOK_URL must be a valid URL',
  }),
  REVALIDATE_SECRET: z
    .string()
    .min(32, 'REVALIDATE_SECRET must be at least 32 characters long'),

  STORAGE_ENDPOINT: z.url({ message: 'STORAGE_ENDPOINT must be a valid URL' }),
  STORAGE_REGION: z.string().min(1, 'STORAGE_REGION is required'),
  STORAGE_BUCKET: z.string().min(1, 'STORAGE_BUCKET is required'),
  STORAGE_INVOICE_BUCKET: optionalTrimmedString,
  STORAGE_INVOICE_PRESIGN_TTL_SECONDS: z.coerce
    .number()
    .int('STORAGE_INVOICE_PRESIGN_TTL_SECONDS must be an integer')
    .min(60, 'STORAGE_INVOICE_PRESIGN_TTL_SECONDS must be at least 60 seconds')
    .max(300, 'STORAGE_INVOICE_PRESIGN_TTL_SECONDS must not exceed 300 seconds')
    .default(180),
  STORAGE_ACCESS_KEY: z.string().min(1, 'STORAGE_ACCESS_KEY is required'),
  STORAGE_SECRET_KEY: z.string().min(1, 'STORAGE_SECRET_KEY is required'),
  STORAGE_PUBLIC_BASE_URL: z.url({
    message: 'STORAGE_PUBLIC_BASE_URL must be a valid URL',
  }),

  MAIL_PROVIDER: z.preprocess(
    (val) => {
      if (val === undefined || val === null) return undefined;
      const raw = toTrimmedString(val).toLowerCase();
      return raw === '' ? undefined : raw;
    },
    z
      .enum(['resend', 'smtp'], {
        message: 'MAIL_PROVIDER must be either "resend" or "smtp"',
      })
      .optional(),
  ),
  RESEND_API_KEY: optionalTrimmedString,
  RESEND_DAILY_SEND_LIMIT: z.coerce
    .number()
    .int('RESEND_DAILY_SEND_LIMIT must be an integer')
    .min(1, 'RESEND_DAILY_SEND_LIMIT must be at least 1')
    .max(100, 'RESEND_DAILY_SEND_LIMIT must not exceed 100 on Resend Free Tier')
    .default(90),
  RESEND_WEBHOOK_SECRET: optionalTrimmedString,
  SMTP_HOST: optionalTrimmedString,
  SMTP_PORT: optionalPortSchema,
  SMTP_USER: optionalTrimmedString,
  SMTP_PASS: optionalTrimmedString,
  MAIL_FROM: z
    .string()
    .trim()
    .refine(
      isValidMailbox,
      'MAIL_FROM must be a valid email address or "Name <email@domain>"',
    ),
  ADMIN_NOTIFICATION_EMAIL: z.email({
    message: 'ADMIN_NOTIFICATION_EMAIL must be a valid email address',
  }),
  MAIL_REPLY_TO: optionalMailboxSchema,

  INITIAL_SUPER_ADMIN_EMAIL: z.email({
    message: 'INITIAL_SUPER_ADMIN_EMAIL must be a valid email address',
  }),
  INITIAL_SUPER_ADMIN_PASSWORD: z
    .string()
    .min(12, 'INITIAL_SUPER_ADMIN_PASSWORD must be at least 12 characters long'),

  // Single-vCPU / Reverse-Proxy Runtime Tuning (conservative defaults for Hostinger KVM 1: 1 vCPU / 4 GB RAM)
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
  SHARP_MEMORY_CACHE_MB: z.coerce.number().int().min(0).max(256).default(20),
  SHARP_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
  DB_KEEPALIVE_INTERVAL_MINUTES: optionalKeepaliveMinutesSchema,

  // Server-Side GitHub Actions workflow_dispatch Integration (Never exposed to browser)
  GITHUB_ACTIONS_DISPATCH_TOKEN: optionalTrimmedString,
  GITHUB_REPOSITORY_OWNER: optionalTrimmedString,
  GITHUB_REPOSITORY_NAME: optionalTrimmedString,
  GITHUB_WORKFLOW_REF: optionalTrimmedString,
  GITHUB_TARGET_ENVIRONMENT: z.preprocess(
    (val) => {
      if (typeof val !== 'string') return undefined;
      const trimmed = val.trim();
      return trimmed === '' ? undefined : trimmed;
    },
    z.enum(['preprod', 'production']).optional(),
  ),
  GITHUB_STATEMENT_WORKFLOW_FILE: optionalTrimmedString,
  GITHUB_EMAIL_WORKFLOW_FILE: optionalTrimmedString,
});

export function deriveDefaultInvoiceBucket(mediaBucket: string): string {
  const normalized = mediaBucket.trim();
  if (normalized.endsWith('-media') && normalized.length > '-media'.length) {
    return `${normalized.slice(0, -'-media'.length)}-invoices`;
  }
  return 'bsf-invoices';
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '[::1]'
  );
}

function validateEnvUrlProtocol(
  ctx: z.RefinementCtx,
  fieldName: string,
  rawUrl: string,
  isProd: boolean,
  allowLoopbackHttpInProd: boolean,
): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    ctx.addIssue({
      code: 'custom',
      path: [fieldName],
      message: `${fieldName} must use http:// or https://`,
    });
    return;
  }

  if (isProd && parsed.protocol !== 'https:') {
    if (allowLoopbackHttpInProd && isLoopbackHost(parsed.hostname)) {
      return;
    }
    ctx.addIssue({
      code: 'custom',
      path: [fieldName],
      message: allowLoopbackHttpInProd
        ? `${fieldName} must use https:// in production (or loopback http:// on 127.0.0.1 / localhost / ::1)`
        : `${fieldName} must use https:// in production`,
    });
  }
}

const envSchema = envBaseSchema
  .superRefine((val, ctx) => {
    const isProd = val.NODE_ENV === 'production';
    if (isProd && process.env.E2E_TEST_MODE === 'true') {
      ctx.addIssue({
        code: 'custom',
        path: ['E2E_TEST_MODE'],
        message: 'E2E_TEST_MODE must not be enabled in production',
      });
    }

    validateEnvUrlProtocol(ctx, 'APP_URL', val.APP_URL, isProd, false);
    validateEnvUrlProtocol(
      ctx,
      'FRONTEND_ORIGIN',
      val.FRONTEND_ORIGIN,
      isProd,
      false,
    );
    validateEnvUrlProtocol(
      ctx,
      'STORAGE_ENDPOINT',
      val.STORAGE_ENDPOINT,
      isProd,
      false,
    );
    validateEnvUrlProtocol(
      ctx,
      'STORAGE_PUBLIC_BASE_URL',
      val.STORAGE_PUBLIC_BASE_URL,
      isProd,
      false,
    );
    validateEnvUrlProtocol(
      ctx,
      'REVALIDATE_WEBHOOK_URL',
      val.REVALIDATE_WEBHOOK_URL,
      isProd,
      true,
    );

    const resolvedInvoiceBucket =
      val.STORAGE_INVOICE_BUCKET ||
      deriveDefaultInvoiceBucket(val.STORAGE_BUCKET);
    if (resolvedInvoiceBucket === val.STORAGE_BUCKET.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_INVOICE_BUCKET'],
        message:
          'STORAGE_INVOICE_BUCKET must be isolated from public media STORAGE_BUCKET',
      });
    }
    if (!val.MAIL_PROVIDER && val.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_PROVIDER'],
        message:
          'MAIL_PROVIDER is required in production (set "resend" or "smtp")',
      });
      return;
    }

    const effectiveProvider = val.MAIL_PROVIDER ?? 'smtp';

    if (effectiveProvider === 'resend') {
      if (!val.RESEND_API_KEY || val.RESEND_API_KEY.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['RESEND_API_KEY'],
          message: 'RESEND_API_KEY is required when MAIL_PROVIDER=resend',
        });
      }
      return;
    }

    if (!val.SMTP_HOST || val.SMTP_HOST.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message: 'SMTP_HOST is required when MAIL_PROVIDER=smtp',
      });
    }

    if (val.SMTP_PORT === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_PORT'],
        message: 'SMTP_PORT is required when MAIL_PROVIDER=smtp',
      });
    }

    const hostLower = (val.SMTP_HOST ?? '').toLowerCase();
    const isLocalSmtp =
      hostLower === 'localhost' ||
      hostLower === '127.0.0.1' ||
      hostLower === 'mailpit';
    const requiresSmtpAuth = val.NODE_ENV === 'production' || !isLocalSmtp;

    if (requiresSmtpAuth && (!val.SMTP_USER || val.SMTP_USER.length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_USER'],
        message:
          'SMTP_USER is required when MAIL_PROVIDER=smtp outside local Mailpit',
      });
    }

    if (requiresSmtpAuth && (!val.SMTP_PASS || val.SMTP_PASS.length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_PASS'],
        message:
          'SMTP_PASS is required when MAIL_PROVIDER=smtp outside local Mailpit',
      });
    }
  })
  .transform((val) => ({
    ...val,
    STORAGE_INVOICE_BUCKET:
      val.STORAGE_INVOICE_BUCKET ||
      deriveDefaultInvoiceBucket(val.STORAGE_BUCKET),
    MAIL_PROVIDER: (val.MAIL_PROVIDER ?? 'smtp') as 'resend' | 'smtp',
    GITHUB_WORKFLOW_REF: val.GITHUB_WORKFLOW_REF || 'master',
    GITHUB_TARGET_ENVIRONMENT:
      val.GITHUB_TARGET_ENVIRONMENT ??
      (val.NODE_ENV === 'production' ? 'production' : 'preprod'),
    GITHUB_STATEMENT_WORKFLOW_FILE:
      val.GITHUB_STATEMENT_WORKFLOW_FILE || 'financial-statement-worker.yml',
    GITHUB_EMAIL_WORKFLOW_FILE:
      val.GITHUB_EMAIL_WORKFLOW_FILE || 'financial-email-worker.yml',
  }));

export type BackendEnv = z.infer<typeof envSchema>;

let cachedEnv: BackendEnv | null = null;

/**
 * Loads apps/backend/.env if present (without overriding existing process env vars)
 * and validates all required backend environment variables using Zod.
 */
export function loadAndValidateEnv(): BackendEnv {
  if (cachedEnv) {
    return cachedEnv;
  }

  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidatePaths = [
    resolve(process.cwd(), '.env'),
    resolve(currentDir, '../../.env'),
  ];

  for (const envPath of candidatePaths) {
    if (existsSync(envPath)) {
      process.loadEnvFile(envPath);
      break;
    }
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `Invalid backend environment configuration:\n${formatted}`,
    );
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function getBackendEnv(): BackendEnv {
  return loadAndValidateEnv();
}
