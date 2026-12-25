import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

export const RESTORE_PENDING_MARKER_PREFIX = 'RESTORE_PENDING_MODE:';
export const B2_CLEANUP_PENDING_PREFIX = 'B2_CLEANUP_PENDING';
export const B2_CLEANUP_FAILED_PREFIX = 'B2_CLEANUP_FAILED';
export const SNAPSHOT_REBUILD_FAILED_PREFIX = 'SNAPSHOT_REBUILD_FAILED';

export function formatSnapshotRebuildFailedMarker(reason: string): string {
  const cleaned = sanitizeMarkerText(reason, 420);
  return `${SNAPSHOT_REBUILD_FAILED_PREFIX};ERR:${cleaned || 'Snapshot rebuild failed'}`.slice(
    0,
    500,
  );
}

export function isSnapshotRebuildStaleMessage(
  errorMessage: string | null | undefined,
): boolean {
  return Boolean(errorMessage?.startsWith(SNAPSHOT_REBUILD_FAILED_PREFIX));
}

/**
 * Approved automatic retry schedule (§11):
 * - Attempt 1: Immediately (0 ms)
 * - Attempt 2: After 1 minute
 * - Attempt 3: After 5 minutes
 * - Attempt 4: After 15 minutes
 * - Attempt 5: After 30 minutes
 * Five total attempts including the initial attempt.
 */
export const ARCHIVE_RETRY_DELAYS_MS: readonly number[] = [
  0,
  60 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
  30 * 60 * 1000,
];

export const MAX_AUTO_ARCHIVE_ATTEMPTS = ARCHIVE_RETRY_DELAYS_MS.length; // 5
export const MAX_AUTO_RESTORE_RETRIES = ARCHIVE_RETRY_DELAYS_MS.length; // 5
export const MAX_AUTO_B2_CLEANUP_RETRIES = ARCHIVE_RETRY_DELAYS_MS.length; // 5
export const STALE_ARCHIVE_LOCK_MS = 15 * 60 * 1000;
export const B2_CLEANUP_RETRY_COOLDOWN_MS = 60 * 1000;
export const ARCHIVE_RECONCILE_INTERVAL_MS = 60 * 1000;

/**
 * Returns the backoff delay (ms) BEFORE executing `nextAttemptNumber` (1-indexed).
 * - nextAttemptNumber = 1 -> 0 ms (immediate)
 * - nextAttemptNumber = 2 -> 60_000 ms (1 min)
 * - nextAttemptNumber = 3 -> 300_000 ms (5 min)
 * - nextAttemptNumber = 4 -> 900_000 ms (15 min)
 * - nextAttemptNumber = 5 -> 1_800_000 ms (30 min)
 * Returns `null` when retry budget (5 total attempts) is exhausted.
 */
export function getRetryDelayMs(nextAttemptNumber: number): number | null {
  const idx = Math.trunc(nextAttemptNumber) - 1;
  if (idx < 0) return 0;
  if (idx >= ARCHIVE_RETRY_DELAYS_MS.length) return null;
  return ARCHIVE_RETRY_DELAYS_MS[idx];
}

/**
 * Computes the timestamp when the next retry after `completedAttempts` should run.
 * Returns `null` when all 5 attempts have been exhausted.
 */
export function computeNextRetryAt(
  completedAttempts: number,
  fromDate = new Date(),
): Date | null {
  const nextAttempt = Math.trunc(completedAttempts) + 1;
  const delayMs = getRetryDelayMs(nextAttempt);
  if (delayMs === null) {
    return null;
  }
  return new Date(fromDate.getTime() + delayMs);
}

/**
 * Checks whether a failed/pending operation that has completed `completedAttempts`
 * is eligible for its next retry as of `now`.
 */
export function isRetryDue(
  lastAttemptAt: Date,
  completedAttempts: number,
  now = new Date(),
): boolean {
  const nextAt = computeNextRetryAt(completedAttempts, lastAttemptAt);
  if (!nextAt) {
    return false;
  }
  return now.getTime() >= nextAt.getTime();
}

export type ArchiveRestoreMode = 'readmission' | 'exact';

export interface ParsedRestorePendingMarker {
  mode: ArchiveRestoreMode;
  attempt: number;
  readmissionDate: string | null;
}

export interface ParsedB2CleanupMarker {
  pending: boolean;
  failed: boolean;
  attempt: number;
  errorSummary: string | null;
}

function sanitizeMarkerText(raw: string | null | undefined, maxLen = 280): string {
  if (!raw) return '';
  return raw.replace(/\s+/g, ' ').replaceAll(';', ',').trim().slice(0, maxLen);
}

export function formatRestorePendingMarker(
  mode: ArchiveRestoreMode,
  attempt: number,
  reason?: string | null,
  readmissionDate?: string | null,
): string {
  const safeAttempt = Math.max(0, Math.trunc(attempt));
  let base = `${RESTORE_PENDING_MARKER_PREFIX}${mode};ATTEMPT:${String(safeAttempt)}`;
  if (readmissionDate && /^\d{4}-\d{2}-\d{2}$/.test(readmissionDate)) {
    base += `;DATE:${readmissionDate}`;
  }
  const cleanedReason = sanitizeMarkerText(reason, 280);
  if (!cleanedReason) {
    return base;
  }
  return `${base};ERR:${cleanedReason}`.slice(0, 500);
}

export function parseRestorePendingMarker(
  errorMessage: string | null | undefined,
): ParsedRestorePendingMarker {
  if (!errorMessage) {
    return { mode: 'exact', attempt: 0, readmissionDate: null };
  }
  const modeMatch = /RESTORE_PENDING_MODE:(readmission|exact)/.exec(errorMessage);
  const attemptMatch = /ATTEMPT:(\d+)/.exec(errorMessage);
  const dateMatch = /DATE:(\d{4}-\d{2}-\d{2})/.exec(errorMessage);
  const mode: ArchiveRestoreMode =
    modeMatch?.[1] === 'readmission' ? 'readmission' : 'exact';
  const attempt = attemptMatch ? Number.parseInt(attemptMatch[1], 10) : 0;
  return {
    mode,
    attempt: Number.isFinite(attempt) && attempt >= 0 ? attempt : 0,
    readmissionDate: dateMatch?.[1] ?? null,
  };
}

export function formatB2CleanupPendingMarker(
  attempt: number,
  failedKeys: ReadonlyArray<{ key: string; error: string }>,
  exhausted = false,
): string {
  const safeAttempt = Math.max(1, Math.trunc(attempt));
  const prefix = exhausted ? B2_CLEANUP_FAILED_PREFIX : B2_CLEANUP_PENDING_PREFIX;
  const details = failedKeys
    .map((f) => `${f.key} (${f.error})`)
    .join(', ');
  const sanitized = sanitizeMarkerText(details, 380);
  return `${prefix};ATTEMPT:${String(safeAttempt)}${sanitized ? `;ERR:${sanitized}` : ''}`.slice(
    0,
    500,
  );
}

export function parseB2CleanupMarker(
  errorMessage: string | null | undefined,
): ParsedB2CleanupMarker {
  if (!errorMessage) {
    return { pending: false, failed: false, attempt: 0, errorSummary: null };
  }
  const pending = errorMessage.startsWith(B2_CLEANUP_PENDING_PREFIX);
  const failed = errorMessage.startsWith(B2_CLEANUP_FAILED_PREFIX);
  if (!pending && !failed) {
    return { pending: false, failed: false, attempt: 0, errorSummary: null };
  }
  const attemptMatch = /ATTEMPT:(\d+)/.exec(errorMessage);
  const errIdx = errorMessage.indexOf(';ERR:');
  const attempt = attemptMatch ? Number.parseInt(attemptMatch[1], 10) : 1;
  return {
    pending,
    failed,
    attempt: Number.isFinite(attempt) && attempt >= 0 ? attempt : 1,
    errorSummary: errIdx >= 0 ? errorMessage.slice(errIdx + 5).trim() || null : null,
  };
}

export function isB2CleanupPendingErrorMessage(
  errorMessage: string | null | undefined,
): boolean {
  return Boolean(errorMessage?.startsWith(B2_CLEANUP_PENDING_PREFIX));
}

/**
 * Errors that must NOT be auto-retried (caller conflicts, missing archive rows,
 * integrity/tamper mismatches, snapshot mismatches, or missing configuration).
 */
export function isNonRetryableArchiveError(error: unknown): boolean {
  if (
    error instanceof ConflictException ||
    error instanceof BadRequestException ||
    error instanceof NotFoundException ||
    error instanceof UnprocessableEntityException
  ) {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return /checksum verification failed|decryption failed|truncated|config blocked|already exists|missing encrypted sidecar|snapshot mismatch|consistency check failed|invalid admission archive header|exceeds the maximum supported encrypted object size/i.test(
    msg,
  );
}

/**
 * Bounded exponential backoff schedule for global archive lock contention:
 * Initial attempt (0 ms), Retry 1 (30s), Retry 2 (60s), Retry 3 (120s) + small jitter.
 * Never holds the lock while waiting; each retry opens a fresh lock lifecycle.
 */
export const LOCK_CONTENTION_RETRY_DELAYS_MS: readonly number[] = [
  0,
  30 * 1000,
  60 * 1000,
  120 * 1000,
];

export function computeLockContentionDelayMs(
  retryIndex: number,
  randomFn: () => number = Math.random,
): number | null {
  if (retryIndex < 0 || retryIndex >= LOCK_CONTENTION_RETRY_DELAYS_MS.length) {
    return null;
  }
  const base = LOCK_CONTENTION_RETRY_DELAYS_MS[retryIndex];
  if (base === 0) return 0;
  // Small ±15% random jitter prevents thundering-herd contention with manual actions.
  const jitterFactor = 0.85 + randomFn() * 0.3;
  return Math.round(base * jitterFactor);
}

export type FreshLockRetryResult<T> =
  | { status: 'SUCCESS'; value: T; attempts: number }
  | { status: 'DEFERRED_LOCK_BUSY'; attempts: number };

/**
 * Repeatedly executes `attemptFn` using a fresh lock acquisition per attempt.
 * When `attemptFn` returns `{ status: 'BUSY' }`, waits outside the lock using
 * bounded exponential backoff + jitter. Never classifies contention as FAILED.
 */
export async function executeWithFreshLockRetry<T>(
  attemptFn: (attempt: number) => Promise<
    { status: 'ACQUIRED'; value: T } | { status: 'BUSY' }
  >,
  options?: {
    delaysMs?: readonly number[];
    randomFn?: () => number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<FreshLockRetryResult<T>> {
  const delays = options?.delaysMs ?? LOCK_CONTENTION_RETRY_DELAYS_MS;
  const randomFn = options?.randomFn ?? Math.random;
  const sleep =
    options?.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (let i = 0; i < delays.length; i += 1) {
    const base = delays[i];
    if (base > 0) {
      const waitMs = Math.round(base * (0.85 + randomFn() * 0.3));
      await sleep(waitMs);
    }
    const res = await attemptFn(i + 1);
    if (res.status === 'ACQUIRED') {
      return { status: 'SUCCESS', value: res.value, attempts: i + 1 };
    }
  }
  return { status: 'DEFERRED_LOCK_BUSY', attempts: delays.length };
}

export async function retryArchiveOperation<T>(
  operation: (attempt: number) => Promise<T>,
  options: {
    maxAttempts: number;
    baseDelayMs?: number;
    shouldRetry?: (error: unknown) => boolean;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<T> {
  const maxAttempts = Math.max(1, Math.trunc(options.maxAttempts));
  const baseDelayMs = options.baseDelayMs ?? 200;
  const shouldRetry =
    options.shouldRetry ?? ((err: unknown) => !isNonRetryableArchiveError(err));
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !shouldRetry(error)) {
        throw error;
      }
      await sleep(baseDelayMs * Math.pow(3, attempt - 1));
    }
  }
  throw lastError;
}
