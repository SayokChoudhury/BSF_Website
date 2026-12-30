import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import {
  ALLOW_AUTHENTICATED_METADATA_KEY,
  REQUIRED_ANY_PERMISSIONS_METADATA_KEY,
  REQUIRED_PERMISSIONS_METADATA_KEY,
} from '../../src/common/decorators/require-permissions.decorator.js';
import { RbacPermissionsGuard } from '../../src/common/guards/rbac.guard.js';
import { EmailDeliveryStatus } from '../../src/generated/prisma/client.js';
import {
  AdmissionArchiveStorageService,
  assertPrivateArchiveBucket,
  hasPreprodBucketToken,
  hasProductionBucketToken,
} from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import type { MailConfigService } from '../../src/infrastructure/mailer/mail-config.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import {
  canTransitionEmailDeliveryStatus,
  ResendWebhookController,
} from '../../src/modules/finance/resend-webhook.controller.js';
import {
  sanitizeWorkerError,
  startWorkerLeaseHeartbeat,
} from '../../src/workers/queue-backoff.util.js';

function makeExecutionContext(user: { permissions: string[] } | undefined) {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('Phase 4 — Security & Worker Hardening', () => {
  it('RbacPermissionsGuard fails closed when permission metadata is missing and honors @AllowAuthenticated()', () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: string) => {
        if (key === REQUIRED_PERMISSIONS_METADATA_KEY) return undefined;
        if (key === REQUIRED_ANY_PERMISSIONS_METADATA_KEY) return undefined;
        if (key === ALLOW_AUTHENTICATED_METADATA_KEY) return undefined;
        return undefined;
      }),
    } as unknown as Reflector;

    const guard = new RbacPermissionsGuard(reflector);
    expect(() =>
      guard.canActivate(makeExecutionContext({ permissions: ['admission:read'] })),
    ).toThrow(ForbiddenException);

    // Explicit @AllowAuthenticated() permits access without a permission code
    vi.mocked(reflector.getAllAndOverride).mockImplementation((key: string) =>
      key === ALLOW_AUTHENTICATED_METADATA_KEY ? true : undefined,
    );
    expect(
      guard.canActivate(makeExecutionContext({ permissions: [] })),
    ).toBe(true);
  });

  it('sanitizeWorkerError strips DB URLs, emails, query tokens, and patient-bearing archive/invoice keys', () => {
    const sanitized = sanitizeWorkerError(
      new Error(
        'Failed reading archives/production/2026/12/John_Doe_BSF-PAT-001/admission_ep1.sql.zst.enc and finance-archives/preprod/2026/05/Jane_BSF-002/finance-ledger.json.enc for john@example.com on postgresql://u:pw@host:5432/db?sslmode=require',
      ),
    );
    expect(sanitized).not.toContain('John_Doe');
    expect(sanitized).not.toContain('BSF-PAT-001');
    expect(sanitized).not.toContain('john@example.com');
    expect(sanitized).not.toContain('postgresql://');
    expect(sanitized).toContain('[REDACTED_OBJECT_KEY]');
    expect(sanitized).toContain('[REDACTED_EMAIL]');
    expect(sanitized).toContain('[REDACTED_DB_URL]');
  });

  it('assertPrivateArchiveBucket rejects backup/media/invoice buckets and cross-environment targeting', () => {
    expect(hasProductionBucketToken('bsf-patient-admission-archive-prod')).toBe(true);
    expect(hasProductionBucketToken('bsf-archive_production')).toBe(true);
    expect(hasProductionBucketToken('bsf-patient-archive-producer')).toBe(false);
    expect(hasProductionBucketToken('bsf-patient-admission-archive-preprod')).toBe(false);
    expect(hasPreprodBucketToken('bsf-patient-admission-archive-preprod')).toBe(true);
    expect(hasPreprodBucketToken('bsf-patient-admission-archive-pre-prod')).toBe(true);

    expect(() =>
      assertPrivateArchiveBucket(
        'bsf-db-backups-prod',
        'bsf-prod-media',
        'bsf-prod-invoices',
        'bsf-db-backups-prod',
        'production',
      ),
    ).toThrow(/cannot store encrypted admission archives/i);
    expect(() =>
      assertPrivateArchiveBucket(
        'bsf-patient-admission-archive-preprod',
        undefined,
        undefined,
        undefined,
        'production',
      ),
    ).toThrow(/cannot target non-production/i);
    expect(() =>
      assertPrivateArchiveBucket(
        'bsf-patient-admission-archive-prod',
        undefined,
        undefined,
        undefined,
        'preprod',
      ),
    ).toThrow(/cannot target production/i);

    const storage = new AdmissionArchiveStorageService();
    // Production MUST NOT silently fall back to BACKUP_* or STORAGE_*
    expect(() =>
      storage.loadConfig({
        NODE_ENV: 'production',
        BSF_ACTIVE_TARGET_ENVIRONMENT: 'production',
        BACKUP_S3_BUCKET: 'bsf-db-backups-prod',
        BACKUP_S3_ENDPOINT: 'https://s3.example.test',
        BACKUP_S3_REGION: 'us-east-1',
        BACKUP_S3_ACCESS_KEY: 'k',
        BACKUP_S3_SECRET_KEY: 's',
        BACKUP_ENCRYPTION_KEY: 'a'.repeat(64),
      }),
    ).toThrow(/Production requires dedicated ADMISSION_ARCHIVE_/i);

    // CRIT-6: NODE_ENV=production with unset BSF_ACTIVE_TARGET_ENVIRONMENT and non-token bucket MUST fail closed as production
    expect(() =>
      storage.loadConfig({
        NODE_ENV: 'production',
        ADMISSION_ARCHIVE_S3_BUCKET: 'bsf-custom-archive',
        BACKUP_S3_ENDPOINT: 'https://s3.example.test',
        BACKUP_S3_REGION: 'us-east-1',
        BACKUP_S3_ACCESS_KEY: 'k',
        BACKUP_S3_SECRET_KEY: 's',
        BACKUP_ENCRYPTION_KEY: 'a'.repeat(64),
      }),
    ).toThrow(/Production requires dedicated ADMISSION_ARCHIVE_/i);

    // Explicit preprod override still resolves cleanly for preprod drill contexts
    const preprodCfg = storage.loadConfig({
      NODE_ENV: 'production',
      BSF_ACTIVE_TARGET_ENVIRONMENT: 'preprod',
      ADMISSION_ARCHIVE_S3_BUCKET: 'bsf-custom-preprod-archive',
      BACKUP_S3_ENDPOINT: 'https://s3.example.test',
      BACKUP_S3_REGION: 'us-east-1',
      BACKUP_S3_ACCESS_KEY: 'k',
      BACKUP_S3_SECRET_KEY: 's',
      BACKUP_ENCRYPTION_KEY: 'a'.repeat(64),
    });
    expect(preprodCfg.environment).toBe('preprod');
  });

  it('enforces monotonic Resend email delivery state ordering and deduplicates replayed svix-id events', async () => {
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.ACCEPTED,
        EmailDeliveryStatus.SENT,
      ),
    ).toBe(true);
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.DELIVERED,
        EmailDeliveryStatus.SENT,
      ),
    ).toBe(false);
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.BOUNCED,
        EmailDeliveryStatus.DELIVERED,
      ),
    ).toBe(false);
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.DELIVERED,
        EmailDeliveryStatus.BOUNCED,
      ),
    ).toBe(true);

    const rawSecret = Buffer.from('test-webhook-secret-32-bytes-ok!').toString(
      'base64',
    );
    const svixSecret = `whsec_${rawSecret}`;
    const body = { type: 'email.delivered', data: { email_id: 'em_123' } };
    const rawBody = JSON.stringify(body);
    const svixId = 'msg_unique_1';
    const svixTimestamp = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', Buffer.from(rawSecret, 'base64'))
      .update(`${svixId}.${svixTimestamp}.${rawBody}`)
      .digest('base64');

    const seen = new Set<string>();
    const jobUpdate = vi.fn().mockResolvedValue({});
    const controller = new ResendWebhookController(
      {
        webhookEvent: {
          create: vi.fn(async ({ data }: { data: { eventId: string } }) => {
            if (seen.has(data.eventId)) {
              const err = new Error('Unique constraint') as Error & { code: string };
              err.code = 'P2002';
              throw err;
            }
            seen.add(data.eventId);
            return {};
          }),
        },
        emailDeliveryJob: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'job-1',
            campaignId: 'camp-1',
            deliveryStatus: EmailDeliveryStatus.ACCEPTED,
            deliveredAt: null,
          }),
          findMany: vi.fn().mockResolvedValue([
            { deliveryStatus: EmailDeliveryStatus.DELIVERED },
          ]),
          update: jobUpdate,
        },
        emailCampaign: { update: vi.fn().mockResolvedValue({}) },
      } as unknown as PrismaService,
      { resendWebhookSecret: svixSecret } as MailConfigService,
    );

    const first = await controller.handleResendWebhook(
      { rawBody } as never,
      body,
      svixId,
      svixTimestamp,
      `v1,${sig}`,
    );
    expect(first).toEqual({
      received: true,
      duplicate: false,
      matched: true,
      updated: true,
    });

    const replay = await controller.handleResendWebhook(
      { rawBody } as never,
      body,
      svixId,
      svixTimestamp,
      `v1,${sig}`,
    );
    expect(replay).toEqual({
      received: true,
      duplicate: true,
      matched: false,
      updated: false,
    });
    expect(jobUpdate).toHaveBeenCalledTimes(1);
  });

  it('startWorkerLeaseHeartbeat renews active jobs and stops immediately when ownership is lost', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const hb = startWorkerLeaseHeartbeat(
        async () => {
          calls += 1;
          return calls < 2; // Lose ownership on 2nd beat
        },
        { intervalMs: 100 },
      );

      await vi.advanceTimersByTimeAsync(100);
      expect(calls).toBe(1);
      expect(hb.isOwnershipLost()).toBe(false);

      await vi.advanceTimersByTimeAsync(100);
      expect(calls).toBe(2);
      expect(hb.isOwnershipLost()).toBe(true);

      await vi.advanceTimersByTimeAsync(500);
      expect(calls).toBe(2); // Stopped cleanly after losing ownership
      hb.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('verifies every route on every RbacPermissionsGuard controller declares explicit permission metadata', () => {
    const testDir = dirname(fileURLToPath(import.meta.url));
    const modulesDir = resolve(testDir, '../../src/modules');

    const controllerFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.endsWith('.controller.ts')) controllerFiles.push(full);
      }
    };
    walk(modulesDir);

    const missing: string[] = [];
    for (const file of controllerFiles) {
      const source = readFileSync(file, 'utf8');
      if (!source.includes('RbacPermissionsGuard')) continue;

      // Split per @Controller( declaration so public + admin controllers in one file are checked accurately.
      const classBlocks = source.split(/(?=@Controller\()/);
      for (const block of classBlocks) {
        if (!block.startsWith('@Controller(')) continue;
        // Strip comments before scanning decorators
        const cleaned = block
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/.*$/gm, '');
        const headerEnd = cleaned.indexOf('export class ');
        const classHeader = headerEnd >= 0 ? cleaned.slice(0, headerEnd) : '';
        if (!classHeader.includes('RbacPermissionsGuard')) continue;

        const body = headerEnd >= 0 ? cleaned.slice(headerEnd) : '';
        const routeRegex = /@(?:Get|Post|Put|Patch|Delete)\([^)]*\)([\s\S]*?)(?=\n\s*(?:async\s+)?[a-zA-Z0-9_]+\s*\()/g;
        let match: RegExpExecArray | null;
        while ((match = routeRegex.exec(body)) !== null) {
          const between = match[1] ?? '';
          const hasMeta =
            /@RequirePermissions\(/.test(between) ||
            /@RequireAnyPermission\(/.test(between) ||
            /@AllowAuthenticated\(/.test(between);
          if (!hasMeta) {
            missing.push(`${file}: ${match[0].slice(0, 80).replace(/\s+/g, ' ')}`);
          }
        }
      }
    }

    expect(controllerFiles.length).toBeGreaterThan(15);
    expect(missing).toEqual([]);
  });
});
