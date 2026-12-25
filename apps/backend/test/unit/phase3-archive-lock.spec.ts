import { EventEmitter } from 'node:events';
import type { ArgumentsHost } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  ArchiveOperationType,
} from '../../src/generated/prisma/client.js';
import type { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import {
  ADMISSION_ARCHIVE_LOCK_KEY_1,
  ADMISSION_ARCHIVE_LOCK_KEY_2,
  AdmissionArchiveLockService,
  ArchiveOperationBusyException,
  ArchiveOperationBusyFilter,
  assertSessionCapableLockDatabaseUrl,
  decodeArchiveLockApplicationName,
  encodeArchiveLockApplicationName,
} from '../../src/modules/admissions/admission-archive-lock.service.js';
import {
  computeLockContentionDelayMs,
  executeWithFreshLockRetry,
  formatB2CleanupPendingMarker,
} from '../../src/modules/admissions/admission-archive-retry.util.js';
import { AdmissionArchiveService } from '../../src/modules/admissions/admission-archive.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';

class FakePgClient extends EventEmitter {
  connect = vi.fn(async () => undefined);
  end = vi.fn(async () => undefined);
  query = vi.fn(async (sql: string) => {
    if (sql.includes('pg_backend_pid')) return { rows: [{ pid: 4242 }] };
    if (sql.includes('pg_try_advisory_lock')) return { rows: [{ acquired: true }] };
    if (sql.includes('pg_advisory_unlock')) return { rows: [{ released: true }] };
    return { rows: [] };
  });
}

describe('Phase 3 — Global Archive Lifecycle Concurrency Lock', () => {
  afterEach(() => {
    delete process.env.ADMISSION_ARCHIVE_LOCK_DATABASE_URL;
    vi.restoreAllMocks();
  });

  it('rejects Supabase Transaction Pooler (:6543 / pgbouncer=true) and accepts direct/Session Pooler (:5432)', () => {
    expect(() =>
      assertSessionCapableLockDatabaseUrl(
        'postgresql://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
      ),
    ).toThrow(/Transaction Pooler/i);
    expect(() =>
      assertSessionCapableLockDatabaseUrl(
        'postgresql://u:p@db.example.com:5432/postgres?pgbouncer=true',
      ),
    ).toThrow(/Transaction Pooler/i);
    expect(
      assertSessionCapableLockDatabaseUrl(
        'postgresql://u:p@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require',
      ),
    ).toContain(':5432');
  });

  it('encodes & decodes compact zero-PII PostgreSQL application_name (< 63 bytes)', () => {
    const startedAt = new Date('2026-12-25T07:30:00.000Z');
    const encoded = encodeArchiveLockApplicationName(
      'RESTORE',
      'DOWNLOADING_ARCHIVE',
      startedAt,
      '12345678-aaaa-bbbb-cccc-000000000001',
    );
    expect(encoded.length).toBeLessThan(63);
    const decoded = decodeArchiveLockApplicationName(
      encoded,
      new Date('2026-12-25T07:30:45.000Z'),
    );
    expect(decoded).toEqual({
      type: 'RESTORE',
      stage: 'DOWNLOADING_ARCHIVE',
      startedAt: '2026-12-25T07:30:00.000Z',
      elapsedSeconds: 45,
      operationRef: '12345678',
    });
  });

  it('ArchiveOperationBusyFilter emits HTTP 409, Retry-After: 30, and structured payload without PII', () => {
    const ex = new ArchiveOperationBusyException(
      {
        type: 'ARCHIVE',
        startedAt: '2026-12-25T07:30:00.000Z',
        elapsedSeconds: 12,
        stage: 'UPLOADING_ARCHIVE',
        operationRef: 'deadbeef',
      },
      30,
    );
    const setHeader = vi.fn();
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const host = {
      switchToHttp: () => ({ getResponse: () => ({ setHeader, status }) }),
    } as unknown as ArgumentsHost;

    new ArchiveOperationBusyFilter().catch(ex, host);

    expect(setHeader).toHaveBeenCalledWith('Retry-After', '30');
    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        code: 'ARCHIVE_OPERATION_BUSY',
        retryAfterSeconds: 30,
        activeOperation: expect.objectContaining({
          type: 'ARCHIVE',
          stage: 'UPLOADING_ARCHIVE',
        }),
      }),
    );
  });

  it('prevents nested re-entrancy, aborts on connection loss, and terminates session on unlock error without masking business exception', async () => {
    process.env.ADMISSION_ARCHIVE_LOCK_DATABASE_URL =
      'postgresql://u:p@localhost:5432/bsf_test_db';
    const svc = new AdmissionArchiveLockService();
    const clients: FakePgClient[] = [];
    vi.spyOn(
      svc as unknown as { createClient: () => FakePgClient },
      'createClient',
    ).mockImplementation(() => {
      const c = new FakePgClient();
      clients.push(c);
      return c;
    });

    // 1. Nested acquisition blocked
    await svc.withLockOrThrow('ARCHIVE', async () => {
      await expect(svc.tryAcquire('RESTORE')).rejects.toThrow(
        /Re-Entrancy Blocked/i,
      );
    });
    expect(clients[0]?.query).toHaveBeenCalledWith(
      'SELECT pg_try_advisory_lock($1::int, $2::int) AS acquired',
      [ADMISSION_ARCHIVE_LOCK_KEY_1, ADMISSION_ARCHIVE_LOCK_KEY_2],
    );
    expect(clients[0]?.end).toHaveBeenCalledTimes(1);

    // 2. Unexpected socket error flips ownershipLost + aborts AbortSignal
    let signalAborted = false;
    let ownedAfterDrop = true;
    await svc.withLockOrThrow('RESTORE', async (handle) => {
      clients[1].emit('error', new Error('connection reset'));
      signalAborted = handle.abortSignal.aborted;
      ownedAfterDrop = handle.isOwned();
      expect(() => handle.assertOwned()).toThrow(/ownership is no longer valid/i);
    });
    expect(signalAborted).toBe(true);
    expect(ownedAfterDrop).toBe(false);

    // 3. Unlock failure preserves original business error & still ends client
    const originalError = new Error('Simulated B2 upload failure');
    await expect(
      svc.withLockOrThrow('ARCHIVE', async () => {
        clients[2].query.mockImplementation(async (sql: string) => {
          if (sql.includes('pg_advisory_unlock')) {
            throw new Error('unlock failed');
          }
          return { rows: [] };
        });
        throw originalError;
      }),
    ).rejects.toBe(originalError);
    expect(clients[2]?.end).toHaveBeenCalledTimes(1);
  });

  it('computes bounded lock-contention backoff with jitter and returns DEFERRED_LOCK_BUSY after exhaustion', async () => {
    expect(computeLockContentionDelayMs(0, () => 0.5)).toBe(0);
    expect(computeLockContentionDelayMs(1, () => 0.5)).toBe(30_000);
    expect(computeLockContentionDelayMs(2, () => 0.5)).toBe(60_000);
    expect(computeLockContentionDelayMs(3, () => 0.5)).toBe(120_000);
    expect(computeLockContentionDelayMs(4)).toBeNull();

    const waits: number[] = [];
    const attempts: number[] = [];
    const res = await executeWithFreshLockRetry(
      async (attempt) => {
        attempts.push(attempt);
        return { status: 'BUSY' };
      },
      {
        randomFn: () => 0.5,
        sleep: async (ms) => {
          waits.push(ms);
        },
      },
    );

    expect(res).toEqual({ status: 'DEFERRED_LOCK_BUSY', attempts: 4 });
    expect(attempts).toEqual([1, 2, 3, 4]);
    expect(waits).toEqual([30_000, 60_000, 120_000]);
  });

  it('manual archive/restore returns HTTP 409 immediately without touching DB, B2, or operation rows when busy', async () => {
    const busyLock = {
      withLockOrThrow: vi.fn(async () => {
        throw new ArchiveOperationBusyException({
          type: 'RESTORE',
          startedAt: '2026-12-25T07:30:00.000Z',
          elapsedSeconds: 20,
          stage: 'DOWNLOADING_ARCHIVE',
          operationRef: 'abc12345',
        });
      }),
    } as unknown as AdmissionArchiveLockService;

    const findUnique = vi.fn();
    const opCreate = vi.fn();
    const uploadPair = vi.fn();
    const service = new AdmissionArchiveService(
      {
        patientAdmission: { findUnique },
        patientArchiveIndex: { findUnique },
        admissionArchiveOperation: { create: opCreate },
      } as unknown as PrismaService,
      { uploadArchivePair: uploadPair } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      busyLock,
    );

    await expect(
      service.archivePatientByName(
        'Patient B',
        {},
        {
          id: 'u1',
          email: 'a@b.c',
          fullName: 'Admin',
          roles: ['SUPER_ADMIN'],
          permissions: ['admission:write'],
          lastLoginAt: null,
        },
        { ipAddress: null, userAgent: null },
      ),
    ).rejects.toThrow(ArchiveOperationBusyException);

    await expect(
      service.restoreArchiveById(
        'arch-b',
        null,
        { ipAddress: null, userAgent: null },
        { mode: 'exact' },
      ),
    ).rejects.toThrow(ArchiveOperationBusyException);

    expect(findUnique).not.toHaveBeenCalled();
    expect(opCreate).not.toHaveBeenCalled();
    expect(uploadPair).not.toHaveBeenCalled();
  });

  it('mandatory fairness: acquires/releases lock independently per patient and permits manual op between automated cleanups', async () => {
    const events: string[] = [];
    let held = false;

    const makeFairLock = () =>
      ({
        isLocked: vi.fn(async () => held),
        tryWithLock: vi.fn(async (opType: string, fn: (h: unknown) => Promise<unknown>) => {
          if (held) return { status: 'BUSY' as const, activeOperation: null };
          held = true;
          events.push(`acquire:${opType}`);
          try {
            const value = await fn({
              assertOwned: () => undefined,
              setStage: async () => undefined,
              abortSignal: new AbortController().signal,
            });
            return { status: 'ACQUIRED' as const, value };
          } finally {
            held = false;
            events.push(`release:${opType}`);
          }
        }),
        withLockOrThrow: vi.fn(async (opType: string, fn: (h: unknown) => Promise<unknown>) => {
          if (held) throw new ArchiveOperationBusyException(null);
          held = true;
          events.push(`manual-acquire:${opType}`);
          try {
            return await fn({});
          } finally {
            held = false;
            events.push(`manual-release:${opType}`);
          }
        }),
      }) as unknown as AdmissionArchiveLockService;

    const lock = makeFairLock();
    const pendingRows = [
      {
        id: 'arch-1',
        patientAccountId: 'acct-1',
        episodeId: 'ep-1',
        patientId: 'P1',
        patientName: 'Patient A',
        archiveBucket: 'bsf-patient-admission-archive-preprod',
        archiveKey: 'archives/preprod/p1/a.sql.zst.enc',
        sidecarKey: 'archives/preprod/p1/m.json.enc',
        archiveStatus: AdmissionArchiveStatus.RESTORED,
        errorMessage: formatB2CleanupPendingMarker(1, [
          { key: 'archives/preprod/p1/a.sql.zst.enc', error: 'timeout' },
        ]),
        updatedAt: new Date('2026-12-25T00:00:00.000Z'),
      },
      {
        id: 'arch-2',
        patientAccountId: 'acct-2',
        episodeId: 'ep-2',
        patientId: 'P2',
        patientName: 'Patient B',
        archiveBucket: 'bsf-patient-admission-archive-preprod',
        archiveKey: 'archives/preprod/p2/a.sql.zst.enc',
        sidecarKey: 'archives/preprod/p2/m.json.enc',
        archiveStatus: AdmissionArchiveStatus.RESTORED,
        errorMessage: formatB2CleanupPendingMarker(1, [
          { key: 'archives/preprod/p2/a.sql.zst.enc', error: 'timeout' },
        ]),
        updatedAt: new Date('2026-12-25T00:00:00.000Z'),
      },
    ];

    let deleteCount = 0;
    const service = new AdmissionArchiveService(
      {
        patientArchiveIndex: {
          findMany: vi.fn(async ({ where }: { where: { archiveStatus: string } }) =>
            where.archiveStatus === AdmissionArchiveStatus.RESTORED ? pendingRows : [],
          ),
          update: vi.fn(async () => {
            deleteCount += 1;
            if (deleteCount === 1) {
              // Simulate a manual operation checking lock availability between Patient A & B!
              setTimeout(() => {
                void lock.withLockOrThrow('ARCHIVE', async () => {
                  events.push('manual-work');
                });
              }, 10);
            }
            return {};
          }),
        },
        admissionArchiveOperation: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue({ id: 'op-cl' }),
        },
      } as unknown as PrismaService,
      {
        loadConfig: () => ({
          environment: 'preprod',
          bucket: 'bsf-patient-admission-archive-preprod',
          endpoint: 'https://s3.example.test',
          region: 'us-east-1',
          accessKeyId: 'k',
          secretAccessKey: 's',
          encryptionKey: Buffer.alloc(32, 1),
        }),
        deleteArchivePair: vi.fn(async () => ({
          deletedKeys: ['ok'],
          deletedVersionsCount: 1,
          failedKeys: [],
        })),
      } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      lock,
    );

    const summary = await service.reconcilePendingArchives({
      dryRun: false,
      ignoreCooldown: true,
      interPatientYieldMs: 40,
      lockContentionDelaysMs: [0],
    });

    expect(summary.b2CleanupCompletedCount).toBe(2);
    expect(summary.deferredLockBusyCount).toBe(0);
    // Manual operation acquired & completed cleanly between Patient A's release and Patient B's acquire!
    expect(events).toEqual([
      'acquire:B2_CLEANUP',
      'release:B2_CLEANUP',
      'manual-acquire:ARCHIVE',
      'manual-work',
      'manual-release:ARCHIVE',
      'acquire:B2_CLEANUP',
      'release:B2_CLEANUP',
    ]);
  });

  it('records consistent B2_CLEANUP history on manual cleanup retry of an already-RESTORED archive', async () => {
    const opCreate = vi.fn().mockResolvedValue({ id: 'op-manual-cl' });
    const service = new AdmissionArchiveService(
      {
        patientArchiveIndex: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'arch-r1',
            patientAccountId: 'acct-1',
            episodeId: 'ep-1',
            patientId: 'P1',
            patientName: 'Patient One',
            archiveBucket: 'bsf-patient-admission-archive-preprod',
            archiveKey: 'archives/preprod/p1/a.sql.zst.enc',
            sidecarKey: 'archives/preprod/p1/m.json.enc',
            archiveStatus: AdmissionArchiveStatus.RESTORED,
            errorMessage: formatB2CleanupPendingMarker(1, [
              { key: 'archives/preprod/p1/a.sql.zst.enc', error: 'timeout' },
            ]),
            episode: { episodeSequence: 1 },
          }),
          update: vi.fn().mockResolvedValue({}),
        },
        patientAdmission: {
          findUnique: vi.fn().mockResolvedValue({
            patientName: 'Patient One',
            patientId: 'P1',
          }),
        },
        admissionArchiveOperation: { create: opCreate },
      } as unknown as PrismaService,
      {
        loadConfig: () => ({
          environment: 'preprod',
          bucket: 'bsf-patient-admission-archive-preprod',
          endpoint: 'https://s3.example.test',
          region: 'us-east-1',
          accessKeyId: 'k',
          secretAccessKey: 's',
          encryptionKey: Buffer.alloc(32, 1),
        }),
        deleteArchivePair: vi.fn().mockResolvedValue({
          deletedKeys: ['a', 'm'],
          deletedVersionsCount: 2,
          failedKeys: [],
        }),
      } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const res = await service.restoreArchiveById(
      'arch-r1',
      {
        id: 'admin-1',
        email: 'admin@bsf.org',
        fullName: 'Admin',
        roles: ['SUPER_ADMIN'],
        permissions: ['admission:archive:restore'],
        lastLoginAt: null,
      },
      { ipAddress: null, userAgent: null },
      { mode: 'exact' },
    );

    expect(res).toMatchObject({ restored: true, alreadyRestored: true, b2Deleted: true });
    expect(opCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          operationType: ArchiveOperationType.B2_CLEANUP,
          status: ArchiveOperationStatus.COMPLETED,
          b2DeleteStatus: 'DELETED_VERIFIED',
          dbStatus: 'RESTORED_VERIFIED',
        }),
      }),
    );
  });
});
