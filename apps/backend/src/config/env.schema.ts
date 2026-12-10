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

const optionalPortSchema = z.preprocess((val) => {
  if (val === undefined || val === null) return undefined;
  const raw = toTrimmedString(val);
  if (raw === '') return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}, z.number().int('SMTP_PORT must be an integer').min(1, 'SMTP_PORT must be between 1 and 65535').max(65535, 'SMTP_PORT must be between 1 and 65535').optional());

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
  APP_URL: z.url({ message: 'APP_URL must be a valid URL' }),

  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine(
      (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
      'DATABASE_URL must start with postgresql:// or postgres://',
    ),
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

  // Low-Memory / Reverse-Proxy Runtime Tuning (safe defaults for 1 vCPU / 2 GB VPS)
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
  SHARP_MEMORY_CACHE_MB: z.coerce.number().int().min(0).max(256).default(20),
  SHARP_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
});

const envSchema = envBaseSchema
  .superRefine((val, ctx) => {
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
    MAIL_PROVIDER: (val.MAIL_PROVIDER ?? 'smtp') as 'resend' | 'smtp',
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
