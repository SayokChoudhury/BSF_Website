import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import {
  MAX_STATEMENT_PDF_BYTES,
  normalizeObjectKey,
  readS3StreamToBuffer,
} from '../storage/invoice-s3.util.js';
import { parseAdmissionArchiveEncryptionKey } from './admission-archive-crypto.util.js';

export function assertPrivateArchiveBucket(
  archiveBucket: string,
  mediaBucket?: string,
  invoiceBucket?: string,
): string {
  const normalized = archiveBucket.trim();
  if (!normalized) {
    throw new Error(
      '[Admission Archive Blocked] Private archive S3/B2 bucket is empty.',
    );
  }
  if (
    (mediaBucket && normalized === mediaBucket.trim()) ||
    (invoiceBucket && normalized === invoiceBucket.trim()) ||
    normalized.endsWith('-media') ||
    normalized.endsWith('-invoices')
  ) {
    throw new Error(
      `[Admission Archive Blocked] Bucket "${normalized}" cannot store encrypted admission archives; configure a dedicated private Backblaze B2 archive bucket (e.g. bsf-patient-admission-archive-preprod).`,
    );
  }
  return normalized;
}

export function buildAdmissionArchiveKeys(input: {
  environment: 'preprod' | 'production';
  dischargeDate: Date;
  patientId: string;
  episodeId: string;
}): {
  archiveKey: string;
  sidecarKey: string;
} {
  const ist = new Date(input.dischargeDate.getTime() + 330 * 60 * 1000);
  const year = String(ist.getUTCFullYear());
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const safePatientId =
    input.patientId.trim().replace(/[^A-Za-z0-9._-]/g, '_') || 'PATIENT';
  const safeEpisodeId = input.episodeId.trim().replace(/[^A-Za-z0-9-]/g, '');
  const base = `archives/${input.environment}/${year}/${month}/${safePatientId}_${safeEpisodeId}`;
  return {
    archiveKey: `${base}/admission.sql.zst.enc`,
    sidecarKey: `${base}/metadata.json.enc`,
  };
}

export interface AdmissionArchiveRuntimeConfig {
  environment: 'preprod' | 'production';
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  encryptionKey: Buffer;
}

@Injectable()
export class AdmissionArchiveStorageService {
  private readonly logger = new Logger(AdmissionArchiveStorageService.name);
  private client: S3Client | null = null;
  private cachedConfigKey = '';
  private ensuredBucket: string | null = null;

  loadConfig(env: NodeJS.ProcessEnv = process.env): AdmissionArchiveRuntimeConfig {
    const nodeEnv = env.NODE_ENV ?? 'development';
    const environment: 'preprod' | 'production' =
      nodeEnv === 'production' &&
      (env.BSF_ACTIVE_TARGET_ENVIRONMENT === 'production' ||
        env.ADMISSION_ARCHIVE_S3_BUCKET?.includes('-prod'))
        ? 'production'
        : 'preprod';

    const mediaBucket = env.STORAGE_BUCKET ?? env.BSF_SUPABASE_MEDIA_BUCKET;
    const invoiceBucket =
      env.STORAGE_INVOICE_BUCKET ?? env.BSF_SUPABASE_INVOICE_BUCKET;
    const rawBucket =
      env.ADMISSION_ARCHIVE_S3_BUCKET?.trim() ||
      (environment === 'production'
        ? 'bsf-patient-admission-archive-prod'
        : 'bsf-patient-admission-archive-preprod');
    const bucket = assertPrivateArchiveBucket(
      rawBucket,
      mediaBucket,
      invoiceBucket,
    );

    const endpoint = (
      env.ADMISSION_ARCHIVE_S3_ENDPOINT ||
      env.BACKUP_S3_ENDPOINT ||
      env.STORAGE_ENDPOINT ||
      ''
    ).trim();
    const region = (
      env.ADMISSION_ARCHIVE_S3_REGION ||
      env.BACKUP_S3_REGION ||
      env.STORAGE_REGION ||
      'us-east-1'
    ).trim();
    const accessKeyId = (
      env.ADMISSION_ARCHIVE_S3_ACCESS_KEY ||
      env.BACKUP_S3_ACCESS_KEY ||
      env.STORAGE_ACCESS_KEY ||
      ''
    ).trim();
    const secretAccessKey = (
      env.ADMISSION_ARCHIVE_S3_SECRET_KEY ||
      env.BACKUP_S3_SECRET_KEY ||
      env.STORAGE_SECRET_KEY ||
      ''
    ).trim();
    const rawEncKey = (
      env.ADMISSION_ARCHIVE_ENCRYPTION_KEY ||
      env.BACKUP_ENCRYPTION_KEY ||
      ''
    ).trim();

    if (!endpoint || !accessKeyId || !secretAccessKey || !rawEncKey) {
      throw new Error(
        '[Admission Archive Config Blocked] Configure ADMISSION_ARCHIVE_ENCRYPTION_KEY and Backblaze B2 ADMISSION_ARCHIVE_S3_* (or BACKUP_S3_*).',
      );
    }

    return {
      environment,
      bucket,
      endpoint,
      region,
      accessKeyId,
      secretAccessKey,
      encryptionKey: parseAdmissionArchiveEncryptionKey(rawEncKey),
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
    },
  ): Promise<void> {
    const client = this.getClient(cfg);
    if (this.ensuredBucket !== cfg.bucket) {
      try {
        await client.send(new HeadBucketCommand({ Bucket: cfg.bucket }));
      } catch (err) {
        if ((process.env.NODE_ENV ?? 'development') === 'production') {
          throw err;
        }
        await client.send(new CreateBucketCommand({ Bucket: cfg.bucket }));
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
      );
      const head = await client.send(
        new HeadObjectCommand({ Bucket: cfg.bucket, Key: item.key }),
      );
      if (
        !head.ContentLength ||
        head.ContentLength !== item.body.byteLength
      ) {
        throw new Error(
          `B2 HeadObject verification failed for archive object key="${item.key}".`,
        );
      }
    }
  }

  async downloadArchiveObject(
    cfg: AdmissionArchiveRuntimeConfig,
    key: string,
  ): Promise<Buffer> {
    const client = this.getClient(cfg);
    const resp = await client.send(
      new GetObjectCommand({
        Bucket: cfg.bucket,
        Key: normalizeObjectKey(key),
      }),
    );
    return readS3StreamToBuffer(resp.Body, MAX_STATEMENT_PDF_BYTES);
  }

  async deleteArchivePair(
    cfg: AdmissionArchiveRuntimeConfig,
    keys: { archiveKey?: string | null; sidecarKey?: string | null },
  ): Promise<void> {
    const client = this.getClient(cfg);
    for (const key of [keys.archiveKey, keys.sidecarKey]) {
      if (!key) continue;
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: cfg.bucket,
            Key: normalizeObjectKey(key),
          }),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Failed deleting archive object key="${key}" from bucket="${cfg.bucket}": ${msg}`,
        );
      }
    }
  }
}
