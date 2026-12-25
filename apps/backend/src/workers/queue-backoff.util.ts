export const DEFAULT_LOCK_TTL_MINUTES = 5;
export const DEFAULT_MAX_JOB_ATTEMPTS = 5;
export const MAX_BACKOFF_MINUTES = 60;

/**
 * Computes controlled exponential backoff in minutes: 2m, 4m, 8m, 16m, 32m, capped at 60m.
 */
export function computeRetryBackoffMinutes(attemptCount: number): number {
  const exponent = Math.max(1, Math.min(10, Math.floor(attemptCount)));
  return Math.min(MAX_BACKOFF_MINUTES, 2 ** exponent);
}

export interface WorkerLeaseHeartbeatHandle {
  isOwnershipLost(): boolean;
  stop(): void;
}

/**
 * Periodically extends a background worker job's lease while processing.
 * Calls `renewFn()` every `max(30s, ttl / 3)`. If `renewFn()` returns `false`
 * (the owning worker_id no longer holds the row), marks ownership lost and stops.
 */
export function startWorkerLeaseHeartbeat(
  renewFn: () => Promise<boolean>,
  options?: { lockTtlMinutes?: number; intervalMs?: number },
): WorkerLeaseHeartbeatHandle {
  const ttlMs = (options?.lockTtlMinutes ?? DEFAULT_LOCK_TTL_MINUTES) * 60_000;
  const intervalMs =
    options?.intervalMs ?? Math.max(30_000, Math.floor(ttlMs / 3));
  let ownershipLost = false;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped || ownershipLost) return;
    void renewFn()
      .then((renewed) => {
        if (!renewed) {
          ownershipLost = true;
          stopped = true;
          clearInterval(timer);
        }
      })
      .catch(() => {
        // Transient network hiccup; next beat retries before TTL expiry.
      });
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    isOwnershipLost: () => ownershipLost,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}

export function computeNextRetryAt(
  attemptCount: number,
  now = new Date(),
): Date {
  const delayMs = computeRetryBackoffMinutes(attemptCount) * 60_000;
  return new Date(now.getTime() + delayMs);
}

/**
 * Strips email addresses, Postgres URIs, presigned query strings, patient-bearing
 * archive object keys, and control chars from worker/archive log messages so
 * database error fields and public GitHub Actions logs stay strictly PII-free.
 */
export function sanitizeWorkerError(error: unknown): string {
  const raw =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
        ? error
        : 'Unknown worker error';

  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, '[REDACTED_DB_URL]')
    .replace(
      /(?:finance-archives|archives|invoices)\/[^\s"'`,;)]+/gi,
      '[REDACTED_OBJECT_KEY]',
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\?[^\s"'`]+/g, '?[REDACTED_QUERY]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 500);
}
