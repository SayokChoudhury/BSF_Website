import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import {
  extractDatabaseName,
  redactDatabaseUrl,
  type BackupEnvConfig,
} from '../../config/backup-env.js';
import {
  computeFileSha256,
  decryptBackupFile,
  encryptBackupStream,
} from './backup-crypto.util.js';
import {
  selectBackupsToPrune,
  type BackupRetentionCandidate,
} from './backup-retention.util.js';
import { BackupStorageService } from './backup-storage.service.js';

export interface BackupMetadataManifest {
  version: 1;
  format: 'pg_dump_custom_aes256_gcm';
  createdAt: string;
  objectKey: string;
  plaintextSha256: string;
  plaintextBytes: number;
  encryptedSha256: string;
  encryptedBytes: number;
  latestMigration: string | null;
}

export interface BackupRunSummary {
  objectKey: string;
  metaKey: string;
  createdAt: string;
  plaintextBytes: number;
  encryptedBytes: number;
  encryptedSha256: string;
  prunedCount: number;
}

export interface RestoreBackupInput {
  key?: string;
  latest?: boolean;
  confirmTarget: string;
}

export interface RestoreRunSummary {
  restoredKey: string;
  targetDatabase: string;
  verifiedEncryptedSha256: string;
  verifiedPlaintextSha256: string;
  appliedMigrationsCount: number | null;
}

export interface ListedBackupEntry {
  dumpKey: string;
  metaKey: string;
  sizeBytes: number;
  lastModified: string;
}

function buildMetaKey(dumpKey: string): string {
  return dumpKey.endsWith('.dump.enc')
    ? `${dumpKey.slice(0, -'.dump.enc'.length)}.meta.json`
    : `${dumpKey}.meta.json`;
}

function formatBackupTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

const NON_LIBPQ_QUERY_PARAMS = [
  'uselibpqcompat',
  'pgbouncer',
  'connection_limit',
  'pool_timeout',
  'schema',
] as const;

export function buildSanitizedPgSpawnParams(connectionUrl: string): {
  safeConnUri: string;
  pgPassword?: string;
} {
  const parsed = new URL(connectionUrl);
  const pgPassword = parsed.password ? decodeURIComponent(parsed.password) : undefined;
  parsed.password = '';
  for (const param of NON_LIBPQ_QUERY_PARAMS) {
    parsed.searchParams.delete(param);
  }
  return {
    safeConnUri: parsed.toString(),
    pgPassword,
  };
}

function parseMetaManifest(raw: string | null): BackupMetadataManifest | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BackupMetadataManifest>;
    if (
      parsed.version === 1 &&
      typeof parsed.encryptedSha256 === 'string' &&
      typeof parsed.plaintextSha256 === 'string' &&
      typeof parsed.createdAt === 'string'
    ) {
      return parsed as BackupMetadataManifest;
    }
    return null;
  } catch {
    return null;
  }
}

async function queryLatestMigrationAndCounts(
  connectionUrl: string,
): Promise<{ latestMigration: string | null; appliedMigrationsCount: number | null }> {
  const client = new pg.Client({ connectionString: connectionUrl });
  try {
    await client.connect();
    const latestRes = await client.query<{ migration_name: string }>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1',
    );
    const countRes = await client.query<{ total: string }>(
      'SELECT COUNT(*)::text AS total FROM _prisma_migrations WHERE finished_at IS NOT NULL',
    );
    return {
      latestMigration: latestRes.rows[0]?.migration_name ?? null,
      appliedMigrationsCount: countRes.rows[0]
        ? Number.parseInt(countRes.rows[0].total, 10)
        : null,
    };
  } catch {
    return { latestMigration: null, appliedMigrationsCount: null };
  } finally {
    await client.end().catch(() => undefined);
  }
}

const TWO_WORD_TOC_TAGS = new Set([
  'TABLE DATA',
  'SEQUENCE SET',
  'SEQUENCE OWNED',
  'FK CONSTRAINT',
  'MATERIALIZED VIEW',
  'FOREIGN TABLE',
  'ROW SECURITY',
]);

const SKIPPED_TOC_TAGS = new Set([
  'SCHEMA',
  'EXTENSION',
  'COMMENT',
  'ACL',
  'DEFAULT ACL',
  'EVENT TRIGGER',
  'PUBLICATION',
  'SUBSCRIPTION',
  'SERVER',
  'USER MAPPING',
  'FOREIGN DATA',
]);

/**
 * Filters `pg_restore --list` output so only objects residing in PostgreSQL's `public`
 * schema are restored. Prevents managed cloud extensions/schemas (e.g. Supabase's
 * `supabase_vault`, `pgsodium`, `vault`, `auth`, `storage`) from breaking clean restores.
 */
export function filterPublicSchemaRestoreToc(tocOutput: string): string {
  const keptLines: string[] = [];

  for (const line of tocOutput.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(';')) {
      keptLines.push(line);
      continue;
    }

    const match = trimmed.match(/^\d+;\s+\d+\s+\d+\s+(.+)$/);
    if (!match) continue;

    const tokens = match[1].trim().split(/\s+/);
    if (tokens.length < 3) continue;

    const firstToken = tokens[0];
    const twoWord = `${tokens[0]} ${tokens[1]}`;

    if (SKIPPED_TOC_TAGS.has(firstToken) || SKIPPED_TOC_TAGS.has(twoWord)) {
      continue;
    }

    let namespaceIndex = 1;
    if (twoWord === 'MATERIALIZED VIEW' && tokens[2] === 'DATA') {
      namespaceIndex = 3;
    } else if (twoWord === 'SEQUENCE OWNED' && tokens[2] === 'BY') {
      namespaceIndex = 3;
    } else if (TWO_WORD_TOC_TAGS.has(twoWord)) {
      namespaceIndex = 2;
    }

    if (tokens[namespaceIndex] === 'public') {
      keptLines.push(line);
    }
  }

  return keptLines.join('\n') + '\n';
}

function waitChildProcessExit(
  bin: string,
  args: string[],
  envOverrides: Record<string, string | undefined>,
  captureStdout = false,
): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(bin, args, {
      shell: false,
      stdio: ['ignore', captureStdout ? 'pipe' : 'ignore', 'pipe'],
      env: {
        ...process.env,
        ...envOverrides,
      },
    });
    let stdoutText = '';
    if (captureStdout && child.stdout) {
      child.stdout.on('data', (chunk: Buffer) => {
        stdoutText += chunk.toString('utf8');
      });
    }
    let stderrText = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrText.length < 4000) {
        stderrText += chunk.toString('utf8');
      }
    });
    child.on('error', (err) => {
      rejectPromise(new Error(`Failed to start ${bin}: ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolvePromise(stdoutText);
      } else {
        rejectPromise(
          new Error(
            `${bin} exited with code ${String(code)}: ${stderrText.trim() || 'no stderr'}`,
          ),
        );
      }
    });
  });
}

/**
 * Orchestrates encrypted streaming PostgreSQL backups (`pg_dump` -> AES-256-GCM -> private S3),
 * GFS retention pruning, and checksum/auth-tag-verified `pg_restore` executions.
 */
export class BackupService {
  constructor(
    private readonly config: BackupEnvConfig,
    private readonly storage: BackupStorageService,
  ) {}

  async createBackup(now = new Date()): Promise<BackupRunSummary> {
    const workDir = await mkdtemp(join(tmpdir(), 'bsf-backup-'));
    const localEncryptedPath = join(workDir, 'snapshot.dump.enc');

    try {
      const { safeConnUri, pgPassword } = buildSanitizedPgSpawnParams(
        this.config.databaseUrl,
      );
      const migrationMeta = await queryLatestMigrationAndCounts(
        this.config.databaseUrl,
      );

      const dumpProcess = spawn(
        this.config.pgDumpBin,
        [
          '--format=custom',
          '--no-owner',
          '--no-acl',
          '--schema=public',
          `--dbname=${safeConnUri}`,
        ],
        {
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            ...(pgPassword !== undefined ? { PGPASSWORD: pgPassword } : {}),
          },
        },
      );

      let dumpStderr = '';
      dumpProcess.stderr.on('data', (chunk: Buffer) => {
        if (dumpStderr.length < 4000) {
          dumpStderr += chunk.toString('utf8');
        }
      });

      const dumpExitPromise = new Promise<void>((resolvePromise, rejectPromise) => {
        dumpProcess.on('error', (err) =>
          rejectPromise(
            new Error(`Failed to execute pg_dump: ${err.message}`),
          ),
        );
        dumpProcess.on('close', (code) => {
          if (code === 0) {
            resolvePromise();
          } else {
            rejectPromise(
              new Error(
                `pg_dump exited with status ${String(code)} (${redactDatabaseUrl(this.config.databaseUrl)}): ${dumpStderr.trim()}`,
              ),
            );
          }
        });
      });

      const encryptPromise = encryptBackupStream(
        dumpProcess.stdout,
        createWriteStream(localEncryptedPath, { mode: 0o600 }),
        this.config.encryptionKey,
      );

      const [, cryptoMetrics] = await Promise.all([
        dumpExitPromise,
        encryptPromise,
      ]);

      const year = String(now.getUTCFullYear());
      const month = String(now.getUTCMonth() + 1).padStart(2, '0');
      const stamp = formatBackupTimestamp(now);
      const dumpKey = `${this.config.keyPrefix}/daily/${year}/${month}/bsf_db_${stamp}.dump.enc`;
      const metaKey = buildMetaKey(dumpKey);

      const manifest: BackupMetadataManifest = {
        version: 1,
        format: 'pg_dump_custom_aes256_gcm',
        createdAt: now.toISOString(),
        objectKey: dumpKey,
        plaintextSha256: cryptoMetrics.plaintextSha256,
        plaintextBytes: cryptoMetrics.plaintextBytes,
        encryptedSha256: cryptoMetrics.encryptedSha256,
        encryptedBytes: cryptoMetrics.encryptedBytes,
        latestMigration: migrationMeta.latestMigration,
      };

      await this.storage.uploadFile(
        dumpKey,
        localEncryptedPath,
        'application/octet-stream',
      );
      await this.storage.uploadBuffer(
        metaKey,
        Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
        'application/json',
      );

      // Verify the newly uploaded backup and manifest before pruning any expired backups.
      const uploadedList = await this.storage.listObjects(dumpKey);
      const uploadedObj = uploadedList.find((obj) => obj.key === dumpKey);
      if (!uploadedObj || uploadedObj.sizeBytes !== manifest.encryptedBytes) {
        throw new Error(
          `Backup upload verification failed for ${dumpKey}: expected ${manifest.encryptedBytes} bytes, found ${uploadedObj ? uploadedObj.sizeBytes : 'missing'}.`,
        );
      }
      const uploadedMetaRaw = await this.storage.downloadText(metaKey);
      if (!uploadedMetaRaw) {
        throw new Error(
          `Backup manifest upload verification failed for ${metaKey}: object missing.`,
        );
      }
      const uploadedMeta = JSON.parse(uploadedMetaRaw) as Partial<BackupMetadataManifest>;
      if (uploadedMeta.encryptedSha256 !== manifest.encryptedSha256) {
        throw new Error(
          `Backup manifest verification failed for ${metaKey}: encryptedSha256 mismatch.`,
        );
      }

      const prunedCount = await this.pruneExpiredBackups();

      return {
        objectKey: dumpKey,
        metaKey,
        createdAt: manifest.createdAt,
        plaintextBytes: manifest.plaintextBytes,
        encryptedBytes: manifest.encryptedBytes,
        encryptedSha256: manifest.encryptedSha256,
        prunedCount,
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async listBackups(): Promise<ListedBackupEntry[]> {
    const objects = await this.storage.listObjects(`${this.config.keyPrefix}/`);
    return objects
      .filter((obj) => obj.key.endsWith('.dump.enc'))
      .sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime())
      .map((obj) => ({
        dumpKey: obj.key,
        metaKey: buildMetaKey(obj.key),
        sizeBytes: obj.sizeBytes,
        lastModified: obj.lastModified.toISOString(),
      }));
  }

  async pruneExpiredBackups(): Promise<number> {
    const objects = await this.storage.listObjects(`${this.config.keyPrefix}/`);
    const objectKeysSet = new Set(objects.map((o) => o.key));
    const candidates: BackupRetentionCandidate[] = [];
    const incompleteDumpKeys: string[] = [];

    for (const obj of objects) {
      if (!obj.key.endsWith('.dump.enc')) continue;
      const metaKey = buildMetaKey(obj.key);
      if (objectKeysSet.has(metaKey)) {
        candidates.push({
          dumpKey: obj.key,
          metaKey,
          createdAt: obj.lastModified,
        });
      } else {
        incompleteDumpKeys.push(obj.key);
      }
    }

    // If only unverified incomplete dumps exist, fall back cleanly rather than deleting everything.
    if (candidates.length === 0 && incompleteDumpKeys.length > 0) {
      for (const obj of objects) {
        if (obj.key.endsWith('.dump.enc')) {
          candidates.push({
            dumpKey: obj.key,
            metaKey: null,
            createdAt: obj.lastModified,
          });
        }
      }
    }

    const plan = selectBackupsToPrune(candidates, {
      keepDaily: this.config.retentionDays,
      keepWeekly: this.config.retentionWeeks,
      keepMonthly: this.config.retentionMonths,
    });

    const keptDumpSet = new Set(plan.keep.map((k) => k.dumpKey));
    const keysToDelete: string[] = [];
    for (const item of plan.prune) {
      // Delete companion manifest alongside or ahead of dump so --latest never sees a dangling manifest.
      if (item.metaKey) {
        keysToDelete.push(item.metaKey);
      }
      keysToDelete.push(item.dumpKey);
    }

    // Remove orphan .meta.json manifests whose .dump.enc does not exist and orphan incomplete dumps older than latest kept backup.
    if (candidates.length > 0) {
      for (const key of incompleteDumpKeys) {
        if (!keptDumpSet.has(key)) {
          keysToDelete.push(key);
        }
      }
    }
    for (const obj of objects) {
      if (obj.key.endsWith('.meta.json')) {
        const expectedDumpKey = `${obj.key.slice(0, -'.meta.json'.length)}.dump.enc`;
        if (!objectKeysSet.has(expectedDumpKey)) {
          keysToDelete.push(obj.key);
        }
      }
    }

    return this.storage.deleteObjects(keysToDelete);
  }

  async restoreBackup(input: RestoreBackupInput): Promise<RestoreRunSummary> {
    const targetDb = extractDatabaseName(this.config.databaseUrl);
    if (input.confirmTarget.trim() !== targetDb) {
      throw new Error(
        `Safety guard blocked restore: --confirm-target "${input.confirmTarget}" does not match target database "${targetDb}".`,
      );
    }

    let dumpKey = input.key?.trim();
    let preloadedManifest: BackupMetadataManifest | null = null;
    if (!dumpKey && input.latest) {
      const backups = await this.listBackups();
      if (backups.length === 0) {
        throw new Error(
          `No encrypted backup objects found under "${this.config.keyPrefix}/" in bucket "${this.config.s3Bucket}".`,
        );
      }

      for (const candidate of backups) {
        const candidateMetaRaw = await this.storage.downloadText(
          candidate.metaKey,
        );
        const parsed = parseMetaManifest(candidateMetaRaw);
        if (parsed) {
          dumpKey = candidate.dumpKey;
          preloadedManifest = parsed;
          break;
        }
        console.warn(
          `[db:restore] Skipping unverified backup "${candidate.dumpKey}" (missing or invalid companion manifest "${candidate.metaKey}").`,
        );
      }

      if (!dumpKey) {
        throw new Error(
          `No verified backup with a valid companion .meta.json manifest found under "${this.config.keyPrefix}/" in bucket "${this.config.s3Bucket}".`,
        );
      }
    }

    if (!dumpKey) {
      throw new Error('Specify either --key <objectKey> or --latest.');
    }

    const metaKey = buildMetaKey(dumpKey);
    const workDir = await mkdtemp(join(tmpdir(), 'bsf-restore-'));
    const localEncryptedPath = join(workDir, 'restore.dump.enc');
    const localDecryptedPath = join(workDir, 'restore.dump');

    try {
      const manifest =
        preloadedManifest ??
        parseMetaManifest(await this.storage.downloadText(metaKey));
      if (!manifest) {
        throw new Error(
          `Missing or invalid companion metadata manifest "${metaKey}". Refusing unverified restore.`,
        );
      }

      await this.storage.downloadToFile(dumpKey, localEncryptedPath);
      const encryptedDigest = await computeFileSha256(localEncryptedPath);
      if (encryptedDigest.sha256 !== manifest.encryptedSha256) {
        throw new Error(
          `Encrypted backup checksum mismatch for "${dumpKey}" (expected ${manifest.encryptedSha256}, got ${encryptedDigest.sha256}).`,
        );
      }

      // Decrypts and validates AES-256-GCM authentication tag BEFORE touching PostgreSQL.
      const decryptedResult = await decryptBackupFile(
        localEncryptedPath,
        localDecryptedPath,
        this.config.encryptionKey,
      );

      if (decryptedResult.plaintextSha256 !== manifest.plaintextSha256) {
        throw new Error(
          `Decrypted dump checksum mismatch for "${dumpKey}". Refusing restore.`,
        );
      }

      const { safeConnUri, pgPassword } = buildSanitizedPgSpawnParams(
        this.config.databaseUrl,
      );

      const rawToc = await waitChildProcessExit(
        this.config.pgRestoreBin,
        ['--list', localDecryptedPath],
        {},
        true,
      );
      const filteredToc = filterPublicSchemaRestoreToc(rawToc);
      const tocListPath = join(workDir, 'restore-public.toc');
      await writeFile(tocListPath, filteredToc, 'utf8');

      await waitChildProcessExit(
        this.config.pgRestoreBin,
        [
          '--clean',
          '--if-exists',
          '--single-transaction',
          '--no-owner',
          '--no-acl',
          '--exit-on-error',
          '-L',
          tocListPath,
          `--dbname=${safeConnUri}`,
          localDecryptedPath,
        ],
        pgPassword !== undefined ? { PGPASSWORD: pgPassword } : {},
      );

      const postCheck = await queryLatestMigrationAndCounts(
        this.config.databaseUrl,
      );

      return {
        restoredKey: dumpKey,
        targetDatabase: targetDb,
        verifiedEncryptedSha256: encryptedDigest.sha256,
        verifiedPlaintextSha256: decryptedResult.plaintextSha256,
        appliedMigrationsCount: postCheck.appliedMigrationsCount,
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
