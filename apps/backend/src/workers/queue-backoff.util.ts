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

export function computeNextRetryAt(
  attemptCount: number,
  now = new Date(),
): Date {
  const delayMs = computeRetryBackoffMinutes(attemptCount) * 60_000;
  return new Date(now.getTime() + delayMs);
}

/**
 * Strips email addresses, Postgres URIs, presigned query strings, and control chars
 * from worker error messages so database `last_error` and public GitHub Actions logs stay PII-free.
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
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\?[^\s"'`]+/g, '?[REDACTED_QUERY]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 500);
}
