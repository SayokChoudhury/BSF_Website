import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  AdmissionArchiveStatus,
  ArchiveOperationStatus,
  ArchiveOperationType,
} from '../../src/generated/prisma/client.js';
import {
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  encryptArchiveSidecar,
  parseAdmissionArchiveEncryptionKey,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import type { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { AdmissionArchiveService } from '../../src/modules/admissions/admission-archive.service.js';
import { AdmissionEpisodesService } from '../../src/modules/admissions/admission-episodes.service.js';
import {
  buildPreviousTreatmentPeriodsFromEpisodes,
  computeInclusiveDays,
  extractEpisodeFieldsFromPatientRecord,
  extractPatientAdmissionPatchFromSnapshot,
  findOverlappingEpisode,
  formatEpisodeOverlapMessage,
  resequencePatientEpisodes,
  syncPreviousPeriodsToEpisodes,
} from '../../src/modules/admissions/admission-episodes.util.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';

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

function createInMemoryEpisodeStore(
  initial: Array<{
    id: string;
    patientAccountId: string;
    patientId: string;
    patientName: string;
    admissionDate: Date;
    dischargeDate: Date | null;
    admissionStatus: string;
    episodeSequence: number;
    isCurrentActive: boolean;
    isHistorical: boolean;
    source: string;
    totalTreatmentDays: number | null;
    reasonForDischarge: string | null;
    assignedCounsellor: string | null;
    assignedRoomBedNo: string | null;
    admissionType: string | null;
    mainAddiction: string | null;
    reasonForAdmission: string | null;
    counsellorFinalRemarks: string | null;
    doctorFinalRemarks: string | null;
    followUpAppointmentDate: Date | null;
    aftercarePlan: string | null;
    familyHandoverDetails: string | null;
    medicationRecords: string | null;
    clinicalSnapshotJson: Record<string, unknown> | null;
    createdAt: Date;
    updatedAt: Date;
  }>,
) {
  let seq = 1;
  const rows = initial.map((r) => ({ ...r }));

  return {
    rows,
    tx: {
      admissionEpisode: {
        findMany: vi.fn(async ({ where }: { where?: { patientAccountId?: string } }) =>
          rows
            .filter((r) => !where?.patientAccountId || r.patientAccountId === where.patientAccountId)
            .map((r) => ({ ...r })),
        ),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          rows.find((r) => r.id === where.id) ?? null,
        ),
        findFirst: vi.fn(async ({ where }: { where?: { patientAccountId?: string } }) => {
          const filtered = rows
            .filter((r) => !where?.patientAccountId || r.patientAccountId === where.patientAccountId)
            .sort((a, b) => b.episodeSequence - a.episodeSequence);
          return filtered[0] ?? null;
        }),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const id =
            typeof data.id === 'string' && data.id
              ? data.id
              : `ep-new-${seq++}`;
          const row = {
            id,
            patientAccountId: String(data.patientAccountId),
            patientId: String(data.patientId),
            patientName: String(data.patientName),
            admissionDate: data.admissionDate as Date,
            dischargeDate: (data.dischargeDate as Date | null) ?? null,
            admissionStatus: String(data.admissionStatus ?? 'Discharged'),
            episodeSequence: Number(data.episodeSequence ?? 1),
            isCurrentActive: Boolean(data.isCurrentActive ?? false),
            isHistorical: Boolean(data.isHistorical ?? true),
            source: String(data.source ?? 'MANUAL_ENTRY'),
            totalTreatmentDays: (data.totalTreatmentDays as number | null) ?? null,
            reasonForDischarge: (data.reasonForDischarge as string | null) ?? null,
            assignedCounsellor: (data.assignedCounsellor as string | null) ?? null,
            assignedRoomBedNo: (data.assignedRoomBedNo as string | null) ?? null,
            admissionType: (data.admissionType as string | null) ?? null,
            mainAddiction: (data.mainAddiction as string | null) ?? null,
            reasonForAdmission: (data.reasonForAdmission as string | null) ?? null,
            counsellorFinalRemarks: (data.counsellorFinalRemarks as string | null) ?? null,
            doctorFinalRemarks: (data.doctorFinalRemarks as string | null) ?? null,
            followUpAppointmentDate: (data.followUpAppointmentDate as Date | null) ?? null,
            aftercarePlan: (data.aftercarePlan as string | null) ?? null,
            familyHandoverDetails: (data.familyHandoverDetails as string | null) ?? null,
            medicationRecords: (data.medicationRecords as string | null) ?? null,
            clinicalSnapshotJson:
              (data.clinicalSnapshotJson as Record<string, unknown> | null) ?? null,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          };
          rows.push(row);
          return row;
        }),
        update: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) => {
            const idx = rows.findIndex((r) => r.id === where.id);
            if (idx < 0) throw new Error(`Missing row ${where.id}`);
            rows[idx] = { ...rows[idx], ...data };
            return rows[idx];
          },
        ),
      },
    },
  };
}

describe('Admission Episodes Utility & Service', () => {
  it('computes inclusive treatment days and extracts snapshot fields without PII/internal metadata', () => {
    expect(computeInclusiveDays('2025-01-01', '2025-01-10')).toBe(10);
    expect(computeInclusiveDays('2025-01-10', '2025-01-01')).toBeNull();

    const fields = extractEpisodeFieldsFromPatientRecord(
      {
        admissionDate: '2025-01-01',
        dischargeDate: '2025-02-01',
        reasonForDischarge: 'Completed programme',
        assignedCounsellor: 'Dr. Roy',
        allergies: 'Penicillin',
        patientPhotoKey: 'secret/key.webp',
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
      },
      { includeSnapshot: true },
    );

    expect(fields.totalTreatmentDays).toBe(32);
    expect(fields.reasonForDischarge).toBe('Completed programme');
    expect(fields.assignedCounsellor).toBe('Dr. Roy');
    expect(fields.clinicalSnapshotJson?.allergies).toBe('Penicillin');
    expect(fields.clinicalSnapshotJson?.patientPhotoKey).toBeUndefined();
    expect(fields.clinicalSnapshotJson?.createdAt).toBeUndefined();
  });

  it('expands previousTreatmentPeriods into historical episodes, deduplicates, and resequences chronologically preserving UUIDs', async () => {
    const store = createInMemoryEpisodeStore([
      {
        id: 'ep-current',
        patientAccountId: 'acct-1',
        patientId: 'BSF-PAT-2026-0001',
        patientName: 'Rohan Das',
        admissionDate: new Date('2026-01-10T00:00:00.000Z'),
        dischargeDate: null,
        admissionStatus: 'Admitted',
        episodeSequence: 1,
        isCurrentActive: true,
        isHistorical: false,
        source: 'LIVE_ADMISSION',
        totalTreatmentDays: null,
        reasonForDischarge: null,
        assignedCounsellor: 'Dr. Sen',
        assignedRoomBedNo: 'Room 201',
        admissionType: 'Voluntary',
        mainAddiction: 'Alcohol',
        reasonForAdmission: null,
        counsellorFinalRemarks: null,
        doctorFinalRemarks: null,
        followUpAppointmentDate: null,
        aftercarePlan: null,
        familyHandoverDetails: null,
        medicationRecords: null,
        clinicalSnapshotJson: null,
        createdAt: new Date('2026-01-10T00:00:00.000Z'),
        updatedAt: new Date('2026-01-10T00:00:00.000Z'),
      },
    ]);

    const res = await syncPreviousPeriodsToEpisodes(store.tx as never, {
      patientAccountId: 'acct-1',
      patientId: 'BSF-PAT-2026-0001',
      patientName: 'Rohan Das',
      previousTreatmentPeriods: [
        {
          admissionDate: '2025-05-01',
          dischargeDate: '2025-07-01',
          reasonForDischarge: 'Family request',
        },
        {
          admissionDate: '2024-02-01',
          dischargeDate: '2024-04-01',
          totalTreatmentDays: 61,
          reasonForDischarge: 'Completed 60-day stay',
        },
      ],
      excludeEpisodeId: 'ep-current',
      source: 'PREVIOUS_PERIOD_BACKFILL',
      resequence: true,
    });

    expect(res).toEqual({ created: 2, updated: 0, resequenced: true });
    const ordered = [...store.rows].sort(
      (a, b) => a.episodeSequence - b.episodeSequence,
    );
    expect(ordered.map((r) => r.admissionDate.toISOString().slice(0, 10))).toEqual([
      '2024-02-01',
      '2025-05-01',
      '2026-01-10',
    ]);
    expect(ordered[0].episodeSequence).toBe(1);
    expect(ordered[0].isHistorical).toBe(true);
    expect(ordered[1].episodeSequence).toBe(2);
    expect(ordered[1].isHistorical).toBe(true);
    expect(ordered[2].id).toBe('ep-current');
    expect(ordered[2].episodeSequence).toBe(3);

    // Calling again is idempotent
    const res2 = await syncPreviousPeriodsToEpisodes(store.tx as never, {
      patientAccountId: 'acct-1',
      patientId: 'BSF-PAT-2026-0001',
      patientName: 'Rohan Das',
      previousTreatmentPeriods: [
        {
          admissionDate: '2024-02-01',
          dischargeDate: '2024-04-01',
          totalTreatmentDays: 61,
          reasonForDischarge: 'Completed 60-day stay',
        },
      ],
      excludeEpisodeId: 'ep-current',
    });
    expect(res2.created).toBe(0);

    const rebuilt = buildPreviousTreatmentPeriodsFromEpisodes(
      store.rows,
      'ep-current',
    );
    expect(rebuilt).toEqual([
      {
        admissionDate: '2024-02-01',
        dischargeDate: '2024-04-01',
        totalTreatmentDays: 61,
        reasonForDischarge: 'Completed 60-day stay',
      },
      {
        admissionDate: '2025-05-01',
        dischargeDate: '2025-07-01',
        totalTreatmentDays: 62,
        reasonForDischarge: 'Family request',
      },
    ]);
  });

  it('supports editing historical episodes and syncing updated previousTreatmentPeriods back to active admissions', async () => {
    const store = createInMemoryEpisodeStore([
      {
        id: 'ep-old',
        patientAccountId: 'acct-1',
        patientId: 'BSF-PAT-2026-0001',
        patientName: 'Rohan Das',
        admissionDate: new Date('2024-02-01T00:00:00.000Z'),
        dischargeDate: new Date('2024-03-01T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        episodeSequence: 1,
        isCurrentActive: false,
        isHistorical: true,
        source: 'PREVIOUS_PERIOD_BACKFILL',
        totalTreatmentDays: 30,
        reasonForDischarge: 'Initial reason',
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
        createdAt: new Date('2024-02-01T00:00:00.000Z'),
        updatedAt: new Date('2024-03-01T00:00:00.000Z'),
      },
      {
        id: 'ep-curr',
        patientAccountId: 'acct-1',
        patientId: 'BSF-PAT-2026-0001',
        patientName: 'Rohan Das',
        admissionDate: new Date('2026-01-10T00:00:00.000Z'),
        dischargeDate: null,
        admissionStatus: 'Admitted',
        episodeSequence: 2,
        isCurrentActive: true,
        isHistorical: false,
        source: 'LIVE_ADMISSION',
        totalTreatmentDays: null,
        reasonForDischarge: null,
        assignedCounsellor: 'Dr. Sen',
        assignedRoomBedNo: 'Room 102',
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
        createdAt: new Date('2026-01-10T00:00:00.000Z'),
        updatedAt: new Date('2026-01-10T00:00:00.000Z'),
      },
    ]);

    const patientAdmissionUpdate = vi.fn().mockResolvedValue({});
    const prisma = {
      admissionEpisode: {
        ...store.tx.admissionEpisode,
        count: vi.fn(async () => store.rows.length),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue({
          patientName: 'Rohan Das',
          currentEpisodeId: 'ep-curr',
        }),
        update: patientAdmissionUpdate,
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          admissionEpisode: {
        ...store.tx.admissionEpisode,
        count: vi.fn(async () => store.rows.length),
      },
          patientAdmission: {
            findFirst: vi.fn().mockResolvedValue({
              patientName: 'Rohan Das',
              currentEpisodeId: 'ep-curr',
            }),
            update: patientAdmissionUpdate,
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new AdmissionEpisodesService(
      prisma,
      { loadConfig: vi.fn() } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    const updated = await service.updateEpisodeById(
      'ep-old',
      {
        reasonForDischarge: 'Completed rehabilitation successfully',
        assignedCounsellor: 'Dr. Banerjee',
        clinicalSnapshotJson: { allergies: 'None known' },
      },
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(updated.reasonForDischarge).toBe(
      'Completed rehabilitation successfully',
    );
    expect(updated.assignedCounsellor).toBe('Dr. Banerjee');
    expect(updated.clinicalSnapshotJson).toEqual({ allergies: 'None known' });
    expect(patientAdmissionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patientName: 'Rohan Das' },
        data: expect.objectContaining({
          previousTreatmentPeriods: [
            expect.objectContaining({
              admissionDate: '2024-02-01',
              dischargeDate: '2024-03-01',
              reasonForDischarge: 'Completed rehabilitation successfully',
            }),
          ],
        }),
      }),
    );

    await expect(
      service.updateEpisodeById(
        'ep-old',
        { admissionDate: '2024-05-01', dischargeDate: '2024-04-01' },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(service.getEpisodeById('missing-ep')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('syncAllEpisodes expands previousTreatmentPeriods from encrypted B2 archive sidecars for archived patients', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('a'.repeat(64));
    const sidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: 'v1',
        encryptionKeyId: 'BSFARC01',
        archivedAtIso: '2025-08-02T00:00:00.000Z',
        patient: {
          patientName: 'Archived Patient',
          patientId: 'BSF-PAT-2025-0055',
          admissionDate: '2025-05-01',
          dischargeDate: '2025-08-01',
          reasonForDischarge: 'Recovered',
          doctorFinalRemarks: 'Stable on discharge',
          previousTreatmentPeriods: [
            {
              admissionDate: '2023-01-10',
              dischargeDate: '2023-03-10',
              totalTreatmentDays: 60,
              reasonForDischarge: 'Prior stay completed',
            },
          ],
        },
        episode: {
          id: 'ep-arch-2',
          episodeSequence: 1,
          admissionDate: '2025-05-01',
          dischargeDate: '2025-08-01',
        },
      },
      encKey,
    );

    const store = createInMemoryEpisodeStore([
      {
        id: 'ep-arch-2',
        patientAccountId: 'acct-arch',
        patientId: 'BSF-PAT-2025-0055',
        patientName: 'Archived Patient',
        admissionDate: new Date('2025-05-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-08-01T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        episodeSequence: 1,
        isCurrentActive: false,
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
        createdAt: new Date('2025-05-01T00:00:00.000Z'),
        updatedAt: new Date('2025-08-01T00:00:00.000Z'),
      },
    ]);

    const prisma = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'acct-arch',
            patientId: 'BSF-PAT-2025-0055',
            patientName: 'Archived Patient',
            admissions: [],
            archives: [
              {
                id: 'arc-55',
                episodeId: 'ep-arch-2',
                archiveStatus: AdmissionArchiveStatus.ARCHIVED,
                archiveBucket: 'bsf-archive-preprod',
                sidecarKey: 'archives/preprod/meta.json.enc',
                sidecarChecksumSha256: sidecarEnc.encryptedSha256,
              },
            ],
          },
        ]),
      },
      admissionEpisode: {
        ...store.tx.admissionEpisode,
        count: vi.fn(async () => store.rows.length),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(store.tx),
      ),
    } as unknown as PrismaService;

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: encKey,
      }),
      downloadArchiveObject: vi.fn().mockResolvedValue(sidecarEnc.encryptedBuffer),
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionEpisodesService(
      prisma,
      storage,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    const summary = await service.syncAllEpisodes(ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });

    expect(summary.archivesScanned).toBe(1);
    expect(summary.episodesCreated).toBe(1);
    expect(summary.patientsResequenced).toBe(1);
    expect(store.rows).toHaveLength(2);
    const ordered = [...store.rows].sort(
      (a, b) => a.episodeSequence - b.episodeSequence,
    );
    expect(ordered[0].admissionDate.toISOString().slice(0, 10)).toBe('2023-01-10');
    expect(ordered[0].source).toBe('ARCHIVE_SYNC');
    expect(ordered[1].id).toBe('ep-arch-2');
    expect(ordered[1].doctorFinalRemarks).toBe('Stable on discharge');
    expect(ordered[1].clinicalSnapshotJson?.reasonForDischarge).toBe('Recovered');
  });

  it('readmission restore preserves full previous admission snapshot onto the prior episode row', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('b'.repeat(64));
    const patientPayload = {
      patientName: 'Readmit Patient',
      patientId: 'BSF-PAT-2025-0077',
      admissionDate: '2025-01-01',
      dischargeDate: '2025-03-01',
      admissionStatus: 'Discharged',
      allergies: 'Sulfa',
      reasonForDischarge: 'Completed treatment',
      doctorFinalRemarks: 'Good recovery',
      currentEpisodeId: 'ep-r1',
      totalTreatmentDays: 60,
      previousTreatmentPeriods: [
        {
          admissionDate: '2024-01-01',
          dischargeDate: '2024-02-15',
          totalTreatmentDays: 46,
          reasonForDischarge: 'Earlier stay',
        },
      ],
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
          id: 'ep-r1',
          episodeSequence: 1,
          admissionDate: '2025-01-01',
          dischargeDate: '2025-03-01',
        },
      },
      encKey,
    );

    const store = createInMemoryEpisodeStore([
      {
        id: 'ep-r1',
        patientAccountId: 'acct-r',
        patientId: 'BSF-PAT-2025-0077',
        patientName: 'Readmit Patient',
        admissionDate: new Date('2025-01-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        episodeSequence: 1,
        isCurrentActive: false,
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
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
        updatedAt: new Date('2025-03-01T00:00:00.000Z'),
      },
    ]);

    let activeAdmission: Record<string, unknown> | null = null;
    const prisma = {
      patientArchiveIndex: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'arc-r1',
          episodeId: 'ep-r1',
          episode: { episodeSequence: 1 },
          patientAccountId: 'acct-r',
          patientId: 'BSF-PAT-2025-0077',
          patientName: 'Readmit Patient',
          admissionDate: new Date('2025-01-01T00:00:00.000Z'),
          dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
          archiveBucket: 'bsf-archive-preprod',
          archiveKey: 'archives/preprod/a.sql.zst.enc',
          sidecarKey: 'archives/preprod/meta.json.enc',
          archiveStatus: AdmissionArchiveStatus.ARCHIVED,
          archiveChecksumSha256: sqlEnc.encryptedSha256,
          sidecarChecksumSha256: sidecarEnc.encryptedSha256,
          archiveFormatVersion: 'v1',
          encryptionKeyId: 'BSFARC01',
          errorMessage: null,
          updatedAt: new Date('2025-03-02T00:00:00.000Z'),
        }),
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      patientAdmission: {
        findUnique: vi.fn(async () => activeAdmission),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          activeAdmission = data;
          return data;
        }),
      },
      patientFinanceProfile: {
        upsert: vi.fn().mockResolvedValue({ id: 'acct-r' }),
      },
      admissionEpisode: {
        ...store.tx.admissionEpisode,
        count: vi.fn(async () => store.rows.length),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      admissionArchiveOperation: {
        create: vi.fn().mockResolvedValue({
          id: 'op-r1',
          operationType: ArchiveOperationType.READMISSION_RESTORE,
          status: ArchiveOperationStatus.COMPLETED,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    } as unknown as PrismaService;

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: encKey,
      }),
      listArchiveKeysByPrefix: vi.fn().mockResolvedValue([]),
      downloadArchiveObjectIfExists: vi.fn().mockResolvedValue(null),
      downloadArchiveObject: vi.fn(async (_cfg, key: string) =>
        key.includes('meta')
          ? sidecarEnc.encryptedBuffer
          : sqlEnc.encryptedBuffer,
      ),
      deleteArchivePair: vi.fn().mockResolvedValue({
        deletedKeys: [],
        deletedVersionsCount: 0,
        failedKeys: [],
      }),
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionArchiveService(
      prisma,
      storage,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
    );

    await service.restoreArchiveById(
      'arc-r1',
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      {
        mode: 'readmission',
        readmissionDate: '2025-06-01',
        allergiesConfirmed: true,
      },
    );

    expect(store.rows).toHaveLength(2);
    const ordered = [...store.rows].sort(
      (a, b) => a.episodeSequence - b.episodeSequence,
    );
    expect(ordered[0].admissionDate.toISOString().slice(0, 10)).toBe('2024-01-01');
    expect(ordered[0].reasonForDischarge).toBe('Earlier stay');
    expect(ordered[1].id).toBe('ep-r1');
    expect(ordered[1].source).toBe('READMISSION_SNAPSHOT');
    expect(ordered[1].isHistorical).toBe(true);
    expect(ordered[1].doctorFinalRemarks).toBe('Good recovery');
    expect(ordered[1].clinicalSnapshotJson?.allergies).toBe('Sulfa');

    await resequencePatientEpisodes(store.tx as never, 'acct-r');
    expect(store.rows.map((r) => r.episodeSequence).sort()).toEqual([1, 2]);
  });

  it('detects overlapping episode date ranges strictly and allows non-overlapping stays', () => {
    const existing = [
      { id: 'ep-1', episodeSequence: 1, admissionDate: '2025-01-01', dischargeDate: '2025-02-10' },
      { id: 'ep-2', episodeSequence: 2, admissionDate: '2025-03-01', dischargeDate: null },
    ];

    // Overlaps interior of ep-1
    expect(
      findOverlappingEpisode({ admissionDate: '2025-01-15', dischargeDate: '2025-02-01' }, existing)?.id,
    ).toBe('ep-1');
    // Same-day boundary touch with ep-1 discharge date is rejected
    expect(
      findOverlappingEpisode({ admissionDate: '2025-02-10', dischargeDate: '2025-02-20' }, existing)?.id,
    ).toBe('ep-1');
    // Strictly between ep-1 and ep-2 is allowed
    expect(
      findOverlappingEpisode({ admissionDate: '2025-02-11', dischargeDate: '2025-02-28' }, existing),
    ).toBeNull();
    // Same-day touch with ep-2 start date is rejected
    expect(
      findOverlappingEpisode({ admissionDate: '2025-02-11', dischargeDate: '2025-03-01' }, existing)?.id,
    ).toBe('ep-2');
    // Open-ended candidate before ep-1 overlaps ep-1
    expect(
      findOverlappingEpisode({ admissionDate: '2024-12-01', dischargeDate: null }, existing)?.id,
    ).toBe('ep-1');
    // Excluding self when editing ep-1 allows updating its own dates without self-conflict
    expect(
      findOverlappingEpisode({ admissionDate: '2025-01-05', dischargeDate: '2025-02-15' }, existing, 'ep-1'),
    ).toBeNull();

    const msg = formatEpisodeOverlapMessage(
      'Ramesh Sen',
      { admissionDate: '2025-02-10', dischargeDate: '2025-02-20' },
      existing[0],
    );
    expect(msg).toContain('Episode #1');
    expect(msg).toContain('must start after the previous episode has ended');
  });

  it('excludes archived-only patients from default listEpisodes view, keeps them searchable, and preserves global KPI counts', async () => {
    const findManyMock = vi.fn().mockResolvedValue([]);
    const countMock = vi
      .fn()
      .mockResolvedValueOnce(1) // filtered total
      .mockResolvedValueOnce(5) // totalEpisodes
      .mockResolvedValueOnce(3) // historicalEpisodes
      .mockResolvedValueOnce(2) // activeEpisodes
      .mockResolvedValueOnce(1); // archivedPatientEpisodes

    const prisma = {
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([
          { patientAccountId: 'acct-active' },
          { patientAccountId: 'acct-readmitted' },
        ]),
      },
      patientArchiveIndex: {
        findMany: vi.fn().mockResolvedValue([
          { patientAccountId: 'acct-archived' },
          { patientAccountId: 'acct-readmitted' },
        ]),
      },
      admissionEpisode: {
        groupBy: vi.fn().mockResolvedValue([
          { patientAccountId: 'acct-active', _count: { id: 1 } },
          { patientAccountId: 'acct-readmitted', _count: { id: 3 } },
          { patientAccountId: 'acct-archived', _count: { id: 1 } },
        ]),
        findMany: findManyMock,
        count: countMock,
      },
    } as unknown as PrismaService;

    const service = new AdmissionEpisodesService(
      prisma,
      {} as AdmissionArchiveStorageService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const defaultRes = await service.listEpisodes({
      page: 1,
      limit: 20,
      cohort: 'all',
    });

    const defaultWhere = findManyMock.mock.calls[0][0].where;
    expect(defaultWhere.patientAccountId.in).toEqual(
      expect.arrayContaining(['acct-active', 'acct-readmitted']),
    );
    expect(defaultWhere.patientAccountId.in).not.toContain('acct-archived');
    expect(defaultRes.summary).toEqual({
      totalEpisodes: 5,
      historicalEpisodes: 3,
      activeEpisodes: 2,
      archivedPatientEpisodes: 1,
      multiEpisodePatients: 1,
    });

    // When a search query is provided, archived patients are searchable!
    findManyMock.mockClear();
    await service.listEpisodes({
      page: 1,
      limit: 20,
      cohort: 'all',
      search: 'ArchivedGuy',
    });
    const searchWhere = findManyMock.mock.calls[0][0].where;
    expect(searchWhere.patientAccountId).toBeUndefined();
    expect(searchWhere.OR).toEqual(
      expect.arrayContaining([
        { reasonForAdmission: { contains: 'ArchivedGuy', mode: 'insensitive' } },
      ]),
    );
  });

  it('replaces the B2 archive object with all episodes and deletes the older object when adding a previous episode to an archived patient', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('0'.repeat(64));
    const store = createInMemoryEpisodeStore([
      {
        id: 'ep-latest',
        patientAccountId: 'acct-arch',
        patientId: 'BSF-PAT-2025-009',
        patientName: 'Suman Paul',
        admissionDate: new Date('2025-05-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-06-15T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        episodeSequence: 1,
        isCurrentActive: false,
        isHistorical: false,
        source: 'LIVE_ADMISSION',
        totalTreatmentDays: 46,
        reasonForDischarge: 'Recovered',
        assignedCounsellor: 'Dr. Sen',
        assignedRoomBedNo: 'B-2',
        admissionType: null,
        mainAddiction: null,
        reasonForAdmission: null,
        counsellorFinalRemarks: null,
        doctorFinalRemarks: null,
        followUpAppointmentDate: null,
        aftercarePlan: null,
        familyHandoverDetails: null,
        medicationRecords: null,
        clinicalSnapshotJson: { allergies: 'None' },
        createdAt: new Date('2025-05-01T00:00:00.000Z'),
        updatedAt: new Date('2025-06-15T00:00:00.000Z'),
      },
    ]);

    const archiveIndex = {
      id: 'arc-arch-1',
      patientAccountId: 'acct-arch',
      episodeId: 'ep-latest',
      archiveBucket: 'bsf-archive-preprod',
      archiveKey: 'archives/preprod/2025/06/Suman_Paul_BSF-PAT-2025-009/admission_ep1.sql.zst.enc',
      sidecarKey: 'archives/preprod/2025/06/Suman_Paul_BSF-PAT-2025-009/metadata_ep1.json.enc',
      sidecarChecksumSha256: null,
      archiveStatus: AdmissionArchiveStatus.ARCHIVED,
      dischargeDate: new Date('2025-06-15T00:00:00.000Z'),
    };
    const updateArchiveIndexMock = vi.fn().mockImplementation(async ({ data }) => ({
      ...archiveIndex,
      ...data,
    }));
    const uploadArchivePairMock = vi.fn().mockResolvedValue({});
    const deleteArchivePairMock = vi
      .fn()
      .mockResolvedValueOnce({
        deletedKeys: [],
        deletedVersionsCount: 0,
        failedKeys: [{ key: archiveIndex.archiveKey, error: 'transient 503' }],
      })
      .mockResolvedValueOnce({
        deletedKeys: [archiveIndex.archiveKey],
        deletedVersionsCount: 1,
        failedKeys: [],
      });

    const auditRecordMock = vi.fn().mockResolvedValue(undefined);

    const prisma = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-arch',
          patientId: 'BSF-PAT-2025-009',
          patientName: 'Suman Paul',
          admissions: [], // Archived patient has no active admission
        }),
      },
      patientAdmission: { findFirst: vi.fn().mockResolvedValue(null) },
      patientArchiveIndex: {
        findFirst: vi.fn().mockResolvedValue(archiveIndex),
        update: updateArchiveIndexMock,
      },
      admissionEpisode: {
        ...store.tx.admissionEpisode,
        count: vi.fn(async () => store.rows.length),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          ...store.tx,
          patientArchiveIndex: { update: updateArchiveIndexMock },
          admissionEpisode: {
            ...store.tx.admissionEpisode,
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
        }),
      ),
    } as unknown as PrismaService;

    const oldSidecar = encryptArchiveSidecar(
      {
        archiveFormatVersion: 'v1',
        encryptionKeyId: 'BSFARC01',
        archivedAtIso: '2025-06-15T10:00:00.000Z',
        patient: {
          patientName: 'Suman Paul',
          patientId: 'BSF-PAT-2025-009',
          admissionDate: '2025-05-01',
          dischargeDate: '2025-06-15',
          guardianPhoneNumber: '+919999988888',
        },
        episode: {
          id: 'ep-latest',
          episodeSequence: 1,
          admissionDate: '2025-05-01',
          dischargeDate: '2025-06-15',
        },
      },
      encKey,
    );

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: encKey,
      }),
      downloadArchiveObject: vi.fn().mockResolvedValue(oldSidecar.encryptedBuffer),
      uploadArchivePair: uploadArchivePairMock,
      deleteArchivePair: deleteArchivePairMock,
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionEpisodesService(
      prisma,
      storage,
      { record: auditRecordMock } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    // Reject overlapping episode first
    await expect(
      service.createPatientEpisode(
        'BSF-PAT-2025-009',
        {
          admissionDate: '2025-04-01',
          dischargeDate: '2025-05-01',
          admissionStatus: 'Discharged',
        },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(BadRequestException);

    // Add valid earlier episode -> triggers B2 replacement + retry deletion of old key
    await service.createPatientEpisode(
      'BSF-PAT-2025-009',
      {
        admissionDate: '2024-01-10',
        dischargeDate: '2024-02-20',
        admissionStatus: 'Discharged',
        reasonForDischarge: 'First stay completed',
      },
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(uploadArchivePairMock).toHaveBeenCalledTimes(1);
    const uploadedArgs = uploadArchivePairMock.mock.calls[0][1];
    expect(uploadedArgs.archiveKey).not.toBe(archiveIndex.archiveKey);
    expect(uploadedArgs.archiveKey).toContain('_r');
    expect(updateArchiveIndexMock).toHaveBeenCalledTimes(1);
    expect(deleteArchivePairMock).toHaveBeenCalledTimes(2); // Retried after transient failure!
    expect(auditRecordMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ADMISSION_ARCHIVE_REPLACED',
        metadata: expect.objectContaining({
          episodeCount: 2,
          oldKeysDeleted: true,
        }),
      }),
    );
  });

  it('syncProfileBatch skips RESTORED archives whose B2 sidecars have already been deleted', async () => {
    const downloadMock = vi.fn();
    const prisma = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'acct-restored',
            patientId: 'BSF-PAT-2025-011',
            patientName: 'Restored Patient',
            admissions: [],
            archives: [
              {
                id: 'arc-restored',
                archiveStatus: AdmissionArchiveStatus.RESTORED,
                archiveBucket: 'bsf-archive-preprod',
                sidecarKey: 'archives/preprod/2025/05/deleted/metadata_ep1.json.enc',
                sidecarChecksumSha256: 'abc',
                episodeId: 'ep-restored',
              },
            ],
          },
        ]),
      },
    } as unknown as PrismaService;

    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: parseAdmissionArchiveEncryptionKey('1'.repeat(64)),
      }),
      downloadArchiveObject: downloadMock,
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionEpisodesService(
      prisma,
      storage,
      { record: vi.fn() } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    const summary = await service.syncAllEpisodes(ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });

    expect(downloadMock).not.toHaveBeenCalled();
    expect(summary.archivesScanned).toBe(0);
    expect(summary.archivesFailed).toBe(0);
  });

  it('extractPatientAdmissionPatchFromSnapshot coerces types, omits missing keys, and ignores protected metadata', () => {
    const patch = extractPatientAdmissionPatchFromSnapshot({
      fatherName: '  Rajesh Das  ',
      age: '34',
      ageAtFirstUse: '',
      dateOfBirth: '1992-05-14',
      initialAssessmentDate: null,
      allergies: null,
      patientName: 'Should Not Sync',
      patientId: 'BSF-PAT-NOPE',
      previousTreatmentPeriods: [],
      guardianEmailVerified: true,
    });

    expect(patch).toEqual({
      fatherName: 'Rajesh Das',
      age: 34,
      ageAtFirstUse: null,
      dateOfBirth: new Date('1992-05-14T00:00:00.000Z'),
      initialAssessmentDate: null,
      allergies: null,
    });
    expect(patch).not.toHaveProperty('patientName');
    expect(patch).not.toHaveProperty('patientId');
    expect(patch).not.toHaveProperty('previousTreatmentPeriods');
    expect(patch).not.toHaveProperty('guardianEmailVerified');
    expect(patch).not.toHaveProperty('treatmentPlan');
  });

  it('syncs snapshot fields and resets guardian verification when editing the current episode', async () => {
    const store = createInMemoryEpisodeStore([
      {
        id: 'ep-curr',
        patientAccountId: 'acct-1',
        patientId: 'BSF-PAT-2026-0001',
        patientName: 'Rohan Das',
        admissionDate: new Date('2026-01-10T00:00:00.000Z'),
        dischargeDate: null,
        admissionStatus: 'Admitted',
        episodeSequence: 1,
        isCurrentActive: true,
        isHistorical: false,
        source: 'LIVE_ADMISSION',
        totalTreatmentDays: null,
        reasonForDischarge: null,
        assignedCounsellor: 'Dr. Sen',
        assignedRoomBedNo: 'Room 102',
        admissionType: 'Voluntary',
        mainAddiction: 'Alcohol',
        reasonForAdmission: null,
        counsellorFinalRemarks: null,
        doctorFinalRemarks: null,
        followUpAppointmentDate: null,
        aftercarePlan: null,
        familyHandoverDetails: null,
        medicationRecords: null,
        clinicalSnapshotJson: {
          fatherName: 'Old Father',
          guardianEmail: 'old@example.com',
        },
        createdAt: new Date('2026-01-10T00:00:00.000Z'),
        updatedAt: new Date('2026-01-10T00:00:00.000Z'),
      },
    ]);

    const patientAdmissionUpdate = vi.fn().mockResolvedValue({});
    const emailDeliveryJobUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const activeAdmissionRow = {
      patientName: 'Rohan Das',
      currentEpisodeId: 'ep-curr',
      guardianEmail: 'old@example.com',
    };
    const prisma = {
      admissionEpisode: {
        ...store.tx.admissionEpisode,
        count: vi.fn(async () => store.rows.length),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue(activeAdmissionRow),
        update: patientAdmissionUpdate,
      },
      emailDeliveryJob: {
        updateMany: emailDeliveryJobUpdateMany,
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          admissionEpisode: {
            ...store.tx.admissionEpisode,
            count: vi.fn(async () => store.rows.length),
          },
          patientAdmission: {
            findFirst: vi.fn().mockResolvedValue(activeAdmissionRow),
            update: patientAdmissionUpdate,
          },
          emailDeliveryJob: {
            updateMany: emailDeliveryJobUpdateMany,
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new AdmissionEpisodesService(
      prisma,
      { loadConfig: vi.fn() } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    await service.updateEpisodeById(
      'ep-curr',
      {
        assignedCounsellor: 'Dr. Roy',
        clinicalSnapshotJson: {
          fatherName: 'Updated Father',
          allergies: 'Penicillin',
          age: '41',
          dateOfBirth: '1985-03-20',
          guardianEmail: 'new@example.com',
          treatmentPlan: 'Updated plan',
        },
      },
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(patientAdmissionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patientName: 'Rohan Das' },
        data: expect.objectContaining({
          assignedCounsellor: 'Dr. Roy',
          fatherName: 'Updated Father',
          allergies: 'Penicillin',
          age: 41,
          dateOfBirth: new Date('1985-03-20T00:00:00.000Z'),
          guardianEmail: 'new@example.com',
          treatmentPlan: 'Updated plan',
          guardianEmailVerified: false,
          guardianEmailVerifiedAt: null,
          guardianEmailVerificationNote: null,
          guardianEmailVerifiedById: null,
          updatedById: ACTOR.id,
        }),
      }),
    );
    expect(emailDeliveryJobUpdateMany).toHaveBeenCalledOnce();
  });

  it('deletes a historical episode, resequences remaining episodes, syncs previousTreatmentPeriods, and guards protected episodes', async () => {
    const deleteMock = vi.fn().mockResolvedValue({});
    const patientAdmissionUpdate = vi.fn().mockResolvedValue({});
    const auditRecord = vi.fn().mockResolvedValue(undefined);
    const remainingRows = [
      {
        id: 'ep-curr',
        patientAccountId: 'acct-del',
        admissionDate: new Date('2025-06-01T00:00:00.000Z'),
        dischargeDate: null,
        admissionStatus: 'Admitted',
        episodeSequence: 2,
        isHistorical: false,
        totalTreatmentDays: null,
        reasonForDischarge: null,
        clinicalSnapshotJson: { fatherName: 'Current Father' },
        createdAt: new Date('2025-06-01T00:00:00.000Z'),
      },
    ];
    const updateSeq = vi.fn(async ({ where, data }) => {
      const target = remainingRows.find((r) => r.id === where.id);
      if (target && data.episodeSequence !== undefined) {
        target.episodeSequence = data.episodeSequence;
      }
      return target;
    });

    const prisma = {
      admissionEpisode: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          if (where.id === 'ep-hist') {
            return {
              id: 'ep-hist',
              patientAccountId: 'acct-del',
              patientId: 'BSF-PAT-2025-0100',
              patientName: 'Test Del Patient',
              admissionDate: new Date('2024-01-01T00:00:00.000Z'),
              dischargeDate: new Date('2024-02-01T00:00:00.000Z'),
              episodeSequence: 1,
              isHistorical: true,
              isCurrentActive: false,
              archiveRecord: null,
            };
          }
          if (where.id === 'ep-curr') {
            return {
              id: 'ep-curr',
              patientAccountId: 'acct-del',
              patientId: 'BSF-PAT-2025-0100',
              patientName: 'Test Del Patient',
              admissionDate: new Date('2025-06-01T00:00:00.000Z'),
              dischargeDate: null,
              episodeSequence: 1,
              isHistorical: false,
              isCurrentActive: true,
              archiveRecord: null,
            };
          }
          if (where.id === 'ep-arch') {
            return {
              id: 'ep-arch',
              patientAccountId: 'acct-del',
              patientId: 'BSF-PAT-2025-0100',
              patientName: 'Test Del Patient',
              admissionDate: new Date('2023-01-01T00:00:00.000Z'),
              dischargeDate: new Date('2023-02-01T00:00:00.000Z'),
              episodeSequence: 1,
              isHistorical: true,
              isCurrentActive: false,
              archiveRecord: { id: 'arc-1', archiveStatus: AdmissionArchiveStatus.ARCHIVED },
            };
          }
          if (where.id === 'ep-only') {
            return {
              id: 'ep-only',
              patientAccountId: 'acct-del',
              patientId: 'BSF-PAT-2025-0100',
              patientName: 'Test Del Patient',
              admissionDate: new Date('2024-01-01T00:00:00.000Z'),
              dischargeDate: new Date('2024-02-01T00:00:00.000Z'),
              episodeSequence: 1,
              isHistorical: true,
              isCurrentActive: false,
              archiveRecord: null,
            };
          }
          return null;
        }),
        count: vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockResolvedValueOnce(0),
        delete: deleteMock,
        findMany: vi.fn().mockResolvedValue(remainingRows),
        update: updateSeq,
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      patientAdmission: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ patientName: 'Test Del Patient', currentEpisodeId: 'ep-curr' })
          .mockResolvedValueOnce({ patientName: 'Test Del Patient', currentEpisodeId: 'ep-curr' })
          .mockResolvedValueOnce({ patientName: 'Test Del Patient', currentEpisodeId: 'ep-curr' })
          .mockResolvedValueOnce(null),
        update: patientAdmissionUpdate,
      },
      patientArchiveIndex: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
    } as unknown as PrismaService;

    const service = new AdmissionEpisodesService(
      prisma,
      {} as AdmissionArchiveStorageService,
      { record: auditRecord } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
      {} as never,
      {} as never,
    );

    const res = await service.deleteEpisodeById('ep-hist', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(res).toEqual({
      deleted: true,
      completed: true,
      cleanupPending: false,
      id: 'ep-hist',
      patientId: 'BSF-PAT-2025-0100',
      patientName: 'Test Del Patient',
      deletedEpisodeSequence: 1,
      remainingEpisodesCount: 1,
      deletedTransactionsCount: 0,
      deletedStatementsCount: 0,
      deletedPdfObjectsCount: 0,
      prunedFinanceArchivesCount: 0,
      promotedEpisodeId: null,
    });
    expect(deleteMock).toHaveBeenCalledWith({ where: { id: 'ep-hist' } });
    expect(remainingRows[0].episodeSequence).toBe(1);
    expect(patientAdmissionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patientName: 'Test Del Patient' },
        data: expect.objectContaining({ previousTreatmentPeriods: [] }),
      }),
    );
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ADMISSION_EPISODE_DELETED',
        resourceType: 'ADMISSION_EPISODE',
        resourceId: 'ep-hist',
      }),
    );

    const currDelRes = await service.deleteEpisodeById('ep-curr', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(currDelRes).toMatchObject({
      deleted: true,
      id: 'ep-curr',
      deletedTransactionsCount: 0,
      promotedEpisodeId: remainingRows[0].id,
    });

    await expect(
      service.deleteEpisodeById('ep-arch', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(/active Backblaze B2 archive/i);

    await expect(
      service.deleteEpisodeById('ep-only', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(/only remaining episode/i);
  });

  it('acquires SNAPSHOT_REBUILD lock before mutating DB for archived patients and aborts without DB/B2 writes when lock is busy or upload fails', async () => {
    const { ArchiveOperationBusyException } = await import(
      '../../src/modules/admissions/admission-archive-lock.service.js'
    );
    const encKey = parseAdmissionArchiveEncryptionKey('0'.repeat(64));
    const txDeleteMock = vi.fn().mockResolvedValue({});
    const txCreateMock = vi.fn().mockResolvedValue({ id: 'ep-new' });
    const uploadMock = vi.fn().mockRejectedValue(new Error('B2 503 outage'));

    const archiveRow = {
      id: 'arc-busy-1',
      patientAccountId: 'acct-busy',
      episodeId: 'ep-2',
      patientId: 'BSF-PAT-2025-8888',
      patientName: 'Locked Archived Patient',
      archiveBucket: 'bsf-archive-preprod',
      archiveKey: 'archives/preprod/2025/05/Locked/admission_ep2.sql.zst.enc',
      sidecarKey: 'archives/preprod/2025/05/Locked/metadata_ep2.json.enc',
      sidecarChecksumSha256: null,
      archiveStatus: AdmissionArchiveStatus.ARCHIVED,
      dischargeDate: new Date('2025-05-01T00:00:00.000Z'),
    };
    const ep1 = {
      id: 'ep-1',
      patientAccountId: 'acct-busy',
      patientId: 'BSF-PAT-2025-8888',
      patientName: 'Locked Archived Patient',
      admissionDate: new Date('2024-01-01T00:00:00.000Z'),
      dischargeDate: new Date('2024-02-01T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      episodeSequence: 1,
      isCurrentActive: false,
      isHistorical: true,
      source: 'MANUAL_ENTRY',
      totalTreatmentDays: 32,
      reasonForDischarge: 'Stay 1',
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
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-02-01T00:00:00.000Z'),
    };
    const ep2 = {
      ...ep1,
      id: 'ep-2',
      admissionDate: new Date('2025-04-01T00:00:00.000Z'),
      dischargeDate: new Date('2025-05-01T00:00:00.000Z'),
      episodeSequence: 2,
      isHistorical: false,
      archiveRecord: { id: 'arc-busy-1', archiveStatus: AdmissionArchiveStatus.ARCHIVED },
      createdAt: new Date('2025-04-01T00:00:00.000Z'),
      updatedAt: new Date('2025-05-01T00:00:00.000Z'),
    };

    const busyLock = {
      withLockOrThrow: vi.fn().mockRejectedValue(
        new ArchiveOperationBusyException({
          type: 'RESTORE',
          startedAt: '2026-12-25T10:00:00.000Z',
          elapsedSeconds: 5,
          stage: 'RESTORING_DATABASE',
          operationRef: 'abc123',
        }),
      ),
    };

    const prisma = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-busy',
          patientId: 'BSF-PAT-2025-8888',
          patientName: 'Locked Archived Patient',
          admissions: [],
        }),
      },
      patientAdmission: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue(ep2),
        findMany: vi.fn().mockResolvedValue([ep1, ep2]),
        count: vi.fn().mockResolvedValue(1),
        create: txCreateMock,
        delete: txDeleteMock,
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      patientArchiveIndex: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(null) // assertNoInFlightArchive
          .mockResolvedValueOnce(archiveRow), // activeArchive inside replaceUnlocked
        update: vi.fn().mockResolvedValue(archiveRow),
      },
      admissionArchiveOperation: {
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
    } as unknown as PrismaService;

    const validSidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: 'v1',
        encryptionKeyId: 'BSFARC01',
        archivedAtIso: '2025-05-02T00:00:00.000Z',
        patient: {
          patientName: 'Locked Archived Patient',
          patientId: 'BSF-PAT-2025-8888',
          admissionDate: '2025-04-01',
          dischargeDate: '2025-05-01',
        },
        episode: {
          id: 'ep-2',
          episodeSequence: 2,
          admissionDate: '2025-04-01',
          dischargeDate: '2025-05-01',
          admissionStatus: 'Discharged',
        },
      },
      encKey,
    );
    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: encKey,
      }),
      downloadArchiveObject: vi.fn().mockResolvedValue(validSidecarEnc.encryptedBuffer),
      uploadArchivePair: uploadMock,
      deleteArchivePair: vi.fn(),
    } as unknown as AdmissionArchiveStorageService;

    // 1. Busy lock prevents DB create & delete
    const busyService = new AdmissionEpisodesService(
      prisma,
      storage,
      { record: vi.fn() } as unknown as AuditLogsService,
      busyLock as never,
    );
    await expect(
      busyService.createPatientEpisode(
        'BSF-PAT-2025-8888',
        { admissionDate: '2023-01-01', dischargeDate: '2023-02-01', admissionStatus: 'Discharged' },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow(ArchiveOperationBusyException);
    expect(txCreateMock).not.toHaveBeenCalled();

    await expect(
      busyService.deleteEpisodeById('ep-2', ACTOR, { ipAddress: '127.0.0.1', userAgent: 'vitest' }),
    ).rejects.toThrow(ArchiveOperationBusyException);
    expect(txDeleteMock).not.toHaveBeenCalled();

    // 2. When lock IS acquired for deleting primary episode ep-2, if B2 upload fails -> DB delete NEVER happens
    const setStageMock = vi.fn().mockResolvedValue(undefined);
    const owningLock = {
      withLockOrThrow: vi.fn(async (_op: string, fn: (h: unknown) => Promise<unknown>) =>
        fn({
          abortSignal: new AbortController().signal,
          assertOwned: () => undefined,
          setStage: setStageMock,
        }),
      ),
    };
    const failingUploadService = new AdmissionEpisodesService(
      prisma,
      storage,
      { record: vi.fn() } as unknown as AuditLogsService,
      owningLock as never,
    );
    await expect(
      failingUploadService.deleteEpisodeById('ep-2', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow('B2 503 outage');
    expect(uploadMock).toHaveBeenCalled();
    expect(txDeleteMock).not.toHaveBeenCalled();

    // 3. Same upload-first guarantee for archived CREATE & UPDATE:
    //    if B2 upload fails, PostgreSQL create/update never runs and archive index is NOT marked stale.
    const indexUpdateMock = (prisma.patientArchiveIndex.update as ReturnType<typeof vi.fn>);
    indexUpdateMock.mockClear();
    (prisma.patientArchiveIndex.findFirst as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(archiveRow);
    await expect(
      failingUploadService.createPatientEpisode(
        'BSF-PAT-2025-8888',
        { admissionDate: '2023-01-01', dischargeDate: '2023-02-01', admissionStatus: 'Discharged' },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow('B2 503 outage');
    expect(txCreateMock).not.toHaveBeenCalled();
    expect(indexUpdateMock).not.toHaveBeenCalled();

    const txUpdateMock = prisma.admissionEpisode.update as ReturnType<typeof vi.fn>;
    txUpdateMock.mockClear();
    (prisma.patientArchiveIndex.findFirst as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(archiveRow);
    await expect(
      failingUploadService.updateEpisodeById(
        'ep-2',
        { reasonForDischarge: 'Should not persist on B2 failure' },
        ACTOR,
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      ),
    ).rejects.toThrow('B2 503 outage');
    expect(txUpdateMock).not.toHaveBeenCalled();
    expect(indexUpdateMock).not.toHaveBeenCalled();
  });

  it('promotes a newer latest episode onto patientAdmission and patientFinanceProfile for active patients while leaving earlier historical inserts untouched', async () => {
    const store = createInMemoryEpisodeStore([
      {
        id: 'ep-1',
        patientAccountId: 'acct-promote',
        patientId: 'BSF-PAT-2026-0901',
        patientName: 'Readmit Patient',
        admissionDate: new Date('2026-01-10T00:00:00.000Z'),
        dischargeDate: new Date('2026-02-10T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        episodeSequence: 1,
        isCurrentActive: false,
        isHistorical: false,
        source: 'LIVE_ADMISSION',
        totalTreatmentDays: 32,
        reasonForDischarge: 'Completed stay 1',
        assignedCounsellor: 'Dr. One',
        assignedRoomBedNo: 'Room 101',
        admissionType: 'Voluntary',
        mainAddiction: 'Alcohol',
        reasonForAdmission: null,
        counsellorFinalRemarks: null,
        doctorFinalRemarks: null,
        followUpAppointmentDate: null,
        aftercarePlan: null,
        familyHandoverDetails: null,
        medicationRecords: null,
        clinicalSnapshotJson: null,
        createdAt: new Date('2026-01-10T00:00:00.000Z'),
        updatedAt: new Date('2026-02-10T00:00:00.000Z'),
      },
    ]);

    const admissionState = {
      patientName: 'Readmit Patient',
      currentEpisodeId: 'ep-1',
      guardianEmail: 'guardian@bsf.local',
    };
    const patientAdmissionUpdate = vi.fn(
      async ({ data }: { data: Record<string, unknown> }) => {
        if (typeof data.currentEpisodeId === 'string') {
          admissionState.currentEpisodeId = data.currentEpisodeId;
        }
        return data;
      },
    );
    const patientFinanceProfileUpdate = vi.fn().mockResolvedValue({});
    const episodeUpdateMany = vi.fn(
      async ({
        where,
        data,
      }: {
        where: { patientAccountId?: string; id?: { not?: string } };
        data: Record<string, unknown>;
      }) => {
        for (const row of store.rows) {
          if (
            (!where.patientAccountId ||
              row.patientAccountId === where.patientAccountId) &&
            (!where.id?.not || row.id !== where.id.not)
          ) {
            Object.assign(row, data);
          }
        }
        return { count: 1 };
      },
    );

    const tx = {
      admissionEpisode: {
        ...store.tx.admissionEpisode,
        updateMany: episodeUpdateMany,
      },
      patientAdmission: {
        update: patientAdmissionUpdate,
      },
      patientFinanceProfile: {
        update: patientFinanceProfileUpdate,
      },
    };

    const prisma = {
      patientFinanceProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'acct-promote',
          patientId: 'BSF-PAT-2026-0901',
          patientName: 'Readmit Patient',
          admissions: [{ ...admissionState }],
        }),
      },
      patientAdmission: {
        findFirst: vi.fn(async () => ({ ...admissionState })),
      },
      admissionEpisode: {
        ...store.tx.admissionEpisode,
        count: vi.fn(async () => store.rows.length),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      $transaction: vi.fn(async (cb: (client: unknown) => Promise<unknown>) =>
        cb(tx),
      ),
    } as unknown as PrismaService;

    const service = new AdmissionEpisodesService(
      prisma,
      { loadConfig: vi.fn() } as unknown as AdmissionArchiveStorageService,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      {
        withLockOrThrow: vi.fn((_op, fn) =>
          fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() }),
        ),
      } as never,
      {} as never,
      {} as never,
    );

    // 1. Add a newer active readmission episode (Ep #2) -> promoted as currentEpisodeId
    const ep2 = await service.createPatientEpisode(
      'BSF-PAT-2026-0901',
      {
        admissionDate: '2026-05-01',
        admissionStatus: 'Admitted',
      },
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(ep2.episodeSequence).toBe(2);
    expect(ep2.isCurrentActive).toBe(true);
    expect(ep2.isHistorical).toBe(false);
    expect(store.rows.find((r) => r.id === 'ep-1')).toMatchObject({
      isHistorical: true,
      isCurrentActive: false,
    });
    expect(admissionState.currentEpisodeId).toBe(ep2.id);
    expect(patientAdmissionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patientName: 'Readmit Patient' },
        data: expect.objectContaining({
          currentEpisodeId: ep2.id,
          admissionDate: new Date('2026-05-01T00:00:00.000Z'),
          dischargeDate: null,
          admissionStatus: 'Admitted',
          // POST-H5: Readmission promotion clears prior discharge/final clinical fields
          reasonForDischarge: null,
          counsellorFinalRemarks: null,
          doctorFinalRemarks: null,
          followUpAppointmentDate: null,
          aftercarePlan: null,
          familyHandoverDetails: null,
          medicationRecords: null,
          previousTreatmentPeriods: [
            expect.objectContaining({
              admissionDate: '2026-01-10',
              dischargeDate: '2026-02-10',
              reasonForDischarge: 'Completed stay 1',
            }),
          ],
        }),
      }),
    );
    expect(patientFinanceProfileUpdate).toHaveBeenCalledWith({
      where: { id: 'acct-promote' },
      data: {
        admissionDate: new Date('2026-05-01T00:00:00.000Z'),
        dischargeDate: null,
        admissionStatus: 'Admitted',
      },
    });
    // Must not reset guardianEmail verification when guardianEmail was not in snapshotPatch
    const promoteData = patientAdmissionUpdate.mock.calls[0][0].data;
    expect(promoteData).not.toHaveProperty('guardianEmailVerified');

    // 2. Add an earlier historical episode -> stays historical and does NOT replace currentEpisodeId
    patientAdmissionUpdate.mockClear();
    patientFinanceProfileUpdate.mockClear();
    const epEarlier = await service.createPatientEpisode(
      'BSF-PAT-2026-0901',
      {
        admissionDate: '2025-06-01',
        dischargeDate: '2025-06-20',
        admissionStatus: 'Discharged',
      },
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(epEarlier.episodeSequence).toBe(1);
    expect(epEarlier.isCurrentActive).toBe(false);
    expect(epEarlier.isHistorical).toBe(true);
    expect(admissionState.currentEpisodeId).toBe(ep2.id);
    expect(patientFinanceProfileUpdate).not.toHaveBeenCalled();
    expect(patientAdmissionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patientName: 'Readmit Patient' },
        data: {
          previousTreatmentPeriods: [
            expect.objectContaining({
              admissionDate: '2025-06-01',
              dischargeDate: '2025-06-20',
            }),
            expect.objectContaining({
              admissionDate: '2026-01-10',
              dischargeDate: '2026-02-10',
            }),
          ],
        },
      }),
    );
  });
});
