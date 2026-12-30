import { timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { getBackendEnv } from '../../config/env.schema.js';
import {
  CSRF_COOKIE_NAME,
  extractCookieFromRequest,
} from '../../modules/auth/auth.schemas.js';

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function parseOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl || rawUrl === 'null') {
    return null;
  }
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

function tokensMatchConstantTime(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function getAllowedOrigins(): Set<string> {
  const env = getBackendEnv();
  const origins = new Set<string>();
  for (const candidate of [env.FRONTEND_ORIGIN, env.APP_URL]) {
    const normalized = parseOrigin(candidate);
    if (normalized) {
      origins.add(normalized);
    }
  }
  return origins;
}

function extractValidatedOrigin(request: Request): string | null {
  const originHeader = request.headers.origin;
  if (typeof originHeader === 'string' && originHeader.length > 0) {
    return parseOrigin(originHeader);
  }

  const refererHeader = request.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.length > 0) {
    return parseOrigin(refererHeader);
  }

  return null;
}

/**
 * Validates Origin/Referer against the allowed origin allowlist when either header is present
 * on pre-auth endpoints (login, forgot-password, reset-password), where no CSRF cookie exists yet.
 * Non-browser callers that omit both headers remain allowed.
 */
@Injectable()
export class AuthOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_HTTP_METHODS.has(request.method.toUpperCase())) {
      return true;
    }

    const hasOrigin =
      typeof request.headers.origin === 'string' &&
      request.headers.origin.length > 0;
    const hasReferer =
      typeof request.headers.referer === 'string' &&
      request.headers.referer.length > 0;
    if (!hasOrigin && !hasReferer) {
      return true;
    }

    const requestOrigin = extractValidatedOrigin(request);
    if (!requestOrigin || !getAllowedOrigins().has(requestOrigin)) {
      throw new ForbiddenException('Missing or invalid request origin.');
    }

    return true;
  }
}

/**
 * Enforces strict Origin/Referer allowlist checking on POST /api/v1/auth/logout
 * without requiring double-submit `bsf_csrf`, preventing "fake logout" traps on
 * shared clinic PCs if the non-HttpOnly `bsf_csrf` cookie is cleared or stale
 * while still blocking cross-site logout CSRF (Origin: evil / null / missing).
 */
@Injectable()
export class LogoutOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_HTTP_METHODS.has(request.method.toUpperCase())) {
      return true;
    }

    const requestOrigin = extractValidatedOrigin(request);
    if (!requestOrigin || !getAllowedOrigins().has(requestOrigin)) {
      throw new ForbiddenException('Missing or invalid request origin.');
    }

    return true;
  }
}

/**
 * Enforces Origin/Referer allowlist checking and double-submit CSRF token validation
 * (`bsf_csrf` cookie vs `X-CSRF-Token` header) on state-changing cookie-authenticated requests.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_HTTP_METHODS.has(request.method.toUpperCase())) {
      return true;
    }

    const allowedOrigins = getAllowedOrigins();
    const requestOrigin = extractValidatedOrigin(request);
    if (!requestOrigin || !allowedOrigins.has(requestOrigin)) {
      throw new ForbiddenException('Missing or invalid request origin.');
    }

    const cookieToken = extractCookieFromRequest(request, CSRF_COOKIE_NAME);
    const headerRaw = request.headers['x-csrf-token'];
    const headerToken = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;

    if (
      !cookieToken ||
      typeof headerToken !== 'string' ||
      !tokensMatchConstantTime(cookieToken, headerToken.trim())
    ) {
      throw new ForbiddenException('Invalid or missing CSRF token.');
    }

    return true;
  }
}
