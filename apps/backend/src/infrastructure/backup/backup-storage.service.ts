import { createReadStream, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type _Object,
} from '@aws-sdk/client-s3';
import type { BackupEnvConfig } from '../../config/backup-env.js';

export interface StoredBackupObject {
  key: string;
  sizeBytes: number;
  lastModified: Date;
}

/**
 * Private S3-compatible object storage adapter strictly scoped to the backup bucket
 * (e.g., Backblaze B2 `bsf-db-backups`, Supabase private S3 bucket, or local RustFS).
 * Intentionally NEVER configures public-read bucket policies.
 */
export class BackupStorageService {
  private readonly client: S3Client;
  private readonly bucket: string;
  private bucketEnsured = false;

  constructor(config: BackupEnvConfig, clientOverride?: S3Client) {
    this.bucket = config.s3Bucket;
    this.client =
      clientOverride ??
      new S3Client({
        region: config.s3Region,
        endpoint: config.s3Endpoint,
        forcePathStyle: true,
        credentials: {
          accessKeyId: config.s3AccessKey,
          secretAccessKey: config.s3SecretKey,
        },
      });
  }

  async ensurePrivateBucketExists(): Promise<void> {
    if (this.bucketEnsured) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketEnsured = true;
    } catch {
      // Best-effort creation for local RustFS; managed cloud buckets (B2/Supabase) are pre-created privately.
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.bucketEnsured = true;
    }
  }

  async uploadFile(
    key: string,
    filePath: string,
    contentType: string,
  ): Promise<void> {
    await this.ensurePrivateBucketExists();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key.replace(/^\/+/, ''),
        Body: createReadStream(filePath),
        ContentType: contentType,
        CacheControl: 'private, no-store',
      }),
    );
  }

  async uploadBuffer(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.ensurePrivateBucketExists();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key.replace(/^\/+/, ''),
        Body: body,
        ContentType: contentType,
        CacheControl: 'private, no-store',
      }),
    );
  }

  async downloadToFile(key: string, destinationPath: string): Promise<void> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key.replace(/^\/+/, ''),
      }),
    );
    if (!response.Body) {
      throw new Error(`Backup object "${key}" returned an empty body.`);
    }
    const readable =
      response.Body instanceof Readable
        ? response.Body
        : Readable.fromWeb(
            response.Body.transformToWebStream() as Parameters<
              typeof Readable.fromWeb
            >[0],
          );

    await pipeline(
      readable,
      createWriteStream(destinationPath, { mode: 0o600 }),
    );
  }

  async downloadText(key: string): Promise<string | null> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key.replace(/^\/+/, ''),
        }),
      );
      if (!response.Body) return null;
      return await response.Body.transformToString('utf8');
    } catch {
      return null;
    }
  }

  async listObjects(prefix: string): Promise<StoredBackupObject[]> {
    const normalizedPrefix = prefix.replace(/^\/+/, '');
    const items: StoredBackupObject[] = [];
    let continuationToken: string | undefined;

    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: normalizedPrefix,
          ContinuationToken: continuationToken,
        }),
      );
      for (const obj of page.Contents ?? ([] as _Object[])) {
        if (!obj.Key) continue;
        items.push({
          key: obj.Key,
          sizeBytes: obj.Size ?? 0,
          lastModified: obj.LastModified ?? new Date(0),
        });
      }
      continuationToken = page.IsTruncated
        ? page.NextContinuationToken
        : undefined;
    } while (continuationToken);

    return items;
  }

  async deleteObjects(keys: readonly string[]): Promise<number> {
    const normalized = keys
      .map((k) => k.replace(/^\/+/, ''))
      .filter((k) => k.length > 0);
    if (normalized.length === 0) return 0;

    let deleted = 0;
    for (let i = 0; i < normalized.length; i += 1000) {
      const batch = normalized.slice(i, i + 1000);
      await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: {
            Objects: batch.map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      );
      deleted += batch.length;
    }
    return deleted;
  }
}
