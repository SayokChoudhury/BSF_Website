import {
  CreateBucketCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  ListObjectVersionsCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';
import { getBackendEnv } from '../../config/env.schema.js';
import {
  assertPrivateInvoiceBucket,
  buildInvoiceStatementObjectKey,
  createPrivateInvoicePresignedUrl,
  deletePrivateObject,
  downloadPrivateObjectBuffer,
  ensurePrivateBucketExists,
  fetchMediaObjectAsDataUri,
  type HeadStatementObjectResult,
  headPrivateStatementObject,
  isPrivatePatientPhotoKey,
  type ListedS3Object,
  listPrivateObjects,
  MAX_PATIENT_PHOTO_FETCH_BYTES,
  normalizeObjectKey,
  resolveMediaKeyFromUrlOrKey,
  uploadPrivateStatementPdfFile,
} from './invoice-s3.util.js';

export interface UploadObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
  cacheControl?: string;
}

export interface UploadObjectResult {
  key: string;
  publicUrl: string;
}

/**
 * S3-compatible object storage client targeting RustFS in local dev
 * and Cloudflare R2 / Supabase Storage in production.
 */
@Injectable()
export class ObjectStorageService {
  private readonly logger = new Logger(ObjectStorageService.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly invoiceBucket: string;
  private readonly invoicePresignTtlSeconds: number;
  private readonly publicBaseUrl: string;
  private readonly isDevelopment: boolean;
  private bucketEnsured = false;
  private invoiceBucketEnsured = false;

  constructor() {
    const env = getBackendEnv();
    this.bucket = env.STORAGE_BUCKET;
    this.invoiceBucket = assertPrivateInvoiceBucket(
      env.STORAGE_INVOICE_BUCKET,
      env.STORAGE_BUCKET,
    );
    this.invoicePresignTtlSeconds = env.STORAGE_INVOICE_PRESIGN_TTL_SECONDS;
    this.publicBaseUrl = env.STORAGE_PUBLIC_BASE_URL.replace(/\/+$/, '');
    this.isDevelopment = env.NODE_ENV !== 'production';

    this.client = new S3Client({
      region: env.STORAGE_REGION,
      endpoint: env.STORAGE_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.STORAGE_ACCESS_KEY,
        secretAccessKey: env.STORAGE_SECRET_KEY,
      },
    });
  }

  getMediaBucket(): string {
    return this.bucket;
  }

  getInvoiceBucket(): string {
    return this.invoiceBucket;
  }

  buildInvoiceObjectKey(input: {
    environment: string;
    billingYearMonth: string | null;
    periodEnd?: Date | string | null;
    statementId: string;
    patientName?: string | null;
    patientId?: string | null;
    versionNumber: number;
    isFinalSettlement?: boolean;
  }): string {
    return buildInvoiceStatementObjectKey(input);
  }

  async headPrivateInvoiceObject(
    key: string,
    bucket = this.invoiceBucket,
  ): Promise<HeadStatementObjectResult> {
    const safeBucket = assertPrivateInvoiceBucket(bucket, this.bucket);
    return headPrivateStatementObject(this.client, safeBucket, key);
  }

  async uploadPrivateInvoicePdfFile(input: {
    bucket?: string;
    key: string;
    filePath: string;
    sha256Checksum: string;
  }): Promise<{ bucket: string; key: string; sizeBytes: number; sha256Checksum: string }> {
    const safeBucket = assertPrivateInvoiceBucket(
      input.bucket ?? this.invoiceBucket,
      this.bucket,
    );
    await this.ensurePrivateInvoiceBucketExists(safeBucket);

    const verified = await uploadPrivateStatementPdfFile(this.client, {
      bucket: safeBucket,
      key: input.key,
      filePath: input.filePath,
      sha256Checksum: input.sha256Checksum,
      contentType: 'application/pdf',
    });

    return {
      bucket: safeBucket,
      key: input.key.replace(/^\/+/, ''),
      sizeBytes: verified.sizeBytes,
      sha256Checksum: verified.sha256Checksum,
    };
  }

  async downloadPrivateInvoicePdfBuffer(
    key: string,
    bucket = this.invoiceBucket,
  ): Promise<Buffer> {
    const safeBucket = assertPrivateInvoiceBucket(bucket, this.bucket);
    return downloadPrivateObjectBuffer(this.client, safeBucket, key);
  }

  async createInvoicePresignedDownloadUrl(input: {
    bucket?: string;
    key: string;
    filename: string;
    expiresInSeconds?: number;
  }): Promise<{ url: string; expiresInSeconds: number }> {
    const safeBucket = assertPrivateInvoiceBucket(
      input.bucket ?? this.invoiceBucket,
      this.bucket,
    );
    return createPrivateInvoicePresignedUrl(this.client, {
      bucket: safeBucket,
      key: input.key,
      filename: input.filename,
      expiresInSeconds: input.expiresInSeconds ?? this.invoicePresignTtlSeconds,
    });
  }

  async fetchMediaObjectAsDataUri(
    key: string | null,
    options?: { allowIcon?: boolean; fallbackUrl?: string | null },
  ): Promise<string | null> {
    const resolvedKey = resolveMediaKeyFromUrlOrKey(
      key,
      options?.fallbackUrl,
      this.bucket,
    );
    if (!resolvedKey) {
      if (key || options?.fallbackUrl) {
        this.logger.warn(
          `Unable to resolve media object key for bucket="${this.bucket}"`,
        );
      }
      return null;
    }
    const targetBucket = isPrivatePatientPhotoKey(resolvedKey)
      ? this.invoiceBucket
      : this.bucket;
    try {
      const result = await fetchMediaObjectAsDataUri(
        this.client,
        targetBucket,
        resolvedKey,
        { allowIcon: options?.allowIcon },
      );
      if (!result) {
        this.logger.warn(
          `Media object key="${resolvedKey}" in bucket="${targetBucket}" has unsupported or empty image payload`,
        );
      }
      return result;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to fetch media object key="${resolvedKey}" from bucket="${targetBucket}": ${msg}`,
      );
      return null;
    }
  }

  /**
   * Stores an optimized patient photograph strictly inside the private invoice/patient-records
   * bucket (`patient-photos/`), never returning a public URL.
   */
  async uploadPrivatePatientPhoto(input: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<{ bucket: string; key: string }> {
    const safeBucket = assertPrivateInvoiceBucket(
      this.invoiceBucket,
      this.bucket,
    );
    await this.ensurePrivateInvoiceBucketExists(safeBucket);
    const normalizedKey = normalizeObjectKey(input.key);

    await this.client.send(
      new PutObjectCommand({
        Bucket: safeBucket,
        Key: normalizedKey,
        Body: input.body,
        ContentType: input.contentType,
        CacheControl: 'private, max-age=3600',
      }),
    );

    return {
      bucket: safeBucket,
      key: normalizedKey,
    };
  }

  /**
   * Fetches an authenticated patient photograph buffer from the private bucket (or legacy
   * public bucket prior to Phase D migration).
   */
  async fetchPrivatePatientPhotoBuffer(
    key: string | null,
    fallbackUrl?: string | null,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    const resolvedKey = resolveMediaKeyFromUrlOrKey(
      key,
      fallbackUrl,
      this.bucket,
    );
    if (!resolvedKey) {
      return null;
    }
    const targetBucket = isPrivatePatientPhotoKey(resolvedKey)
      ? this.invoiceBucket
      : this.bucket;

    const buffer = await downloadPrivateObjectBuffer(
      this.client,
      targetBucket,
      resolvedKey,
      MAX_PATIENT_PHOTO_FETCH_BYTES,
    );
    const detected = await fileTypeFromBuffer(buffer);
    const contentType =
      detected?.mime && detected.mime.startsWith('image/')
        ? detected.mime
        : 'image/webp';
    return { buffer, contentType };
  }

  /**
   * Deletes a patient photograph from whichever bucket holds it (`patient-photos/` in the
   * private bucket, or legacy `admissions/patients/` in the public media bucket).
   */
  async deletePatientPhotoObject(key: string): Promise<void> {
    const normalizedKey = normalizeObjectKey(key);
    if (!isPrivatePatientPhotoKey(normalizedKey)) {
      await this.deleteObject(normalizedKey);
      return;
    }

    const safeBucket = assertPrivateInvoiceBucket(
      this.invoiceBucket,
      this.bucket,
    );
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: safeBucket,
          Key: normalizedKey,
        }),
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to delete private patient photo "${normalizedKey}" from bucket "${safeBucket}": ${msg}`,
      );
    }
  }

  /**
   * Deletes and verifies removal of a patient photograph (private or legacy media).
   * Throws on failure so callers cannot report success with an orphaned photo.
   */
  async deletePatientPhotoObjectStrict(key: string): Promise<void> {
    const normalizedKey = normalizeObjectKey(key);
    if (!isPrivatePatientPhotoKey(normalizedKey)) {
      await this.deleteAndVerifyMediaObject(normalizedKey);
      return;
    }
    const safeBucket = assertPrivateInvoiceBucket(
      this.invoiceBucket,
      this.bucket,
    );
    await this.deleteAndVerifyPrivateInvoiceObject(normalizedKey, safeBucket);
  }

  buildPublicUrl(key: string): string {
    const normalizedKey = key.replace(/^\/+/, '');
    return `${this.publicBaseUrl}/${normalizedKey}`;
  }

  async uploadObject(input: UploadObjectInput): Promise<UploadObjectResult> {
    await this.ensureBucketExists();
    const normalizedKey = input.key.replace(/^\/+/, '');

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: normalizedKey,
        Body: input.body,
        ContentType: input.contentType,
        CacheControl:
          input.cacheControl ?? 'public, max-age=31536000, immutable',
      }),
    );

    return {
      key: normalizedKey,
      publicUrl: this.buildPublicUrl(normalizedKey),
    };
  }

  async listPrivateInvoiceObjects(
    prefix: string,
    bucket = this.invoiceBucket,
  ): Promise<ListedS3Object[]> {
    const safeBucket = assertPrivateInvoiceBucket(bucket, this.bucket);
    return listPrivateObjects(this.client, safeBucket, prefix);
  }

  private isVersioningUnsupportedError(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const rec = err as { name?: unknown; Code?: unknown; code?: unknown; $metadata?: { httpStatusCode?: number } };
    const code = String(rec.name ?? rec.Code ?? rec.code ?? '');
    return (
      code === 'NotImplemented' ||
      code === 'NotSupported' ||
      code === 'MethodNotAllowed' ||
      code === 'UnsupportedOperation' ||
      rec.$metadata?.httpStatusCode === 501
    );
  }

  private async permanentlyDeleteAllObjectVersions(
    bucket: string,
    normalizedKey: string,
  ): Promise<void> {
    let keyMarker: string | undefined;
    let versionIdMarker: string | undefined;
    let deletedAnyVersion = false;

    try {
      for (let page = 0; page < 100; page += 1) {
        const listed = await this.client.send(
          new ListObjectVersionsCommand({
            Bucket: bucket,
            Prefix: normalizedKey,
            ...(keyMarker ? { KeyMarker: keyMarker } : {}),
            ...(versionIdMarker ? { VersionIdMarker: versionIdMarker } : {}),
          }),
        );
        const exactVersions = [
          ...(listed.Versions ?? []),
          ...(listed.DeleteMarkers ?? []),
        ].filter((entry) => entry.Key === normalizedKey);

        for (const entry of exactVersions) {
          await this.client.send(
            new DeleteObjectCommand({
              Bucket: bucket,
              Key: normalizedKey,
              ...(entry.VersionId ? { VersionId: entry.VersionId } : {}),
            }),
          );
          deletedAnyVersion = true;
        }

        if (!listed.IsTruncated) {
          break;
        }
        keyMarker = listed.NextKeyMarker;
        versionIdMarker = listed.NextVersionIdMarker;
        if (!keyMarker) {
          throw new Error(
            `S3 ListObjectVersions returned IsTruncated=true without NextKeyMarker for "${normalizedKey}" in bucket "${bucket}".`,
          );
        }
      }
      if (!deletedAnyVersion) {
        await deletePrivateObject(this.client, bucket, normalizedKey);
      }
    } catch (err) {
      if (this.isVersioningUnsupportedError(err)) {
        await deletePrivateObject(this.client, bucket, normalizedKey);
        return;
      }
      throw err;
    }
  }

  async deleteAndVerifyPrivateInvoiceObject(
    key: string,
    bucket = this.invoiceBucket,
  ): Promise<void> {
    const safeBucket = assertPrivateInvoiceBucket(bucket, this.bucket);
    const normalizedKey = normalizeObjectKey(key);
    await this.permanentlyDeleteAllObjectVersions(safeBucket, normalizedKey);
    const after = await headPrivateStatementObject(
      this.client,
      safeBucket,
      normalizedKey,
    );
    if (after.exists) {
      throw new Error(
        `Post-delete verification failed: private object still exists in bucket "${safeBucket}".`,
      );
    }
  }

  async deleteAndVerifyMediaObject(key: string): Promise<void> {
    const normalizedKey = normalizeObjectKey(key);
    await this.permanentlyDeleteAllObjectVersions(this.bucket, normalizedKey);
    const after = await headPrivateStatementObject(
      this.client,
      this.bucket,
      normalizedKey,
    );
    if (after.exists) {
      throw new Error(
        `Post-delete verification failed: media object still exists in bucket "${this.bucket}".`,
      );
    }
  }

  async deleteObject(key: string): Promise<void> {
    const normalizedKey = key.replace(/^\/+/, '');
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: normalizedKey,
        }),
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to delete object "${normalizedKey}" from bucket "${this.bucket}": ${msg}`,
      );
    }
  }

  private async ensurePrivateInvoiceBucketExists(bucket: string): Promise<void> {
    if (this.invoiceBucketEnsured && bucket === this.invoiceBucket) {
      return;
    }
    // Strictly private: never invokes applyPublicReadPolicyBestEffort on invoice buckets.
    await ensurePrivateBucketExists(this.client, bucket, this.isDevelopment);
    if (bucket === this.invoiceBucket) {
      this.invoiceBucketEnsured = true;
    }
  }

  private async ensureBucketExists(): Promise<void> {
    if (this.bucketEnsured) {
      return;
    }

    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketEnsured = true;
      return;
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.logger.log(`Created S3 bucket "${this.bucket}"`);

      if (this.isDevelopment) {
        await this.applyPublicReadPolicyBestEffort();
      }
      this.bucketEnsured = true;
    }
  }

  private async applyPublicReadPolicyBestEffort(): Promise<void> {
    const policy = JSON.stringify({
      Version: '2012-10-17',
      Statement: [
        {
          Sid: 'PublicReadGetObject',
          Effect: 'Allow',
          Principal: '*',
          Action: ['s3:GetObject'],
          Resource: [`arn:aws:s3:::${this.bucket}/*`],
        },
      ],
    });

    try {
      await this.client.send(
        new PutBucketPolicyCommand({
          Bucket: this.bucket,
          Policy: policy,
        }),
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.debug(
        `Skipping dev public-read bucket policy for "${this.bucket}": ${msg}`,
      );
    }
  }
}
