import { createHmac, timingSafeEqual } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import {
  PREVIEW_TOKEN_TTL_MS,
  type PreviewEntityType,
} from './pages.schemas.js';

export interface SignedPreviewPayload {
  entityType: PreviewEntityType;
  slug: string;
  iat: number;
  exp: number;
}

function signBase64Payload(payloadB64: string, secret: string): string {
  return createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

function signaturesEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Creates a stateless 5-minute HMAC-SHA256 preview token scoped to an entity type and slug.
 */
export function signPreviewToken(
  entityType: PreviewEntityType,
  slug: string,
  secret: string,
  nowMs = Date.now(),
): { token: string; expiresAt: Date } {
  const expMs = nowMs + PREVIEW_TOKEN_TTL_MS;
  const payload: SignedPreviewPayload = {
    entityType,
    slug,
    iat: nowMs,
    exp: expMs,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const signature = signBase64Payload(payloadB64, secret);

  return {
    token: `${payloadB64}.${signature}`,
    expiresAt: new Date(expMs),
  };
}

/**
 * Verifies an HMAC-SHA256 preview token's integrity, expiration, and scope.
 */
export function verifyPreviewToken(
  rawToken: string | undefined,
  expectedEntityType: PreviewEntityType,
  expectedSlug: string,
  secret: string,
  nowMs = Date.now(),
): SignedPreviewPayload {
  if (!rawToken || rawToken.trim().length === 0) {
    throw new UnauthorizedException('Preview token is required.');
  }

  const parts = rawToken.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new UnauthorizedException('Preview token is malformed.');
  }

  const [payloadB64, providedSig] = parts;
  const expectedSig = signBase64Payload(payloadB64, secret);
  if (!signaturesEqual(providedSig, expectedSig)) {
    throw new UnauthorizedException('Preview token signature is invalid.');
  }

  let parsed: unknown;
  try {
    const json = Buffer.from(payloadB64, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    throw new UnauthorizedException('Preview token payload is unreadable.');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new UnauthorizedException('Preview token payload is invalid.');
  }

  const candidate = parsed as Partial<SignedPreviewPayload>;
  if (
    typeof candidate.exp !== 'number' ||
    candidate.exp <= nowMs ||
    candidate.entityType !== expectedEntityType ||
    candidate.slug !== expectedSlug
  ) {
    throw new UnauthorizedException(
      'Preview token is expired or does not match the requested page.',
    );
  }

  return candidate as SignedPreviewPayload;
}
