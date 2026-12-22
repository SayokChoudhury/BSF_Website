import {
  DeleteObjectsCommand,
  ListObjectVersionsCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
  extractDatabaseName,
  loadBackupEnv,
  parseBackupEncryptionKey,
  redactDatabaseUrl,
  type BackupEnvConfig,
} from '../../src/config/backup-env.js';
import {
  BACKUP_HEADER_BYTES,
  BACKUP_MAGIC_HEADER,
  computeFileSha256,
  decryptBackupFile,
  encryptBackupStream,
} from '../../src/infrastructure/backup/backup-crypto.util.js';
import { selectBackupsToPrune } from '../../src/infrastructure/backup/backup-retention.util.js';
import { BackupStorageService } from '../../src/infrastructure/backup/backup-storage.service.js';
import {
  BackupService,
  buildSanitizedPgSpawnParams,
  filterPublicSchemaRestoreToc,
} from '../../src/infrastructure/backup/backup.service.js';

const TEST_HEX_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Step 63 — Backup Env, AES-256-GCM Streaming Crypto & GFS Retention', () => {
  it('validates backup environment and redacts PostgreSQL credentials cleanly', () => {
    const cfg = loadBackupEnv({
      DIRECT_URL:
        'postgresql://postgres.ref:super%40secret%23pass@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres?sslmode=require',
      BACKUP_ENCRYPTION_KEY: TEST_HEX_KEY,
      BACKUP_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com/',
      BACKUP_S3_REGION: 'us-west-004',
      BACKUP_S3_BUCKET: 'bsf-db-backups',
      BACKUP_S3_ACCESS_KEY: 'b2_key_id',
      BACKUP_S3_SECRET_KEY: 'b2_secret',
    });

    expect(cfg.encryptionKey).toHaveLength(32);
    expect(cfg.s3Endpoint).toBe('https://s3.us-west-004.backblazeb2.com');
    expect(cfg.retentionDays).toBe(5);
    expect(cfg.retentionWeeks).toBe(0);
    expect(cfg.retentionMonths).toBe(1);
    expect(extractDatabaseName(cfg.databaseUrl)).toBe('postgres');
    expect(
      redactDatabaseUrl(
        'postgresql://postgres:secret@localhost:5432/bsf_db?schema=public',
      ),
    ).toBe('postgresql://[REDACTED]@localhost:5432/bsf_db');

    expect(() => parseBackupEncryptionKey('too-short-key')).toThrow(
      /64-character hex/,
    );

    expect(() =>
      loadBackupEnv({
        DIRECT_URL:
          'postgresql://postgres.ref:unencoded#pass@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres',
        BACKUP_ENCRYPTION_KEY: TEST_HEX_KEY,
        BACKUP_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
        BACKUP_S3_REGION: 'us-west-004',
        BACKUP_S3_BUCKET: 'bsf-db-backups',
        BACKUP_S3_ACCESS_KEY: 'b2_key_id',
        BACKUP_S3_SECRET_KEY: 'b2_secret',
      }),
    ).toThrow(/URL-encode/);
  });

  it('encrypts and decrypts streams via AES-256-GCM with magic header BSFBKP01', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bsf-crypto-test-'));
    try {
      const key = parseBackupEncryptionKey(TEST_HEX_KEY);
      const plaintext = Buffer.from(
        'PGDMP\x01\x0eBolpur Shanti Foundation Synthetic Backup Payload ' +
          'A'.repeat(25_000),
        'utf8',
      );

      const encPath = join(dir, 'sample.dump.enc');
      const decPath = join(dir, 'sample.dump');

      const chunks: Buffer[] = [];
      const sink = new PassThrough();
      sink.on('data', (c: Buffer) => chunks.push(c));

      const metrics = await encryptBackupStream(
        Readable.from(plaintext),
        sink,
        key,
      );
      const cipherBytes = Buffer.concat(chunks);
      await writeFile(encPath, cipherBytes);

      expect(cipherBytes.subarray(0, BACKUP_MAGIC_HEADER.length)).toEqual(
        BACKUP_MAGIC_HEADER,
      );
      expect(metrics.plaintextBytes).toBe(plaintext.length);
      expect(metrics.encryptedBytes).toBe(cipherBytes.length);

      const digest = await computeFileSha256(encPath);
      expect(digest.sha256).toBe(metrics.encryptedSha256);

      const decrypted = await decryptBackupFile(encPath, decPath, key);
      expect(decrypted.plaintextSha256).toBe(metrics.plaintextSha256);
      expect(decrypted.plaintextBytes).toBe(plaintext.length);
      expect(await readFile(decPath)).toEqual(plaintext);

      // 1-bit ciphertext tampering must fail authentication cleanly
      const tampered = Buffer.from(cipherBytes);
      tampered[BACKUP_HEADER_BYTES + 4] ^= 0xff;
      const tamperedPath = join(dir, 'tampered.dump.enc');
      await writeFile(tamperedPath, tampered);
      await expect(
        decryptBackupFile(tamperedPath, join(dir, 'tampered.out'), key),
      ).rejects.toThrow();

      // Wrong key must fail authentication cleanly
      const wrongKey = parseBackupEncryptionKey(
        'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      );
      await expect(
        decryptBackupFile(encPath, join(dir, 'wrong.out'), wrongKey),
      ).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('retains 14 daily, 4 weekly, and 3 monthly snapshots under GFS policy', () => {
    // Generate 45 daily snapshots backwards from 2026-12-15
    const baseMs = Date.parse('2026-12-15T02:00:00Z');
    const items = Array.from({ length: 45 }, (_, idx) => {
      const createdAt = new Date(baseMs - idx * 86_400_000);
      const day = createdAt.toISOString().slice(0, 10);
      return {
        dumpKey: `backups/postgres/bsf_db_${day}.dump.enc`,
        metaKey: `backups/postgres/bsf_db_${day}.meta.json`,
        createdAt,
      };
    });

    const plan = selectBackupsToPrune(items, {
      keepDaily: 14,
      keepWeekly: 4,
      keepMonthly: 3,
    });

    // Latest snapshot must always be kept
    expect(plan.keep[0].dumpKey).toBe(items[0].dumpKey);
    // Keep at least the 14 daily + distinct weekly/monthly buckets, prune stale middle snapshots
    expect(plan.keep.length).toBeGreaterThanOrEqual(14);
    expect(plan.keep.length).toBeLessThan(45);
    expect(plan.prune.length).toBeGreaterThan(0);
    expect(plan.keep.length + plan.prune.length).toBe(45);
  });

  it('retains strictly at most 5 latest daily backups plus 1 prior-month snapshot (<= 6 total) under Phase G policy (#8)', () => {
    const baseMs = Date.parse('2026-12-22T02:00:00Z');
    const items = Array.from({ length: 45 }, (_, idx) => {
      const createdAt = new Date(baseMs - idx * 86_400_000);
      const day = createdAt.toISOString().slice(0, 10);
      return {
        dumpKey: `backups/postgres/bsf_db_${day}.dump.enc`,
        metaKey: `backups/postgres/bsf_db_${day}.meta.json`,
        createdAt,
      };
    });

    const plan = selectBackupsToPrune(items, {
      keepDaily: 5,
      keepWeekly: 0,
      keepMonthly: 1,
    });

    // 5 daily (Dec 22..Dec 18) + 1 prior-month (Nov 30) = 6 objects kept
    expect(plan.keep).toHaveLength(6);
    expect(plan.keep.slice(0, 5).map((i) => i.dumpKey)).toEqual([
      'backups/postgres/bsf_db_2026-12-22.dump.enc',
      'backups/postgres/bsf_db_2026-12-21.dump.enc',
      'backups/postgres/bsf_db_2026-12-20.dump.enc',
      'backups/postgres/bsf_db_2026-12-19.dump.enc',
      'backups/postgres/bsf_db_2026-12-18.dump.enc',
    ]);
    expect(plan.keep[5].dumpKey).toBe('backups/postgres/bsf_db_2026-11-30.dump.enc');
    expect(plan.prune).toHaveLength(39);
  });

  it('prunes paired .meta.json + .dump.enc + orphans and selects the newest verified manifest on --latest', async () => {
    const cfg: BackupEnvConfig = {
      databaseUrl: 'postgresql://bsf:pass@localhost:5432/bsf_prod_target',
      encryptionKey: parseBackupEncryptionKey(TEST_HEX_KEY),
      s3Endpoint: 'http://localhost:9000',
      s3Region: 'us-east-1',
      s3Bucket: 'bsf-db-backups',
      s3AccessKey: 'k',
      s3SecretKey: 's',
      keyPrefix: 'backups/postgres',
      retentionDays: 5,
      retentionWeeks: 0,
      retentionMonths: 1,
      pgDumpBin: 'pg_dump',
      pgRestoreBin: 'pg_restore',
    };

    const deletedBatches: string[][] = [];
    const mockStorage = {
      listObjects: vi.fn().mockResolvedValue([
        // Newest dump is incomplete (missing .meta.json)
        {
          key: 'backups/postgres/bsf_db_2026-12-22_orphan.dump.enc',
          sizeBytes: 100,
          lastModified: new Date('2026-12-22T03:00:00Z'),
        },
        // 6 verified daily snapshots + 1 orphan .meta.json
        ...['21', '20', '19', '18', '17', '16'].flatMap((day) => [
          {
            key: `backups/postgres/bsf_db_2026-12-${day}.dump.enc`,
            sizeBytes: 500,
            lastModified: new Date(`2026-12-${day}T02:00:00Z`),
          },
          {
            key: `backups/postgres/bsf_db_2026-12-${day}.meta.json`,
            sizeBytes: 200,
            lastModified: new Date(`2026-12-${day}T02:01:00Z`),
          },
        ]),
        {
          key: 'backups/postgres/bsf_db_2026-11-01_stale.meta.json',
          sizeBytes: 120,
          lastModified: new Date('2026-11-01T02:00:00Z'),
        },
      ]),
      deleteObjects: vi.fn(async (keys: string[]) => {
        deletedBatches.push(keys);
        return keys.length;
      }),
      downloadText: vi.fn(async (key: string) => {
        if (key === 'backups/postgres/bsf_db_2026-12-22_orphan.meta.json') {
          return null;
        }
        return JSON.stringify({
          version: 1,
          format: 'pg_dump_custom_aes256_gcm',
          createdAt: '2026-12-21T02:00:00.000Z',
          objectKey: 'backups/postgres/bsf_db_2026-12-21.dump.enc',
          plaintextSha256: 'a'.repeat(64),
          plaintextBytes: 10,
          encryptedSha256: 'b'.repeat(64),
          encryptedBytes: 40,
          latestMigration: null,
        });
      }),
      downloadToFile: vi.fn(async (_key: string, dest: string) => {
        await writeFile(dest, Buffer.from('corrupted-to-stop-before-pg_restore'));
      }),
    } as unknown as BackupStorageService;

    const service = new BackupService(cfg, mockStorage);
    const prunedCount = await service.pruneExpiredBackups();

    // Deletes 16th pair (meta + dump = 2), Dec 22 orphan dump (1), and Nov 01 orphan meta (1) = 4 objects
    expect(prunedCount).toBe(4);
    expect(deletedBatches[0]).toContain(
      'backups/postgres/bsf_db_2026-12-16.meta.json',
    );
    expect(deletedBatches[0]).toContain(
      'backups/postgres/bsf_db_2026-12-16.dump.enc',
    );
    expect(deletedBatches[0]).toContain(
      'backups/postgres/bsf_db_2026-12-22_orphan.dump.enc',
    );
    expect(deletedBatches[0]).toContain(
      'backups/postgres/bsf_db_2026-11-01_stale.meta.json',
    );

    // --latest must skip 22_orphan (null meta) and verify Dec 21
    await expect(
      service.restoreBackup({ latest: true, confirmTarget: 'bsf_prod_target' }),
    ).rejects.toThrow(
      /Encrypted backup checksum mismatch for "backups\/postgres\/bsf_db_2026-12-21\.dump\.enc"/,
    );
  });

  it('blocks restoreBackup on wrong --confirm-target or encrypted SHA-256 mismatch', async () => {
    const cfg: BackupEnvConfig = {
      databaseUrl: 'postgresql://bsf:pass@localhost:5432/bsf_prod_target',
      encryptionKey: parseBackupEncryptionKey(TEST_HEX_KEY),
      s3Endpoint: 'http://localhost:9000',
      s3Region: 'us-east-1',
      s3Bucket: 'bsf-db-backups',
      s3AccessKey: 'k',
      s3SecretKey: 's',
      keyPrefix: 'backups/postgres',
      retentionDays: 14,
      retentionWeeks: 4,
      retentionMonths: 3,
      pgDumpBin: 'pg_dump',
      pgRestoreBin: 'pg_restore',
    };

    const mockStorage = {
      downloadText: vi.fn().mockResolvedValue(
        JSON.stringify({
          version: 1,
          format: 'pg_dump_custom_aes256_gcm',
          createdAt: '2026-12-15T02:00:00.000Z',
          objectKey: 'backups/postgres/test.dump.enc',
          plaintextSha256: 'a'.repeat(64),
          plaintextBytes: 10,
          encryptedSha256: 'b'.repeat(64),
          encryptedBytes: 40,
          latestMigration: null,
        }),
      ),
      downloadToFile: vi.fn(async (_key: string, dest: string) => {
        await writeFile(dest, Buffer.from('corrupted-bytes'));
      }),
    } as unknown as BackupStorageService;

    const service = new BackupService(cfg, mockStorage);

    await expect(
      service.restoreBackup({
        key: 'backups/postgres/test.dump.enc',
        confirmTarget: 'wrong_db_name',
      }),
    ).rejects.toThrow(/Safety guard blocked restore/);

    await expect(
      service.restoreBackup({
        key: 'backups/postgres/test.dump.enc',
        confirmTarget: 'bsf_prod_target',
      }),
    ).rejects.toThrow(/Encrypted backup checksum mismatch/);
  });

  it('strips node-postgres/Prisma query params (uselibpqcompat, pgbouncer, schema) before passing URIs to pg_dump/pg_restore', () => {
    const sanitized = buildSanitizedPgSpawnParams(
      'postgresql://postgres.ref:my%40pass@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true&pgbouncer=true&schema=public',
    );
    expect(sanitized.pgPassword).toBe('my@pass');
    expect(sanitized.safeConnUri).toBe(
      'postgresql://postgres.ref@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres?sslmode=require',
    );
  });

  it('filters pg_restore TOC lines to public schema objects only, skipping Supabase system extensions and schemas', () => {
    const rawToc = [
      '; Archive created at 2026-12-16',
      '2; 3079 16450 EXTENSION - supabase_vault ',
      '3; 3079 16460 COMMENT - EXTENSION "supabase_vault" ',
      '4; 2615 2200 SCHEMA - public postgres',
      '5; 2615 16400 SCHEMA - vault supabase_admin',
      '10; 1247 17001 TYPE public ContentStatus postgres',
      '11; 1259 17002 TABLE public admin_users postgres',
      '12; 1259 17003 TABLE auth users supabase_auth_admin',
      '13; 0 0 TABLE DATA public admin_users postgres',
      '14; 0 0 SEQUENCE SET public admin_users_seq postgres',
      '15; 2606 17010 CONSTRAINT public admin_users_pkey postgres',
      '16; 2606 17011 FK CONSTRAINT public auth_sessions_user_id_fkey postgres',
      '17; 1259 17012 INDEX public idx_admin_users_email postgres',
    ].join('\n');

    const filtered = filterPublicSchemaRestoreToc(rawToc);
    expect(filtered).not.toContain('supabase_vault');
    expect(filtered).not.toContain('SCHEMA - vault');
    expect(filtered).not.toContain('SCHEMA - public');
    expect(filtered).not.toContain('TABLE auth users');
    expect(filtered).toContain('TYPE public ContentStatus');
    expect(filtered).toContain('TABLE public admin_users');
    expect(filtered).toContain('TABLE DATA public admin_users');
    expect(filtered).toContain('SEQUENCE SET public admin_users_seq');
    expect(filtered).toContain('CONSTRAINT public admin_users_pkey');
    expect(filtered).toContain('FK CONSTRAINT public auth_sessions_user_id_fkey');
    expect(filtered).toContain('INDEX public idx_admin_users_email');
  });

  it('permanently deletes exact-match backup versions and delete markers from B2 and surfaces delete errors', async () => {
    const cfg: BackupEnvConfig = {
      databaseUrl: 'postgresql://bsf:pass@localhost:5432/bsf_prod_target',
      encryptionKey: parseBackupEncryptionKey(TEST_HEX_KEY),
      s3Endpoint: 'https://s3.us-east-005.backblazeb2.com',
      s3Region: 'us-east-005',
      s3Bucket: 'bsf-db-backups-preprod',
      s3AccessKey: 'k',
      s3SecretKey: 's',
      keyPrefix: 'backups/postgres',
      retentionDays: 5,
      retentionWeeks: 0,
      retentionMonths: 1,
      pgDumpBin: 'pg_dump',
      pgRestoreBin: 'pg_restore',
    };

    const sent: unknown[] = [];
    const mockClient = {
      send: vi.fn(async (cmd: unknown) => {
        sent.push(cmd);
        if (cmd instanceof ListObjectVersionsCommand) {
          return {
            IsTruncated: false,
            Versions: [
              { Key: 'backups/postgres/old.dump.enc', VersionId: 'v1' },
              { Key: 'backups/postgres/old.dump.enc.keep', VersionId: 'other' },
            ],
            DeleteMarkers: [
              { Key: 'backups/postgres/old.dump.enc', VersionId: 'dm1' },
            ],
          };
        }
        if (cmd instanceof DeleteObjectsCommand) {
          return {
            Deleted: cmd.input.Delete?.Objects?.map((o) => ({
              Key: o.Key,
              VersionId: o.VersionId,
            })),
            Errors: [],
          };
        }
        return {};
      }),
    } as unknown as S3Client;

    const storage = new BackupStorageService(cfg, mockClient);
    const deletedCount = await storage.deleteObjects([
      'backups/postgres/old.dump.enc',
    ]);
    expect(deletedCount).toBe(1);

    const deleteCmd = sent.find(
      (c): c is DeleteObjectsCommand => c instanceof DeleteObjectsCommand,
    );
    expect(deleteCmd?.input.Delete?.Objects).toEqual([
      { Key: 'backups/postgres/old.dump.enc', VersionId: 'v1' },
      { Key: 'backups/postgres/old.dump.enc', VersionId: 'dm1' },
    ]);
    expect(deleteCmd?.input.Delete?.Quiet).toBe(false);

    // Partial failure in DeleteObjects response must throw instead of silently succeeding
    const failingClient = {
      send: vi.fn(async (cmd: unknown) => {
        if (cmd instanceof ListObjectVersionsCommand) {
          return {
            IsTruncated: false,
            Versions: [
              { Key: 'backups/postgres/old.dump.enc', VersionId: 'v1' },
            ],
            DeleteMarkers: [],
          };
        }
        return {
          Deleted: [],
          Errors: [
            {
              Key: 'backups/postgres/old.dump.enc',
              VersionId: 'v1',
              Code: 'AccessDenied',
              Message: 'Access Denied',
            },
          ],
        };
      }),
    } as unknown as S3Client;

    const failingStorage = new BackupStorageService(cfg, failingClient);
    await expect(
      failingStorage.deleteObjects(['backups/postgres/old.dump.enc']),
    ).rejects.toThrow(/AccessDenied/);
  });
});
