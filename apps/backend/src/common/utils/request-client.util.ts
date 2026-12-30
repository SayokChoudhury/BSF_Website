import { isIP } from 'node:net';
import type { Request } from 'express';
import type { RequestClientInfo } from '../../modules/auth/auth.service.js';

/**
 * Validates and normalizes an Express-resolved IP address so Postgres `INET`
 * inserts never fail on malformed values and spoofed `X-Forwarded-For` headers
 * are never trusted directly.
 */
export function normalizeValidatedIpAddress(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const mappedIpv4 = trimmed.startsWith('::ffff:')
    ? trimmed.slice('::ffff:'.length)
    : null;
  if (mappedIpv4 && isIP(mappedIpv4) === 4) {
    return mappedIpv4;
  }
  return isIP(trimmed) !== 0 ? trimmed : null;
}

/**
 * Redacts sensitive query parameter values (e.g. `?token=...`) before writing
 * request URLs into structured logs or exception traces.
 */
export function redactSensitiveUrlParams(
  rawUrl: string | null | undefined,
): string {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
    return '';
  }
  return rawUrl.replace(
    /([?&](?:token|secret|password|code|resetToken)=)[^&#]*/gi,
    '$1[REDACTED]',
  );
}

/**
 * Extracts validated client IP (via Express `request.ip`, honoring `TRUST_PROXY_HOPS`)
 * and User-Agent metadata.
 */
export function extractRequestClientInfo(request: Request): RequestClientInfo {
  const ua = request.headers['user-agent'];
  return {
    ipAddress: normalizeValidatedIpAddress(request.ip),
    userAgent: typeof ua === 'string' ? ua : null,
  };
}
