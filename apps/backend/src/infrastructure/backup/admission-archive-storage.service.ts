import { createHash } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import {
  isS3NotFoundError,
  listPrivateObjects,
  normalizeObjectKey,
  readS3StreamToBuffer,
  sanitizeKeySegment,
} from '../storage/invoice-s3.util.js';
import {
  type AdmissionArchiveKeyring,
  parseAdmissionArchiveEncryptionKey,
  parseAdmissionArchiveKeyring,
} from './admission-archive-crypto.util.js';

/**
 * Maximum encrypted size for any archive object (admission SQL, sidecar, or
 * finance retention ledger). Enforced consistently before upload and during
 * download, deliberately separate from the 15 MiB statement-PDF ceiling.
 */
export const MAX_ADMISSION_ARCHIVE_OBJECT_BYTES = 64 * 1024 * 1024;
export const MAX_FINANCE_ARCHIVE_OBJECT_BYTES = 64 * 1024 * 1024;

function resolveConfiguredMaxBytes(
  raw: string | undefined,
  fallbackBytes: number,
  envName: string,
): number {
  const trimmed = raw?.trim();
  if (!trimmed) return fallbackBytes;
  const parsed = Number(trimmed);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1024 * 1024 ||
    parsed > 512 * 1024 * 1024
  ) {
    throw new Error(
      `[Admission Archive Config Blocked] ${envName} must be an integer byte size between 1 MiB and 512 MiB.`,
    );
  }
  return parsed;
}

export function getMaxAdmissionArchiveObjectBytes(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return resolveConfiguredMaxBytes(
    env.ADMISSION_ARCHIVE_MAX_OBJECT_BYTES,
    MAX_ADMISSION_ARCHIVE_OBJECT_BYTES,
    'ADMISSION_ARCHIVE_MAX_OBJECT_BYTES',
  );
}

export function getMaxFinanceArchiveObjectBytes(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return resolveConfiguredMaxBytes(
    env.FINANCE_ARCHIVE_MAX_OBJECT_BYTES,
    MAX_FINANCE_ARCHIVE_OBJECT_BYTES,
    'FINANCE_ARCHIVE_MAX_OBJECT_BYTES',
  );
}

export async function computeS3BodySha256Stream(
  body: unknown,
  maxBytes: number,
): Promise<{ sha256: string; sizeBytes: number }> {
  if (!body || typeof body !== 'object') {
    throw new Error('[Archive Verify Failed] Empty S3 response body.');
  }
  const hasher = createHash('sha256');
  let total = 0;
  const sdkBody = body as {
    transformToByteArray?: () => Promise<Uint8Array>;
    [Symbol.asyncIterator]?: () => AsyncIterator<Uint8Array | Buffer | string>;
  };

  if (typeof sdkBody[Symbol.asyncIterator] === 'function') {
    for await (const chunk of sdkBody as AsyncIterable<
      Uint8Array | Buffer | string
    >) {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : typeof chunk === 'string'
          ? Buffer.from(chunk)
          : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      total += buf.byteLength;
      if (total > maxBytes) {
        throw new Error(
          `[Archive Verify Failed] Read-back stream exceeded maximum allowed size (${String(maxBytes)} bytes).`,
        );
      }
      hasher.update(buf);
    }
    return { sha256: hasher.digest('hex'), sizeBytes: total };
  }

  if (typeof sdkBody.transformToByteArray === 'function') {
    const bytes = await sdkBody.transformToByteArray();
    if (bytes.byteLength > maxBytes) {
      throw new Error(
        `[Archive Verify Failed] Read-back object exceeded maximum allowed size (${String(maxBytes)} bytes).`,
      );
    }
    hasher.update(bytes);
    return { sha256: hasher.digest('hex'), sizeBytes: bytes.byteLength };
  }

  throw new Error('[Archive Verify Failed] Unsupported S3 response body type.');
}

export async function verifyUploadedS3ObjectIntegrity(
  client: S3Client,
  input: {
    bucket: string;
    key: string;
    expectedSizeBytes: number;
    expectedSha256: string;
    maxBytes: number;
    abortSignal?: AbortSignal;
  },
): Promise<void> {
  const normalizedSha = input.expectedSha256.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedSha)) {
    throw new Error(
      `[Archive Verify Failed] Expected SHA-256 digest is invalid for uploaded archive object.`,
    );
  }
  const normalizedKey = normalizeObjectKey(input.key);
  const head = await client.send(
    new HeadObjectCommand({ Bucket: input.bucket, Key: normalizedKey }),
    input.abortSignal ? { abortSignal: input.abortSignal } : undefined,
  );
  if (!head.ContentLength || head.ContentLength !== input.expectedSizeBytes) {
    throw new Error(
      `B2 HeadObject verification failed: ContentLength mismatch (expected=${String(input.expectedSizeBytes)} actual=${String(head.ContentLength ?? 'missing')}).`,
    );
  }
  const metaSha = (
    head.Metadata?.['sha256'] ??
    head.Metadata?.['x-amz-meta-sha256'] ??
    ''
  )
    .trim()
    .toLowerCase();
  if (metaSha && metaSha !== normalizedSha) {
    throw new Error(
      'B2 HeadObject verification failed: stored sha256 metadata mismatch.',
    );
  }

  // Bounded streaming read-back SHA-256 verification so stored bytes are
  // cryptographically proven intact (ContentLength alone cannot detect corruption).
  const readBack = await client.send(
    new GetObjectCommand({ Bucket: input.bucket, Key: normalizedKey }),
    input.abortSignal ? { abortSignal: input.abortSignal } : undefined,
  );
  if (
    typeof readBack.ContentLength === 'number' &&
    readBack.ContentLength !== input.expectedSizeBytes
  ) {
    throw new Error(
      `B2 read-back verification failed: ContentLength mismatch (expected=${String(input.expectedSizeBytes)} actual=${String(readBack.ContentLength)}).`,
    );
  }
  const actual = await computeS3BodySha256Stream(
    readBack.Body,
    input.maxBytes,
  );
  if (actual.sizeBytes !== input.expectedSizeBytes) {
    throw new Error(
      `B2 read-back verification failed: byte count mismatch (expected=${String(input.expectedSizeBytes)} actual=${String(actual.sizeBytes)}).`,
    );
  }
  if (actual.sha256 !== normalizedSha) {
    throw new Error(
      'B2 read-back checksum verification failed: stored object SHA-256 does not match expected digest.',
    );
  }
}

export function assertAdmissionArchiveObjectSize(
  sizeBytes: number,
  label: string,
  maxBytes = getMaxAdmissionArchiveObjectBytes(),
): void {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new Error(`${label} must contain a non-empty, valid byte length.`);
  }
  if (sizeBytes > maxBytes) {
    const maxMiB = Math.round((maxBytes / (1024 * 1024)) * 100) / 100;
    throw new Error(
      `${label} exceeds the maximum supported encrypted object size of ${String(maxMiB)} MiB (${String(maxBytes)} bytes). The object was not uploaded.`,
    );
  }
}

const PROD_BUCKET_TOKEN_REGEX = /(?:^|[-_])(?:prod|production)(?:$|[-_])/i;
const PREPROD_BUCKET_TOKEN_REGEX = /(?:^|[-_])(?:preprod|pre-prod)(?:$|[-_])/i;

export function hasProductionBucketToken(bucketName: string): boolean {
  const normalized = bucketName.trim();
  if (!normalized || PREPROD_BUCKET_TOKEN_REGEX.test(normalized)) {
    return false;
  }
  return PROD_BUCKET_TOKEN_REGEX.test(normalized);
}

export function hasPreprodBucketToken(bucketName: string): boolean {
  return PREPROD_BUCKET_TOKEN_REGEX.test(bucketName.trim());
}

export function assertPrivateArchiveBucket(
  archiveBucket: string,
  mediaBucket?: string,
  invoiceBucket?: string,
  backupBucket?: string,
  targetEnvironment?: 'preprod' | 'production',
): string {
  const normalized = archiveBucket.trim();
  if (!normalized) {
    throw new Error(
      '[Admission Archive Blocked] Private archive S3/B2 bucket is empty.',
    );
  }
  const lower = normalized.toLowerCase();
  if (
    (mediaBucket && normalized === mediaBucket.trim()) ||
    (invoiceBucket && normalized === invoiceBucket.trim()) ||
    (backupBucket && normalized === backupBucket.trim()) ||
    lower.endsWith('-media') ||
    lower.endsWith('-invoices') ||
    lower.endsWith('-backups') ||
    lower.includes('db-backup')
  ) {
    throw new Error(
      `[Admission Archive Blocked] Bucket "${normalized}" cannot store encrypted admission archives; configure a dedicated private Backblaze B2 archive bucket (never a media, invoice, or database-backup bucket).`,
    );
  }
  if (targetEnvironment === 'production' && hasPreprodBucketToken(normalized)) {
    throw new Error(
      `[Admission Archive Blocked] Production environment cannot target non-production archive bucket "${normalized}".`,
    );
  }
  if (
    targetEnvironment === 'preprod' &&
    hasProductionBucketToken(normalized)
  ) {
    throw new Error(
      `[Admission Archive Blocked] Pre-production environment cannot target production archive bucket "${normalized}".`,
    );
  }
  return normalized;
}

export function buildAdmissionArchiveKeys(input: {
  environment: 'preprod' | 'production';
  dischargeDate: Date;
  patientName: string;
  patientId: string;
  episodeSequence?: number;
  revision?: string | number;
}): {
  archiveKey: string;
  sidecarKey: string;
} {
  const ist = new Date(input.dischargeDate.getTime() + 330 * 60 * 1000);
  const year = String(ist.getUTCFullYear());
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const safePatientName = sanitizeKeySegment(input.patientName, 'Patient', 60);
  const safePatientId = sanitizeKeySegment(input.patientId, 'ID', 40);
  const seq =
    input.episodeSequence && Number.isFinite(input.episodeSequence) && input.episodeSequence >= 1
      ? Math.trunc(input.episodeSequence)
      : 1;
  const revSuffix =
    input.revision !== undefined && String(input.revision).trim().length > 0
      ? `_r${sanitizeKeySegment(String(input.revision), '1', 24)}`
      : '';
  const base = `archives/${input.environment}/${year}/${month}/${safePatientName}_${safePatientId}`;
  return {
    archiveKey: `${base}/admission_ep${seq}${revSuffix}.sql.zst.enc`,
    sidecarKey: `${base}/metadata_ep${seq}${revSuffix}.json.enc`,
  };
}

export interface DeleteArchivePairResult {
  deletedKeys: string[];
  deletedVersionsCount: number;
  failedKeys: Array<{ key: string; error: string }>;
}

export interface AdmissionArchiveRuntimeConfig {
  environment: 'preprod' | 'production';
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  encryptionKey: Buffer;
  encryptionKeyring?: AdmissionArchiveKeyring;
}

@Injectable()
export class AdmissionArchiveStorageService {
  private readonly logger = new Logger(AdmissionArchiveStorageService.name);
  private client: S3Client | null = null;
  private cachedConfigKey = '';
  private ensuredBucket: string | null = null;

  loadConfig(env: NodeJS.ProcessEnv = process.env): AdmissionArchiveRuntimeConfig {
    const nodeEnv = env.NODE_ENV ?? 'development';
    const rawTargetEnv = env.BSF_ACTIVE_TARGET_ENVIRONMENT?.trim().toLowerCase();

    if (
      rawTargetEnv &&
      rawTargetEnv !== 'production' &&
      rawTargetEnv !== 'preprod'
    ) {
      throw new Error(
        `[Admission Archive Config Blocked] Invalid BSF_ACTIVE_TARGET_ENVIRONMENT="${rawTargetEnv}" (expected "preprod" or "production").`,
      );
    }

    const environment: 'preprod' | 'production' =
      rawTargetEnv === 'production'
        ? 'production'
        : rawTargetEnv === 'preprod'
          ? 'preprod'
          : nodeEnv === 'production'
            ? 'production'
            : 'preprod';

    const mediaBucket = env.STORAGE_BUCKET ?? env.BSF_SUPABASE_MEDIA_BUCKET;
    const invoiceBucket =
      env.STORAGE_INVOICE_BUCKET ?? env.BSF_SUPABASE_INVOICE_BUCKET;
    const backupBucket = env.BACKUP_S3_BUCKET;

    const rawBucket =
      env.ADMISSION_ARCHIVE_S3_BUCKET?.trim() ||
      (environment === 'production'
        ? ''
        : 'bsf-patient-admission-archive-preprod');
    if (environment === 'production' && !rawBucket) {
      throw new Error(
        '[Admission Archive Config Blocked] Production requires dedicated ADMISSION_ARCHIVE_S3_BUCKET (no default/fallback allowed).',
      );
    }
    const bucket = assertPrivateArchiveBucket(
      rawBucket,
      mediaBucket,
      invoiceBucket,
      backupBucket,
      environment,
    );

    // Production MUST use dedicated ADMISSION_ARCHIVE_* credentials — never silently
    // fall back to general database-backup, media, or invoice credentials.
    const endpoint = (
      environment === 'production'
        ? env.ADMISSION_ARCHIVE_S3_ENDPOINT || ''
        : env.ADMISSION_ARCHIVE_S3_ENDPOINT ||
          env.BACKUP_S3_ENDPOINT ||
          env.STORAGE_ENDPOINT ||
          ''
    ).trim();
    const region = (
      environment === 'production'
        ? env.ADMISSION_ARCHIVE_S3_REGION || ''
        : env.ADMISSION_ARCHIVE_S3_REGION ||
          env.BACKUP_S3_REGION ||
          env.STORAGE_REGION ||
          'us-east-1'
    ).trim();
    const accessKeyId = (
      environment === 'production'
        ? env.ADMISSION_ARCHIVE_S3_ACCESS_KEY || ''
        : env.ADMISSION_ARCHIVE_S3_ACCESS_KEY ||
          env.BACKUP_S3_ACCESS_KEY ||
          env.STORAGE_ACCESS_KEY ||
          ''
    ).trim();
    const secretAccessKey = (
      environment === 'production'
        ? env.ADMISSION_ARCHIVE_S3_SECRET_KEY || ''
        : env.ADMISSION_ARCHIVE_S3_SECRET_KEY ||
          env.BACKUP_S3_SECRET_KEY ||
          env.STORAGE_SECRET_KEY ||
          ''
    ).trim();
    const rawEncKey = (
      environment === 'production'
        ? env.ADMISSION_ARCHIVE_ENCRYPTION_KEY || ''
        : env.ADMISSION_ARCHIVE_ENCRYPTION_KEY ||
          env.BACKUP_ENCRYPTION_KEY ||
          ''
    ).trim();

    if (!endpoint || !region || !accessKeyId || !secretAccessKey || !rawEncKey) {
      throw new Error(
        environment === 'production'
          ? '[Admission Archive Config Blocked] Production requires dedicated ADMISSION_ARCHIVE_ENCRYPTION_KEY and ADMISSION_ARCHIVE_S3_ENDPOINT/REGION/BUCKET/ACCESS_KEY/SECRET_KEY (no fallback to BACKUP_* or STORAGE_*).'
          : '[Admission Archive Config Blocked] Configure ADMISSION_ARCHIVE_ENCRYPTION_KEY and Backblaze B2 ADMISSION_ARCHIVE_S3_* (or BACKUP_S3_*).',
      );
    }

    const encryptionKeyring = parseAdmissionArchiveKeyring(
      rawEncKey,
      env.ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS,
    );

    return {
      environment,
      bucket,
      endpoint,
      region,
      accessKeyId,
      secretAccessKey,
      encryptionKey: parseAdmissionArchiveEncryptionKey(rawEncKey),
      encryptionKeyring,
    };
  }

  private getClient(cfg: AdmissionArchiveRuntimeConfig): S3Client {
    const cacheKey = `${cfg.endpoint}|${cfg.region}|${cfg.accessKeyId}`;
    if (!this.client || this.cachedConfigKey !== cacheKey) {
      this.cachedConfigKey = cacheKey;
      this.client = new S3Client({
        region: cfg.region,
        endpoint: cfg.endpoint,
        forcePathStyle: true,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        credentials: {
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
        },
      });
    }
    return this.client;
  }

  async uploadArchivePair(
    cfg: AdmissionArchiveRuntimeConfig,
    input: {
      archiveKey: string;
      archiveBuffer: Buffer;
      archiveSha256: string;
      sidecarKey: string;
      sidecarBuffer: Buffer;
      sidecarSha256: string;
      abortSignal?: AbortSignal;
    },
  ): Promise<void> {
    const maxBytes = getMaxAdmissionArchiveObjectBytes();
    assertAdmissionArchiveObjectSize(
      input.archiveBuffer.byteLength,
      'Encrypted admission SQL archive',
      maxBytes,
    );
    assertAdmissionArchiveObjectSize(
      input.sidecarBuffer.byteLength,
      'Encrypted admission archive sidecar',
      maxBytes,
    );

    const client = this.getClient(cfg);
    if (this.ensuredBucket !== cfg.bucket) {
      try {
        await client.send(
          new HeadBucketCommand({ Bucket: cfg.bucket }),
          input.abortSignal ? { abortSignal: input.abortSignal } : undefined,
        );
      } catch (err) {
        if ((process.env.NODE_ENV ?? 'development') === 'production') {
          throw err;
        }
        await client.send(
          new CreateBucketCommand({ Bucket: cfg.bucket }),
          input.abortSignal ? { abortSignal: input.abortSignal } : undefined,
        );
      }
      this.ensuredBucket = cfg.bucket;
    }

    const uploads = [
      {
        key: normalizeObjectKey(input.archiveKey),
        body: input.archiveBuffer,
        sha256: input.archiveSha256,
        contentType: 'application/octet-stream',
      },
      {
        key: normalizeObjectKey(input.sidecarKey),
        body: input.sidecarBuffer,
        sha256: input.sidecarSha256,
        contentType: 'application/octet-stream',
      },
    ];

    for (const item of uploads) {
      await client.send(
        new PutObjectCommand({
          Bucket: cfg.bucket,
          Key: item.key,
          Body: item.body,
          ContentLength: item.body.byteLength,
          ContentType: item.contentType,
          CacheControl: 'private, no-store',
          Metadata: { sha256: item.sha256 },
        }),
        input.abortSignal ? { abortSignal: input.abortSignal } : undefined,
      );
      await verifyUploadedS3ObjectIntegrity(client, {
        bucket: cfg.bucket,
        key: item.key,
        expectedSizeBytes: item.body.byteLength,
        expectedSha256: item.sha256,
        maxBytes,
        abortSignal: input.abortSignal,
      });
    }
  }

  async uploadSingleVerifiedObject(
    cfg: AdmissionArchiveRuntimeConfig,
    input: {
      key: string;
      buffer: Buffer;
      sha256: string;
      contentType?: string;
      maxBytes?: number;
      abortSignal?: AbortSignal;
    },
  ): Promise<void> {
    const maxBytes = input.maxBytes ?? getMaxAdmissionArchiveObjectBytes();
    assertAdmissionArchiveObjectSize(
      input.buffer.byteLength,
      'Encrypted archive object',
      maxBytes,
    );
    const client = this.getClient(cfg);
    const normalizedKey = normalizeObjectKey(input.key);
    await client.send(
      new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: normalizedKey,
        Body: input.buffer,
        ContentLength: input.buffer.byteLength,
        ContentType: input.contentType ?? 'application/octet-stream',
        CacheControl: 'private, no-store',
        Metadata: { sha256: input.sha256 },
      }),
      input.abortSignal ? { abortSignal: input.abortSignal } : undefined,
    );
    await verifyUploadedS3ObjectIntegrity(client, {
      bucket: cfg.bucket,
      key: normalizedKey,
      expectedSizeBytes: input.buffer.byteLength,
      expectedSha256: input.sha256,
      maxBytes,
      abortSignal: input.abortSignal,
    });
  }

  async downloadArchiveObject(
    cfg: AdmissionArchiveRuntimeConfig,
    key: string,
    options?: { maxBytes?: number; abortSignal?: AbortSignal },
  ): Promise<Buffer> {
    const maxBytes = options?.maxBytes ?? getMaxAdmissionArchiveObjectBytes();
    const client = this.getClient(cfg);
    const resp = await client.send(
      new GetObjectCommand({
        Bucket: cfg.bucket,
        Key: normalizeObjectKey(key),
      }),
      options?.abortSignal ? { abortSignal: options.abortSignal } : undefined,
    );
    if (typeof resp.ContentLength === 'number') {
      assertAdmissionArchiveObjectSize(
        resp.ContentLength,
        'Admission archive object',
        maxBytes,
      );
    }
    return readS3StreamToBuffer(resp.Body, maxBytes);
  }

  async archiveObjectExists(
    cfg: AdmissionArchiveRuntimeConfig,
    key: string,
    options?: { abortSignal?: AbortSignal },
  ): Promise<boolean> {
    const client = this.getClient(cfg);
    try {
      await client.send(
        new HeadObjectCommand({
          Bucket: cfg.bucket,
          Key: normalizeObjectKey(key),
        }),
        options?.abortSignal ? { abortSignal: options.abortSignal } : undefined,
      );
      return true;
    } catch (err) {
      if (isS3NotFoundError(err)) {
        return false;
      }
      throw err;
    }
  }

  async getArchiveObjectLastModified(
    cfg: AdmissionArchiveRuntimeConfig,
    key: string,
    options?: { abortSignal?: AbortSignal },
  ): Promise<Date | null> {
    const client = this.getClient(cfg);
    try {
      const resp = await client.send(
        new HeadObjectCommand({
          Bucket: cfg.bucket,
          Key: normalizeObjectKey(key),
        }),
        options?.abortSignal ? { abortSignal: options.abortSignal } : undefined,
      );
      return resp.LastModified instanceof Date ? resp.LastModified : null;
    } catch (err) {
      if (isS3NotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async listArchiveKeysByPrefix(
    cfg: AdmissionArchiveRuntimeConfig,
    prefix: string,
    options?: { abortSignal?: AbortSignal },
  ): Promise<string[]> {
    const client = this.getClient(cfg);
    const items = await listPrivateObjects(
      client,
      cfg.bucket,
      prefix,
      options,
    );
    return items.map((item) => item.key);
  }

  async downloadArchiveObjectIfExists(
    cfg: AdmissionArchiveRuntimeConfig,
    key: string,
    options?: { maxBytes?: number; abortSignal?: AbortSignal },
  ): Promise<Buffer | null> {
    const maxBytes = options?.maxBytes ?? getMaxAdmissionArchiveObjectBytes();
    const client = this.getClient(cfg);
    try {
      const resp = await client.send(
        new GetObjectCommand({
          Bucket: cfg.bucket,
          Key: normalizeObjectKey(key),
        }),
        options?.abortSignal ? { abortSignal: options.abortSignal } : undefined,
      );
      if (typeof resp.ContentLength === 'number') {
        assertAdmissionArchiveObjectSize(
          resp.ContentLength,
          'Admission archive object',
          maxBytes,
        );
      }
      return readS3StreamToBuffer(resp.Body, maxBytes);
    } catch (err) {
      if (isS3NotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  private async enumerateExactObjectVersions(
    client: S3Client,
    bucket: string,
    exactKey: string,
    abortSignal?: AbortSignal,
  ): Promise<Array<{ versionId: string }>> {
    const targets: Array<{ versionId: string }> = [];
    let keyMarker: string | undefined;
    let versionIdMarker: string | undefined;

    for (let page = 0; page < 1000; page += 1) {
      const resp = await client.send(
        new ListObjectVersionsCommand({
          Bucket: bucket,
          Prefix: exactKey,
          KeyMarker: keyMarker,
          VersionIdMarker: versionIdMarker,
        }),
        abortSignal ? { abortSignal } : undefined,
      );
      for (const entry of resp.Versions ?? []) {
        if (entry.Key === exactKey && entry.VersionId) {
          targets.push({ versionId: entry.VersionId });
        }
      }
      for (const marker of resp.DeleteMarkers ?? []) {
        if (marker.Key === exactKey && marker.VersionId) {
          targets.push({ versionId: marker.VersionId });
        }
      }
      if (!resp.IsTruncated) {
        return targets;
      }
      const nextKeyMarker = resp.NextKeyMarker;
      const nextVersionIdMarker = resp.NextVersionIdMarker;
      if (
        (!nextKeyMarker && !nextVersionIdMarker) ||
        (nextKeyMarker === keyMarker && nextVersionIdMarker === versionIdMarker)
      ) {
        throw new Error(
          'B2 ListObjectVersions pagination stalled while IsTruncated=true; failing closed.',
        );
      }
      keyMarker = nextKeyMarker;
      versionIdMarker = nextVersionIdMarker;
    }

    throw new Error(
      'B2 ListObjectVersions exceeded maximum pagination limit (1000 pages); failing closed.',
    );
  }

  async deleteArchivePair(
    cfg: AdmissionArchiveRuntimeConfig,
    keys: { archiveKey?: string | null; sidecarKey?: string | null },
    options?: { abortSignal?: AbortSignal },
  ): Promise<DeleteArchivePairResult> {
    return this.deleteAndVerifyExactKeys(
      cfg,
      [keys.archiveKey, keys.sidecarKey].filter(
        (k): k is string => typeof k === 'string' && k.trim().length > 0,
      ),
      options,
    );
  }

  async deleteAndVerifyExactKeys(
    cfg: AdmissionArchiveRuntimeConfig,
    rawKeys: readonly string[],
    options?: { abortSignal?: AbortSignal },
  ): Promise<DeleteArchivePairResult> {
    const client = this.getClient(cfg);
    const deletedKeys: string[] = [];
    const failedKeys: Array<{ key: string; error: string }> = [];
    let deletedVersionsCount = 0;

    const uniqueKeys = Array.from(
      new Set(
        rawKeys
          .map((k) => k?.trim())
          .filter((k): k is string => Boolean(k))
          .map((k) => normalizeObjectKey(k)),
      ),
    );

    for (const key of uniqueKeys) {
      let versionsDeletedForKey = 0;
      let keyFailed = false;
      let lastKeyError = '';

      try {
        const targets = await this.enumerateExactObjectVersions(
          client,
          cfg.bucket,
          key,
          options?.abortSignal,
        );

        // Permanently delete every exact-match version and delete marker.
        // Never fall back to unversioned DeleteObject (on Backblaze B2 that only
        // inserts a hide marker and cannot prove permanent removal).
        for (const target of targets) {
          try {
            await client.send(
              new DeleteObjectCommand({
                Bucket: cfg.bucket,
                Key: key,
                VersionId: target.versionId,
              }),
              options?.abortSignal
                ? { abortSignal: options.abortSignal }
                : undefined,
            );
            versionsDeletedForKey += 1;
            deletedVersionsCount += 1;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            keyFailed = true;
            lastKeyError = msg;
            this.logger.error(
              `Failed permanently deleting archive object version in bucket="${cfg.bucket}": ${msg}`,
            );
          }
        }

        if (keyFailed) {
          failedKeys.push({ key, error: lastKeyError });
          continue;
        }

        // Re-enumerate to independently verify zero versions or delete markers remain.
        // Also confirms absence idempotently when the object was already removed.
        const remaining = await this.enumerateExactObjectVersions(
          client,
          cfg.bucket,
          key,
          options?.abortSignal,
        );
        if (remaining.length > 0) {
          const msg = `Post-delete verification failed: ${String(remaining.length)} object version(s)/marker(s) still remain in B2.`;
          failedKeys.push({ key, error: msg });
          this.logger.error(
            `Archive permanent delete verification failed in bucket="${cfg.bucket}": remaining=${String(remaining.length)}`,
          );
          continue;
        }

        deletedKeys.push(key);
        this.logger.log(
          `Permanently deleted and verified archive object in bucket="${cfg.bucket}" (${String(versionsDeletedForKey)} version(s)/marker(s) removed, 0 remaining).`,
        );
      } catch (listErr) {
        const listMsg =
          listErr instanceof Error ? listErr.message : String(listErr);
        // Fail closed: do NOT issue unversioned DeleteObject or report success.
        failedKeys.push({
          key,
          error: `Version enumeration/verification failed (fail-closed): ${listMsg}`,
        });
        this.logger.error(
          `B2 permanent deletion failed closed in bucket="${cfg.bucket}" (no hide-marker fallback): ${listMsg}`,
        );
      }
    }

    return {
      deletedKeys,
      deletedVersionsCount,
      failedKeys,
    };
  }
}
