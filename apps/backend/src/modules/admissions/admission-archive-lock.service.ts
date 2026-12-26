import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import {
  type ArgumentsHost,
  Catch,
  ConflictException,
  type ExceptionFilter,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { Client } from 'pg';

/**
 * Single shared 64-bit PostgreSQL advisory lock key for all expensive patient
 * admission archive lifecycle mutations (archival, restoration, snapshot rebuild,
 * reconciliation mutations, and conflicting B2 cleanup/purge).
 *
 * Pre-Production and Production MUST use isolated databases so these namespaces
 * are naturally separated.
 */
export const ADMISSION_ARCHIVE_LOCK_KEY_1 = 20261224;
export const ADMISSION_ARCHIVE_LOCK_KEY_2 = 1;
export const ARCHIVE_LOCK_RETRY_AFTER_SECONDS = 30;
export const ARCHIVE_RECONCILE_INTER_PATIENT_YIELD_MS = 150;

export type ArchiveLockOperationType =
  | 'ARCHIVE'
  | 'RESTORE'
  | 'SNAPSHOT_REBUILD'
  | 'B2_CLEANUP'
  | 'RECONCILE'
  | 'FINANCE_PURGE'
  | 'PATIENT_PURGE';

export type ArchiveLockStage =
  | 'PREPARING'
  | 'DOWNLOADING_ARCHIVE'
  | 'VERIFYING_CHECKSUM'
  | 'DECRYPTING'
  | 'DECOMPRESSING'
  | 'ENCRYPTING'
  | 'UPLOADING_ARCHIVE'
  | 'RESTORING_DATABASE'
  | 'VERIFYING_RESTORATION'
  | 'DELETING_RECORDS'
  | 'VERIFYING_DELETION'
  | 'CLEANUP';

export interface ActiveArchiveOperationView {
  type: ArchiveLockOperationType | 'UNKNOWN';
  startedAt: string;
  elapsedSeconds: number;
  stage: ArchiveLockStage | 'UNKNOWN';
  operationRef: string | null;
}

export interface ArchiveLockStatusResponse {
  locked: boolean;
  retryAfterSeconds: number;
  activeOperation: ActiveArchiveOperationView | null;
}

export interface ArchiveOperationBusyPayload {
  success: false;
  code: 'ARCHIVE_OPERATION_BUSY';
  message: string;
  retryAfterSeconds: number;
  activeOperation: ActiveArchiveOperationView | null;
}

export class ArchiveOperationBusyException extends ConflictException {
  readonly retryAfterSeconds: number;
  readonly activeOperation: ActiveArchiveOperationView | null;

  constructor(
    activeOperation: ActiveArchiveOperationView | null,
    retryAfterSeconds = ARCHIVE_LOCK_RETRY_AFTER_SECONDS,
  ) {
    const payload: ArchiveOperationBusyPayload = {
      success: false,
      code: 'ARCHIVE_OPERATION_BUSY',
      message: 'Another archive or restoration operation is currently running.',
      retryAfterSeconds,
      activeOperation,
    };
    super(payload);
    this.retryAfterSeconds = retryAfterSeconds;
    this.activeOperation = activeOperation;
  }
}

/**
 * Ensures HTTP 409 responses for busy archive lock rejections always include
 * the `Retry-After` header alongside the structured JSON body.
 */
@Catch(ArchiveOperationBusyException)
export class ArchiveOperationBusyFilter implements ExceptionFilter {
  catch(exception: ArchiveOperationBusyException, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    response.setHeader('Retry-After', String(exception.retryAfterSeconds));
    response.status(exception.getStatus()).json(exception.getResponse());
  }
}

export interface ArchiveLockHandle {
  readonly generation: string;
  readonly operationType: ArchiveLockOperationType;
  readonly backendPid: number | null;
  readonly startedAt: Date;
  readonly abortSignal: AbortSignal;
  isOwned(): boolean;
  assertOwned(): void;
  setStage(stage: ArchiveLockStage): Promise<void>;
  release(): Promise<void>;
}

export type ArchiveLockAcquireResult =
  | { acquired: true; handle: ArchiveLockHandle }
  | { acquired: false; activeOperation: ActiveArchiveOperationView | null };

const OP_TYPE_CODES: Record<ArchiveLockOperationType, string> = {
  ARCHIVE: 'AR',
  RESTORE: 'RS',
  SNAPSHOT_REBUILD: 'SR',
  B2_CLEANUP: 'CL',
  RECONCILE: 'RC',
  FINANCE_PURGE: 'FP',
  PATIENT_PURGE: 'PP',
};

const CODE_TO_OP_TYPE: Record<string, ArchiveLockOperationType> = {
  AR: 'ARCHIVE',
  RS: 'RESTORE',
  SR: 'SNAPSHOT_REBUILD',
  CL: 'B2_CLEANUP',
  RC: 'RECONCILE',
  FP: 'FINANCE_PURGE',
  PP: 'PATIENT_PURGE',
};

const STAGE_CODES: Record<ArchiveLockStage, string> = {
  PREPARING: 'PR',
  DOWNLOADING_ARCHIVE: 'DL',
  VERIFYING_CHECKSUM: 'VC',
  DECRYPTING: 'DC',
  DECOMPRESSING: 'DZ',
  ENCRYPTING: 'EN',
  UPLOADING_ARCHIVE: 'UL',
  RESTORING_DATABASE: 'RD',
  VERIFYING_RESTORATION: 'VR',
  DELETING_RECORDS: 'DR',
  VERIFYING_DELETION: 'VD',
  CLEANUP: 'CL',
};

const CODE_TO_STAGE: Record<string, ArchiveLockStage> = {
  PR: 'PREPARING',
  DL: 'DOWNLOADING_ARCHIVE',
  VC: 'VERIFYING_CHECKSUM',
  DC: 'DECRYPTING',
  DZ: 'DECOMPRESSING',
  EN: 'ENCRYPTING',
  UL: 'UPLOADING_ARCHIVE',
  RD: 'RESTORING_DATABASE',
  VR: 'VERIFYING_RESTORATION',
  DR: 'DELETING_RECORDS',
  VD: 'VERIFYING_DELETION',
  CL: 'CLEANUP',
};

/**
 * Formats a compact, zero-PII PostgreSQL `application_name` (always < 63 bytes)
 * so cross-process callers can read live operation metadata via `pg_stat_activity`.
 */
export function encodeArchiveLockApplicationName(
  type: ArchiveLockOperationType,
  stage: ArchiveLockStage,
  startedAt: Date,
  generation: string,
): string {
  const epochSec = Math.floor(startedAt.getTime() / 1000);
  const g8 = generation.replaceAll('-', '').slice(0, 8);
  return `ba|${OP_TYPE_CODES[type]}|${STAGE_CODES[stage]}|${String(epochSec)}|${g8}`;
}

export function decodeArchiveLockApplicationName(
  appName: string | null | undefined,
  now = new Date(),
): ActiveArchiveOperationView | null {
  if (!appName || !appName.startsWith('ba|')) {
    return null;
  }
  const parts = appName.split('|');
  if (parts.length < 5) {
    return null;
  }
  const type = CODE_TO_OP_TYPE[parts[1]] ?? 'UNKNOWN';
  const stage = CODE_TO_STAGE[parts[2]] ?? 'UNKNOWN';
  const epochSec = Number.parseInt(parts[3], 10);
  const startedAt =
    Number.isFinite(epochSec) && epochSec > 0
      ? new Date(epochSec * 1000)
      : now;
  const elapsedSeconds = Math.max(
    0,
    Math.floor((now.getTime() - startedAt.getTime()) / 1000),
  );
  return {
    type,
    startedAt: startedAt.toISOString(),
    elapsedSeconds,
    stage,
    operationRef: parts[4] ? parts[4].slice(0, 16) : null,
  };
}

/**
 * Validates that a lock database URL is session-capable (rejects Supabase
 * Transaction Pooler on port 6543 or `pgbouncer=true`, which breaks session-level
 * PostgreSQL advisory locks).
 */
export function assertSessionCapableLockDatabaseUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error(
      '[Archive Lock Config Blocked] Database URL for global advisory lock is empty.',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      '[Archive Lock Config Blocked] ADMISSION_ARCHIVE_LOCK_DATABASE_URL is not a valid PostgreSQL URI.',
    );
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(
      '[Archive Lock Config Blocked] Lock database URL must use postgres:// or postgresql:// protocol.',
    );
  }
  const pgbouncerFlag = parsed.searchParams.get('pgbouncer')?.toLowerCase();
  if (parsed.port === '6543' || pgbouncerFlag === 'true') {
    throw new Error(
      '[Archive Lock Config Blocked] Session-level PostgreSQL advisory locks cannot use a Transaction Pooler (port 6543 / pgbouncer=true). Configure ADMISSION_ARCHIVE_LOCK_DATABASE_URL with a direct connection or Supabase Session Pooler (:5432).',
    );
  }
  return trimmed;
}

export function resolveArchiveLockDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const candidate =
    env.ADMISSION_ARCHIVE_LOCK_DATABASE_URL?.trim() ||
    env.DIRECT_URL?.trim() ||
    env.BSF_DATABASE_URL?.trim() ||
    env.DATABASE_URL?.trim() ||
    '';
  return assertSessionCapableLockDatabaseUrl(candidate);
}

/**
 * Global cross-process Archive Lifecycle Concurrency Lock (concurrency = 1).
 *
 * Uses a dedicated physical `pg.Client` session per lock attempt with
 * `pg_try_advisory_lock` / `pg_advisory_unlock`, explicit ownership/abort tracking
 * on socket errors/disconnects, `AsyncLocalStorage` nested re-entrancy prevention,
 * and authoritative `pg_locks` status inspection.
 */
@Injectable()
export class AdmissionArchiveLockService {
  private readonly logger = new Logger(AdmissionArchiveLockService.name);
  private readonly als = new AsyncLocalStorage<ArchiveLockHandle>();

  constructor() {}

  private createClient(
    connectionString: string,
    applicationName: string,
  ): Client {
    return new Client({
      connectionString,
      application_name: applicationName,
      connectionTimeoutMillis: 10_000,
    });
  }

  private async queryActiveHolder(
    client: Client,
    now = new Date(),
  ): Promise<{ locked: boolean; activeOperation: ActiveArchiveOperationView | null }> {
    const res = await client.query<{ application_name: string | null }>(
      `
      SELECT a.application_name
      FROM pg_locks l
      LEFT JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory'
        AND l.granted = true
        AND l.classid = $1::int
        AND l.objid = $2::int
        AND l.objsubid = 2
      LIMIT 1
      `,
      [ADMISSION_ARCHIVE_LOCK_KEY_1, ADMISSION_ARCHIVE_LOCK_KEY_2],
    );
    if (res.rows.length === 0) {
      return { locked: false, activeOperation: null };
    }
    const decoded = decodeArchiveLockApplicationName(
      res.rows[0]?.application_name,
      now,
    );
    return {
      locked: true,
      activeOperation: decoded ?? {
        type: 'UNKNOWN',
        startedAt: now.toISOString(),
        elapsedSeconds: 0,
        stage: 'UNKNOWN',
        operationRef: null,
      },
    };
  }

  async getStatus(): Promise<ArchiveLockStatusResponse> {
    const connectionString = resolveArchiveLockDatabaseUrl();
    const client = this.createClient(connectionString, 'bsf-arch-status');
    try {
      await client.connect();
      const info = await this.queryActiveHolder(client);
      return {
        locked: info.locked,
        retryAfterSeconds: info.locked ? ARCHIVE_LOCK_RETRY_AFTER_SECONDS : 0,
        activeOperation: info.activeOperation,
      };
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  async isLocked(): Promise<boolean> {
    const status = await this.getStatus();
    return status.locked;
  }

  async tryAcquire(
    operationType: ArchiveLockOperationType,
    initialStage: ArchiveLockStage = 'PREPARING',
  ): Promise<ArchiveLockAcquireResult> {
    const existing = this.als.getStore();
    if (existing && existing.isOwned()) {
      throw new Error(
        `[Archive Lock Re-Entrancy Blocked] Refusing nested global lock acquisition (${operationType}) inside active lock scope (${existing.operationType}, gen=${existing.generation.slice(0, 8)}).`,
      );
    }

    const connectionString = resolveArchiveLockDatabaseUrl();
    const generation = randomUUID();
    const startedAt = new Date();
    const appName = encodeArchiveLockApplicationName(
      operationType,
      initialStage,
      startedAt,
      generation,
    );
    const client = this.createClient(connectionString, appName);

    let ownershipLost = false;
    let released = false;
    let backendPid: number | null = null;
    const abortController = new AbortController();

    const markLost = (reason: string) => {
      if (released || ownershipLost) return;
      ownershipLost = true;
      abortController.abort(new Error(reason));
      this.logger.error(
        `Global archive lock ownership lost type=${operationType} gen=${generation.slice(0, 8)}: ${reason}`,
      );
    };

    client.on('error', (err) => {
      markLost(
        `PostgreSQL lock connection error: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    client.on('end', () => {
      if (!released) {
        markLost('PostgreSQL lock connection ended unexpectedly.');
      }
    });

    try {
      await client.connect();
      const pidRes = await client.query<{ pid: number }>(
        'SELECT pg_backend_pid() AS pid',
      );
      backendPid = pidRes.rows[0]?.pid ?? null;

      const lockRes = await client.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1::int, $2::int) AS acquired',
        [ADMISSION_ARCHIVE_LOCK_KEY_1, ADMISSION_ARCHIVE_LOCK_KEY_2],
      );
      const acquired = Boolean(lockRes.rows[0]?.acquired);

      if (!acquired) {
        let activeOperation: ActiveArchiveOperationView | null = null;
        try {
          const holder = await this.queryActiveHolder(client);
          activeOperation = holder.activeOperation;
        } catch {
          activeOperation = null;
        }
        released = true;
        await client.end().catch(() => undefined);
        return { acquired: false, activeOperation };
      }
    } catch (connectErr) {
      released = true;
      await client.end().catch(() => undefined);
      throw connectErr;
    }

    const handle: ArchiveLockHandle = {
      generation,
      operationType,
      backendPid,
      startedAt,
      abortSignal: abortController.signal,
      isOwned: () => !released && !ownershipLost,
      assertOwned: () => {
        if (released || ownershipLost) {
          throw new Error(
            `Global archive lock ownership is no longer valid (type=${operationType}, gen=${generation.slice(0, 8)}). Aborting mutation to prevent stale writes.`,
          );
        }
      },
      setStage: async (stage: ArchiveLockStage) => {
        if (released || ownershipLost) return;
        const nextAppName = encodeArchiveLockApplicationName(
          operationType,
          stage,
          startedAt,
          generation,
        );
        if (!/^ba\|[A-Z]{2}\|[A-Z]{2}\|\d+\|[0-9a-f]{8}$/.test(nextAppName)) {
          return;
        }
        try {
          await client.query(`SET application_name = '${nextAppName}'`);
        } catch {
          // Best-effort status telemetry; never fail mutation solely on app name update.
        }
      },
      release: async () => {
        if (released) return;
        released = true;
        let unlockFailed = false;
        if (!ownershipLost) {
          try {
            await client.query(
              'SELECT pg_advisory_unlock($1::int, $2::int)',
              [ADMISSION_ARCHIVE_LOCK_KEY_1, ADMISSION_ARCHIVE_LOCK_KEY_2],
            );
          } catch (unlockErr) {
            unlockFailed = true;
            this.logger.warn(
              `pg_advisory_unlock failed for type=${operationType} gen=${generation.slice(0, 8)}; terminating dedicated session to force release: ${unlockErr instanceof Error ? unlockErr.message : String(unlockErr)}`,
            );
          }
        }
        try {
          await client.end();
        } catch (endErr) {
          this.logger.warn(
            `Closing dedicated archive lock client failed gen=${generation.slice(0, 8)}: ${endErr instanceof Error ? endErr.message : String(endErr)}`,
          );
        }
        if (unlockFailed) {
          this.logger.log(
            `Terminated dedicated archive lock session gen=${generation.slice(0, 8)} after unlock failure.`,
          );
        }
      },
    };

    return { acquired: true, handle };
  }

  /**
   * Acquires the global lock non-blockingly for one individual patient mutation.
   * Throws `ArchiveOperationBusyException` (HTTP 409) immediately if busy.
   * Always releases the lock and closes the dedicated session in `finally`.
   */
  async withLockOrThrow<T>(
    operationType: ArchiveLockOperationType,
    fn: (handle: ArchiveLockHandle) => Promise<T>,
    initialStage: ArchiveLockStage = 'PREPARING',
  ): Promise<T> {
    const acquired = await this.tryAcquire(operationType, initialStage);
    if (!acquired.acquired) {
      throw new ArchiveOperationBusyException(acquired.activeOperation);
    }
    const { handle } = acquired;
    try {
      return await this.als.run(handle, () => fn(handle));
    } finally {
      await handle.release();
    }
  }

  /**
   * Acquires the global lock non-blockingly for one individual patient mutation.
   * Returns `{ status: 'ACQUIRED', value }` or `{ status: 'BUSY', activeOperation }`.
   * Always releases the lock and closes the dedicated session in `finally`.
   */
  async tryWithLock<T>(
    operationType: ArchiveLockOperationType,
    fn: (handle: ArchiveLockHandle) => Promise<T>,
    initialStage: ArchiveLockStage = 'PREPARING',
  ): Promise<
    | { status: 'ACQUIRED'; value: T }
    | { status: 'BUSY'; activeOperation: ActiveArchiveOperationView | null }
  > {
    const acquired = await this.tryAcquire(operationType, initialStage);
    if (!acquired.acquired) {
      return { status: 'BUSY', activeOperation: acquired.activeOperation };
    }
    const { handle } = acquired;
    try {
      const value = await this.als.run(handle, () => fn(handle));
      return { status: 'ACQUIRED', value };
    } finally {
      await handle.release();
    }
  }
}
