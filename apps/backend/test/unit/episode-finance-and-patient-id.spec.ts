import { describe, expect, it, vi } from 'vitest';
import { ArchiveOperationBusyException } from '../../src/modules/admissions/admission-archive-lock.service.js';
import { AdmissionEpisodesService } from '../../src/modules/admissions/admission-episodes.service.js';
import {
  relinkPatientTransactionsToEpisodes,
  resolveEpisodeIdForTransactionDate,
  stripEpisodeSpecificSnapshotFields,
} from '../../src/modules/admissions/admission-episodes.util.js';

describe('resolveEpisodeIdForTransactionDate', () => {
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

  it('links transaction strictly inside episode stay window (Rule 1)', () => {
    expect(resolveEpisodeIdForTransactionDate('2026-01-15T10:00:00Z', [ep1, ep2])).toBe('ep-1');
    expect(resolveEpisodeIdForTransactionDate('2026-04-01T00:00:00Z', [ep1, ep2])).toBe('ep-2');
    expect(resolveEpisodeIdForTransactionDate('2026-05-10T10:00:00Z', [ep1, ep2])).toBe('ep-2');
  });

  it('links pre-admission / inter-episode advance to the upcoming readmission episode (Rule 2)', () => {
    // Paid on 2026-03-28 before 2026-04-01 readmission -> MUST link to ep-2, NOT discharged ep-1
    expect(resolveEpisodeIdForTransactionDate('2026-03-28T09:00:00Z', [ep1, ep2])).toBe('ep-2');
    // Paid before the very first admission -> links to ep-1
    expect(resolveEpisodeIdForTransactionDate('2025-12-25T09:00:00Z', [ep1, ep2])).toBe('ep-1');
  });

  it('returns null when post-discharge transaction has no upcoming episode yet (Rule 3)', () => {
    expect(resolveEpisodeIdForTransactionDate('2026-03-28T09:00:00Z', [ep1])).toBeNull();
  });

  it('uses IST calendar date for boundary timestamps', () => {
    // 2026-03-31T19:00:00Z is 2026-04-01 00:30 IST -> matches ep-2 starting 2026-04-01
    expect(resolveEpisodeIdForTransactionDate('2026-03-31T19:00:00Z', [ep1, ep2])).toBe('ep-2');
  });
});

describe('relinkPatientTransactionsToEpisodes', () => {
  it('links unassigned pre-admission advance to newly added readmission without moving stay-window transactions', async () => {
    const episodes = [
      { id: 'ep-1', admissionDate: new Date('2026-01-01'), dischargeDate: new Date('2026-02-15'), episodeSequence: 1 },
      { id: 'ep-2', admissionDate: new Date('2026-04-01'), dischargeDate: null, episodeSequence: 2 },
    ];
    const txs = [
      { id: 'tx-stay-1', transactionDate: new Date('2026-01-10T10:00:00Z'), episodeId: 'ep-1' },
      { id: 'tx-advance', transactionDate: new Date('2026-03-28T10:00:00Z'), episodeId: null },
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
      where: { id: 'tx-advance' },
      data: { episodeId: 'ep-2' },
    });
  });

  it('re-points a Rule-2 pre-admission attachment when an earlier matching episode is added', async () => {
    const episodes = [
      { id: 'ep-new-mid', admissionDate: new Date('2026-03-10'), dischargeDate: new Date('2026-03-30'), episodeSequence: 2 },
      { id: 'ep-later', admissionDate: new Date('2026-04-01'), dischargeDate: null, episodeSequence: 3 },
    ];
    const txs = [
      // Previously attached to ep-later as Rule-2 pre-admission, now falls strictly inside ep-new-mid
      { id: 'tx-mid', transactionDate: new Date('2026-03-20T10:00:00Z'), episodeId: 'ep-later' },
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
    expect(update).toHaveBeenCalledWith({
      where: { id: 'tx-mid' },
      data: { episodeId: 'ep-new-mid' },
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

describe('AdmissionEpisodesService active episode delete locking', () => {
  it('acquires global advisory lock before deleting an active patient episode and aborts with 409 when busy', async () => {
    const deleteMock = vi.fn();
    const withLockOrThrow = vi.fn().mockRejectedValue(
      new ArchiveOperationBusyException(30, {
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
      service.deleteEpisodeById(
        'ep-active-1',
        {
          id: '00000000-0000-4000-8000-000000000001',
          email: 'admin@bsf.local',
          fullName: 'Admin',
          roles: ['SUPER_ADMIN'],
          permissions: ['admission:write'],
          isActive: true,
          lastLoginAt: null,
        },
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(ArchiveOperationBusyException);

    expect(withLockOrThrow).toHaveBeenCalledTimes(1);
    expect(deleteMock).not.toHaveBeenCalled();
  });
});
