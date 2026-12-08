import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const envSchema = z.object({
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

  SMTP_HOST: z.string().min(1, 'SMTP_HOST is required'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  MAIL_FROM: z
    .string()
    .trim()
    .refine((val) => {
      const angleMatch = val.match(/^[^<>]+<([^<>]+)>$/);
      const candidate = angleMatch ? angleMatch[1].trim() : val;
      return z.email().safeParse(candidate).success;
    }, 'MAIL_FROM must be a valid email address or "Name <email@domain>"'),
  ADMIN_NOTIFICATION_EMAIL: z.email({
    message: 'ADMIN_NOTIFICATION_EMAIL must be a valid email address',
  }),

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
