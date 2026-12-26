import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementPeriodType,
} from '../../src/generated/prisma/client.js';
import { AdmissionEpisodesService } from '../../src/modules/admissions/admission-episodes.service.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { FinanceStatementsService } from '../../src/modules/finance/finance-statements.service.js';
import { createSinglePatientStatementJobInDb } from '../../src/modules/finance/statement-queue.util.js';

const CLIENT = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Admin',
  lastLoginAt: null,
  roles: ['SUPER_ADMIN'],
  permissions: ['admission:read', 'admission:write', 'finance:statements:read'],
};

function makeLock() {
  return {
    withLockOrThrow: vi.fn((_op: string, fn: (lock: unknown) => unknown) =>
      fn({
        abortSignal: undefined,
        assertOwned: vi.fn(),
        setStage: vi.fn().mockResolvedValue(undefined),
      }),
    ),
  };
}

describe('Single Latest Active Episode, Overall Scope & 23505 Retry', () => {
  it('Q1: rejects creating an active historical episode or placing an episode after an open active episode', async () => {
    const prisma = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-1',
          patientId: 'BSF-PAT-2026-0900',
          patientName: 'Active Guard Pt',
          admissions: [{ patientName: 'Active Guard Pt', currentEpisodeId: 'ep-2' }],
        }),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Active Guard Pt',
          currentEpisodeId: 'ep-2',
        }),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-2',
            episodeSequence: 1,
            admissionDate: new Date('2026-06-01T00:00:00Z'),
            dischargeDate: null,
            admissionStatus: 'Active',
          },
        ]),
      },
    };
    const svc = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      makeLock() as never,
      {} as never,
      {} as never,
    );

    // Cannot create another active episode while ep-2 is Active
    await expect(
      svc.createPatientEpisode(
        'BSF-PAT-2026-0900',
        {
          admissionDate: '2026-01-01',
          dischargeDate: '2026-01-20',
          admissionStatus: 'Active',
        },
        ACTOR,
        CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);

    // Cannot create a Discharged episode after open ep-2
    await expect(
      svc.createPatientEpisode(
        'BSF-PAT-2026-0900',
        {
          admissionDate: '2026-07-01',
          dischargeDate: '2026-07-10',
          admissionStatus: 'Discharged',
        },
        ACTOR,
        CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);

    // Cannot create an earlier episode without dischargeDate
    await expect(
      svc.createPatientEpisode(
        'BSF-PAT-2026-0900',
        {
          admissionDate: '2026-01-01',
          dischargeDate: null,
          admissionStatus: 'Discharged',
        },
        ACTOR,
        CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('Q1: rejects marking a non-latest episode Active via updateEpisodeById', async () => {
    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-1',
          patientAccountId: 'acct-2',
          patientId: 'BSF-PAT-2026-0901',
          patientName: 'Two Ep Pt',
          admissionDate: new Date('2026-01-01T00:00:00Z'),
          dischargeDate: new Date('2026-01-20T00:00:00Z'),
          admissionStatus: 'Discharged',
          episodeSequence: 1,
        }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-01-01T00:00:00Z'),
            dischargeDate: new Date('2026-01-20T00:00:00Z'),
            admissionStatus: 'Discharged',
          },
          {
            id: 'ep-2',
            episodeSequence: 2,
            admissionDate: new Date('2026-06-01T00:00:00Z'),
            dischargeDate: null,
            admissionStatus: 'Active',
          },
        ]),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({ patientName: 'Two Ep Pt' }),
      },
    };
    const svc = new AdmissionEpisodesService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      makeLock() as never,
      {} as never,
      {} as never,
    );

    await expect(
      svc.updateEpisodeById('ep-1', { admissionStatus: 'Active' }, ACTOR, CLIENT),
    ).rejects.toThrow(BadRequestException);
  });

  it('Q2: createSinglePatientStatementJobInDb scopes preset=overall strictly to current/latest episode + Previous Advance summary', async () => {
    let savedSnapshot: Record<string, unknown> | null = null;
    const createStatement = vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
      id: 'stmt-overall',
      statementNumber: data.statementNumber,
    }));
    const prisma = {
      patientAdmission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          patientName: 'Overall Pt',
          patientId: 'BSF-PAT-2026-0902',
          patientAccountId: 'acct-ov',
          currentEpisodeId: 'ep-2',
          admissionDate: new Date('2026-06-01T00:00:00Z'),
          admissionStatus: 'Active',
          assignedRoomBedNo: '101',
          dischargeDate: null,
          lastSettledCutoffAt: null,
          previousTreatmentPeriods: [],
          createdAt: new Date('2026-06-01T00:00:00Z'),
        }),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-01-01T00:00:00Z'),
            dischargeDate: new Date('2026-01-20T00:00:00Z'),
          },
          {
            id: 'ep-2',
            episodeSequence: 2,
            admissionDate: new Date('2026-06-01T00:00:00Z'),
            dischargeDate: null,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-ep1-adv',
            episodeId: 'ep-1',
            transactionType: 'ADVANCE',
            transactionAmountInr: '4000.00',
            status: 'COMPLETED',
            transactionDate: new Date('2026-01-05T05:00:00Z'),
            transactionReason: 'Old Advance',
            category: 'OTHER',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-01-05T05:00:00Z'),
          },
          {
            id: 'tx-ep2-bill',
            episodeId: 'ep-2',
            transactionType: 'BILL',
            transactionAmountInr: '2500.00',
            status: 'PENDING',
            transactionDate: new Date('2026-06-10T05:00:00Z'),
            transactionReason: 'New Stay Bill',
            category: 'TREATMENT_FEE',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-06-10T05:00:00Z'),
          },
        ]),
      },
      invoiceJob: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'job-ov' }),
      },
      invoiceBatch: {
        create: vi.fn().mockResolvedValue({ id: 'batch-ov', status: StatementBatchStatus.PENDING }),
      },
      patientStatement: { create: createStatement },
      patientStatementVersion: {
        create: vi.fn().mockImplementation(({ data }: { data: { snapshotPayloadJson: Record<string, unknown> } }) => {
          savedSnapshot = data.snapshotPayloadJson;
          return { id: 'ver-ov', artifactStatus: StatementArtifactStatus.PENDING };
        }),
      },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const res = await createSinglePatientStatementJobInDb(prisma as never, {
      patientName: 'Overall Pt',
      preset: 'overall',
    });

    expect(res.splitCount).toBe(1);
    expect(res.episodeId).toBe('ep-2');
    expect(createStatement).toHaveBeenCalledTimes(1);
    expect(createStatement).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          episodeId: 'ep-2',
          periodType: StatementPeriodType.OVERALL,
        }),
      }),
    );
    expect(savedSnapshot).not.toBeNull();
    const snap = savedSnapshot as unknown as {
      totals: { priorEpisodeAdvancePaise?: string };
      receivedEntries: Array<{ id?: string; reason?: string }>;
      expenseEntries: Array<{ id?: string; reason?: string }>;
    };
    expect(snap.totals.priorEpisodeAdvancePaise).toBe('400000');
    expect(snap.receivedEntries).toHaveLength(0);
    expect(snap.expenseEntries.map((r) => r.id)).toEqual(['tx-ep2-bill']);
  });

  it('Q2: buildAdHocPreview returns 1 preview for current/latest episode when preset=overall', async () => {
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Overall Prev Pt',
          patientId: 'BSF-PAT-2026-0903',
          patientAccountId: 'acct-ovp',
          currentEpisodeId: 'ep-2',
          admissionDate: new Date('2026-06-01T00:00:00Z'),
          admissionStatus: 'Active',
          assignedRoomBedNo: '101',
          dischargeDate: null,
          lastSettledCutoffAt: null,
          previousTreatmentPeriods: [],
          createdAt: new Date('2026-06-01T00:00:00Z'),
          patientPhotoKey: null,
          patientPhotoUrl: null,
        }),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-01-01T00:00:00Z'),
            dischargeDate: new Date('2026-01-20T00:00:00Z'),
          },
          {
            id: 'ep-2',
            episodeSequence: 2,
            admissionDate: new Date('2026-06-01T00:00:00Z'),
            dischargeDate: null,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-ep1-adv',
            episodeId: 'ep-1',
            transactionType: 'ADVANCE',
            transactionAmountInr: '1000.00',
            status: 'COMPLETED',
            transactionDate: new Date('2026-01-05T05:00:00Z'),
            transactionReason: 'Old Advance Entry',
            category: 'OTHER',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-01-05T05:00:00Z'),
          },
          {
            id: 'tx-ep2-bill',
            episodeId: 'ep-2',
            transactionType: 'BILL',
            transactionAmountInr: '500.00',
            status: 'PENDING',
            transactionDate: new Date('2026-06-10T05:00:00Z'),
            transactionReason: 'Current Episode Bill',
            category: 'TREATMENT_FEE',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-06-10T05:00:00Z'),
          },
        ]),
      },
      websiteSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const svc = new FinanceStatementsService(
      prisma as never,
      { fetchMediaObjectAsDataUri: vi.fn().mockResolvedValue(null) } as never,
      { record: vi.fn() } as never,
      {} as never,
    );

    const preview = await svc.buildAdHocPreview(
      { patientName: 'Overall Prev Pt', preset: 'overall' },
      ACTOR,
      CLIENT,
    );

    expect(preview.previews).toHaveLength(1);
    expect(preview.previews[0].episodeId).toBe('ep-2');
    expect(preview.html).toContain('Current Episode Bill');
    expect(preview.html).not.toContain('Old Advance Entry');
    expect(preview.html).toContain('Previous Advance');
  });

  it('Q3: createAdmission retries auto-ID generation when sync trigger throws PostgreSQL ERRCODE 23505', async () => {
    const createMock = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('already belongs to existing patient finance profile'), {
          code: '23505',
        }),
      )
      .mockResolvedValueOnce({
        patientName: 'Concurrent Pt',
        patientId: 'BSF-PAT-2026-0002',
        admissionDate: new Date('2026-06-01T00:00:00Z'),
        dischargeDate: null,
        admissionStatus: 'Admitted',
        followUpAppointmentDate: null,
        initialAssessmentDate: null,
        dateOfBirth: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    const prisma = {
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: createMock,
      },
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'ep-1', episodeSequence: 1 }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      patientArchiveIndex: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      admissionArchiveOperation: { findMany: vi.fn().mockResolvedValue([]) },
      retiredPatientId: {
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const svc = new AdmissionsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      makeLock() as never,
    );

    const res = await svc.createAdmission(
      {
        patientName: 'Concurrent Pt',
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      },
      ACTOR,
      CLIENT,
    );
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(res.patientId).toBe('BSF-PAT-2026-0002');
  });

  it('Q3: normalizeClinicalSnapshot strips patientId so clinicalSnapshotJson cannot store a stale/conflicting ID', async () => {
    const { normalizeClinicalSnapshot } = await import(
      '../../src/modules/admissions/admission-episodes.util.js'
    );
    const cleaned = normalizeClinicalSnapshot({
      patientId: 'BSF-PAT-9999-9999',
      allergies: 'Penicillin',
      patientAccountId: 'acct-1',
    });
    expect(cleaned).toEqual({ allergies: 'Penicillin' });
    expect(cleaned).not.toHaveProperty('patientId');
  });
});
