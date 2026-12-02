import type { Request } from 'express';
import type { RequestClientInfo } from '../../modules/auth/auth.service.js';

/**
 * Extracts normalized client IP (respecting proxy X-Forwarded-For) and User-Agent metadata.
 */
export function extractRequestClientInfo(request: Request): RequestClientInfo {
  const forwarded = request.headers['x-forwarded-for'];
  const ipAddress =
    typeof forwarded === 'string' && forwarded.length > 0
      ? forwarded.split(',')[0].trim()
      : (request.ip ?? null);
  const ua = request.headers['user-agent'];
  return {
    ipAddress,
    userAgent: typeof ua === 'string' ? ua : null,
  };
}
