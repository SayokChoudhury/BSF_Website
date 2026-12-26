import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  ArchiveOperationType,
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
} from '../../src/generated/prisma/client.js';
import {
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  encryptArchiveBuffer,
  encryptArchiveSidecar,
  parseAdmissionArchiveEncryptionKey,
  validateArchivePairConsistency,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import type { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import {
  ARCHIVE_RETRY_DELAYS_MS,
  MAX_AUTO_ARCHIVE_ATTEMPTS,
  computeNextRetryAt,
  getRetryDelayMs,
  isRetryDue,
} from '../../src/modules/admissions/admission-archive-retry.util.js';
import { AdmissionArchiveService } from '../../src/modules/admissions/admission-archive.service.js';
import { restoreAdmissionArchiveSchema } from '../../src/modules/admissions/dto/admissions.dto.js';
import {
  archiveCurrentMedicationsIntoHistory,
  isFinanceArchiveKeyForPatient,
  mergeArchivedAndLiveFinanceTransactions,
} from '../../src/modules/admissions/finance-restore-merge.util.js';
import {
  arePatientNamesEquivalent,
  normalizePatientNameForDisplay,
  normalizePatientNameKey,
} from '../../src/modules/admissions/patient-name.util.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { UsersRbacService } from '../../src/modules/users-rbac/users-rbac.service.js';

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
    'users:manage',
    'roles:manage',
  ],
};

describe('Approved Rules — Archive Lifecycle, Finance Merge, Name Uniqueness, Retry Schedule & RBAC', () => {
  it('§3.4 normalizes patient names consistently (case + leading/trailing + repeated whitespace)', () => {
    expect(normalizePatientNameForDisplay('  Rahul   Das  ')).toBe('Rahul Das');
    expect(normalizePatientNameKey('Rahul Das')).toBe('rahul das');
    expect(normalizePatientNameKey('rahul das')).toBe('rahul das');
    expect(normalizePatientNameKey('  Rahul    Das\t')).toBe('rahul das');
    expect(arePatientNamesEquivalent('Rahul Das', '  rahul   das ')).toBe(true);
    expect(arePatientNamesEquivalent('Rahul Das', 'Rahul Roy')).toBe(false);
  });

  it('§3.2 & §3.3 DTO requires explicit restore mode and manual readmissionDate for readmission', () => {
    expect(restoreAdmissionArchiveSchema.safeParse({}).success).toBe(false);
    expect(
      restoreAdmissionArchiveSchema.safeParse({ mode: 'readmission' }).success,
    ).toBe(false);
    expect(
      restoreAdmissionArchiveSchema.safeParse({
        mode: 'readmission',
        readmissionDate: '2026-01-15',
      }).success,
    ).toBe(true);
    expect(
      restoreAdmissionArchiveSchema.safeParse({ mode: 'exact' }).success,
    ).toBe(true);
  });

  it('§11 enforces the exact 5-attempt retry schedule (0, 1m, 5m, 15m, 30m)', () => {
    expect(MAX_AUTO_ARCHIVE_ATTEMPTS).toBe(5);
    expect(ARCHIVE_RETRY_DELAYS_MS).toEqual([
      0,
      60_000,
      300_000,
      900_000,
      1_800_000,
    ]);
    expect(getRetryDelayMs(1)).toBe(0);
    expect(getRetryDelayMs(2)).toBe(60_000);
    expect(getRetryDelayMs(3)).toBe(300_000);
    expect(getRetryDelayMs(4)).toBe(900_000);
    expect(getRetryDelayMs(5)).toBe(1_800_000);
    expect(getRetryDelayMs(6)).toBeNull();

    const base = new Date('2026-12-23T10:00:00.000Z');
    expect(computeNextRetryAt(1, base)?.toISOString()).toBe(
      '2026-12-23T10:01:00.000Z',
    );
    expect(computeNextRetryAt(2, base)?.toISOString()).toBe(
      '2026-12-23T10:05:00.000Z',
    );
    expect(computeNextRetryAt(3, base)?.toISOString()).toBe(
      '2026-12-23T10:15:00.000Z',
    );
    expect(computeNextRetryAt(4, base)?.toISOString()).toBe(
      '2026-12-23T10:30:00.000Z',
    );
    expect(computeNextRetryAt(5, base)).toBeNull();

    expect(
      isRetryDue(base, 1, new Date('2026-12-23T10:00:59.000Z')),
    ).toBe(false);
    expect(
      isRetryDue(base, 1, new Date('2026-12-23T10:01:00.000Z')),
    ).toBe(true);
    expect(
      isRetryDue(base, 5, new Date('2026-12-24T10:00:00.000Z')),
    ).toBe(false);
  });

  it('§14 cross-validates SQL dump, JSON sidecar, and archive index row identity', () => {
    const baseSql = buildDeterministicAdmissionSql({
      patientName: 'Rahul Das',
      patientId: 'BSF-PAT-2025-0001',
      admissionDate: new Date('2025-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
      currentEpisodeId: 'ep-100',
    });
    const validSidecar = {
      archiveFormatVersion: 'v1',
      encryptionKeyId: 'BSFARC01',
      archivedAtIso: '2025-03-02T00:00:00.000Z',
      patient: {
        patientName: 'Rahul Das',
        patientId: 'BSF-PAT-2025-0001',
        admissionDate: '2025-01-01',
        dischargeDate: '2025-03-01',
        currentEpisodeId: 'ep-100',
      },
      episode: {
        id: 'ep-100',
        episodeSequence: 1,
        admissionDate: '2025-01-01',
        dischargeDate: '2025-03-01',
      },
    };
    const expected = {
      patientId: 'BSF-PAT-2025-0001',
      patientName: 'Rahul Das',
      admissionDate: new Date('2025-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
      episodeId: 'ep-100',
    };

    expect(validateArchivePairConsistency(baseSql, validSidecar, expected)).toEqual({
      valid: true,
    });

    // Mismatched patientId in sidecar must be rejected
    const badSidecar = {
      ...validSidecar,
      patient: { ...validSidecar.patient, patientId: 'BSF-PAT-2025-9999' },
    };
    const res1 = validateArchivePairConsistency(baseSql, badSidecar, expected);
    expect(res1.valid).toBe(false);

    // Mismatched episodeId between SQL and index must be rejected
    const wrongEpSql = buildDeterministicAdmissionSql({
      patientName: 'Rahul Das',
      patientId: 'BSF-PAT-2025-0001',
      admissionDate: new Date('2025-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
      currentEpisodeId: 'ep-999',
    });
    const res2 = validateArchivePairConsistency(wrongEpSql, validSidecar, expected);
    expect(res2.valid).toBe(false);
  });

  it('§8 merges archived + live finance transactions idempotently by immutable ID (preserving 05/10/15/20 Jan example)', () => {
    const tx05 = {
      id: '00000000-0000-4000-8000-000000000005',
      transactionType: 'ADVANCE',
      category: 'ADMISSION_ADVANCE',
      transactionAmountInr: '10000.00',
      transactionDate: '2026-01-05T00:00:00.000Z',
      transactionReason: 'Advance payment',
      paymentMethod: 'UPI',
      referenceNo: 'REF-05',
      status: 'COMPLETED',
      isSettled: true,
    };
    const tx10 = {
      id: '00000000-0000-4000-8000-000000000010',
      transactionType: 'PAYMENT',
      category: 'TREATMENT_FEE',
      transactionAmountInr: '5000.00',
      transactionDate: '2026-01-10T00:00:00.000Z',
      transactionReason: 'Payment',
      paymentMethod: 'CASH',
      referenceNo: 'REF-10',
      status: 'COMPLETED',
      isSettled: true,
    };
    const tx15Live = {
      id: '00000000-0000-4000-8000-000000000015',
      transactionType: FinanceTransactionType.PAYMENT,
      category: FinanceCategory.TREATMENT_FEE,
      transactionAmountInr: '3000.00',
      transactionDate: new Date('2026-01-15T00:00:00.000Z'),
      paymentMethod: FinancePaymentMethod.UPI,
      status: FinanceTransactionStatus.COMPLETED,
    };
    const tx20Live = {
      id: '00000000-0000-4000-8000-000000000020',
      transactionType: FinanceTransactionType.REFUND,
      category: FinanceCategory.OTHER,
      transactionAmountInr: '1000.00',
      transactionDate: new Date('2026-01-20T00:00:00.000Z'),
      status: FinanceTransactionStatus.REFUNDED,
    };

    // First merge: inserts 05 Jan + 10 Jan, keeps live 15 Jan + 20 Jan (also ignores duplicate tx15 if in archive)
    const merge1 = mergeArchivedAndLiveFinanceTransactions({
      archivedRawList: [
        tx10,
        tx05,
        tx05, // duplicate within archive itself
        {
          ...tx15Live,
          transactionDate: tx15Live.transactionDate.toISOString(),
        }, // already in live DB
      ],
      liveRows: [tx15Live, tx20Live],
      targetPatientName: 'Rahul Das',
      targetPatientAccountId: 'acct-1',
    });

    expect(merge1.toInsert.map((t) => t.id)).toEqual([tx05.id, tx10.id]);
    expect(merge1.skippedDuplicateCount).toBe(2);
    expect(merge1.mergedChronologicalCount).toBe(4);
    expect(merge1.mergedSummary.completedPaidInr).toBe(18000);
    expect(merge1.mergedSummary.refundedTotalInr).toBe(1000);
    // Net advance = 18000 paid - 1000 refund = 17000
    expect(merge1.mergedSummary.advanceInr).toBe(17000);
    expect(merge1.mergedSummary.balanceDueInr).toBe(0);

    // Same amount & same date with DIFFERENT immutable ID must NOT be dropped as duplicate!
    const distinctSameAmountDate = {
      ...tx10,
      id: '00000000-0000-4000-8000-000000000099',
      referenceNo: 'REF-10B',
    };
    const merge2 = mergeArchivedAndLiveFinanceTransactions({
      archivedRawList: [distinctSameAmountDate],
      liveRows: [
        {
          ...tx10,
          transactionType: FinanceTransactionType.PAYMENT,
          status: FinanceTransactionStatus.COMPLETED,
          transactionDate: new Date(tx10.transactionDate),
        },
      ],
      targetPatientName: 'Rahul Das',
      targetPatientAccountId: 'acct-1',
    });
    expect(merge2.toInsert).toHaveLength(1);
    expect(merge2.toInsert[0].id).toBe(distinctSameAmountDate.id);

    // Key matcher supports both naming conventions
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/preprod/2025/08/Rahul_Das_BSF-PAT-2025-0001/finance-ledger.json.enc',
        'preprod',
        'BSF-PAT-2025-0001',
      ),
    ).toBe(true);
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/preprod/2025/08/BSF-PAT-2025-0001_acct-1/finance-ledger.json.enc',
        'preprod',
        'BSF-PAT-2025-0001',
      ),
    ).toBe(true);
    expect(
      isFinanceArchiveKeyForPatient(
        'finance-archives/production/2025/08/Rahul_Das_BSF-PAT-2025-0001/finance-ledger.json.enc',
        'preprod',
        'BSF-PAT-2025-0001',
      ),
    ).toBe(false);
  });

  it('§7 preserves previous currentMedications into historical medicationRecords without duplication', () => {
    const first = archiveCurrentMedicationsIntoHistory({
      previousMedicationRecords: 'Initial detox plan',
      previousCurrentMedications: 'Sertraline 50mg OD',
      previousAdmissionDateIso: '2025-01-01',
      previousDischargeDateIso: '2025-03-01',
    });
    expect(first).toContain('Initial detox plan');
    expect(first).toContain('Prior Episode 2025-01-01 to 2025-03-01');
    expect(first).toContain('Sertraline 50mg OD');

    // Idempotent when called again on same entry
    const second = archiveCurrentMedicationsIntoHistory({
      previousMedicationRecords: first,
      previousCurrentMedications: 'Sertraline 50mg OD',
      previousAdmissionDateIso: '2025-01-01',
      previousDischargeDateIso: '2025-03-01',
    });
    expect(second).toBe(first);
  });

  it('§3.3, §7, §8, §10, §12 end-to-end service test: manual readmission date, allergy confirmation, medication history, finance merge & operation history', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('f'.repeat(64));
    const patientPayload = {
      patientName: 'Rahul Das',
      patientId: 'BSF-PAT-2025-0001',
      admissionDate: '2025-01-01',
      dischargeDate: '2025-03-01',
      admissionStatus: 'Discharged',
      allergies: 'Penicillin',
      currentMedications: 'Tab B-Complex OD',
      medicationRecords: 'Episode 1 medication chart',
      assignedRoomBedNo: 'Room 101',
      assignedCounsellor: 'Dr. Sen',
      currentEpisodeId: 'ep-1',
      totalTreatmentDays: 60,
      reasonForDischarge: 'Completed programme',
    };
    const sqlEnc = compressAndEncryptAdmissionSql(
      buildDeterministicAdmissionSql(patientPayload),
      encKey,
    );
    const sidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: 'v1',
        encryptionKeyId: 'BSFARC01',
        archivedAtIso: '2025-03-02T00:00:00.000Z',
        patient: patientPayload,
        episode: {
          id: 'ep-1',
          episodeSequence: 1,
          admissionDate: '2025-01-01',
          dischargeDate: '2025-03-01',
        },
      },
      encKey,
    );

    const financeArchiveKey =
      'finance-archives/preprod/2025/03/Rahul_Das_BSF-PAT-2025-0001/finance-ledger.json.enc';
    const financeArchiveBuf = encryptArchiveBuffer(
      Buffer.from(
        JSON.stringify({
          archiveFormatVersion: 'v1',
          exportedAtIso: '2025-06-05T00:00:00.000Z',
          environment: 'preprod',
          transactions: [
            {
              id: '00000000-0000-4000-8000-000000000005',
              transactionType: 'ADVANCE',
              category: 'ADMISSION_ADVANCE',
              transactionAmountInr: '10000.00',
              transactionDate: '2025-01-05T00:00:00.000Z',
              transactionReason: 'Advance payment',
              status: 'COMPLETED',
              isSettled: true,
            },
            {
              id: '00000000-0000-4000-8000-000000000010',
              transactionType: 'PAYMENT',
              category: 'TREATMENT_FEE',
              transactionAmountInr: '5000.00',
              transactionDate: '2025-01-10T00:00:00.000Z',
              transactionReason: 'Payment',
              status: 'COMPLETED',
              isSettled: true,
            },
          ],
        }),
        'utf8',
      ),
      encKey,
    );

    let archiveRow: Record<string, unknown> = {
      id: 'arc-rahul-1',
      episodeId: 'ep-1',
      episode: { episodeSequence: 1 },
      patientAccountId: 'acct-rahul',
      patientId: 'BSF-PAT-2025-0001',
      patientName: 'Rahul Das',
      admissionDate: new Date('2025-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
      archiveBucket: 'bsf-patient-admission-archive-preprod',
      archiveKey: 'archives/preprod/2025/03/Rahul_Das_BSF-PAT-2025-0001/admission_ep1.sql.zst.enc',
      sidecarKey: 'archives/preprod/2025/03/Rahul_Das_BSF-PAT-2025-0001/metadata_ep1.json.enc',
      archiveStatus: AdmissionArchiveStatus.ARCHIVED,
      archiveChecksumSha256: sqlEnc.encryptedSha256,
      sidecarChecksumSha256: sidecarEnc.encryptedSha256,
      archiveFormatVersion: 'v1',
      encryptionKeyId: 'BSFARC01',
      errorMessage: null,
      archivedAt: new Date('2025-03-02T00:00:00.000Z'),
      restoredAt: null,
      restoredById: null,
      updatedAt: new Date('2025-03-02T00:00:00.000Z'),
    };

    const liveTxs = new Map<string, Record<string, unknown>>([
      [
        '00000000-0000-4000-8000-000000000015',
        {
          id: '00000000-0000-4000-8000-000000000015',
          transactionType: FinanceTransactionType.PAYMENT,
          transactionAmountInr: '3000.00',
          status: FinanceTransactionStatus.COMPLETED,
          transactionDate: new Date('2025-03-15T00:00:00.000Z'),
          createdAt: new Date('2025-03-15T00:00:00.000Z'),
        },
      ],
      [
        '00000000-0000-4000-8000-000000000020',
        {
          id: '00000000-0000-4000-8000-000000000020',
          transactionType: FinanceTransactionType.REFUND,
          transactionAmountInr: '1000.00',
          status: FinanceTransactionStatus.REFUNDED,
          transactionDate: new Date('2025-03-20T00:00:00.000Z'),
          createdAt: new Date('2025-03-20T00:00:00.000Z'),
        },
      ],
    ]);

    let activeAdmission: Record<string, unknown> | null = null;
    const opLogs: Array<Record<string, unknown>> = [];
    const deletedKeys: string[] = [];
    const deletedFinanceKeys: string[] = [];

    const prisma = {
      patientArchiveIndex: {
        findUnique: vi.fn(async () => archiveRow),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          archiveRow = { ...archiveRow, ...data };
          return archiveRow;
        }),
        updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          archiveRow = { ...archiveRow, ...data };
          return { count: 1 };
        }),
      },
      patientAdmission: {
        findUnique: vi.fn(async () => activeAdmission),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          activeAdmission = data;
          return data;
        }),
      },
      patientFinanceProfile: {
        upsert: vi.fn().mockResolvedValue({ id: 'acct-rahul' }),
      },
      admissionEpisode: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-rahul-1',
            episodeSequence: 1,
            admissionDate: new Date('2025-01-01T00:00:00.000Z'),
            dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
          },
        ]),
        update: vi.fn().mockResolvedValue({}),
      },
      patientFinancialTransaction: {
        findMany: vi.fn(async () => [...liveTxs.values()]),
        createMany: vi.fn(
          async ({ data }: { data: Array<Record<string, unknown>> }) => {
            let count = 0;
            for (const row of data) {
              if (!liveTxs.has(row.id as string)) {
                liveTxs.set(row.id as string, row);
                count += 1;
              }
            }
            return { count };
          },
        ),
      },
      admissionArchiveOperation: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const id = `op-${opLogs.length + 1}`;
          opLogs.push({ id, ...data });
          return { id, ...data };
        }),
        update: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) => {
            const idx = opLogs.findIndex((o) => o.id === where.id);
            if (idx >= 0) opLogs[idx] = { ...opLogs[idx], ...data };
            return opLogs[idx];
          },
        ),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    } as unknown as PrismaService;

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-patient-admission-archive-preprod',
        endpoint: 'https://s3.us-east-005.backblazeb2.com',
        region: 'us-east-005',
        accessKeyId: 'k',
        secretAccessKey: 's',
        encryptionKey: encKey,
      }),
      listArchiveKeysByPrefix: vi.fn().mockResolvedValue([financeArchiveKey]),
      downloadArchiveObjectIfExists: vi.fn(async (_cfg, key: string) =>
        key === financeArchiveKey ? financeArchiveBuf : null,
      ),
      downloadArchiveObject: vi.fn(async (_cfg, key: string) =>
        key.includes('metadata')
          ? sidecarEnc.encryptedBuffer
          : sqlEnc.encryptedBuffer,
      ),
      deleteArchivePair: vi.fn(async (_cfg, keys) => {
        if (keys.archiveKey) deletedKeys.push(keys.archiveKey);
        if (keys.sidecarKey) deletedKeys.push(keys.sidecarKey);
        return {
          deletedKeys: [keys.archiveKey, keys.sidecarKey].filter(Boolean),
          deletedVersionsCount: 2,
          failedKeys: [],
        };
      }),
      deleteAndVerifyExactKeys: vi.fn(async (_cfg, rawKeys: readonly string[]) => {
        deletedFinanceKeys.push(...rawKeys);
        return {
          deletedKeys: [...rawKeys],
          deletedVersionsCount: rawKeys.length,
          failedKeys: [],
        };
      }),
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionArchiveService(
      prisma,
      storage,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );

    // Reject future readmission date
    await expect(
      service.restoreArchiveById(
        'arc-rahul-1',
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
        { mode: 'readmission', readmissionDate: '2099-01-01', allergiesConfirmed: true },
      ),
    ).rejects.toThrow(BadRequestException);

    // Reject readmission date earlier than previous discharge date (2025-03-01)
    await expect(
      service.restoreArchiveById(
        'arc-rahul-1',
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
        { mode: 'readmission', readmissionDate: '2025-02-15', allergiesConfirmed: true },
      ),
    ).rejects.toThrow(BadRequestException);

    // Reject unconfirmed allergies when patient has recorded allergies
    await expect(
      service.restoreArchiveById(
        'arc-rahul-1',
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
        { mode: 'readmission', readmissionDate: '2025-06-01', allergiesConfirmed: false },
      ),
    ).rejects.toThrow(BadRequestException);

    // Execute valid readmission with historical date 2025-06-01
    const result = await service.restoreArchiveById(
      'arc-rahul-1',
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      {
        mode: 'readmission',
        readmissionDate: '2025-06-01',
        allergiesConfirmed: true,
        assignedRoomBedNo: 'Room 204',
      },
    );

    expect(result.mode).toBe('readmission');
    expect(result.admissionDate).toBe('2025-06-01');
    expect(activeAdmission?.currentMedications).toBeNull();
    expect(String(activeAdmission?.medicationRecords)).toContain(
      'Tab B-Complex OD',
    );
    expect(activeAdmission?.assignedRoomBedNo).toBe('Room 204');
    expect(activeAdmission?.currentEpisodeId).toBeNull();

    // All 4 transactions present (2 live + 2 restored from B2 finance archive)
    expect(result.financeRestoreSummary).toMatchObject({
      archivesFound: 1,
      archivedTransactionsCount: 2,
      liveTransactionsBeforeCount: 2,
      insertedCount: 2,
      skippedDuplicateCount: 0,
      totalTransactionsAfterCount: 4,
      completedPaidInr: 18000,
      refundedTotalInr: 1000,
      advanceInr: 17000,
      balanceDueInr: 0,
    });
    expect(liveTxs.size).toBe(4);

    // Patient archive pair deleted via deleteArchivePair
    expect(deletedKeys).toEqual([
      'archives/preprod/2025/03/Rahul_Das_BSF-PAT-2025-0001/admission_ep1.sql.zst.enc',
      'archives/preprod/2025/03/Rahul_Das_BSF-PAT-2025-0001/metadata_ep1.json.enc',
    ]);
    // Option 5B: finance-ledger.json.enc permanently deleted & verified AFTER all 4 rows confirmed in PostgreSQL
    expect(deletedFinanceKeys).toEqual([financeArchiveKey]);

    // Durable Operation History recorded COMPLETED with financeArchivesDeletedCount
    expect(opLogs).toHaveLength(1);
    expect(opLogs[0]).toMatchObject({
      operationType: ArchiveOperationType.READMISSION_RESTORE,
      status: ArchiveOperationStatus.COMPLETED,
      b2DeleteStatus: 'DELETED_VERIFIED',
      dbStatus: 'RESTORED_VERIFIED',
      metadataJson: expect.objectContaining({
        financeArchivesDeletedCount: 1,
        financeDeletedVersionsCount: 1,
        deletedVersionsCount: 3,
      }),
    });
  });

  it('§6 blocks Exact Restore when a newer episode exists for the same patient', async () => {
    const prisma = {
      patientArchiveIndex: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'arc-ep1',
          patientAccountId: 'acct-1',
          episodeId: 'ep-1',
          episode: { episodeSequence: 1 },
          patientId: 'BSF-PAT-2025-0002',
          patientName: 'Ananya Sen',
          archiveStatus: AdmissionArchiveStatus.ARCHIVED,
        }),
      },
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      admissionEpisode: {
        findFirst: vi.fn().mockResolvedValue({
          episodeSequence: 2,
          admissionDate: new Date('2025-08-01T00:00:00.000Z'),
        }),
      },
    } as unknown as PrismaService;

    const service = new AdmissionArchiveService(
      prisma,
      { loadConfig: vi.fn() } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );

    await expect(
      service.restoreArchiveById(
        'arc-ep1',
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
        { mode: 'exact' },
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('§5 maps missing B2 object to 404 and corrupt JSON/checksum to 422 on read-only view', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('1'.repeat(64));
    const prisma = {
      patientArchiveIndex: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'arc-view-err',
          episodeId: 'ep-v1',
          patientId: 'BSF-PAT-2025-0099',
          patientName: 'Missing Obj Patient',
          admissionDate: new Date('2025-01-01T00:00:00.000Z'),
          dischargeDate: new Date('2025-02-01T00:00:00.000Z'),
          archiveBucket: 'bsf-patient-admission-archive-preprod',
          archiveKey: 'k1',
          sidecarKey: 's1',
          archiveStatus: AdmissionArchiveStatus.ARCHIVED,
          sidecarChecksumSha256: 'deadbeef',
          archiveFormatVersion: 'v1',
          archivedAt: new Date('2025-02-02T00:00:00.000Z'),
          restoredAt: null,
          updatedAt: new Date('2025-02-02T00:00:00.000Z'),
        }),
      },
    } as unknown as PrismaService;

    const notFoundErr = Object.assign(new Error('NoSuchKey'), {
      name: 'NoSuchKey',
      $metadata: { httpStatusCode: 404 },
    });
    const storageMissing = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
      }),
      downloadArchiveObject: vi.fn().mockRejectedValue(notFoundErr),
    } as unknown as AdmissionArchiveStorageService;

    const svcMissing = new AdmissionArchiveService(
      prisma,
      storageMissing,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );
    await expect(
      svcMissing.viewArchiveDossier('arc-view-err', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(NotFoundException);

    const storageCorrupt = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
      }),
      downloadArchiveObject: vi
        .fn()
        .mockResolvedValue(Buffer.from('corrupt-bytes')),
    } as unknown as AdmissionArchiveStorageService;

    const svcCorrupt = new AdmissionArchiveService(
      prisma,
      storageCorrupt,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );
    await expect(
      svcCorrupt.viewArchiveDossier('arc-view-err', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('§15 UsersRbacService prevents deactivating or demoting the last active SUPER_ADMIN globally', async () => {
    const otherSuperAdmin = {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'only-sa@bsf.local',
      fullName: 'Only Super Admin',
      isActive: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
      roleAssignments: [{ role: { id: 'r-sa', name: 'SUPER_ADMIN' } }],
    };

    const prisma = {
      adminUser: {
        findFirst: vi.fn().mockResolvedValue(otherSuperAdmin),
        count: vi.fn().mockResolvedValue(0),
      },
      role: {
        findMany: vi.fn().mockResolvedValue([{ id: 'r-adm', name: 'ADMIN' }]),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    } as unknown as PrismaService;

    const usersService = new UsersRbacService(
      prisma,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      usersService.updateUser(
        otherSuperAdmin.id,
        { isActive: false },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/last active SUPER_ADMIN/);

    await expect(
      usersService.updateUserRoles(
        otherSuperAdmin.id,
        { roleNames: ['ADMIN'] },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(/last active SUPER_ADMIN/);

    await expect(
      usersService.deactivateUser(otherSuperAdmin.id, ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(/last active SUPER_ADMIN/);
  });
});
