import { createReadStream, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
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
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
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
    const normalized = Array.from(
      new Set(
        keys.map((k) => k.replace(/^\/+/, '')).filter((k) => k.length > 0),
      ),
    );
    if (normalized.length === 0) return 0;

    const toDelete: Array<{ Key: string; VersionId?: string }> = [];
    const deletedKeys = new Set<string>();

    for (const key of normalized) {
      let listedOk = false;
      try {
        let keyMarker: string | undefined;
        let versionIdMarker: string | undefined;

        do {
          const page = await this.client.send(
            new ListObjectVersionsCommand({
              Bucket: this.bucket,
              Prefix: key,
              KeyMarker: keyMarker,
              VersionIdMarker: versionIdMarker,
            }),
          );
          for (const version of page.Versions ?? []) {
            if (version.Key === key && version.VersionId) {
              toDelete.push({ Key: key, VersionId: version.VersionId });
            }
          }
          for (const marker of page.DeleteMarkers ?? []) {
            if (marker.Key === key && marker.VersionId) {
              toDelete.push({ Key: key, VersionId: marker.VersionId });
            }
          }
          if (!page.IsTruncated) break;
          const nextKeyMarker = page.NextKeyMarker;
          const nextVersionIdMarker = page.NextVersionIdMarker;
          if (
            nextKeyMarker === keyMarker &&
            nextVersionIdMarker === versionIdMarker
          ) {
            break;
          }
          keyMarker = nextKeyMarker;
          versionIdMarker = nextVersionIdMarker;
        } while (keyMarker || versionIdMarker);
        listedOk = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          `[BackupStorageService] ListObjectVersions failed for "${key}" (${msg}); falling back to unversioned delete.`,
        );
      }

      if (!listedOk) {
        toDelete.push({ Key: key });
      }
    }

    const errors: string[] = [];
    for (let i = 0; i < toDelete.length; i += 1000) {
      const batch = toDelete.slice(i, i + 1000);
      const resp = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: {
            Objects: batch,
            Quiet: false,
          },
        }),
      );
      for (const ok of resp.Deleted ?? []) {
        if (ok.Key) deletedKeys.add(ok.Key);
      }
      if (!resp.Deleted && (!resp.Errors || resp.Errors.length === 0)) {
        for (const item of batch) {
          deletedKeys.add(item.Key);
        }
      }
      for (const err of resp.Errors ?? []) {
        errors.push(
          `${err.Key ?? 'unknown'}${err.VersionId ? `@${err.VersionId}` : ''}: ${err.Code ?? 'Error'} ${err.Message ?? ''}`.trim(),
        );
      }
    }

    if (errors.length > 0) {
      throw new Error(
        `Failed permanently deleting ${String(errors.length)} backup object(s) from "${this.bucket}": ${errors.join('; ')}`,
      );
    }

    return deletedKeys.size;
  }
}
