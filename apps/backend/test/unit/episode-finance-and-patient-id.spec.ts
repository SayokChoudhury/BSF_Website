import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ArchiveOperationBusyException } from '../../src/modules/admissions/admission-archive-lock.service.js';
import { AdmissionEpisodesService } from '../../src/modules/admissions/admission-episodes.service.js';
import {
  describeTransactionDateRejection,
  findTransactionsOrphanedByEpisodeChange,
  relinkPatientTransactionsToEpisodes,
  resolveEpisodeIdForTransactionDate,
  stripEpisodeSpecificSnapshotFields,
} from '../../src/modules/admissions/admission-episodes.util.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import { PatientDeletionService } from '../../src/modules/admissions/patient-deletion.service.js';
import {
  hashPatientId,
  parsePatientIdYearSeq,
  pickNextAvailablePatientSequence,
} from '../../src/modules/admissions/patient-id.util.js';
import { FinanceService } from '../../src/modules/finance/finance.service.js';

const TEST_ACTOR = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@bsf.local',
  fullName: 'Admin',
  roles: ['SUPER_ADMIN'],
  permissions: ['admission:write', 'admission:delete', 'finance:write'],
  isActive: true,
  lastLoginAt: null,
};

const TEST_CLIENT = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

describe('patient-id.util', () => {
  it('hashes normalized patient IDs deterministically (case- and whitespace-insensitive)', () => {
    const h1 = hashPatientId('BSF-PAT-2026-0001');
    const h2 = hashPatientId('  bsf-pat-2026-0001  ');
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(hashPatientId('BSF-PAT-2026-0002'));
  });

  it('parses year and sequence only for BSF-PAT-YYYY-NNNN IDs', () => {
    expect(parsePatientIdYearSeq('BSF-PAT-2026-0042')).toEqual({
      year: 2026,
      seq: 42,
    });
    expect(parsePatientIdYearSeq(' bsf-pat-2025-7 ')).toEqual({
      year: 2025,
      seq: 7,
    });
    expect(parsePatientIdYearSeq('CUSTOM-ID-123')).toBeNull();
    expect(parsePatientIdYearSeq('BSF-PAT-2026-0000')).toBeNull();
  });
});

describe('resolveEpisodeIdForTransactionDate (strict mode)', () => {
  const refNow = new Date('2026-05-15T06:00:00Z'); // 2026-05-15 11:30 IST
  const ep1 = {
    id: 'ep-1',
    admissionDate: '2026-01-01',
    dischargeDate: '2026-02-15',
    episodeSequence: 1,
  };
  const ep2 = {
    id: 'ep-2',
    admissionDate: '2026-04-01',
    dischargeDate: null,
    episodeSequence: 2,
  };

  it('links transaction strictly inside discharged episode [admission, discharge] inclusive', () => {
    expect(
      resolveEpisodeIdForTransactionDate('2026-01-01T00:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBe('ep-1');
    expect(
      resolveEpisodeIdForTransactionDate('2026-02-15T10:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBe('ep-1');
  });

  it('links ongoing episode transactions only between admissionDate and today IST inclusive', () => {
    expect(
      resolveEpisodeIdForTransactionDate('2026-04-01T00:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBe('ep-2');
    expect(
      resolveEpisodeIdForTransactionDate('2026-05-15T10:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBe('ep-2');
    // Future date (after today IST 2026-05-15) MUST be rejected
    expect(
      resolveEpisodeIdForTransactionDate('2026-05-16T00:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBeNull();
    // With enforceTodayCap: false (for checking existing DB rows), future open dates remain valid
    expect(
      resolveEpisodeIdForTransactionDate('2026-05-16T00:00:00Z', [ep1, ep2], {
        enforceTodayCap: false,
      }),
    ).toBe('ep-2');
  });

  it('rejects pre-admission, inter-episode gap, and post-discharge dates', () => {
    expect(
      resolveEpisodeIdForTransactionDate('2025-12-31T10:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBeNull();
    expect(
      resolveEpisodeIdForTransactionDate('2026-03-28T09:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBeNull();
    expect(
      resolveEpisodeIdForTransactionDate('2026-02-16T00:00:00Z', [ep1], {
        referenceDate: refNow,
      }),
    ).toBeNull();
  });

  it('uses IST calendar date for UTC midnight boundary timestamps', () => {
    // 2026-03-31T19:00:00Z is 2026-04-01 00:30 IST -> inside ep-2 starting 2026-04-01
    expect(
      resolveEpisodeIdForTransactionDate('2026-03-31T19:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBe('ep-2');
    // 2026-02-15T19:00:00Z is 2026-02-16 00:30 IST -> AFTER ep-1 discharged 2026-02-15 -> rejected!
    expect(
      resolveEpisodeIdForTransactionDate('2026-02-15T19:00:00Z', [ep1, ep2], {
        referenceDate: refNow,
      }),
    ).toBeNull();
  });

  it('formats descriptive rejection messages for future dates vs out-of-range dates', () => {
    const futureMsg = describeTransactionDateRejection(
      '2026-05-20',
      [ep1, ep2],
      refNow,
    );
    expect(futureMsg).toContain('in the future');
    expect(futureMsg).toContain('2026-05-15');
    expect(futureMsg).toContain('Episode #2: 2026-04-01 to ongoing (up to 2026-05-15)');

    const gapMsg = describeTransactionDateRejection(
      '2026-03-10',
      [ep1, ep2],
      refNow,
    );
    expect(gapMsg).toContain('outside all valid admission episode date ranges');
    expect(gapMsg).toContain('Episode #1: 2026-01-01 to 2026-02-15');
  });
});

describe('findTransactionsOrphanedByEpisodeChange', () => {
  it('flags transactions that would fall outside all episodes while ignoring pre-existing legacy out-of-range rows', () => {
    const prevEpisodes = [
      { id: 'ep-1', admissionDate: '2026-01-01', dischargeDate: '2026-02-15', episodeSequence: 1 },
    ];
    const nextEpisodes = [
      { id: 'ep-1', admissionDate: '2026-01-10', dischargeDate: '2026-02-10', episodeSequence: 1 },
    ];
    const txs = [
      { id: 'tx-inside', transactionDate: new Date('2026-01-20T05:00:00Z'), episodeId: 'ep-1' },
      { id: 'tx-early', transactionDate: new Date('2026-01-05T05:00:00Z'), episodeId: 'ep-1' },
      { id: 'tx-late', transactionDate: new Date('2026-02-14T05:00:00Z'), episodeId: 'ep-1' },
      { id: 'tx-legacy-null', transactionDate: new Date('2025-12-01T05:00:00Z'), episodeId: null },
    ];

    const orphaned = findTransactionsOrphanedByEpisodeChange(
      txs,
      prevEpisodes,
      nextEpisodes,
    );
    expect(orphaned).toEqual([
      { id: 'tx-early', txDayIst: '2026-01-05' },
      { id: 'tx-late', txDayIst: '2026-02-14' },
    ]);
  });
});

describe('relinkPatientTransactionsToEpisodes', () => {
  it('links unassigned transactions inside a valid window without touching legacy out-of-range rows', async () => {
    const episodes = [
      { id: 'ep-1', admissionDate: new Date('2026-01-01'), dischargeDate: new Date('2026-02-15'), episodeSequence: 1 },
      { id: 'ep-2', admissionDate: new Date('2026-04-01'), dischargeDate: null, episodeSequence: 2 },
    ];
    const txs = [
      { id: 'tx-stay-1', transactionDate: new Date('2026-01-10T10:00:00Z'), episodeId: 'ep-1' },
      { id: 'tx-match-2', transactionDate: new Date('2026-04-05T10:00:00Z'), episodeId: null },
      { id: 'tx-legacy-gap', transactionDate: new Date('2026-03-28T10:00:00Z'), episodeId: null },
    ];
    const update = vi.fn().mockResolvedValue({});
    const changed = await relinkPatientTransactionsToEpisodes(
      {
        admissionEpisode: { findMany: vi.fn().mockResolvedValue(episodes) },
        patientFinancialTransaction: {
          findMany: vi.fn().mockResolvedValue(txs),
          update,
        },
      },
      'acc-1',
    );
    expect(changed).toBe(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'tx-match-2' },
      data: { episodeId: 'ep-2' },
    });
  });
});

describe('AdmissionsService patientId immutability & retired ID guards', () => {
  it('rejects any patientId change (including casing) even with no archives or statements', async () => {
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Immutable Patient',
          patientId: 'BSF-PAT-2026-0100',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: null,
          admissionStatus: 'Admitted',
          previousTreatmentPeriods: [],
          patientAccountId: 'acct-1',
          currentEpisodeId: 'ep-1',
        }),
        update: vi.fn(),
      },
    };
    const service = new AdmissionsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    await expect(
      service.updateAdmissionByName(
        'Immutable Patient',
        { patientId: 'BSF-PAT-2026-0999' },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(ConflictException);

    await expect(
      service.updateAdmissionByName(
        'Immutable Patient',
        { patientId: 'bsf-pat-2026-0100' },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(ConflictException);

    expect(prisma.patientAdmission.update).not.toHaveBeenCalled();
  });

  it('rejects creating an admission with a permanently retired patientId hash', async () => {
    const prisma = {
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
      },
      patientArchiveIndex: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
      patientFinanceProfile: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
      admissionEpisode: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
      admissionArchiveOperation: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
      retiredPatientId: {
        findUnique: vi.fn().mockResolvedValue({ id: 'ret-1' }),
      },
    };
    const service = new AdmissionsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    await expect(
      service.createAdmission(
        {
          patientName: 'New Person Same Retired ID',
          patientId: 'bsf-pat-2026-0005',
          admissionDate: '2026-06-01',
          admissionStatus: 'Admitted',
        },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(/permanently retired/i);

    expect(prisma.retiredPatientId.findUnique).toHaveBeenCalledWith({
      where: { patientIdHash: hashPatientId('bsf-pat-2026-0005') },
      select: { id: true },
    });
    expect(prisma.patientAdmission.create).not.toHaveBeenCalled();
  });

  it('skips retired and high manual patientId sequences while assigning the lowest unused sequential ID', async () => {
    let createdId = '';
    const prisma = {
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([
          { patientName: 'Existing One', patientId: 'BSF-PAT-2026-0001' },
          { patientName: 'Existing Three', patientId: 'BSF-PAT-2026-0003' },
          { patientName: 'Manual Outlier', patientId: 'BSF-PAT-2026-9901' },
        ]),
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => {
          createdId = String(args.data.patientId);
          return {
            ...args.data,
            patientName: 'Fresh Auto Patient',
            patientId: createdId,
            fatherName: null,
            age: null,
            gender: null,
            dateOfBirth: null,
            patientMobileNumber: null,
            fullAddress: null,
            occupation: null,
            maritalStatus: null,
            guardianName: null,
            guardianPhoneNumber: null,
            guardianEmail: null,
            guardianEmailVerified: false,
            guardianEmailVerifiedAt: null,
            guardianEmailVerificationNote: null,
            statementEmailExcluded: false,
            statementEmailExclusionReason: null,
            lastSettledCutoffAt: null,
            patientPhotoUrl: null,
            patientPhotoKey: null,
            admissionDate: new Date('2026-06-01'),
            dischargeDate: null,
            admissionStatus: 'Admitted',
            createdAt: new Date('2026-06-01'),
            updatedAt: new Date('2026-06-01'),
          };
        }),
      },
      patientArchiveIndex: { findMany: vi.fn().mockResolvedValue([]) },
      patientFinanceProfile: { findMany: vi.fn().mockResolvedValue([]) },
      admissionEpisode: { findMany: vi.fn().mockResolvedValue([]) },
      admissionArchiveOperation: { findMany: vi.fn().mockResolvedValue([]) },
      retiredPatientId: {
        findMany: vi.fn().mockResolvedValue([{ idSeq: 2 }, { idSeq: 42 }]),
      },
    };
    const service = new AdmissionsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    const res = await service.createAdmission(
      {
        patientName: 'Fresh Auto Patient',
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      },
      TEST_ACTOR,
      TEST_CLIENT,
    );
    // 0001 active, 0002 retired, 0003 active, 9901 manual outlier -> picks 0004 (never 0002 or 9902)
    expect(res.patientId).toBe('BSF-PAT-2026-0004');
    expect(pickNextAvailablePatientSequence(new Set())).toBe(1);
    expect(pickNextAvailablePatientSequence(new Set([9901]))).toBe(1);
    expect(pickNextAvailablePatientSequence(new Set([1, 2, 3, 9901]))).toBe(4);
    expect(pickNextAvailablePatientSequence(new Set([1, 2, 3, 9901]), 1)).toBe(5);
    expect(pickNextAvailablePatientSequence(new Set([1, 3, 5]), 1)).toBe(4);
  });

  it('blocks admission date changes when existing financial transactions would be orphaned', async () => {
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Date Guard Patient',
          patientId: 'BSF-PAT-2026-0101',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: null,
          admissionStatus: 'Admitted',
          previousTreatmentPeriods: [],
          patientAccountId: 'acct-guard',
          currentEpisodeId: 'ep-guard',
        }),
        update: vi.fn(),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-guard',
            episodeSequence: 1,
            admissionDate: new Date('2026-01-01'),
            dischargeDate: null,
            isCurrentActive: true,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'tx-1', transactionDate: new Date('2026-01-05T05:00:00Z'), episodeId: 'ep-guard' },
        ]),
      },
    };
    const service = new AdmissionsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    await expect(
      service.updateAdmissionByName(
        'Date Guard Patient',
        { admissionDate: '2026-01-10' },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.patientAdmission.update).not.toHaveBeenCalled();
  });
});

describe('FinanceService strict episode validation', () => {
  it('rejects out-of-range createTransaction and updateTransaction dates', async () => {
    const createMock = vi.fn();
    const updateMock = vi.fn();
    const prisma = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-fin-1',
          patientName: 'Discharged Ledger Patient',
          patientId: 'BSF-PAT-2026-0200',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: new Date('2026-01-31'),
          admissionStatus: 'Discharged',
          assignedRoomBedNo: null,
          guardianEmail: null,
          guardianEmailVerified: false,
          statementEmailExcluded: false,
        }),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-d1',
            admissionDate: new Date('2026-01-01'),
            dischargeDate: new Date('2026-01-31'),
            episodeSequence: 1,
          },
        ]),
      },
      patientFinancialTransaction: {
        create: createMock,
        findUnique: vi.fn().mockResolvedValue({
          id: 'tx-existing',
          patientName: 'Discharged Ledger Patient',
          patientAccountId: 'acct-fin-1',
          status: 'COMPLETED',
          patient: { patientId: 'BSF-PAT-2026-0200' },
        }),
        update: updateMock,
      },
    };
    const service = new FinanceService(
      prisma as never,
      { record: vi.fn() } as never,
    );

    await expect(
      service.createTransaction(
        {
          patientName: 'Discharged Ledger Patient',
          transactionType: 'PAYMENT',
          category: 'TREATMENT_FEE',
          currency: 'INR',
          transactionAmountInr: 1000,
          transactionDate: '2026-02-05',
          transactionReason: 'Post discharge rejected',
          paymentMethod: 'CASH',
          status: 'COMPLETED',
        },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(createMock).not.toHaveBeenCalled();

    await expect(
      service.updateTransaction(
        'tx-existing',
        { transactionDate: '2025-12-25' },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(updateMock).not.toHaveBeenCalled();
  });
});

describe('PatientDeletionService retires patientId hash', () => {
  it('stores zero-PII SHA-256 hash and year/seq inside deletion transaction', async () => {
    const retiredCreateMany = vi.fn().mockResolvedValue({ count: 1 });
    const txMock = {
      webhookEvent: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      emailDeliveryJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      invoiceJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientStatementVersion: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientStatement: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientFinancialTransaction: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      admissionArchiveOperation: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientArchiveIndex: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientAdmission: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      admissionEpisode: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      patientFinanceProfile: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      retiredPatientId: { createMany: retiredCreateMany },
    };

    const prisma = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'acct-ret',
            patientId: 'BSF-PAT-2026-0099',
            patientName: 'Retire Me',
            patientPhotoKey: null,
            patientPhotoUrl: null,
          },
        ]),
        count: vi.fn().mockResolvedValue(0),
      },
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      patientArchiveIndex: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      admissionArchiveOperation: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      patientStatement: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      emailDeliveryJob: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      patientFinancialTransaction: {
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn().mockImplementation((fn: (tx: typeof txMock) => unknown) => fn(txMock)),
    };

    const storage = {
      getInvoiceBucket: () => 'inv-bucket',
      listPrivateInvoiceObjects: vi.fn().mockResolvedValue([]),
    };
    const archiveStorage = {
      loadConfig: () => {
        throw new Error('not configured');
      },
    };

    const service = new PatientDeletionService(
      prisma as never,
      storage as never,
      archiveStorage as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );

    const res = await service.permanentlyDeletePatient(
      'BSF-PAT-2026-0099',
      { confirmPatientName: 'Retire Me', acknowledged: true },
      TEST_ACTOR,
      TEST_CLIENT,
    );

    expect(res.deleted).toBe(true);
    expect(retiredCreateMany).toHaveBeenCalledWith({
      data: [
        {
          patientIdHash: hashPatientId('BSF-PAT-2026-0099'),
          idYear: 2026,
          idSeq: 99,
        },
      ],
      skipDuplicates: true,
    });
  });
});

describe('stripEpisodeSpecificSnapshotFields', () => {
  it('preserves patient identity/demographics while stripping deleted episode clinical fields', () => {
    const stripped = stripEpisodeSpecificSnapshotFields({
      patientName: 'Rohan Sen',
      patientId: 'BSF-PAT-2026-0001',
      fatherName: 'Suresh Sen',
      guardianPhoneNumber: '9800000001',
      admissionDate: '2026-04-01',
      dischargeDate: null,
      admissionStatus: 'Admitted',
      assignedRoomBedNo: 'B-202',
      assignedCounsellor: 'Counsellor Two',
      reasonForDischarge: 'Stale reason',
      doctorFinalRemarks: 'Stale remarks',
      currentEpisodeId: 'ep-2',
    });

    expect(stripped).toEqual({
      patientName: 'Rohan Sen',
      patientId: 'BSF-PAT-2026-0001',
      fatherName: 'Suresh Sen',
      guardianPhoneNumber: '9800000001',
    });
  });
});

describe('AdmissionEpisodesService guards & active delete locking', () => {
  it('blocks episode date edits that would orphan existing financial transactions', async () => {
    const updateMock = vi.fn();
    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-edit-1',
          patientAccountId: 'acct-edit-1',
          patientId: 'BSF-PAT-2026-0300',
          patientName: 'Episode Edit Guard',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: new Date('2026-02-15'),
          admissionStatus: 'Discharged',
          episodeSequence: 1,
          totalTreatmentDays: 46,
        }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-edit-1',
            patientAccountId: 'acct-edit-1',
            admissionDate: new Date('2026-01-01'),
            dischargeDate: new Date('2026-02-15'),
            episodeSequence: 1,
          },
        ]),
        update: updateMock,
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Episode Edit Guard',
          currentEpisodeId: 'ep-edit-2',
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'tx-edge', transactionDate: new Date('2026-02-14T05:00:00Z'), episodeId: 'ep-edit-1' },
        ]),
      },
    };

    const service = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.updateEpisodeById(
        'ep-edit-1',
        { dischargeDate: '2026-02-01' },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('blocks removing or date-changing existing historical episodes via previousTreatmentPeriods in Edit Dossier', async () => {
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'No Silent Prune Patient',
          patientId: 'BSF-PAT-2026-0105',
          admissionDate: new Date('2026-04-01'),
          dischargeDate: null,
          admissionStatus: 'Admitted',
          previousTreatmentPeriods: [
            {
              admissionDate: '2026-01-01',
              dischargeDate: '2026-02-15',
              totalTreatmentDays: 46,
              reasonForDischarge: 'Stay 1',
            },
          ],
          patientAccountId: 'acct-no-prune',
          currentEpisodeId: 'ep-current',
        }),
        update: vi.fn(),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-hist-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-01-01'),
            dischargeDate: new Date('2026-02-15'),
            isHistorical: true,
          },
          {
            id: 'ep-current',
            episodeSequence: 2,
            admissionDate: new Date('2026-04-01'),
            dischargeDate: null,
            isHistorical: false,
          },
        ]),
        delete: vi.fn(),
      },
    };
    const service = new AdmissionsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ assertOwned: vi.fn() })) } as never,
    );

    // Removing the existing historical episode must fail
    await expect(
      service.updateAdmissionByName(
        'No Silent Prune Patient',
        { previousTreatmentPeriods: [] },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(/Admission Episodes & Prior History/i);

    // Changing the date pair of the existing historical episode must also fail
    await expect(
      service.updateAdmissionByName(
        'No Silent Prune Patient',
        {
          previousTreatmentPeriods: [
            {
              admissionDate: '2026-01-05',
              dischargeDate: '2026-02-15',
              totalTreatmentDays: 42,
              reasonForDischarge: 'Stay 1',
            },
          ],
        },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(/Admission Episodes & Prior History/i);

    expect(prisma.patientAdmission.update).not.toHaveBeenCalled();
    expect(prisma.admissionEpisode.delete).not.toHaveBeenCalled();
  });

  it('acquires global advisory lock before deleting an active patient episode and aborts with 409 when busy', async () => {
    const deleteMock = vi.fn();
    const withLockOrThrow = vi.fn().mockRejectedValue(
      new ArchiveOperationBusyException({
        type: 'ARCHIVE',
        startedAt: new Date().toISOString(),
        elapsedSeconds: 4,
        stage: 'UPLOADING_ARCHIVE',
        operationRef: 'op-active-lock',
      }),
    );

    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-active-1',
          patientAccountId: 'acct-active-1',
          patientId: 'BSF-PAT-2026-0001',
          patientName: 'Active Locked Patient',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: new Date('2026-02-01'),
          episodeSequence: 1,
          isHistorical: true,
          isCurrentActive: false,
          archiveRecord: null,
        }),
        delete: deleteMock,
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Active Locked Patient',
          currentEpisodeId: 'ep-active-2',
        }),
      },
    };

    const service = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow } as never,
    );

    await expect(
      service.deleteEpisodeById('ep-active-1', TEST_ACTOR, TEST_CLIENT),
    ).rejects.toThrow(ArchiveOperationBusyException);

    expect(withLockOrThrow).toHaveBeenCalledTimes(1);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('computes linkedTransactionsCount, linkedTransactionsTotalInr, and overlappingStatementsCount on listPatientEpisodes', async () => {
    const prisma = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-impact',
          patientId: 'BSF-PAT-2026-0400',
          patientName: 'Impact Patient',
          admissionStatus: 'Admitted',
          admissionDate: new Date('2026-04-01'),
          dischargeDate: null,
          admissions: [{ patientName: 'Impact Patient', currentEpisodeId: 'ep-i2' }],
          episodes: [
            {
              id: 'ep-i1',
              patientAccountId: 'acct-impact',
              patientId: 'BSF-PAT-2026-0400',
              patientName: 'Impact Patient',
              admissionDate: new Date('2026-01-01'),
              dischargeDate: new Date('2026-02-15'),
              admissionStatus: 'Discharged',
              episodeSequence: 1,
              isCurrentActive: false,
              isHistorical: true,
              source: 'READMISSION_SNAPSHOT',
              totalTreatmentDays: 46,
              reasonForDischarge: 'Done',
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
              archiveRecord: null,
              createdAt: new Date('2026-01-01'),
              updatedAt: new Date('2026-02-15'),
            },
            {
              id: 'ep-i2',
              patientAccountId: 'acct-impact',
              patientId: 'BSF-PAT-2026-0400',
              patientName: 'Impact Patient',
              admissionDate: new Date('2026-04-01'),
              dischargeDate: null,
              admissionStatus: 'Admitted',
              episodeSequence: 2,
              isCurrentActive: true,
              isHistorical: false,
              source: 'LIVE_ADMISSION',
              totalTreatmentDays: null,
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
              archiveRecord: null,
              createdAt: new Date('2026-04-01'),
              updatedAt: new Date('2026-04-01'),
            },
          ],
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          { episodeId: 'ep-i1', transactionAmountInr: { toString: () => '5000.50' } },
          { episodeId: 'ep-i1', transactionAmountInr: { toString: () => '1250.25' } },
          { episodeId: 'ep-i2', transactionAmountInr: { toString: () => '3000.00' } },
        ]),
      },
      patientStatement: {
        findMany: vi.fn().mockResolvedValue([
          {
            patientAccountId: 'acct-impact',
            periodStart: new Date('2026-01-01T00:00:00Z'),
            periodEnd: new Date('2026-01-31T18:29:59Z'),
          },
          {
            patientAccountId: 'acct-impact',
            periodStart: new Date('2026-04-01T00:00:00Z'),
            periodEnd: new Date('2026-04-30T18:29:59Z'),
          },
        ]),
      },
    };

    const service = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    const res = await service.listPatientEpisodes('BSF-PAT-2026-0400');
    expect(res.episodes[0]).toMatchObject({
      id: 'ep-i1',
      linkedTransactionsCount: 2,
      linkedTransactionsTotalInr: 6250.75,
      overlappingStatementsCount: 1,
    });
    expect(res.episodes[1]).toMatchObject({
      id: 'ep-i2',
      linkedTransactionsCount: 1,
      linkedTransactionsTotalInr: 3000,
      overlappingStatementsCount: 1,
    });
  });

  it('atomically deletes linked financial transactions inside deleteEpisodeById and reports count', async () => {
    const deleteTxMock = vi.fn().mockResolvedValue({ count: 3 });
    const deleteEpMock = vi.fn().mockResolvedValue({});
    const txMock = {
      patientFinancialTransaction: { deleteMany: deleteTxMock },
      admissionEpisode: {
        delete: deleteEpMock,
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-del-2',
            admissionDate: new Date('2026-04-01'),
            dischargeDate: null,
            episodeSequence: 2,
            isHistorical: false,
            totalTreatmentDays: null,
            reasonForDischarge: null,
            createdAt: new Date('2026-04-01'),
          },
        ]),
        update: vi.fn().mockResolvedValue({}),
      },
      patientAdmission: { update: vi.fn().mockResolvedValue({}) },
    };

    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-del-1',
          patientAccountId: 'acct-del-1',
          patientId: 'BSF-PAT-2026-0401',
          patientName: 'Cascade Delete Patient',
          admissionDate: new Date('2026-01-01'),
          dischargeDate: new Date('2026-02-15'),
          episodeSequence: 1,
          isHistorical: true,
          isCurrentActive: false,
          archiveRecord: null,
        }),
        count: vi.fn().mockResolvedValue(1),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Cascade Delete Patient',
          currentEpisodeId: 'ep-del-2',
        }),
      },
      $transaction: vi.fn().mockImplementation((fn: (tx: typeof txMock) => unknown) => fn(txMock)),
    };

    const service = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    const res = await service.deleteEpisodeById(
      'ep-del-1',
      TEST_ACTOR,
      TEST_CLIENT,
    );

    expect(deleteTxMock).toHaveBeenCalledWith({
      where: { episodeId: 'ep-del-1' },
    });
    expect(deleteEpMock).toHaveBeenCalledWith({
      where: { id: 'ep-del-1' },
    });
    expect(res.deletedTransactionsCount).toBe(3);
    expect(res.remainingEpisodesCount).toBe(1);
  });
});

describe('Strict Restore -> Edit -> Re-archive lock for archived patients', () => {
  it('blocks create, update, and delete on FinanceService when patient is ARCHIVED (no active admission), and allows readmitted patients', async () => {
    let activeAdmission: { patientName: string } | null = null;
    const createMock = vi.fn().mockResolvedValue({
      id: 'tx-new-1',
      patientName: 'Archived Finance Lock',
      patientAccountId: 'acct-arch-lock',
      episodeId: 'ep-arch-1',
      transactionType: 'PAYMENT',
      category: 'TREATMENT_FEE',
      currency: 'INR',
      transactionAmountInr: { toString: () => '1000.00' },
      transactionDate: new Date('2026-01-15T00:00:00.000Z'),
      transactionReason: 'Readmitted payment',
      paymentMethod: 'CASH',
      referenceNo: null,
      status: 'COMPLETED',
      isSettled: true,
      settledAt: new Date('2026-01-15T00:00:00.000Z'),
      cancelledOrRefundedAt: null,
      statusNote: null,
      createdAt: new Date('2026-01-15T00:00:00.000Z'),
      updatedAt: new Date('2026-01-15T00:00:00.000Z'),
      patient: { patientId: 'BSF-PAT-2026-0444' },
      episode: {
        episodeSequence: 1,
        admissionDate: new Date('2026-01-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-02-01T00:00:00.000Z'),
      },
    });
    const updateMock = vi.fn();
    const deleteMock = vi.fn();

    const prisma = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-arch-lock',
          patientName: 'Archived Finance Lock',
          patientId: 'BSF-PAT-2026-0444',
          admissionDate: new Date('2026-01-01T00:00:00.000Z'),
          dischargeDate: new Date('2026-02-01T00:00:00.000Z'),
          admissionStatus: 'Discharged',
          assignedRoomBedNo: null,
          guardianEmail: null,
          guardianEmailVerified: false,
          statementEmailExcluded: false,
        }),
      },
      patientAdmission: {
        findUnique: vi.fn(async () => activeAdmission),
      },
      patientArchiveIndex: {
        findFirst: vi.fn(async (args: { where: { archiveStatus: unknown } }) =>
          args.where.archiveStatus === 'ARCHIVED' ? { id: 'arc-1' } : null,
        ),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-arch-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-01-01T00:00:00.000Z'),
            dischargeDate: new Date('2026-02-01T00:00:00.000Z'),
            admissionStatus: 'Discharged',
            isCurrentActive: false,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'tx-existing-1',
          patientName: 'Archived Finance Lock',
          patientAccountId: 'acct-arch-lock',
          episodeId: 'ep-arch-1',
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          transactionAmountInr: { toString: () => '1000.00' },
          transactionDate: new Date('2026-01-15T00:00:00.000Z'),
          status: 'PENDING',
          patient: { patientId: 'BSF-PAT-2026-0444' },
        }),
        create: createMock,
        update: updateMock,
        delete: deleteMock,
      },
    };

    const finance = new FinanceService(
      prisma as never,
      { record: vi.fn().mockResolvedValue(undefined) } as never,
      {} as never,
    );

    const dashboard = await finance.getPatientFinanceDashboard(
      'Archived Finance Lock',
    );
    expect(dashboard.patient.isArchived).toBe(true);

    await expect(
      finance.createTransaction(
        {
          patientName: 'Archived Finance Lock',
          transactionType: 'PAYMENT',
          category: 'TREATMENT_FEE',
          transactionAmountInr: 1000,
          transactionDate: '2026-01-15',
          transactionReason: 'Blocked payment',
          paymentMethod: 'CASH',
          status: 'COMPLETED',
        },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(ConflictException);

    await expect(
      finance.updateTransaction(
        'tx-existing-1',
        { transactionAmountInr: 1200 },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(ConflictException);

    await expect(
      finance.deleteTransaction('tx-existing-1', TEST_ACTOR, TEST_CLIENT),
    ).rejects.toThrow(ConflictException);

    expect(createMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();

    // Once readmitted (active admission row exists), mutations succeed again
    activeAdmission = { patientName: 'Archived Finance Lock' };
    await finance.createTransaction(
      {
        patientName: 'Archived Finance Lock',
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 1000,
        transactionDate: '2026-01-15',
        transactionReason: 'Readmitted payment',
        paymentMethod: 'CASH',
        status: 'COMPLETED',
      },
      TEST_ACTOR,
      TEST_CLIENT,
    );
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('blocks episode date changes for ARCHIVED patients with 409 Conflict', async () => {
    const existingEp = {
      id: 'ep-arch-date-1',
      patientAccountId: 'acct-arch-date',
      patientId: 'BSF-PAT-2026-0445',
      patientName: 'Archived Date Lock',
      episodeSequence: 1,
      admissionDate: new Date('2026-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-02-01T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      isCurrentActive: false,
      isHistorical: false,
    };
    const updateMock = vi.fn();
    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue(existingEp),
        update: updateMock,
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      patientArchiveIndex: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const service = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      {
        withLockOrThrow: vi.fn((_op, fn) =>
          fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() }),
        ),
      } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.updateEpisodeById(
        'ep-arch-date-1',
        { dischargeDate: '2026-01-25' },
        TEST_ACTOR,
        TEST_CLIENT,
      ),
    ).rejects.toThrow(ConflictException);
    expect(updateMock).not.toHaveBeenCalled();
  });
});
