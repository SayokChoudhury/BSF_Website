import {
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionArchiveStorageService,
  assertAdmissionArchiveObjectSize,
  MAX_ADMISSION_ARCHIVE_OBJECT_BYTES,
  type AdmissionArchiveRuntimeConfig,
} from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import {
  MAX_STATEMENT_PDF_BYTES,
  readS3StreamToBuffer,
} from '../../src/infrastructure/storage/invoice-s3.util.js';
import { isNonRetryableArchiveError } from '../../src/modules/admissions/admission-archive-retry.util.js';

function createTestConfig(): AdmissionArchiveRuntimeConfig {
  return {
    environment: 'preprod',
    bucket: 'bsf-patient-admission-archive-preprod',
    endpoint: 'https://s3.example.test',
    region: 'us-east-1',
    accessKeyId: 'test-key',
    secretAccessKey: 'test-secret',
    encryptionKey: Buffer.alloc(32, 7),
  };
}

function makeAsyncBody(chunks: Buffer[]) {
  return {
    transformToByteArray: vi.fn(async () => {
      throw new Error('transformToByteArray should not be called when async iterator is available');
    }),
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        yield chunk;
      }
    },
  };
}

describe('Admission archive object size limits', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses a shared ceiling strictly greater than MAX_STATEMENT_PDF_BYTES', () => {
    expect(MAX_ADMISSION_ARCHIVE_OBJECT_BYTES).toBe(64 * 1024 * 1024);
    expect(MAX_ADMISSION_ARCHIVE_OBJECT_BYTES).toBeGreaterThan(
      MAX_STATEMENT_PDF_BYTES,
    );
  });

  it('assertAdmissionArchiveObjectSize validates bounds and non-empty lengths', () => {
    expect(() => assertAdmissionArchiveObjectSize(0, 'Archive')).toThrow(
      /non-empty/i,
    );
    expect(() => assertAdmissionArchiveObjectSize(-10, 'Archive')).toThrow(
      /non-empty/i,
    );
    expect(() =>
      assertAdmissionArchiveObjectSize(Number.NaN, 'Archive'),
    ).toThrow(/non-empty/i);
    expect(() =>
      assertAdmissionArchiveObjectSize(MAX_STATEMENT_PDF_BYTES + 1024, 'Archive'),
    ).not.toThrow();
    expect(() =>
      assertAdmissionArchiveObjectSize(
        MAX_ADMISSION_ARCHIVE_OBJECT_BYTES,
        'Archive',
      ),
    ).not.toThrow();
    expect(() =>
      assertAdmissionArchiveObjectSize(
        MAX_ADMISSION_ARCHIVE_OBJECT_BYTES + 1,
        'Archive',
      ),
    ).toThrow(/64 MiB/i);
  });

  it('rejects oversized SQL or sidecar buffers BEFORE uploading anything to S3', async () => {
    const sendSpy = vi.spyOn(S3Client.prototype, 'send');
    const storage = new AdmissionArchiveStorageService();
    const cfg = createTestConfig();

    const oversized = Buffer.alloc(MAX_ADMISSION_ARCHIVE_OBJECT_BYTES + 1);
    const validSmall = Buffer.from('small-ok');

    await expect(
      storage.uploadArchivePair(cfg, {
        archiveKey: 'archives/preprod/2026/12/a/sql.zst.enc',
        archiveBuffer: oversized,
        archiveSha256: 'a'.repeat(64),
        sidecarKey: 'archives/preprod/2026/12/a/meta.json.enc',
        sidecarBuffer: validSmall,
        sidecarSha256: 'b'.repeat(64),
      }),
    ).rejects.toThrow(/exceeds the maximum supported encrypted object size/i);

    await expect(
      storage.uploadArchivePair(cfg, {
        archiveKey: 'archives/preprod/2026/12/a/sql.zst.enc',
        archiveBuffer: validSmall,
        archiveSha256: 'a'.repeat(64),
        sidecarKey: 'archives/preprod/2026/12/a/meta.json.enc',
        sidecarBuffer: oversized,
        sidecarSha256: 'b'.repeat(64),
      }),
    ).rejects.toThrow(/exceeds the maximum supported encrypted object size/i);

    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('accepts archives between 15 MiB and 64 MiB symmetrically on upload and download', async () => {
    const { createHash } = await import('node:crypto');
    const sixteenMiB = Buffer.alloc(MAX_STATEMENT_PDF_BYTES + 1024 * 1024, 0x42);
    const sidecar = Buffer.from('{"ok":true}');
    const archiveSha = createHash('sha256').update(sixteenMiB).digest('hex');
    const sidecarSha = createHash('sha256').update(sidecar).digest('hex');

    const sendSpy = vi
      .spyOn(S3Client.prototype, 'send')
      .mockImplementation(async (command: unknown) => {
        if (command instanceof HeadBucketCommand) {
          return {} as never;
        }
        if (command instanceof PutObjectCommand) {
          return {} as never;
        }
        if (command instanceof HeadObjectCommand) {
          const input = command.input as { Key?: string };
          const isMeta = input.Key?.endsWith('meta.json.enc');
          return {
            ContentLength: isMeta ? sidecar.byteLength : sixteenMiB.byteLength,
            Metadata: { sha256: isMeta ? sidecarSha : archiveSha },
          } as never;
        }
        if (command instanceof GetObjectCommand) {
          const input = command.input as { Key?: string };
          const isMeta = input.Key?.endsWith('meta.json.enc');
          const buf = isMeta ? sidecar : sixteenMiB;
          return {
            ContentLength: buf.byteLength,
            Body: makeAsyncBody([buf]),
          } as never;
        }
        throw new Error('Unexpected command');
      });

    const storage = new AdmissionArchiveStorageService();
    const cfg = createTestConfig();

    await expect(
      storage.uploadArchivePair(cfg, {
        archiveKey: 'archives/preprod/2026/12/a/sql.zst.enc',
        archiveBuffer: sixteenMiB,
        archiveSha256: archiveSha,
        sidecarKey: 'archives/preprod/2026/12/a/meta.json.enc',
        sidecarBuffer: sidecar,
        sidecarSha256: sidecarSha,
      }),
    ).resolves.toBeUndefined();

    const downloaded = await storage.downloadArchiveObject(
      cfg,
      'archives/preprod/2026/12/a/sql.zst.enc',
    );
    expect(downloaded.byteLength).toBe(sixteenMiB.byteLength);

    const downloadedOptional = await storage.downloadArchiveObjectIfExists(
      cfg,
      'archives/preprod/2026/12/a/sql.zst.enc',
    );
    expect(downloadedOptional?.byteLength).toBe(sixteenMiB.byteLength);
    expect(sendSpy).toHaveBeenCalled();
  });

  it('rejects oversized archive downloads via ContentLength header and via incremental stream limit', async () => {
    const storage = new AdmissionArchiveStorageService();
    const cfg = createTestConfig();

    // 1. Oversized ContentLength rejected before touching Body
    const unreadableBody = {
      [Symbol.asyncIterator]: () => {
        throw new Error(
          'Body stream should not be consumed when ContentLength exceeds ceiling',
        );
      },
    };
    vi.spyOn(S3Client.prototype, 'send').mockResolvedValueOnce({
      ContentLength: MAX_ADMISSION_ARCHIVE_OBJECT_BYTES + 1,
      Body: unreadableBody,
    } as never);

    await expect(
      storage.downloadArchiveObject(cfg, 'archives/preprod/too-big.enc'),
    ).rejects.toThrow(/exceeds the maximum supported encrypted object size/i);

    // 2. Missing ContentLength still blocked incrementally during stream read
    const halfPlusOne = Buffer.alloc(
      Math.floor(MAX_ADMISSION_ARCHIVE_OBJECT_BYTES / 2) + 1,
    );
    vi.spyOn(S3Client.prototype, 'send').mockResolvedValueOnce({
      Body: makeAsyncBody([halfPlusOne, halfPlusOne]),
    } as never);

    await expect(
      storage.downloadArchiveObjectIfExists(
        cfg,
        'archives/preprod/no-length-too-big.enc',
      ),
    ).rejects.toThrow(/Stream exceeded maximum allowed size/i);
  });

  it('readS3StreamToBuffer prefers incremental async iteration over transformToByteArray', async () => {
    const chunkA = Buffer.from('hello ');
    const chunkB = Buffer.from('world');
    const body = makeAsyncBody([chunkA, chunkB]);

    const buf = await readS3StreamToBuffer(body, 32);
    expect(buf.toString('utf8')).toBe('hello world');
    expect(body.transformToByteArray).not.toHaveBeenCalled();

    const oversizedBody = makeAsyncBody([Buffer.alloc(10), Buffer.alloc(10)]);
    await expect(readS3StreamToBuffer(oversizedBody, 15)).rejects.toThrow(
      /Stream exceeded maximum allowed size/i,
    );
    expect(oversizedBody.transformToByteArray).not.toHaveBeenCalled();
  });

  it('marks size-limit errors as non-retryable for archive reconciliation', () => {
    const err = new Error(
      'Encrypted admission SQL archive exceeds the maximum supported encrypted object size of 64 MiB (67108864 bytes). The object was not uploaded.',
    );
    expect(isNonRetryableArchiveError(err)).toBe(true);
  });
});
