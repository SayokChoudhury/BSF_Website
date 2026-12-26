import { S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import {
  assertPrivateInvoiceBucket,
  buildInvoiceStatementObjectKey,
  deletePrivateObject,
  downloadPrivateObjectBuffer,
  ensurePrivateBucketExists,
  fetchMediaObjectAsDataUri,
  headPrivateStatementObject,
  isPrivatePatientPhotoKey,
  listPrivateObjects,
  resolveMediaKeyFromUrlOrKey,
  uploadPrivateStatementPdfFile,
} from '../infrastructure/storage/invoice-s3.util.js';
import type {
  StatementArtifactObjectHead,
  StatementArtifactStorage,
  StatementArtifactUploadInput,
} from './statement-artifact-storage.interface.js';
import { loadWorkerEnv, type WorkerEnvConfig } from './worker-env.js';

/**
 * Live S3-compatible private invoice adapter (Supabase S3 in Pre-Prod/Prod, RustFS locally).
 * Reuses shared invoice-s3.util primitives for streaming upload, HeadObject SHA-256 verification,
 * and private bucket safety assertions.
 */
@Injectable()
export class SupabaseStatementArtifactStorage
  implements StatementArtifactStorage
{
  private readonly logger = new Logger(SupabaseStatementArtifactStorage.name);
  private client: S3Client | null = null;
  private cachedEnv: WorkerEnvConfig | null = null;
  private readonly ensuredBuckets = new Set<string>();

  get defaultInvoiceBucket(): string {
    const env = loadWorkerEnv();
    const candidate =
      env.invoiceBucket ??
      (env.nodeEnv === 'production'
        ? 'bsf-prod-invoices'
        : 'bsf-preprod-invoices');
    return assertPrivateInvoiceBucket(candidate, env.mediaBucket);
  }

  buildStatementObjectKey(input: {
    environment: string;
    billingYearMonth: string | null;
    periodStart?: Date | string | null;
    periodEnd?: Date | string | null;
    periodType?: string | null;
    statementId: string;
    patientName?: string | null;
    patientId?: string | null;
    episodeSequence?: number | null;
    versionNumber: number;
    isFinalSettlement?: boolean;
  }): string {
    return buildInvoiceStatementObjectKey(input);
  }

  async deleteStatementObject(bucket: string, key: string): Promise<void> {
    const { client, env } = this.getClient();
    const safeBucket = assertPrivateInvoiceBucket(bucket, env.mediaBucket);
    await deletePrivateObject(client, safeBucket, key);
  }

  async deleteAndVerifyStatementObject(
    bucket: string,
    key: string,
  ): Promise<void> {
    const { client, env } = this.getClient();
    const safeBucket = assertPrivateInvoiceBucket(bucket, env.mediaBucket);
    await deletePrivateObject(client, safeBucket, key);
    const after = await headPrivateStatementObject(client, safeBucket, key);
    if (after.exists) {
      throw new Error(
        `Post-delete verification failed: statement PDF still exists in bucket "${safeBucket}".`,
      );
    }
  }

  async listStatementObjects(bucket: string, prefix: string) {
    const { client, env } = this.getClient();
    const safeBucket = assertPrivateInvoiceBucket(bucket, env.mediaBucket);
    return listPrivateObjects(client, safeBucket, prefix);
  }

  async headStatementObject(
    bucket: string,
    key: string,
  ): Promise<StatementArtifactObjectHead> {
    const { client, env } = this.getClient();
    const safeBucket = assertPrivateInvoiceBucket(bucket, env.mediaBucket);
    return headPrivateStatementObject(client, safeBucket, key);
  }

  async uploadStatementPdfFile(
    input: StatementArtifactUploadInput,
  ): Promise<void> {
    const { client, env } = this.getClient();
    const safeBucket = assertPrivateInvoiceBucket(
      input.bucket,
      env.mediaBucket,
    );

    if (!this.ensuredBuckets.has(safeBucket)) {
      await ensurePrivateBucketExists(
        client,
        safeBucket,
        env.nodeEnv !== 'production',
      );
      this.ensuredBuckets.add(safeBucket);
    }

    await uploadPrivateStatementPdfFile(client, {
      bucket: safeBucket,
      key: input.key,
      filePath: input.filePath,
      sha256Checksum: input.sha256Checksum,
      contentType: input.contentType,
    });
  }

  async downloadStatementPdfBuffer(
    bucket: string,
    key: string,
  ): Promise<Buffer> {
    const { client, env } = this.getClient();
    const safeBucket = assertPrivateInvoiceBucket(bucket, env.mediaBucket);
    return downloadPrivateObjectBuffer(client, safeBucket, key);
  }

  async fetchPatientPhotoDataUri(
    patientPhotoKey: string | null,
    patientPhotoUrl: string | null,
  ): Promise<string | null> {
    let resolvedKey: string | null = null;
    let bucketName = 'unconfigured';
    try {
      const { client, env } = this.getClient();
      resolvedKey = resolveMediaKeyFromUrlOrKey(
        patientPhotoKey,
        patientPhotoUrl,
        env.mediaBucket,
      );
      if (!resolvedKey) {
        if (patientPhotoKey || patientPhotoUrl) {
          this.logger.warn(
            `Unable to resolve worker media object key for bucket="${env.mediaBucket ?? 'unconfigured'}"`,
          );
        }
        return null;
      }

      const usePrivateBucket = isPrivatePatientPhotoKey(resolvedKey);
      const targetBucket = usePrivateBucket
        ? this.defaultInvoiceBucket
        : env.mediaBucket;
      if (!targetBucket) {
        this.logger.warn(
          'Skipping worker S3 media fetch: BSF_SUPABASE_MEDIA_BUCKET / STORAGE_BUCKET is not set.',
        );
        return null;
      }
      bucketName = targetBucket;

      const dataUri = await fetchMediaObjectAsDataUri(
        client,
        targetBucket,
        resolvedKey,
        { allowIcon: !usePrivateBucket },
      );
      if (!dataUri) {
        this.logger.warn(
          `Worker media object key="${resolvedKey}" in bucket="${bucketName}" returned unsupported or empty image payload`,
        );
      }
      return dataUri;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Worker failed to fetch media object key="${resolvedKey ?? 'unknown'}" from bucket="${bucketName}": ${msg}`,
      );
      return null;
    }
  }

  private getClient(): { client: S3Client; env: WorkerEnvConfig } {
    const env = loadWorkerEnv();
    const credsChanged =
      !this.cachedEnv ||
      this.cachedEnv.s3Endpoint !== env.s3Endpoint ||
      this.cachedEnv.s3Region !== env.s3Region ||
      this.cachedEnv.s3AccessKeyId !== env.s3AccessKeyId ||
      this.cachedEnv.s3SecretAccessKey !== env.s3SecretAccessKey;

    if (this.client && !credsChanged) {
      return { client: this.client, env };
    }

    if (
      !env.s3Endpoint ||
      !env.s3Region ||
      !env.s3AccessKeyId ||
      !env.s3SecretAccessKey
    ) {
      throw new Error(
        '[Worker Storage Config Blocked] BSF_SUPABASE_S3_ENDPOINT, BSF_SUPABASE_S3_REGION, BSF_SUPABASE_S3_ACCESS_KEY_ID, and BSF_SUPABASE_S3_SECRET_ACCESS_KEY (or STORAGE_* equivalents) must be configured.',
      );
    }

    this.cachedEnv = env;
    this.client = new S3Client({
      region: env.s3Region,
      endpoint: env.s3Endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.s3AccessKeyId,
        secretAccessKey: env.s3SecretAccessKey,
      },
    });
    return { client: this.client, env };
  }
}
