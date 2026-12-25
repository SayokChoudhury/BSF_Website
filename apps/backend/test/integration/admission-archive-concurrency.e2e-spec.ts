import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../../src/common/guards/auth.guard.js';
import { CsrfGuard } from '../../src/common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../src/common/guards/rbac.guard.js';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
} from '../../src/generated/prisma/client.js';
import { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import {
  ADMISSION_ARCHIVE_LOCK_KEY_1,
  ADMISSION_ARCHIVE_LOCK_KEY_2,
  AdmissionArchiveLockService,
  ArchiveOperationBusyException,
  type ActiveArchiveOperationView,
  type ArchiveLockHandle,
  type ArchiveLockOperationType,
  type ArchiveLockStage,
} from '../../src/modules/admissions/admission-archive-lock.service.js';
import { formatB2CleanupPendingMarker } from '../../src/modules/admissions/admission-archive-retry.util.js';
import { AdmissionArchiveService } from '../../src/modules/admissions/admission-archive.service.js';
import { AdmissionEpisodesService } from '../../src/modules/admissions/admission-episodes.service.js';
import { AdmissionsController } from '../../src/modules/admissions/admissions.controller.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import { PatientDeletionService } from '../../src/modules/admissions/patient-deletion.service.js';
import { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import { FinanceStatementsService } from '../../src/modules/finance/finance-statements.service.js';

const testDbUrl =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://postgres:postgres@127.0.0.1:5432/bsf_test_db';

async function canConnectLocalPostgres(): Promise<boolean> {
  const client = new Client({
    connectionString: testDbUrl,
    connectionTimeoutMillis: 1500,
  });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const pgAvailable = await canConnectLocalPostgres();

/**
 * Deterministic in-process single-slot lock modeling the exact semantics of
 * `AdmissionArchiveLockService` for HTTP E2E concurrency scenarios (A–G).
 */
class SimulatedGlobalLock {
  held = false;
  active: ActiveArchiveOperationView | null = null;
  events: string[] = [];

  private makeHandle(
    type: ArchiveLockOperationType,
    stage: ArchiveLockStage,
  ): ArchiveLockHandle {
    const controller = new AbortController();
    const startedAt = new Date();
    let released = false;
    this.held = true;
    this.active = {
      type,
      stage,
      startedAt: startedAt.toISOString(),
      elapsedSeconds: 0,
      operationRef: 'e2e00001',
    };
    this.events.push(`acquire:${type}`);
    return {
      generation: 'e2e-gen-1',
      operationType: type,
      backendPid: 9999,
      startedAt,
      abortSignal: controller.signal,
      isOwned: () => !released,
      assertOwned: () => {
        if (released) throw new Error('ownership lost');
      },
      setStage: async (next: ArchiveLockStage) => {
        if (this.active) this.active.stage = next;
      },
      release: async () => {
        if (released) return;
        released = true;
        this.held = false;
        this.active = null;
        this.events.push(`release:${type}`);
      },
    };
  }

  async getStatus() {
    return {
      locked: this.held,
      retryAfterSeconds: this.held ? 30 : 0,
      activeOperation: this.active,
    };
  }

  async isLocked() {
    return this.held;
  }

  async withLockOrThrow<T>(
    type: ArchiveLockOperationType,
    fn: (h: ArchiveLockHandle) => Promise<T>,
    stage: ArchiveLockStage = 'PREPARING',
  ): Promise<T> {
    if (this.held) {
      throw new ArchiveOperationBusyException(this.active, 30);
    }
    const h = this.makeHandle(type, stage);
    try {
      return await fn(h);
    } finally {
      await h.release();
    }
  }

  async tryWithLock<T>(
    type: ArchiveLockOperationType,
    fn: (h: ArchiveLockHandle) => Promise<T>,
    stage: ArchiveLockStage = 'PREPARING',
  ): Promise<
    | { status: 'ACQUIRED'; value: T }
    | { status: 'BUSY'; activeOperation: ActiveArchiveOperationView | null }
  > {
    if (this.held) {
      return { status: 'BUSY', activeOperation: this.active };
    }
    const h = this.makeHandle(type, stage);
    try {
      const value = await fn(h);
      return { status: 'ACQUIRED', value };
    } finally {
      await h.release();
    }
  }
}

describe.skipIf(!pgAvailable)(
  'Admission Archive Global Advisory Lock — PostgreSQL Integration (local bsf_test_db)',
  () => {
    const lockService = new AdmissionArchiveLockService();
    const originalLockUrl = process.env.ADMISSION_ARCHIVE_LOCK_DATABASE_URL;

    beforeAll(() => {
      process.env.ADMISSION_ARCHIVE_LOCK_DATABASE_URL = testDbUrl;
    });

    afterAll(() => {
      if (originalLockUrl === undefined) {
        delete process.env.ADMISSION_ARCHIVE_LOCK_DATABASE_URL;
      } else {
        process.env.ADMISSION_ARCHIVE_LOCK_DATABASE_URL = originalLockUrl;
      }
    });

    it('Session A acquires, Session B rejects immediately, status matches pg_locks, and Session B acquires after release', async () => {
      const a = await lockService.tryAcquire('ARCHIVE', 'UPLOADING_ARCHIVE');
      expect(a.acquired).toBe(true);
      if (!a.acquired) return;

      try {
        const statusWhileHeld = await lockService.getStatus();
        expect(statusWhileHeld.locked).toBe(true);
        expect(statusWhileHeld.activeOperation?.type).toBe('ARCHIVE');
        expect(statusWhileHeld.activeOperation?.stage).toBe('UPLOADING_ARCHIVE');

        const bBlocked = await lockService.tryAcquire('RESTORE', 'PREPARING');
        expect(bBlocked.acquired).toBe(false);
        if (!bBlocked.acquired) {
          expect(bBlocked.activeOperation?.type).toBe('ARCHIVE');
        }
      } finally {
        await a.handle.release();
      }

      const statusAfterRelease = await lockService.getStatus();
      expect(statusAfterRelease.locked).toBe(false);
      expect(statusAfterRelease.activeOperation).toBeNull();

      const bAcquired = await lockService.tryAcquire('RESTORE', 'DOWNLOADING_ARCHIVE');
      expect(bAcquired.acquired).toBe(true);
      if (bAcquired.acquired) {
        await bAcquired.handle.release();
      }
    });

    it('releases advisory lock automatically when owning PostgreSQL session terminates unexpectedly', async () => {
      const rogue = new Client({
        connectionString: testDbUrl,
        application_name: 'ba|RS|DL|1798184400|deadbeef',
      });
      await rogue.connect();
      const got = await rogue.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1::int, $2::int) AS acquired',
        [ADMISSION_ARCHIVE_LOCK_KEY_1, ADMISSION_ARCHIVE_LOCK_KEY_2],
      );
      expect(got.rows[0]?.acquired).toBe(true);

      await rogue.end();

      const statusAfterDrop = await lockService.getStatus();
      expect(statusAfterDrop.locked).toBe(false);

      const next = await lockService.tryAcquire('ARCHIVE', 'PREPARING');
      expect(next.acquired).toBe(true);
      if (next.acquired) {
        await next.handle.release();
      }
    });

    it('executes sequential fresh lock acquisitions with zero accumulated lock count', async () => {
      for (let i = 0; i < 3; i += 1) {
        const res = await lockService.tryAcquire('B2_CLEANUP', 'CLEANUP');
        expect(res.acquired).toBe(true);
        if (res.acquired) {
          await res.handle.release();
        }
      }
      expect(await lockService.isLocked()).toBe(false);
    });
  },
);

describe('Admission Archive Concurrency — NestJS HTTP E2E (isolated mocked B2)', () => {
  let app: INestApplication;
  let simLock: SimulatedGlobalLock;
  let archiveService: AdmissionArchiveService;
  const prismaMock = {
    patientAdmission: {
      findUnique: vi.fn(),
    },
    patientArchiveIndex: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      update: vi.fn().mockResolvedValue({}),
    },
    admissionArchiveOperation: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: 'op-e2e' }),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const storageMock = {
    loadConfig: () => ({
      environment: 'preprod' as const,
      bucket: 'bsf-patient-admission-archive-preprod',
      endpoint: 'https://s3.example.test',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      encryptionKey: Buffer.alloc(32, 7),
    }),
    uploadArchivePair: vi.fn().mockResolvedValue(undefined),
    deleteArchivePair: vi.fn().mockResolvedValue({
      deletedKeys: ['ok'],
      deletedVersionsCount: 1,
      failedKeys: [],
    }),
  };

  beforeAll(async () => {
    simLock = new SimulatedGlobalLock();
    archiveService = new AdmissionArchiveService(
      prismaMock as unknown as PrismaService,
      storageMock as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      simLock as unknown as AdmissionArchiveLockService,
    );

    const moduleRef = await Test.createTestingModule({
      controllers: [AdmissionsController],
      providers: [
        { provide: AdmissionsService, useValue: {} },
        { provide: FinanceStatementsService, useValue: {} },
        { provide: AdmissionArchiveService, useValue: archiveService },
        { provide: AdmissionEpisodesService, useValue: {} },
        { provide: AdmissionArchiveLockService, useValue: simLock },
        { provide: PatientDeletionService, useValue: {} },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => Record<string, unknown> } }) => {
          ctx.switchToHttp().getRequest().user = {
            id: 'admin-e2e',
            email: 'admin@bsf.test',
            fullName: 'E2E Admin',
            roles: ['SUPER_ADMIN'],
            permissions: ['admission:write', 'admission:archive:read', 'admission:archive:restore'],
            lastLoginAt: null,
          };
          return true;
        },
      })
      .overrideGuard(CsrfGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RbacPermissionsGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    simLock.held = false;
    simLock.active = null;
    simLock.events = [];
  });

  it('A & B & C: rejects concurrent archive/restore with HTTP 409 + Retry-After: 30 and zero side effects while read-only endpoints stay 200', async () => {
    let releaseHolder!: () => void;
    const holderDone = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });

    const holder = simLock.withLockOrThrow(
      'ARCHIVE',
      async (h) => {
        await h.setStage('UPLOADING_ARCHIVE');
        await holderDone;
      },
      'PREPARING',
    );

    // Concurrent manual archive returns HTTP 409 + Retry-After: 30
    const archRes = await request(app.getHttpServer())
      .post('/api/v1/admin/admissions/Patient%20B/archive')
      .send({});
    expect(archRes.status).toBe(409);
    expect(archRes.headers['retry-after']).toBe('30');
    expect(archRes.body).toMatchObject({
      success: false,
      code: 'ARCHIVE_OPERATION_BUSY',
      retryAfterSeconds: 30,
      activeOperation: {
        type: 'ARCHIVE',
        stage: 'UPLOADING_ARCHIVE',
      },
    });

    // Concurrent manual restore returns HTTP 409 + Retry-After: 30
    const restoreRes = await request(app.getHttpServer())
      .post('/api/v1/admin/admissions/archives/00000000-0000-4000-8000-000000000001/restore')
      .send({ mode: 'exact' });
    expect(restoreRes.status).toBe(409);
    expect(restoreRes.headers['retry-after']).toBe('30');
    expect(restoreRes.body.code).toBe('ARCHIVE_OPERATION_BUSY');

    // Rejected requests caused zero DB / B2 / operation side effects
    expect(prismaMock.patientAdmission.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.patientArchiveIndex.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.admissionArchiveOperation.create).not.toHaveBeenCalled();
    expect(storageMock.uploadArchivePair).not.toHaveBeenCalled();

    // D: Read-only status, archive list, and operation history stay available (HTTP 200)
    const statusRes = await request(app.getHttpServer()).get(
      '/api/v1/admin/admissions/archives/lock-status',
    );
    expect(statusRes.status).toBe(200);
    expect(statusRes.body).toMatchObject({
      locked: true,
      retryAfterSeconds: 30,
      activeOperation: { type: 'ARCHIVE', stage: 'UPLOADING_ARCHIVE' },
    });

    const listRes = await request(app.getHttpServer()).get(
      '/api/v1/admin/admissions/archives',
    );
    expect(listRes.status).toBe(200);

    const opsRes = await request(app.getHttpServer()).get(
      '/api/v1/admin/admissions/archive-operations',
    );
    expect(opsRes.status).toBe(200);

    releaseHolder();
    await holder;

    const afterRes = await request(app.getHttpServer()).get(
      '/api/v1/admin/admissions/archives/lock-status',
    );
    expect(afterRes.status).toBe(200);
    expect(afterRes.body.locked).toBe(false);
  });

  it('E: snapshot rebuild excludes concurrent HTTP archive and releases cleanly after error', async () => {
    let failed = false;
    await expect(
      simLock.withLockOrThrow('SNAPSHOT_REBUILD', async () => {
        const blocked = await request(app.getHttpServer())
          .post('/api/v1/admin/admissions/Patient%20C/archive')
          .send({});
        expect(blocked.status).toBe(409);
        expect(blocked.body.activeOperation.type).toBe('SNAPSHOT_REBUILD');
        failed = true;
        throw new Error('simulated rebuild error');
      }),
    ).rejects.toThrow('simulated rebuild error');

    expect(failed).toBe(true);
    expect(await simLock.isLocked()).toBe(false);
  });

  it('F: reconciliation defers busy candidates as DEFERRED_LOCK_BUSY without incrementing failures', async () => {
    const pendingRow = {
      id: 'arch-busy',
      patientAccountId: 'acct-busy',
      episodeId: 'ep-busy',
      patientId: 'P-BUSY',
      patientName: 'Busy Patient',
      archiveBucket: 'bsf-patient-admission-archive-preprod',
      archiveKey: 'archives/preprod/p/a.sql.zst.enc',
      sidecarKey: 'archives/preprod/p/m.json.enc',
      archiveStatus: AdmissionArchiveStatus.RESTORED,
      errorMessage: formatB2CleanupPendingMarker(1, [
        { key: 'archives/preprod/p/a.sql.zst.enc', error: 'timeout' },
      ]),
      updatedAt: new Date('2026-12-25T00:00:00.000Z'),
    };
    prismaMock.patientArchiveIndex.findMany.mockImplementation(
      async ({ where }: { where: { archiveStatus: string } }) =>
        where.archiveStatus === AdmissionArchiveStatus.RESTORED ? [pendingRow] : [],
    );

    // Hold lock externally for entire reconcile run
    await simLock.withLockOrThrow('ARCHIVE', async () => {
      const summary = await archiveService.reconcilePendingArchives({
        dryRun: false,
        ignoreCooldown: true,
        interPatientYieldMs: 0,
        lockContentionDelaysMs: [0, 0],
      });
      expect(summary.deferredLockBusyCount).toBe(1);
      expect(summary.b2CleanupCompletedCount).toBe(0);
      expect(summary.b2CleanupExhaustedCount).toBe(0);
      expect(prismaMock.patientArchiveIndex.update).not.toHaveBeenCalled();
    });
    expect(ArchiveOperationStatus.CLEANUP_PENDING).toBe('CLEANUP_PENDING');
  });
});
