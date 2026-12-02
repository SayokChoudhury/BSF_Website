import {
  CreateBucketCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import { getBackendEnv } from '../../config/env.schema.js';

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
  private readonly publicBaseUrl: string;
  private readonly isDevelopment: boolean;
  private bucketEnsured = false;

  constructor() {
    const env = getBackendEnv();
    this.bucket = env.STORAGE_BUCKET;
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
