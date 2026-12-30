import { createHmac } from 'node:crypto';
import {
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { describe, expect, it, vi } from 'vitest';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  EmailDeliveryStatus,
  JobQueueStatus,
} from '../../src/generated/prisma/client.js';
import {
  buildDeterministicAdmissionSql,
  decryptArchiveBuffer,
  encryptArchiveBuffer,
  extractAdmissionSqlIdentity,
  parseAdmissionArchiveEncryptionKey,
  parseAdmissionArchiveKeyring,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import type { MailConfigService } from '../../src/infrastructure/mailer/mail-config.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { AdmissionArchiveService } from '../../src/modules/admissions/admission-archive.service.js';
import { formatB2CleanupPendingMarker } from '../../src/modules/admissions/admission-archive-retry.util.js';
import { AdmissionEpisodesService } from '../../src/modules/admissions/admission-episodes.service.js';
import {
  isFinanceArchiveKeyForPatient,
  normalizeArchivedFinanceTransaction,
} from '../../src/modules/admissions/finance-restore-merge.util.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import { AuthService } from '../../src/modules/auth/auth.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import {
  canTransitionEmailDeliveryStatus,
  ResendWebhookController,
} from '../../src/modules/finance/resend-webhook.controller.js';
import { EmailDeliveryProcessor } from '../../src/workers/email-delivery.processor.js';
import { ReconciliationProcessor } from '../../src/workers/reconciliation.processor.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Test Admin',
  lastLoginAt: null,
  roles: ['SUPER_ADMIN'],
  permissions: [
    'admission:read',
    'admission:write',
    'admission:archive:read',
    'admission:archive:restore',
  ],
};

function signSvix(secret: string, id: string, timestamp: string, rawBody: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const sig = createHmac('sha256', key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest('base64');
  return `v1,${sig}`;
}

describe('Remediation Batch — 18 Production Safety Fixes', () => {
  it('HIGH-A3: extractAdmissionSqlIdentity parses strings containing ); and ) ON CONFLICT and escaped quotes', () => {
    const sql = buildDeterministicAdmissionSql({
      patientName: "O'Brien, John",
      patientId: 'BSF-PAT-2026-0042',
      admissionDate: new Date('2026-01-10T00:00:00.000Z'),
      dischargeDate: new Date('2026-02-10T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      doctorFinalRemarks: "Note ); SELECT 1; ) ON CONFLICT DO NOTHING -- 'ok'",
      currentEpisodeId: '22222222-2222-4222-8222-222222222222',
    });

    const parsed = extractAdmissionSqlIdentity(sql);
    expect(parsed).toEqual({
      patientName: "O'Brien, John",
      patientId: 'BSF-PAT-2026-0042',
      admissionDate: '2026-01-10',
      dischargeDate: '2026-02-10',
      currentEpisodeId: '22222222-2222-4222-8222-222222222222',
    });
  });

  it('HIGH-A10: parseAdmissionArchiveKeyring decrypts legacy BSFARC01 alongside rotated BSFARC02', () => {
    const key1Raw = '1'.repeat(64);
    const key2Raw = '2'.repeat(64);
    const key1 = parseAdmissionArchiveEncryptionKey(key1Raw);
    const key2 = parseAdmissionArchiveEncryptionKey(key2Raw);

    const legacyCt = encryptArchiveBuffer(Buffer.from('legacy-v1'), key1, 'BSFARC01');
    const rotatedCt = encryptArchiveBuffer(Buffer.from('rotated-v2'), key2, 'BSFARC02');

    const ring = parseAdmissionArchiveKeyring(
      key2Raw,
      `BSFARC01:${key1Raw}`,
      'BSFARC02',
    );
    expect(decryptArchiveBuffer(legacyCt, ring).toString('utf8')).toBe('legacy-v1');
    expect(decryptArchiveBuffer(rotatedCt, ring).toString('utf8')).toBe('rotated-v2');
  });

  it('HIGH-A2: isFinanceArchiveKeyForPatient blocks cross-patient collisions while matching valid prod folders', () => {
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/production/2026/05/Rahul_Das_BSF-PAT-2026-0001/finance-ledger.json.enc',
        'production',
        'BSF-PAT-2026-0001',
      ),
    ).toBe(true);
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/production/2026/05/BSF-PAT-2026-0001_BSF-PAT-2026-0002/finance-ledger.json.enc',
        'production',
        'BSF-PAT-2026-0001',
      ),
    ).toBe(false);
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/production/2026/05/Rahul_Das_BSF-PAT-2026-00010/finance-ledger.json.enc',
        'production',
        'BSF-PAT-2026-0001',
      ),
    ).toBe(false);
  });

  it('HIGH-A12: normalizeArchivedFinanceTransaction fails closed on malformed rows or unknown status', () => {
    expect(() =>
      normalizeArchivedFinanceTransaction(
        {
          id: 'not-a-uuid',
          transactionType: 'BILL',
          transactionAmountInr: 1000,
          status: 'PENDING',
        },
        'Patient A',
        'acct-1',
      ),
    ).toThrow(/UUID/i);

    expect(() =>
      normalizeArchivedFinanceTransaction(
        {
          id: '33333333-3333-4333-8333-333333333333',
          transactionType: 'BILL',
          transactionAmountInr: 1000,
          status: 'BOGUS_STATUS',
        },
        'Patient A',
        'acct-1',
      ),
    ).toThrow(/status/i);
  });

  it('CRIT-1: replaceArchivedPatientB2ObjectUnlocked fails closed on sidecar read failure without uploading or mutating index', async () => {
    const uploadMock = vi.fn();
    const indexUpdateMock = vi.fn();
    const prisma = {
      patientArchiveIndex: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'arc-crit1',
          patientAccountId: 'acct-crit1',
          episodeId: 'ep-1',
          patientId: 'BSF-PAT-2026-0111',
          patientName: 'Crit One',
          archiveBucket: 'bsf-archive-preprod',
          archiveKey: 'archives/preprod/2026/01/Crit_One/admission.sql.zst.enc',
          sidecarKey: 'archives/preprod/2026/01/Crit_One/metadata.json.enc',
          sidecarChecksumSha256: 'abc',
          archiveStatus: AdmissionArchiveStatus.ARCHIVED,
          dischargeDate: new Date('2026-01-20T00:00:00.000Z'),
        }),
        update: indexUpdateMock,
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            patientAccountId: 'acct-crit1',
            patientId: 'BSF-PAT-2026-0111',
            patientName: 'Crit One',
            admissionDate: new Date('2026-01-01T00:00:00.000Z'),
            dischargeDate: new Date('2026-01-20T00:00:00.000Z'),
            admissionStatus: 'Discharged',
            episodeSequence: 1,
            isHistorical: false,
            isCurrentActive: false,
            totalTreatmentDays: 20,
            reasonForDischarge: null,
            assignedCounsellor: null,
            assignedRoomBedNo: null,
            admissionType: null,
            mainAddiction: null,
            reasonForAdmission: null,
            counsellorFinalRemarks: null,
            doctorFinalRemarks: null,
            followUpAppointmentDate: null,
            aftercarePlan: null,
            familyHandoverDetails: null,
            medicationRecords: null,
            clinicalSnapshotJson: null,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-20T00:00:00.000Z'),
          },
        ]),
      },
    } as unknown as PrismaService;

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: parseAdmissionArchiveEncryptionKey('a'.repeat(64)),
      }),
      downloadArchiveObject: vi.fn().mockRejectedValue(new Error('Transient B2 503')),
      uploadArchivePair: uploadMock,
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionEpisodesService(
      prisma,
      storage,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn() } as never,
    );

    await expect(
      (service as unknown as {
        replaceArchivedPatientB2ObjectUnlocked: (
          patientAccountId: string,
          actor: AuthenticatedUserView,
          clientInfo: { ipAddress: string; userAgent: string },
        ) => Promise<unknown>;
      }).replaceArchivedPatientB2ObjectUnlocked('acct-crit1', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(uploadMock).not.toHaveBeenCalled();
    expect(indexUpdateMock).not.toHaveBeenCalled();
  });

  it('CRIT-2: pruneFinanceB2ArchivesForDeletedEpisode throws when deleteAndVerifyExactKeys reports failedKeys', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('b'.repeat(64));
    const key =
      'finance-archives/preprod/2026/01/Crit_Two_BSF-PAT-2026-0222/finance-ledger.json.enc';
    const payload = encryptArchiveBuffer(
      Buffer.from(
        JSON.stringify({
          profile: { id: 'acct-crit2', patientId: 'BSF-PAT-2026-0222' },
          transactions: [{ id: 'tx-1', episodeId: 'ep-del' }],
          statements: [],
        }),
        'utf8',
      ),
      encKey,
    );

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: encKey,
      }),
      listArchiveKeysByPrefix: vi.fn().mockResolvedValue([key]),
      downloadArchiveObject: vi.fn().mockResolvedValue(payload),
      deleteAndVerifyExactKeys: vi.fn().mockResolvedValue({
        deletedKeys: [],
        deletedVersionsCount: 0,
        failedKeys: [{ key, error: 'B2 timeout' }],
      }),
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionEpisodesService(
      {} as PrismaService,
      storage,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn() } as never,
    );

    await expect(
      (service as unknown as {
        pruneFinanceB2ArchivesForDeletedEpisode: (
          ep: Record<string, unknown>,
          surviving: unknown[],
          deletedTxIds: Set<string>,
          deletedStatementIds: Set<string>,
        ) => Promise<number>;
      }).pruneFinanceB2ArchivesForDeletedEpisode(
        {
          id: 'ep-del',
          patientAccountId: 'acct-crit2',
          patientId: 'BSF-PAT-2026-0222',
          admissionDate: new Date('2026-01-01T00:00:00.000Z'),
          dischargeDate: new Date('2026-01-20T00:00:00.000Z'),
        },
        [],
        new Set(['tx-1']),
        new Set(),
      ),
    ).rejects.toThrow(/Failed to delete\/verify finance archive keys/);
  });

  it('HIGH-A4: blocks creating an open Admitted episode on an archived patient', async () => {
    const prisma = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-arch',
          patientId: 'BSF-PAT-2026-0333',
          patientName: 'Archived Person',
          admissions: [],
        }),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      patientArchiveIndex: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const service = new AdmissionEpisodesService(
      prisma,
      { loadConfig: vi.fn() } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      {
        withLockOrThrow: vi.fn((_op: string, fn: () => Promise<unknown>) => fn()),
      } as never,
    );

    await expect(
      service.createPatientEpisode(
        'BSF-PAT-2026-0333',
        { admissionDate: '2026-05-01', admissionStatus: 'Admitted' },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('CRIT-3: recoverExpiredLocks resets deliveryStatus to PENDING on retry, FAILED on exhaustion, and skips lost races', async () => {
    const emailUpdateMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const prisma = {
      invoiceJob: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      emailDeliveryJob: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'e-retry', attemptCount: 1, maxAttempts: 5 },
          { id: 'e-fail', attemptCount: 5, maxAttempts: 5 },
          { id: 'e-lost-race', attemptCount: 1, maxAttempts: 5 },
        ]),
        updateMany: emailUpdateMany,
      },
    } as unknown as WorkerPrismaService;

    const processor = new ReconciliationProcessor(prisma);
    const result = await processor.recoverExpiredLocks(new Date('2026-12-30T00:00:00.000Z'));

    expect(result).toEqual({
      invoiceJobsRequeued: 0,
      invoiceJobsFailed: 0,
      emailJobsRequeued: 1,
      emailJobsFailed: 1,
    });
    expect(emailUpdateMany.mock.calls[0][0].data).toMatchObject({
      queueStatus: JobQueueStatus.RETRY,
      deliveryStatus: EmailDeliveryStatus.PENDING,
    });
    expect(emailUpdateMany.mock.calls[1][0].data).toMatchObject({
      queueStatus: JobQueueStatus.FAILED,
      deliveryStatus: EmailDeliveryStatus.FAILED,
    });
  });

  it('CRIT-4: reconcilePendingArchives Step 1 guards updateMany with archiveStatus=ARCHIVING and updatedAt < staleCutoff', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      patientArchiveIndex: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { id: 'arc-stale', archiveStatus: AdmissionArchiveStatus.ARCHIVING },
          ])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([]),
        updateMany,
      },
      admissionArchiveOperation: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;

    const service = new AdmissionArchiveService(
      prisma,
      { loadConfig: vi.fn().mockImplementation(() => { throw new Error('unconfigured'); }) } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      {
        isLocked: vi.fn().mockResolvedValue(false),
        tryWithLock: vi.fn(async (_op: string, fn: () => Promise<unknown>) => ({
          status: 'ACQUIRED',
          value: await fn(),
        })),
      } as never,
    );

    const summary = await service.reconcilePendingArchives({ dryRun: false });
    expect(summary.resetArchivingToFailedCount).toBe(0);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['arc-stale'] },
          archiveStatus: AdmissionArchiveStatus.ARCHIVING,
          updatedAt: expect.objectContaining({ lt: expect.any(Date) }),
        }),
      }),
    );
  });

  it('HIGH-F5: Resend webhook returns 503 for unmatched recent events without persisting webhookEvent, and auto-excludes permanent bounces only', async () => {
    const rawSecret = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
    const webhookSecret = `whsec_${rawSecret}`;
    const mailConfig = { resendWebhookSecret: webhookSecret } as unknown as MailConfigService;
    const webhookEventCreate = vi.fn().mockResolvedValue({});
    const profileUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const admissionUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const jobUpdateMany = vi.fn().mockResolvedValue({ count: 1 });

    // 1. Recent statement-tagged unmatched event -> 503, webhookEvent NOT persisted
    const prismaUnmatched = {
      emailDeliveryJob: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      webhookEvent: {
        create: webhookEventCreate,
      },
    } as unknown as PrismaService;
    const ctrlUnmatched = new ResendWebhookController(prismaUnmatched, mailConfig);
    const body1 = {
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: 'msg-unmatched', tags: { category: 'statement' } },
    };
    const raw1 = JSON.stringify(body1);
    const ts1 = String(Math.floor(Date.now() / 1000));
    await expect(
      ctrlUnmatched.handleResendWebhook(
        { rawBody: Buffer.from(raw1) } as never,
        body1,
        'evt-1',
        ts1,
        signSvix(webhookSecret, 'evt-1', ts1, raw1),
      ),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(webhookEventCreate).not.toHaveBeenCalled();

    // 1b. Non-statement tagged, untagged, and missing-created_at unmatched events return 200 ignored (POST-H6)
    for (const [idx, extra] of [
      { created_at: new Date().toISOString(), data: { email_id: 'msg-auth', tags: { category: 'auth' } } },
      { created_at: new Date().toISOString(), data: { email_id: 'msg-untagged' } },
      { data: { email_id: 'msg-no-ts', tags: { category: 'statement' } } },
    ].entries()) {
      const ignoredBody = { type: 'email.delivered', ...extra };
      const ignoredRaw = JSON.stringify(ignoredBody);
      const ignoredTs = String(Math.floor(Date.now() / 1000));
      const ignoredRes = await ctrlUnmatched.handleResendWebhook(
        { rawBody: Buffer.from(ignoredRaw) } as never,
        ignoredBody,
        `evt-ign-${String(idx)}`,
        ignoredTs,
        signSvix(webhookSecret, `evt-ign-${String(idx)}`, ignoredTs, ignoredRaw),
      );
      expect(ignoredRes.received).toBe(true);
      expect(ignoredRes.matched).toBe(false);
    }

    // 2. Permanent hard bounce -> excludes patient email
    const prismaBounce = {
      emailDeliveryJob: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'job-1',
          campaignId: 'camp-1',
          patientAccountId: 'acct-b',
          patientName: 'Bounce Patient',
          deliveryStatus: EmailDeliveryStatus.SENT,
        }),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: jobUpdateMany,
      },
      webhookEvent: { create: webhookEventCreate },
      patientFinanceProfile: { updateMany: profileUpdateMany },
      patientAdmission: { updateMany: admissionUpdateMany },
      emailCampaign: { update: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prismaBounce)),
    } as unknown as PrismaService;
    const ctrlBounce = new ResendWebhookController(prismaBounce, mailConfig);
    const body2 = {
      type: 'email.bounced',
      created_at: new Date().toISOString(),
      data: {
        email_id: 'msg-1',
        bounce: { type: 'Permanent', message: 'Mailbox does not exist' },
      },
    };
    const raw2 = JSON.stringify(body2);
    const ts2 = String(Math.floor(Date.now() / 1000));
    const res2 = await ctrlBounce.handleResendWebhook(
      { rawBody: Buffer.from(raw2) } as never,
      body2,
      'evt-2',
      ts2,
      signSvix(webhookSecret, 'evt-2', ts2, raw2),
    );
    expect(res2.updated).toBe(true);
    expect(profileUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ statementEmailExcluded: true }),
      }),
    );
    expect(admissionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ statementEmailExcluded: true }),
      }),
    );

    // 3. Temporary bounce does NOT exclude email
    profileUpdateMany.mockClear();
    admissionUpdateMany.mockClear();
    const body3 = {
      type: 'email.bounced',
      created_at: new Date().toISOString(),
      data: {
        email_id: 'msg-1',
        bounce: { type: 'Temporary', message: 'Mailbox full' },
      },
    };
    const raw3 = JSON.stringify(body3);
    const ts3 = String(Math.floor(Date.now() / 1000));
    await ctrlBounce.handleResendWebhook(
      { rawBody: Buffer.from(raw3) } as never,
      body3,
      'evt-3',
      ts3,
      signSvix(webhookSecret, 'evt-3', ts3, raw3),
    );
    expect(profileUpdateMany).not.toHaveBeenCalled();
    expect(admissionUpdateMany).not.toHaveBeenCalled();
  });

  it('HIGH-S7: AuthService.login resets failedLoginAttempts to 1 after lockout expiry instead of re-locking immediately', async () => {
    const realHash = await argon2.hash('CorrectPassword123!');
    const adminUserUpdate = vi.fn().mockResolvedValue({ failedLoginAttempts: 1 });
    const expiredLock = new Date(Date.now() - 60_000);
    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'u-1',
          email: 'admin@bsf.local',
          fullName: 'Admin',
          passwordHash: realHash,
          isActive: true,
          failedLoginAttempts: 5,
          lockedUntil: expiredLock,
          lastLoginAt: null,
          roleAssignments: [],
        }),
        findUnique: vi.fn().mockResolvedValue({
          failedLoginAttempts: 5,
          lockedUntil: expiredLock,
        }),
        update: adminUserUpdate,
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
    } as unknown as PrismaService;

    const authService = new AuthService(
      prisma,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      {} as never,
    );

    await expect(
      authService.login(
        { email: 'admin@bsf.local', password: 'WrongPassword!' },
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(UnauthorizedException);

    expect(adminUserUpdate).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { failedLoginAttempts: 1, lockedUntil: null },
      select: { failedLoginAttempts: true },
    });
  });

  it('HIGH-A6: verify ArchiveOperationStatus.COMPLETED enum is available for Step 4 cleanup completion', () => {
    expect(ArchiveOperationStatus.COMPLETED).toBe('COMPLETED');
  });

  it('DONE-29 gap: canTransitionEmailDeliveryStatus allows email.failed from ACCEPTED/SENT but never from terminal states', () => {
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.ACCEPTED,
        EmailDeliveryStatus.FAILED,
      ),
    ).toBe(true);
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.SENT,
        EmailDeliveryStatus.FAILED,
      ),
    ).toBe(true);
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.DELIVERED,
        EmailDeliveryStatus.FAILED,
      ),
    ).toBe(false);
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.BOUNCED,
        EmailDeliveryStatus.FAILED,
      ),
    ).toBe(false);
    expect(
      canTransitionEmailDeliveryStatus(
        EmailDeliveryStatus.CANCELLED,
        EmailDeliveryStatus.FAILED,
      ),
    ).toBe(false);
  });

  it('DONE-15 gap: deleteEpisodeById persists orphanedB2Keys on CLEANUP_PENDING op when finance archive delete fails', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('c'.repeat(64));
    const failedKey =
      'finance-archives/preprod/2026/01/Orphan_Pat_BSF-PAT-2026-0444/finance-ledger.json.enc';
    const payload = encryptArchiveBuffer(
      Buffer.from(
        JSON.stringify({
          profile: { id: 'acct-orphan', patientId: 'BSF-PAT-2026-0444' },
          transactions: [{ id: 'tx-orphan', episodeId: 'ep-del' }],
          statements: [],
        }),
        'utf8',
      ),
      encKey,
    );
    const opCreate = vi.fn().mockResolvedValue({});
    const epDel = {
      id: 'ep-del',
      patientAccountId: 'acct-orphan',
      patientId: 'BSF-PAT-2026-0444',
      patientName: 'Orphan Pat',
      admissionDate: new Date('2026-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-01-20T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      episodeSequence: 1,
      isHistorical: true,
      isCurrentActive: false,
      clinicalSnapshotJson: { fatherName: 'Father' },
      archiveRecord: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-20T00:00:00.000Z'),
    };
    const epKeep = {
      ...epDel,
      id: 'ep-keep',
      admissionDate: new Date('2026-02-01T00:00:00.000Z'),
      dischargeDate: null,
      admissionStatus: 'Admitted',
      episodeSequence: 2,
      isHistorical: false,
      isCurrentActive: true,
    };
    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue(epDel),
        count: vi.fn().mockResolvedValue(2),
        findMany: vi.fn().mockResolvedValue([epDel, epKeep]),
        delete: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Orphan Pat',
          currentEpisodeId: 'ep-keep',
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      patientArchiveIndex: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'tx-orphan', episodeId: 'ep-del', transactionDate: new Date('2026-01-10T00:00:00.000Z'), transactionAmountInr: '100.00' },
        ]),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      patientStatement: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      admissionArchiveOperation: {
        create: opCreate,
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
    } as unknown as PrismaService;

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: encKey,
      }),
      listArchiveKeysByPrefix: vi.fn().mockResolvedValue([failedKey]),
      downloadArchiveObject: vi.fn().mockResolvedValue(payload),
      deleteAndVerifyExactKeys: vi.fn().mockResolvedValue({
        deletedKeys: [],
        deletedVersionsCount: 0,
        failedKeys: [{ key: failedKey, error: 'B2 timeout' }],
      }),
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionEpisodesService(
      prisma,
      storage,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      {
        withLockOrThrow: vi.fn(async (_op: string, fn: (h: unknown) => Promise<unknown>) =>
          fn({ abortSignal: undefined, assertOwned: () => undefined, setStage: vi.fn() }),
        ),
      } as never,
      {} as never,
      {} as never,
    );

    const res = await service.deleteEpisodeById('ep-del', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(res.cleanupPending).toBe(true);
    expect(opCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ArchiveOperationStatus.CLEANUP_PENDING,
          stage: 'FINANCE_ARCHIVE_PRUNE_PENDING',
          orphanedB2Keys: [failedKey],
        }),
      }),
    );
  });

  it('DONE-16 gap: worker loops stop claiming new jobs when abortSignal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const recon = {
      recoverExpiredLocks: vi.fn().mockResolvedValue({}),
      reconcileInvoiceBatch: vi.fn(),
      reconcileEmailCampaign: vi.fn(),
    } as unknown as ReconciliationProcessor;
    const claimInvoice = vi.fn();
    const claimEmail = vi.fn();

    const stmtProc = new StatementJobProcessor({} as never, {} as never, recon, {} as never);
    (stmtProc as unknown as { claimNextInvoiceJob: unknown }).claimNextInvoiceJob = claimInvoice;
    const stmtRes = await stmtProc.runBatchLoop({
      workerId: 'w-1',
      maxJobs: 5,
      abortSignal: controller.signal,
    });
    expect(stmtRes.processedCount).toBe(0);
    expect(claimInvoice).not.toHaveBeenCalled();

    const emailProc = new EmailDeliveryProcessor({} as never, recon, {} as never);
    (emailProc as unknown as { claimNextEmailDeliveryJob: unknown }).claimNextEmailDeliveryJob = claimEmail;
    const emailRes = await emailProc.runEmailLoop({
      workerId: 'w-2',
      maxJobs: 5,
      abortSignal: controller.signal,
    });
    expect(emailRes.processedCount).toBe(0);
    expect(claimEmail).not.toHaveBeenCalled();
  });

  it('DONE-26 gap: AdmissionArchiveStorageService.loadConfig populates encryptionKeyring from ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS', () => {
    const key1Raw = '1'.repeat(64);
    const key2Raw = '2'.repeat(64);
    const storage = new AdmissionArchiveStorageService();
    const cfg = storage.loadConfig({
      NODE_ENV: 'test',
      BSF_ACTIVE_TARGET_ENVIRONMENT: 'preprod',
      ADMISSION_ARCHIVE_S3_BUCKET: 'bsf-patient-admission-archive-preprod',
      ADMISSION_ARCHIVE_S3_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
      ADMISSION_ARCHIVE_S3_REGION: 'us-east-005',
      ADMISSION_ARCHIVE_S3_ACCESS_KEY: 'key-id',
      ADMISSION_ARCHIVE_S3_SECRET_KEY: 'secret',
      ADMISSION_ARCHIVE_ENCRYPTION_KEY: key2Raw,
      ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS: `BSFARC00:${key1Raw}`,
      STORAGE_BUCKET: 'public-media',
      STORAGE_INVOICE_BUCKET: 'private-invoices',
      BACKUP_S3_BUCKET: 'db-backups',
    });

    expect(cfg.encryptionKeyring?.size).toBe(2);
    const legacyCt = encryptArchiveBuffer(
      Buffer.from('older-archive'),
      parseAdmissionArchiveEncryptionKey(key1Raw),
      'BSFARC00',
    );
    expect(decryptArchiveBuffer(legacyCt, cfg.encryptionKeyring!).toString('utf8')).toBe(
      'older-archive',
    );
  });

  it('POST-H8: decrypts rotated legacy BSFARC01 archives using bare and prefixed ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS', () => {
    const oldKeyRaw = '3'.repeat(64);
    const newKeyRaw = '4'.repeat(64);
    const oldKey = parseAdmissionArchiveEncryptionKey(oldKeyRaw);
    const newKey = parseAdmissionArchiveEncryptionKey(newKeyRaw);

    const oldLegacyCt = encryptArchiveBuffer(
      Buffer.from('pre-rotation-bsfarc01'),
      oldKey,
      'BSFARC01',
    );
    const newLegacyCt = encryptArchiveBuffer(
      Buffer.from('post-rotation-bsfarc01'),
      newKey,
      'BSFARC01',
    );

    const bareRing = parseAdmissionArchiveKeyring(newKeyRaw, oldKeyRaw);
    expect(decryptArchiveBuffer(oldLegacyCt, bareRing).toString('utf8')).toBe(
      'pre-rotation-bsfarc01',
    );
    expect(decryptArchiveBuffer(newLegacyCt, bareRing).toString('utf8')).toBe(
      'post-rotation-bsfarc01',
    );

    const prefixedRing = parseAdmissionArchiveKeyring(
      newKeyRaw,
      `BSFARC01:${oldKeyRaw}`,
    );
    expect(decryptArchiveBuffer(oldLegacyCt, prefixedRing).toString('utf8')).toBe(
      'pre-rotation-bsfarc01',
    );
    expect(decryptArchiveBuffer(newLegacyCt, prefixedRing).toString('utf8')).toBe(
      'post-rotation-bsfarc01',
    );

    const wrongRing = parseAdmissionArchiveKeyring(newKeyRaw, '5'.repeat(64));
    expect(() => decryptArchiveBuffer(oldLegacyCt, wrongRing)).toThrow();
  });

  it('POST-H9 & POST-H10: Step 3 closes linked CLEANUP_PENDING ops, Step 4 skips exhausted ops and protects rebuilt finance-archives keys', async () => {
    const deletedKeys: string[] = [];
    const opUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const opUpdate = vi.fn().mockResolvedValue({});
    const opCreate = vi.fn().mockResolvedValue({ id: 'op-new' });
    const indexUpdate = vi.fn().mockResolvedValue({});
    const now = new Date('2026-12-30T10:00:00.000Z');
    const opCreatedAt = new Date('2026-12-20T10:00:00.000Z');

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: parseAdmissionArchiveEncryptionKey('a'.repeat(64)),
      }),
      deleteArchivePair: vi.fn(async (_cfg, pair: { archiveKey?: string | null; sidecarKey?: string | null }) => {
        if (pair.archiveKey) deletedKeys.push(pair.archiveKey);
        if (pair.sidecarKey) deletedKeys.push(pair.sidecarKey);
        return { deletedKeys: [pair.archiveKey, pair.sidecarKey].filter(Boolean), deletedVersionsCount: 1, failedKeys: [] };
      }),
      getArchiveObjectLastModified: vi.fn(async (_cfg, key: string) =>
        key.includes('Rebuilt') ? new Date('2026-12-25T10:00:00.000Z') : new Date('2026-12-10T10:00:00.000Z'),
      ),
    } as unknown as AdmissionArchiveStorageService;

    const prisma = {
      patientArchiveIndex: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([]) // staleArchiving
          .mockResolvedValueOnce([]) // staleRestorePending
          .mockResolvedValueOnce([
            {
              id: 'arc-step3',
              patientAccountId: 'acct-3',
              episodeId: 'ep-3',
              patientId: 'BSF-PAT-2026-0303',
              patientName: 'Step Three Patient',
              archiveBucket: 'bsf-archive-preprod',
              archiveKey: 'archives/preprod/2026/01/StepThree/admission.sql.zst.enc',
              sidecarKey: 'archives/preprod/2026/01/StepThree/metadata.json.enc',
              archiveStatus: AdmissionArchiveStatus.RESTORED,
              updatedAt: new Date('2026-12-20T10:00:00.000Z'),
              errorMessage: formatB2CleanupPendingMarker(1, [
                {
                  key: 'finance-archives/preprod/2026/01/StepThree_BSF-PAT-2026-0303/finance-ledger.json.enc',
                  error: 'timeout',
                },
              ]),
            },
          ]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'arc-step3',
          archiveStatus: AdmissionArchiveStatus.RESTORED,
          updatedAt: new Date('2026-12-20T10:00:00.000Z'),
          errorMessage: formatB2CleanupPendingMarker(1, [
            {
              key: 'finance-archives/preprod/2026/01/StepThree_BSF-PAT-2026-0303/finance-ledger.json.enc',
              error: 'timeout',
            },
          ]),
        }),
        findFirst: vi.fn().mockResolvedValue(null),
        update: indexUpdate,
      },
      admissionArchiveOperation: {
        findMany: vi
          .fn()
          // Step 4 orphanOps query (includes exhausted row that JS guard must skip!)
          .mockResolvedValueOnce([
            {
              id: 'op-exhausted',
              archiveId: null,
              patientAccountId: 'acct-ex',
              patientId: 'BSF-PAT-2026-0900',
              retryCount: 5,
              maxAttempts: 5,
              orphanedB2Keys: ['archives/preprod/2026/01/Ex/old.sql.zst.enc'],
              metadataJson: { archiveBucket: 'bsf-archive-preprod' },
              createdAt: opCreatedAt,
            },
            {
              id: 'op-rebuilt',
              archiveId: null,
              patientAccountId: 'acct-rb',
              patientId: 'BSF-PAT-2026-0901',
              retryCount: 1,
              maxAttempts: 5,
              orphanedB2Keys: [
                'finance-archives/preprod/2026/01/Rebuilt_BSF-PAT-2026-0901/finance-ledger.json.enc',
              ],
              metadataJson: { archiveBucket: 'bsf-archive-preprod' },
              createdAt: opCreatedAt,
            },
            {
              id: 'op-due',
              archiveId: null,
              patientAccountId: 'acct-ok',
              patientId: 'BSF-PAT-2026-0902',
              retryCount: 1,
              maxAttempts: 5,
              orphanedB2Keys: [
                'finance-archives/preprod/2026/01/Stale_BSF-PAT-2026-0902/finance-ledger.json.enc',
              ],
              metadataJson: { archiveBucket: 'bsf-archive-preprod' },
              createdAt: opCreatedAt,
            },
          ])
          // Step 3 linked CLEANUP_PENDING ops (untruncated JSON finance key)
          .mockResolvedValueOnce([
            {
              id: 'op-linked-step3',
              orphanedB2Keys: [
                'finance-archives/preprod/2026/01/StepThree_BSF-PAT-2026-0303/finance-ledger.json.enc',
              ],
            },
          ]),
        updateMany: opUpdateMany,
        update: opUpdate,
        create: opCreate,
      },
    } as unknown as PrismaService;

    const service = new AdmissionArchiveService(
      prisma,
      storage,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      {
        tryWithLock: vi.fn(async (_op, fn: (h: unknown) => Promise<unknown>) => ({
          status: 'ACQUIRED',
          value: await fn({
            abortSignal: undefined,
            assertOwned: vi.fn(),
            setStage: vi.fn(),
          }),
        })),
        isLockHeld: vi.fn().mockResolvedValue(false),
      } as never,
    );

    const summary = await service.reconcilePendingArchives({ dryRun: false, now });
    expect(summary.orphanOpsFound).toBe(2); // exhausted op skipped!
    expect(summary.b2CleanupCompletedCount).toBe(1);
    expect(opUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['op-linked-step3'] } }),
        data: expect.objectContaining({ status: ArchiveOperationStatus.COMPLETED }),
      }),
    );
    expect(deletedKeys).toContain(
      'finance-archives/preprod/2026/01/StepThree_BSF-PAT-2026-0303/finance-ledger.json.enc',
    );
    expect(deletedKeys).toContain(
      'finance-archives/preprod/2026/01/Stale_BSF-PAT-2026-0902/finance-ledger.json.enc',
    );
    expect(deletedKeys).not.toContain(
      'finance-archives/preprod/2026/01/Rebuilt_BSF-PAT-2026-0901/finance-ledger.json.enc',
    );
    expect(deletedKeys).not.toContain(
      'archives/preprod/2026/01/Ex/old.sql.zst.enc',
    );
  });

  it('POST-H11: getArchivedFinanceLedger resolves old-name finance-archives folder by patientId and identity check', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('7'.repeat(64));
    const oldKey =
      'finance-archives/preprod/2025/05/Old_Typo_BSF-PAT-2025-0888/finance-ledger.json.enc';
    const wrongKey =
      'finance-archives/preprod/2025/05/Wrong_BSF-PAT-2025-0888/finance-ledger.json.enc';
    const encryptedWrong = encryptArchiveBuffer(
      Buffer.from(
        JSON.stringify({
          profile: { id: 'acct-other', patientId: 'BSF-PAT-2025-9999' },
          transactions: [],
          statements: [],
        }),
      ),
      encKey,
    );
    const encryptedRight = encryptArchiveBuffer(
      Buffer.from(
        JSON.stringify({
          profile: { id: 'acct-888', patientId: 'BSF-PAT-2025-0888' },
          transactions: [{ id: 'tx-1' }],
          statements: [],
        }),
      ),
      encKey,
    );

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: encKey,
        encryptionKeyring: parseAdmissionArchiveKeyring('7'.repeat(64)),
      }),
      downloadArchiveObjectIfExists: vi.fn(async (_cfg, key: string) => {
        if (key === wrongKey) return encryptedWrong;
        if (key === oldKey) return encryptedRight;
        return null;
      }),
      listArchiveKeysByPrefix: vi.fn().mockResolvedValue([wrongKey, oldKey]),
    } as unknown as AdmissionArchiveStorageService;

    const prisma = {
      patientArchiveIndex: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'arc-888',
          episodeId: 'ep-888',
          patientAccountId: 'acct-888',
          patientId: 'BSF-PAT-2025-0888',
          patientName: 'Corrected Name',
          guardianName: null,
          guardianPhoneNumber: null,
          admissionDate: new Date('2025-04-01T00:00:00.000Z'),
          dischargeDate: new Date('2025-05-10T00:00:00.000Z'),
          archiveStatus: AdmissionArchiveStatus.ARCHIVED,
          archiveFormatVersion: 'v1',
          archiveBucket: 'bsf-archive-preprod',
          errorMessage: null,
          archivedAt: new Date('2025-05-11T00:00:00.000Z'),
          restoredAt: null,
          updatedAt: new Date('2025-05-11T00:00:00.000Z'),
        }),
      },
    } as unknown as PrismaService;

    const service = new AdmissionArchiveService(
      prisma,
      storage,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      {} as never,
    );
    const ledger = await service.getArchivedFinanceLedger('arc-888', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(ledger.archive.patientId).toBe('BSF-PAT-2025-0888');
    expect(ledger.transactions).toHaveLength(1);
  });

  it('POST-M3: ResendWebhookController syncs campaign counters inside $transaction with pg_advisory_xact_lock', async () => {
    const secretBytes = Buffer.from('0123456789abcdef0123456789abcdef');
    const webhookSecret = `whsec_${secretBytes.toString('base64')}`;
    const mailConfig = {
      resendWebhookSecret: webhookSecret,
    } as unknown as MailConfigService;

    const txExecuteRaw = vi.fn().mockResolvedValue(1);
    const txCampaignUpdate = vi.fn().mockResolvedValue({});
    const txFindMany = vi.fn().mockResolvedValue([
      { deliveryStatus: EmailDeliveryStatus.DELIVERED },
    ]);
    const txPrisma = {
      webhookEvent: { create: vi.fn().mockResolvedValue({}) },
      emailDeliveryJob: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'job-tx',
          campaignId: 'camp-tx',
          patientAccountId: 'acct-tx',
          patientName: 'Tx Patient',
          deliveryStatus: EmailDeliveryStatus.ACCEPTED,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: txFindMany,
      },
      emailCampaign: { update: txCampaignUpdate },
      patientFinanceProfile: { updateMany: vi.fn() },
      patientAdmission: { updateMany: vi.fn() },
      $executeRaw: txExecuteRaw,
    };
    const rootFindMany = vi.fn();
    const prisma = {
      emailDeliveryJob: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'job-tx',
          campaignId: 'camp-tx',
          patientAccountId: 'acct-tx',
          patientName: 'Tx Patient',
          deliveryStatus: EmailDeliveryStatus.ACCEPTED,
        }),
        findMany: rootFindMany,
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(txPrisma),
      ),
    } as unknown as PrismaService;

    const ctrl = new ResendWebhookController(prisma, mailConfig);
    const body = {
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: 'msg-tx', tags: { category: 'statement' } },
    };
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await ctrl.handleResendWebhook(
      { rawBody: Buffer.from(raw) } as never,
      body,
      'evt-tx-1',
      ts,
      signSvix(webhookSecret, 'evt-tx-1', ts, raw),
    );
    expect(res.updated).toBe(true);
    expect(txExecuteRaw).toHaveBeenCalledTimes(1);
    expect(txFindMany).toHaveBeenCalledWith({
      where: { campaignId: 'camp-tx' },
      select: { deliveryStatus: true },
    });
    expect(txCampaignUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'camp-tx' },
        data: expect.objectContaining({ deliveredCount: 1, status: 'COMPLETED' }),
      }),
    );
    expect(rootFindMany).not.toHaveBeenCalled();
  });

  it('POST-M12: pruneSupersededVersionIfIdle detects a newer READY sibling PatientStatement and purges atomically inside $transaction', async () => {
    const deleteAndVerifyStatementObject = vi.fn().mockResolvedValue(undefined);
    const txUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txCount = vi.fn().mockResolvedValue(0);
    const txPrisma = {
      emailDeliveryJob: { count: txCount },
      patientStatementVersion: { updateMany: txUpdateMany },
    };
    const prisma = {
      patientStatementVersion: {
        findUnique: vi.fn().mockResolvedValue({
          generatedAt: new Date('2026-12-01T10:00:00.000Z'),
          createdAt: new Date('2026-12-01T09:59:00.000Z'),
        }),
        findFirst: vi.fn().mockResolvedValue({
          artifactStatus: 'READY',
          storageKey: 'invoices/prod/2026/12/stmt-b_v1.pdf',
        }),
        updateMany: txUpdateMany,
      },
      emailDeliveryJob: { count: txCount },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(txPrisma),
      ),
    } as unknown as WorkerPrismaService;

    const processor = new EmailDeliveryProcessor(
      prisma,
      {} as never,
      { deleteAndVerifyStatementObject } as never,
    );

    await (
      processor as unknown as {
        pruneSupersededVersionIfIdle: (i: Record<string, unknown>) => Promise<void>;
      }
    ).pruneSupersededVersionIfIdle({
      statementId: 'stmt-a',
      statementVersionId: 'ver-a1',
      latestReadyVersionId: 'ver-a1',
      storageBucket: 'bsf-prod-invoices',
      storageKey: 'invoices/prod/2026/12/stmt-a_v1.pdf',
      patientName: 'Sibling Patient',
      episodeId: null,
      periodType: 'MONTHLY',
      billingYearMonth: '2026-12',
      isFinalSettlement: false,
      periodStart: new Date('2026-12-01T00:00:00.000Z'),
      periodEnd: new Date('2026-12-31T23:59:59.000Z'),
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(txCount).toHaveBeenCalledTimes(1);
    expect(txUpdateMany).toHaveBeenCalledWith({
      where: { id: 'ver-a1', artifactStatus: 'READY' },
      data: { artifactStatus: 'PURGED' },
    });
    expect(deleteAndVerifyStatementObject).toHaveBeenCalledWith(
      'bsf-prod-invoices',
      'invoices/prod/2026/12/stmt-a_v1.pdf',
    );
  });
});
