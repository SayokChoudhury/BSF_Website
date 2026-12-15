import { createHmac, timingSafeEqual } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';

const MAX_WEBHOOK_TOLERANCE_SECONDS = 300;

export interface VerifyResendWebhookInput {
  rawBody: Buffer | string;
  svixId: string | undefined;
  svixTimestamp: string | undefined;
  svixSignature: string | undefined;
  secret: string;
  nowSeconds?: number;
}

/**
 * Verifies Svix/Resend webhook HMAC-SHA256 signature with timing-safe comparison
 * and a 5-minute replay timestamp guard.
 */
export function verifyResendWebhookSignature(
  input: VerifyResendWebhookInput,
): void {
  const { rawBody, svixId, svixTimestamp, svixSignature, secret } = input;
  if (!svixId || !svixTimestamp || !svixSignature) {
    throw new UnauthorizedException(
      'Missing required Svix webhook signature headers.',
    );
  }

  const timestampSec = Number.parseInt(svixTimestamp, 10);
  const nowSec = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (
    !Number.isFinite(timestampSec) ||
    Math.abs(nowSec - timestampSec) > MAX_WEBHOOK_TOLERANCE_SECONDS
  ) {
    throw new UnauthorizedException(
      'Webhook signature timestamp is expired or invalid.',
    );
  }

  const trimmedSecret = secret.trim();
  const base64Key = trimmedSecret.startsWith('whsec_')
    ? trimmedSecret.slice('whsec_'.length)
    : trimmedSecret;
  const keyBytes = Buffer.from(base64Key, 'base64');
  if (keyBytes.length === 0) {
    throw new UnauthorizedException('Invalid webhook signing secret.');
  }

  const bodyText = Buffer.isBuffer(rawBody)
    ? rawBody.toString('utf8')
    : rawBody;
  const signedContent = `${svixId}.${svixTimestamp}.${bodyText}`;
  const expectedSig = createHmac('sha256', keyBytes)
    .update(signedContent)
    .digest('base64');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  const signatures = svixSignature
    .split(/\s+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith('v1,'))
    .map((entry) => entry.slice(3));

  const matched = signatures.some((candidate) => {
    const candidateBuf = Buffer.from(candidate, 'utf8');
    return (
      candidateBuf.length === expectedBuf.length &&
      timingSafeEqual(candidateBuf, expectedBuf)
    );
  });

  if (!matched) {
    throw new UnauthorizedException('Invalid Resend webhook signature.');
  }
}
