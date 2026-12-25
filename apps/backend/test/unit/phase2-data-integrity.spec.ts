import { createHash } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  JobQueueStatus,
  StatementArtifactStatus,
} from '../../src/generated/prisma/client.js';
import {
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  decryptAndDecompressAdmissionSql,
  encryptArchiveBuffer,
  encryptArchiveSidecar,
  parseAdmissionArchiveEncryptionKey,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import {
  AdmissionArchiveStorageService,
  getMaxAdmissionArchiveObjectBytes,
  getMaxFinanceArchiveObjectBytes,
  verifyUploadedS3ObjectIntegrity,
  type AdmissionArchiveRuntimeConfig,
} from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import {
  formatSnapshotRebuildFailedMarker,
} from '../../src/modules/admissions/admission-archive-retry.util.js';
import { AdmissionArchiveService } from '../../src/modules/admissions/admission-archive.service.js';
import { isFinanceArchiveKeyForPatient } from '../../src/modules/admissions/finance-restore-merge.util.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import {
  purgeExpiredFinanceB2Archives,
  runFinanceRetentionCleanup,
} from '../../src/workers/finance-retention-cleanup.util.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

function makeStream(buf: Buffer) {
  return {
    async *[Symbol.asyncIterator]() {
      yield buf;
    },
  };
}

function makeCfg(): AdmissionArchiveRuntimeConfig {
  return {
    environment: 'preprod',
    bucket: 'bsf-patient-admission-archive-preprod',
    endpoint: 'https://s3.example.test',
    region: 'us-east-1',
    accessKeyId: 'k',
    secretAccessKey: 's',
    encryptionKey: parseAdmissionArchiveEncryptionKey('a'.repeat(64)),
  };
}

describe('Phase 2 — Critical Data-Integrity Fixes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('verifies uploaded object SHA-256 via streaming read-back and rejects corrupted bytes with matching ContentLength', async () => {
    const original = Buffer.from('exact-archive-bytes-1234567890');
    const corrupted = Buffer.from('WRONG-archive-bytes-1234567890');
    const expectedSha = createHash('sha256').update(original).digest('hex');

    const mockClient = {
      send: vi.fn(async (cmd: unknown) => {
        if (cmd instanceof HeadObjectCommand) {
          return {
            ContentLength: original.byteLength,
            Metadata: { sha256: expectedSha },
          };
        }
        if (cmd instanceof GetObjectCommand) {
          return {
            ContentLength: corrupted.byteLength,
            Body: makeStream(corrupted),
          };
        }
        throw new Error('Unexpected command');
      }),
    } as unknown as S3Client;

    await expect(
      verifyUploadedS3ObjectIntegrity(mockClient, {
        bucket: 'bsf-patient-admission-archive-preprod',
        key: 'archives/preprod/2026/12/p/sql.zst.enc',
        expectedSizeBytes: original.byteLength,
        expectedSha256: expectedSha,
        maxBytes: 64 * 1024 * 1024,
      }),
    ).rejects.toThrow(/checksum verification failed/i);
  });

  it('handles paginated B2 permanent deletion and fails closed if post-delete verification finds remaining versions', async () => {
    const storage = new AdmissionArchiveStorageService();
    let listCalls = 0;
    const mockSend = vi.fn(async (cmd: unknown) => {
      if (cmd instanceof ListObjectVersionsCommand) {
        listCalls += 1;
        if (listCalls === 1) {
          return {
            IsTruncated: true,
            NextKeyMarker: 'k',
            NextVersionIdMarker: 'v1',
            Versions: [
              { Key: 'archives/preprod/p/a.sql.zst.enc', VersionId: 'v1' },
            ],
          };
        }
        if (listCalls === 2) {
          return {
            IsTruncated: false,
            DeleteMarkers: [
              { Key: 'archives/preprod/p/a.sql.zst.enc', VersionId: 'dm1' },
            ],
          };
        }
        // Post-delete verification unexpectedly finds a stubborn remaining version
        return {
          IsTruncated: false,
          Versions: [
            { Key: 'archives/preprod/p/a.sql.zst.enc', VersionId: 'v-stubborn' },
          ],
        };
      }
      if (cmd instanceof DeleteObjectCommand) {
        return {};
      }
      throw new Error('Unexpected command');
    });

    vi.spyOn(
      storage as unknown as { getClient: () => { send: typeof mockSend } },
      'getClient',
    ).mockReturnValue({ send: mockSend });

    const res = await storage.deleteArchivePair(makeCfg(), {
      archiveKey: 'archives/preprod/p/a.sql.zst.enc',
    });
    expect(res.deletedVersionsCount).toBe(2);
    expect(res.deletedKeys).toEqual([]);
    expect(res.failedKeys).toHaveLength(1);
    expect(res.failedKeys[0]?.error).toMatch(/Post-delete verification failed/i);
  });

  it('supports configurable archive max-byte limits and rejects decompression bombs', () => {
    expect(
      getMaxAdmissionArchiveObjectBytes({
        ADMISSION_ARCHIVE_MAX_OBJECT_BYTES: String(32 * 1024 * 1024),
      }),
    ).toBe(32 * 1024 * 1024);
    expect(
      getMaxFinanceArchiveObjectBytes({
        FINANCE_ARCHIVE_MAX_OBJECT_BYTES: String(48 * 1024 * 1024),
      }),
    ).toBe(48 * 1024 * 1024);
    expect(() =>
      getMaxAdmissionArchiveObjectBytes({
        ADMISSION_ARCHIVE_MAX_OBJECT_BYTES: '100',
      }),
    ).toThrow(/Config Blocked/i);

    const key = parseAdmissionArchiveEncryptionKey('b'.repeat(64));
    const enc = compressAndEncryptAdmissionSql('SELECT 1;'.repeat(500), key);
    expect(() =>
      decryptAndDecompressAdmissionSql(enc.encryptedBuffer, key, enc.encryptedSha256, 64),
    ).toThrow();
  });

  it('fails closed on finance archive prefix scan errors and environment/identity mismatches during restore', async () => {
    const cfg = makeCfg();
    const patient = {
      patientName: 'Test Patient',
      patientId: 'BSF-PAT-2026-9001',
      patientAccountId: 'acct-uuid-1',
      admissionDate: new Date('2026-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-02-01T00:00:00.000Z'),
      admissionStatus: 'Discharged',
    };
    const sqlEnc = compressAndEncryptAdmissionSql(
      buildDeterministicAdmissionSql(patient),
      cfg.encryptionKey,
    );
    const sidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: 'v1',
        encryptionKeyId: 'BSFARC01',
        archivedAtIso: new Date().toISOString(),
        patient,
        episode: null,
      },
      cfg.encryptionKey,
    );

    const makeService = (storageOverrides: Partial<AdmissionArchiveStorageService>) => {
      const prisma = {
        patientArchiveIndex: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'arch-1',
            patientAccountId: 'acct-uuid-1',
            episodeId: null,
            patientId: 'BSF-PAT-2026-9001',
            patientName: 'Test Patient',
            admissionDate: patient.admissionDate,
            dischargeDate: patient.dischargeDate,
            archiveBucket: cfg.bucket,
            archiveKey: 'archives/preprod/a.sql.zst.enc',
            sidecarKey: 'archives/preprod/m.json.enc',
            archiveStatus: AdmissionArchiveStatus.ARCHIVED,
            archiveChecksumSha256: sqlEnc.encryptedSha256,
            sidecarChecksumSha256: sidecarEnc.encryptedSha256,
            errorMessage: null,
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue({}),
        },
        patientAdmission: {
          findUnique: vi.fn().mockResolvedValue(null),
        },
        admissionArchiveOperation: {
          create: vi.fn().mockResolvedValue({ id: 'op-1' }),
          update: vi.fn().mockResolvedValue({}),
        },
      } as unknown as PrismaService;

      const storage = {
        loadConfig: () => cfg,
        downloadArchiveObject: vi.fn(async (_c: unknown, key: string) =>
          key.endsWith('sql.zst.enc')
            ? sqlEnc.encryptedBuffer
            : sidecarEnc.encryptedBuffer,
        ),
        ...storageOverrides,
      } as unknown as AdmissionArchiveStorageService;

      const service = new AdmissionArchiveService(
        prisma,
        storage,
        { record: vi.fn() } as unknown as AuditLogsService,
      );
      return { service, prisma };
    };

    // 1. Prefix scan error must fail closed & revert RESTORE_PENDING -> ARCHIVED
    const prefixFail = makeService({
      listArchiveKeysByPrefix: vi.fn().mockRejectedValue(new Error('B2 503')),
      downloadArchiveObjectIfExists: vi.fn().mockResolvedValue(null),
    });
    await expect(
      prefixFail.service.restoreArchiveById(
        'arch-1',
        null,
        { ipAddress: null, userAgent: null },
        { mode: 'exact' },
      ),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(prefixFail.prisma.patientArchiveIndex.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          archiveStatus: AdmissionArchiveStatus.ARCHIVED,
        }),
      }),
    );

    // 2. Environment mismatch in finance payload must fail closed
    const wrongEnvPayload = encryptArchiveBuffer(
      Buffer.from(
        JSON.stringify({
          environment: 'production',
          profile: { id: 'acct-uuid-1', patientId: 'BSF-PAT-2026-9001' },
          transactions: [],
        }),
      ),
      cfg.encryptionKey,
    );
    const envMismatch = makeService({
      listArchiveKeysByPrefix: vi
        .fn()
        .mockResolvedValue([
          'finance-archives/preprod/2026/02/Test_Patient_BSF-PAT-2026-9001/finance-ledger.json.enc',
        ]),
      downloadArchiveObjectIfExists: vi
        .fn()
        .mockResolvedValue(wrongEnvPayload),
    });
    await expect(
      envMismatch.service.restoreArchiveById(
        'arch-1',
        null,
        { ipAddress: null, userAgent: null },
        { mode: 'exact' },
      ),
    ).rejects.toThrow(/environment mismatch/i);
  });

  it('refuses restoring an archive flagged as stale after failed snapshot rebuild', async () => {
    const prisma = {
      patientArchiveIndex: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'arch-stale',
          patientId: 'BSF-PAT-2026-9002',
          patientName: 'Stale Patient',
          archiveStatus: AdmissionArchiveStatus.ARCHIVED,
          errorMessage: formatSnapshotRebuildFailedMarker('B2 timeout'),
          episode: null,
        }),
      },
      patientAdmission: { findUnique: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;

    const service = new AdmissionArchiveService(
      prisma,
      { loadConfig: makeCfg } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      service.restoreArchiveById(
        'arch-stale',
        null,
        { ipAddress: null, userAgent: null },
        { mode: 'exact' },
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('aborts finance retention deletion when a concurrent transaction appears and deletes PDFs only AFTER DB commit', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('c'.repeat(64));
    const callOrder: string[] = [];
    const profileSnapshot = {
      id: 'prof-race',
      patientId: 'BSF-PAT-2026-7777',
      patientName: 'Race Patient',
      admissionStatus: 'Discharged',
      admissionDate: new Date('2026-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-06-01T00:00:00.000Z'),
      lastSettledCutoffAt: null,
      admissions: [],
      transactions: [
        {
          id: 'tx-1',
          transactionType: 'BILL',
          transactionAmountInr: '1000.00',
          status: 'COMPLETED',
          updatedAt: new Date('2026-06-01T00:00:00.000Z'),
        },
      ],
      statements: [
        {
          id: 'st-1',
          updatedAt: new Date('2026-06-01T00:00:00.000Z'),
          versions: [
            {
              id: 'v-1',
              artifactStatus: StatementArtifactStatus.READY,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'invoices/preprod/2026/06/st.pdf',
            },
          ],
          invoiceJobs: [{ id: 'ij-1', status: JobQueueStatus.COMPLETED }],
        },
      ],
      emailDeliveries: [],
    };

    // Case A: Concurrent new tx-2 appears inside $transaction -> abort delete & PDF deletion
    const prismaRace = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([profileSnapshot]),
        findUnique: vi.fn().mockResolvedValue({
          ...profileSnapshot,
          transactions: [
            ...profileSnapshot.transactions,
            {
              id: 'tx-2-concurrent',
              transactionType: 'BILL',
              transactionAmountInr: '500.00',
              status: 'PENDING',
              updatedAt: new Date('2026-12-25T00:00:00.000Z'),
            },
          ],
        }),
      },
      emailDeliveryJob: { deleteMany: vi.fn() },
      patientStatement: { deleteMany: vi.fn() },
      patientFinancialTransaction: { deleteMany: vi.fn() },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<void>) =>
        cb(prismaRace),
      ),
    } as unknown as WorkerPrismaService;

    const deletePdfMock = vi.fn(async () => {
      callOrder.push('pdf-delete');
    });

    const raceRes = await runFinanceRetentionCleanup(
      prismaRace,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
        uploadAndVerifyArchive: vi.fn().mockResolvedValue(undefined),
        deleteStatementObject: deletePdfMock,
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-12-25T00:00:00.000Z'),
      },
    );

    expect(raceRes.skippedConcurrentChangeCount).toBe(1);
    expect(raceRes.cleanedCount).toBe(0);
    expect(prismaRace.patientFinancialTransaction.deleteMany).not.toHaveBeenCalled();
    expect(deletePdfMock).not.toHaveBeenCalled();

    // Case B: Clean run -> DB delete executes strictly BEFORE PDF delete
    const prismaClean = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([profileSnapshot]),
        findUnique: vi.fn().mockResolvedValue(profileSnapshot),
      },
      emailDeliveryJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientStatement: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      patientFinancialTransaction: {
        deleteMany: vi.fn(async () => {
          callOrder.push('db-delete');
          return { count: 1 };
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<void>) =>
        cb(prismaClean),
      ),
    } as unknown as WorkerPrismaService;

    await runFinanceRetentionCleanup(
      prismaClean,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
        uploadAndVerifyArchive: vi.fn().mockResolvedValue(undefined),
        deleteStatementObject: deletePdfMock,
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-12-25T00:00:00.000Z'),
      },
    );
    expect(callOrder).toEqual(['db-delete', 'pdf-delete']);
  });

  it('skips purging an expired finance B2 archive if patient is readmitted mid-loop', async () => {
    let findManyCall = 0;
    const prisma = {
      patientAdmission: {
        findMany: vi.fn(async () => {
          findManyCall += 1;
          // Initial scan sees no active patients; re-check before delete sees readmission!
          if (findManyCall === 1) return [];
          return [{ patientId: 'BSF-PAT-2023-0001', patientAccountId: 'acct-99' }];
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    } as unknown as WorkerPrismaService;

    const deleteObj = vi.fn().mockResolvedValue({ deletedVersionsCount: 1 });
    const res = await purgeExpiredFinanceB2Archives(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        listArchiveKeys: async () => [
          'finance-archives/preprod/2023/01/Old_Patient_BSF-PAT-2023-0001/finance-ledger.json.enc',
        ],
        deleteArchiveObject: deleteObj,
      },
      {
        dryRun: false,
        environment: 'preprod',
        retentionMonths: 24,
        referenceDate: new Date('2026-12-25T00:00:00.000Z'),
      },
    );

    expect(deleteObj).not.toHaveBeenCalled();
    expect(res.purgedB2ArchivesCount).toBe(0);
    expect(res.skippedActiveReadmissionCount).toBe(1);
  });

  it('reconcilePendingArchives skips stale mutation when lock is held and protects referenced orphan keys', async () => {
    const deletePairMock = vi.fn().mockResolvedValue({
      deletedKeys: ['archives/preprod/orphan.sql.zst.enc'],
      deletedVersionsCount: 1,
      failedKeys: [],
    });
    const opUpdateMock = vi.fn().mockResolvedValue({});
    const archiveUpdateManyMock = vi.fn().mockResolvedValue({ count: 0 });

    const prisma = {
      patientArchiveIndex: {
        findMany: vi.fn(async ({ where }: { where: { archiveStatus: string } }) => {
          if (where.archiveStatus === AdmissionArchiveStatus.ARCHIVING) {
            return [{ id: 'arch-active', archiveStatus: AdmissionArchiveStatus.ARCHIVING }];
          }
          return [];
        }),
        findFirst: vi.fn(async ({ where }: { where: { OR: Array<{ archiveKey?: string }> } }) => {
          const key = where.OR[0]?.archiveKey;
          return key === 'archives/preprod/in-use.sql.zst.enc'
            ? { id: 'live-ref' }
            : null;
        }),
        updateMany: archiveUpdateManyMock,
      },
      admissionArchiveOperation: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'op-orphan',
            archiveId: 'arch-x',
            orphanedB2Keys: [
              'archives/preprod/in-use.sql.zst.enc',
              'archives/preprod/orphan.sql.zst.enc',
            ],
            metadataJson: { archiveBucket: 'bsf-patient-admission-archive-preprod' },
          },
        ]),
        update: opUpdateMock,
      },
    } as unknown as PrismaService;

    const service = new AdmissionArchiveService(
      prisma,
      {
        loadConfig: makeCfg,
        deleteArchivePair: deletePairMock,
      } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const summary = await service.reconcilePendingArchives({
      dryRun: false,
      isArchiveLockHeld: async () => true,
    });

    expect(archiveUpdateManyMock).not.toHaveBeenCalled();
    expect(summary.resetArchivingToFailedCount).toBe(0);
    expect(deletePairMock).toHaveBeenCalledTimes(1);
    expect(deletePairMock).toHaveBeenCalledWith(expect.any(Object), {
      archiveKey: 'archives/preprod/orphan.sql.zst.enc',
      sidecarKey: null,
    });
    expect(opUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'op-orphan' },
        data: expect.objectContaining({
          b2DeleteStatus: 'DELETED_VERIFIED',
        }),
      }),
    );
    expect(ArchiveOperationStatus.FAILED).toBe('FAILED');
  });

  it('matches finance archive keys by immutable patientAccountId and legacy patientId', () => {
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/preprod/2026/05/acct-uuid-42/finance-ledger.json.enc',
        'preprod',
        'BSF-NEW-ID',
        'acct-uuid-42',
      ),
    ).toBe(true);
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/preprod/2024/05/Legacy_Name_BSF-OLD-01/finance-ledger.json.enc',
        'preprod',
        'BSF-OLD-01',
        'acct-uuid-42',
      ),
    ).toBe(true);
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/production/2024/05/Legacy_Name_BSF-OLD-01/finance-ledger.json.enc',
        'preprod',
        'BSF-OLD-01',
        'acct-uuid-42',
      ),
    ).toBe(false);
  });
});
