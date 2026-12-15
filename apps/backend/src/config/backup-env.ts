import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

function trimmedOptional(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const str = val.trim();
  return str.length === 0 ? undefined : str;
}

const optionalNonEmptyString = z.preprocess(trimmedOptional, z.string().min(1).optional());

const databaseUrlSchema = z
  .string()
  .min(1, 'A PostgreSQL connection URL is required for backups.')
  .refine(
    (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
    'Database URL must start with postgresql:// or postgres://',
  )
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.pathname.replace(/^\/+/, '').trim().length > 0;
      } catch {
        return false;
      }
    },
    'Target PostgreSQL URL must be valid and specify a database name (URL-encode @, #, $, % in passwords).',
  );

const backupEnvSchema = z.object({
  BACKUP_DATABASE_URL: optionalNonEmptyString,
  DIRECT_URL: optionalNonEmptyString,
  DATABASE_URL: optionalNonEmptyString,
  BACKUP_ENCRYPTION_KEY: z
    .string()
    .trim()
    .refine(
      (val) => /^[0-9a-fA-F]{64}$/.test(val) || Buffer.byteLength(val, 'utf8') >= 32,
      'BACKUP_ENCRYPTION_KEY must be a 64-character hex string or at least 32 characters.',
    ),
  BACKUP_S3_ENDPOINT: z.url({ message: 'BACKUP_S3_ENDPOINT must be a valid S3 endpoint URL.' }),
  BACKUP_S3_REGION: z.string().trim().min(1, 'BACKUP_S3_REGION is required.'),
  BACKUP_S3_BUCKET: z.string().trim().min(1, 'BACKUP_S3_BUCKET is required.'),
  BACKUP_S3_ACCESS_KEY: z.string().trim().min(1, 'BACKUP_S3_ACCESS_KEY is required.'),
  BACKUP_S3_SECRET_KEY: z.string().trim().min(1, 'BACKUP_S3_SECRET_KEY is required.'),
  BACKUP_KEY_PREFIX: z
    .string()
    .trim()
    .min(1)
    .default('backups/postgres')
    .transform((val) => val.replace(/^\/+|\/+$/g, '')),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(14),
  BACKUP_RETENTION_WEEKS: z.coerce.number().int().min(0).max(52).default(4),
  BACKUP_RETENTION_MONTHS: z.coerce.number().int().min(0).max(60).default(3),
  PG_DUMP_BIN: z.string().trim().min(1).default('pg_dump'),
  PG_RESTORE_BIN: z.string().trim().min(1).default('pg_restore'),
});

export interface BackupEnvConfig {
  databaseUrl: string;
  encryptionKey: Buffer;
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3AccessKey: string;
  s3SecretKey: string;
  keyPrefix: string;
  retentionDays: number;
  retentionWeeks: number;
  retentionMonths: number;
  pgDumpBin: string;
  pgRestoreBin: string;
}

/**
 * Normalizes a 64-char hex string or >=32-char secret passphrase into an exact 32-byte AES-256 key.
 */
export function parseBackupEncryptionKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  if (Buffer.byteLength(trimmed, 'utf8') < 32) {
    throw new Error(
      'BACKUP_ENCRYPTION_KEY must be a 64-character hex string or at least 32 UTF-8 bytes.',
    );
  }
  return createHash('sha256').update(trimmed, 'utf8').digest();
}

export function extractDatabaseName(connectionUrl: string): string {
  const parsed = new URL(connectionUrl);
  const name = parsed.pathname.replace(/^\/+/, '').trim();
  if (!name) {
    throw new Error('Target PostgreSQL URL does not specify a database name.');
  }
  return decodeURIComponent(name);
}

/**
 * Redacts credentials before echoing any PostgreSQL URL in diagnostics.
 */
export function redactDatabaseUrl(connectionUrl: string): string {
  try {
    const parsed = new URL(connectionUrl);
    const portPart = parsed.port ? `:${parsed.port}` : '';
    return `${parsed.protocol}//[REDACTED]@${parsed.hostname}${portPart}${parsed.pathname}`;
  } catch {
    return '[REDACTED_DB_URL]';
  }
}

export function loadBackupEnv(
  source: NodeJS.ProcessEnv = process.env,
): BackupEnvConfig {
  if (source === process.env) {
    const localEnvPath = resolve(process.cwd(), '.env');
    if (existsSync(localEnvPath)) {
      process.loadEnvFile(localEnvPath);
    }
  }

  const parsed = backupEnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`[Backup Config Blocked] ${issues}`);
  }

  const rawDbUrl =
    parsed.data.BACKUP_DATABASE_URL ??
    parsed.data.DIRECT_URL ??
    parsed.data.DATABASE_URL;
  const dbCheck = databaseUrlSchema.safeParse(rawDbUrl ?? '');
  if (!dbCheck.success) {
    const dbIssue =
      dbCheck.error.issues[0]?.message ??
      'BACKUP_DATABASE_URL (or DIRECT_URL / DATABASE_URL) is missing or invalid.';
    throw new Error(`[Backup Config Blocked] ${dbIssue}`);
  }

  return {
    databaseUrl: dbCheck.data,
    encryptionKey: parseBackupEncryptionKey(parsed.data.BACKUP_ENCRYPTION_KEY),
    s3Endpoint: parsed.data.BACKUP_S3_ENDPOINT.replace(/\/+$/, ''),
    s3Region: parsed.data.BACKUP_S3_REGION,
    s3Bucket: parsed.data.BACKUP_S3_BUCKET,
    s3AccessKey: parsed.data.BACKUP_S3_ACCESS_KEY,
    s3SecretKey: parsed.data.BACKUP_S3_SECRET_KEY,
    keyPrefix: parsed.data.BACKUP_KEY_PREFIX,
    retentionDays: parsed.data.BACKUP_RETENTION_DAYS,
    retentionWeeks: parsed.data.BACKUP_RETENTION_WEEKS,
    retentionMonths: parsed.data.BACKUP_RETENTION_MONTHS,
    pgDumpBin: parsed.data.PG_DUMP_BIN,
    pgRestoreBin: parsed.data.PG_RESTORE_BIN,
  };
}
