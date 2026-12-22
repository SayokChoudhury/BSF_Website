import {
  DeleteObjectCommand,
  ListObjectVersionsCommand,
} from '@aws-sdk/client-s3';
import { ConflictException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdmissionArchiveStatus } from '../../src/generated/prisma/client.js';
import {
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  decryptAndDecompressAdmissionSql,
  decryptArchiveSidecar,
  encryptArchiveSidecar,
  parseAdmissionArchiveEncryptionKey,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import {
  AdmissionArchiveStorageService,
  assertPrivateArchiveBucket,
  buildAdmissionArchiveKeys,
} from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { AdmissionArchiveService } from '../../src/modules/admissions/admission-archive.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';

const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Test Admin',
  lastLoginAt: null,
  roles: ['ADMIN'],
  permissions: [
    'admission:read',
    'admission:write',
    'admission:archive:read',
    'admission:archive:restore',
  ],
};

describe('Phases H & I — Encrypted B2 Admission Archive, Read-Only Viewer & Verified Restore', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('compiles deterministic SQL, Zstd-compresses & AES-256-GCM encrypts/decrypts, and rejects public/invoice buckets', () => {
    expect(() =>
      assertPrivateArchiveBucket('bsf-preprod-media', 'bsf-preprod-media'),
    ).toThrow(/Admission Archive Blocked/);
    expect(() =>
      assertPrivateArchiveBucket(
        'bsf-preprod-invoices',
        'bsf-preprod-media',
        'bsf-preprod-invoices',
      ),
    ).toThrow(/Admission Archive Blocked/);
    expect(
      assertPrivateArchiveBucket('bsf-patient-admission-archive-preprod'),
    ).toBe('bsf-patient-admission-archive-preprod');

    const keys = buildAdmissionArchiveKeys({
      environment: 'preprod',
      dischargeDate: new Date('2026-12-20T00:00:00.000Z'),
      patientName: 'Aarav Sen',
      patientId: 'BSF-PAT-2026-0001',
      episodeSequence: 1,
    });
    expect(keys.archiveKey).toBe(
      'archives/preprod/2026/12/Aarav_Sen_BSF-PAT-2026-0001/admission_ep1.sql.zst.enc',
    );
    expect(keys.sidecarKey).toBe(
      'archives/preprod/2026/12/Aarav_Sen_BSF-PAT-2026-0001/metadata_ep1.json.enc',
    );
    const keysEp2 = buildAdmissionArchiveKeys({
      environment: 'preprod',
      dischargeDate: new Date('2026-12-20T00:00:00.000Z'),
      patientName: 'Aarav Sen',
      patientId: 'BSF-PAT-2026-0001',
      episodeSequence: 2,
    });
    expect(keysEp2.archiveKey).toBe(
      'archives/preprod/2026/12/Aarav_Sen_BSF-PAT-2026-0001/admission_ep2.sql.zst.enc',
    );
    expect(keysEp2.sidecarKey).toBe(
      'archives/preprod/2026/12/Aarav_Sen_BSF-PAT-2026-0001/metadata_ep2.json.enc',
    );

    const encKey = parseAdmissionArchiveEncryptionKey('a'.repeat(64));
    const sql = buildDeterministicAdmissionSql({
      patientName: "Aarav O'Neil",
      patientId: 'BSF-PAT-2026-0001',
      admissionDate: new Date('2026-10-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-12-20T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      previousTreatmentPeriods: [
        {
          admissionDate: '2025-01-10',
          dischargeDate: '2025-03-01',
          totalTreatmentDays: 51,
          reasonForDischarge: 'Completed',
        },
      ],
      needsDateReview: false,
    });
    expect(sql).toContain("Aarav O''Neil");
    expect(sql).toContain('ON CONFLICT ("patient_name") DO UPDATE');
    expect(sql).toContain(
      '\'[{"admissionDate":"2025-01-10","dischargeDate":"2025-03-01","totalTreatmentDays":51,"reasonForDischarge":"Completed"}]\'::jsonb',
    );

    const compressedEnc = compressAndEncryptAdmissionSql(sql, encKey);
    const decryptedSql = decryptAndDecompressAdmissionSql(
      compressedEnc.encryptedBuffer,
      encKey,
      compressedEnc.encryptedSha256,
    );
    expect(decryptedSql).toBe(sql);

    // Tamper detection
    const tampered = Buffer.from(compressedEnc.encryptedBuffer);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() =>
      decryptAndDecompressAdmissionSql(
        tampered,
        encKey,
        compressedEnc.encryptedSha256,
      ),
    ).toThrow(/checksum verification failed/);

    const sidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: 'v1',
        encryptionKeyId: 'BSFARC01',
        archivedAtIso: '2026-12-22T06:00:00.000Z',
        patient: { patientName: "Aarav O'Neil", patientId: 'BSF-PAT-2026-0001' },
        episode: null,
      },
      encKey,
    );
    const sidecarDec = decryptArchiveSidecar(
      sidecarEnc.encryptedBuffer,
      encKey,
      sidecarEnc.encryptedSha256,
    );
    expect(sidecarDec.patient.patientName).toBe("Aarav O'Neil");
  });

  it('archives Discharged dossier to B2 with HeadObject verify before deleting active admission row, supports read-only viewing & idempotent verified restore', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('b'.repeat(64));
    const admissionRow = {
      patientName: 'Suman Dutta',
      patientId: 'BSF-PAT-2026-0042',
      fatherName: 'Harish Dutta',
      age: 34,
      gender: 'Male',
      dateOfBirth: null,
      patientMobileNumber: '9876543210',
      fullAddress: 'Bolpur',
      occupation: null,
      maritalStatus: null,
      guardianName: 'Harish Dutta',
      guardianPhoneNumber: '9876500000',
      guardianEmail: 'guardian@example.org',
      guardianEmailVerified: true,
      guardianEmailVerifiedAt: null,
      guardianEmailVerificationNote: null,
      guardianEmailVerifiedById: null,
      statementEmailExcluded: false,
      statementEmailExclusionReason: null,
      lastSettledCutoffAt: null,
      patientPhotoUrl: null,
      patientPhotoKey: null,
      admissionDate: new Date('2026-11-01T00:00:00.000Z'),
      admissionTime: null,
      referredBy: null,
      admissionType: null,
      admissionStatus: 'Discharged',
      mainAddiction: null,
      durationOfAddiction: null,
      previousRehabHistory: null,
      reasonForAdmission: null,
      assignedCounsellor: null,
      assignedRoomBedNo: null,
      alcoholConsumptionHistory: null,
      drugConsumptionHistory: null,
      substanceType: null,
      dailyConsumptionQuantity: null,
      consumptionFrequency: null,
      ageAtFirstUse: null,
      lastConsumptionDate: null,
      withdrawalSymptoms: null,
      previousRelapseHistory: null,
      familyAddictionHistory: null,
      previousMedicalIllness: null,
      currentMedicalProblems: null,
      previousSurgery: null,
      currentMedications: null,
      allergies: null,
      psychiatricHistory: null,
      sleepPattern: null,
      appetite: null,
      mentalHealthAssessment: null,
      doctorObservations: null,
      emergencyMedicalNotes: null,
      initialAssessmentDate: null,
      individualCounsellingSessions: null,
      familyCounsellingSessions: null,
      psychiatristConsultation: null,
      generalPhysicianConsultation: null,
      dailyProgressReport: null,
      behaviouralObservations: null,
      treatmentPlan: null,
      medicationRecords: null,
      recoveryProgress: null,
      dischargeDate: new Date('2026-12-20T00:00:00.000Z'),
      totalTreatmentDays: 50,
      reasonForDischarge: 'Completed',
      counsellorFinalRemarks: null,
      doctorFinalRemarks: null,
      followUpAppointmentDate: null,
      aftercarePlan: null,
      familyHandoverDetails: null,
      previousTreatmentPeriods: null,
      patientAccountId: 'acct-1',
      currentEpisodeId: 'ep-1',
      needsDateReview: false,
      dateReviewNote: null,
      createdById: ACTOR.id,
      updatedById: ACTOR.id,
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-20T00:00:00.000Z'),
    };

    const objectStore = new Map<string, Buffer>();
    let activePresent = true;
    let indexState: Record<string, unknown> = {
      id: 'arc-1',
      episodeId: 'ep-1',
      patientAccountId: 'acct-1',
      patientId: 'BSF-PAT-2026-0042',
      patientName: 'Suman Dutta',
      guardianName: 'Harish Dutta',
      guardianPhoneNumber: '9876500000',
      admissionDate: admissionRow.admissionDate,
      dischargeDate: admissionRow.dischargeDate,
      archiveBucket: 'bsf-patient-admission-archive-preprod',
      archiveKey: '',
      sidecarKey: '',
      archiveStatus: AdmissionArchiveStatus.PENDING,
      archiveChecksumSha256: null,
      sidecarChecksumSha256: null,
      archiveFormatVersion: 'v1',
      encryptionKeyId: 'BSFARC01',
      archivedAt: null,
      restoredAt: null,
      updatedAt: new Date(),
    };

    let currentAdmissionRow = { ...admissionRow };
    const createdAdmissions: Array<Record<string, unknown>> = [];
    const episodeUpdates: Array<Record<string, unknown>> = [];
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn(async () =>
          activePresent ? currentAdmissionRow : null,
        ),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          activePresent = true;
          createdAdmissions.push(data);
          currentAdmissionRow = {
            ...currentAdmissionRow,
            ...data,
          } as typeof currentAdmissionRow;
          return currentAdmissionRow;
        }),
        delete: vi.fn(async () => {
          activePresent = false;
          return currentAdmissionRow;
        }),
      },
      patientFinanceProfile: {
        upsert: vi.fn().mockResolvedValue({ id: 'acct-1' }),
      },
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-1',
          episodeSequence: 1,
        }),
        update: vi.fn(async (args: Record<string, unknown>) => {
          episodeUpdates.push(args);
          return {};
        }),
      },
      patientArchiveIndex: {
        upsert: vi.fn(async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
          indexState = { ...indexState, ...create, ...update };
          return indexState;
        }),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          indexState = { ...indexState, ...data };
          return indexState;
        }),
        findUnique: vi.fn(async () => indexState),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb(prisma),
      ),
    } as unknown as PrismaService;

    const archiveStorage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-patient-admission-archive-preprod',
        endpoint: 'https://s3.us-west-000.backblazeb2.com',
        region: 'us-west-000',
        accessKeyId: 'k',
        secretAccessKey: 's',
        encryptionKey: encKey,
      }),
      uploadArchivePair: vi.fn(async (_cfg, input) => {
        objectStore.set(input.archiveKey, input.archiveBuffer);
        objectStore.set(input.sidecarKey, input.sidecarBuffer);
      }),
      downloadArchiveObject: vi.fn(async (_cfg, key) => {
        const val = objectStore.get(key);
        if (!val) throw new Error(`Missing B2 key ${key}`);
        return val;
      }),
      deleteArchivePair: vi.fn(async (_cfg, keys) => {
        if (keys.archiveKey) objectStore.delete(keys.archiveKey);
        if (keys.sidecarKey) objectStore.delete(keys.sidecarKey);
      }),
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionArchiveService(
      prisma,
      archiveStorage,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const archived = await service.archivePatientByName(
      'Suman Dutta',
      {},
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(archived.archiveStatus).toBe('ARCHIVED');
    expect(activePresent).toBe(false);
    expect(objectStore.size).toBe(2);

    // Read-only viewer MUST NOT insert into patientAdmissions
    const dossier = await service.viewArchiveDossier('arc-1', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(dossier.readOnly).toBe(true);
    expect(dossier.source).toBe('B2_ENCRYPTED_SIDECAR');
    expect(activePresent).toBe(false);

    // Verified restore -> re-inserts DB row as readmitted -> clears #06 discharge fields
    // -> appends previous treatment dates -> deletes B2 objects AFTER verify
    const expectedTodayIst = new Date(Date.now() + 330 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const restore1 = await service.restoreArchiveById('arc-1', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(restore1).toEqual({
      restored: true,
      alreadyRestored: false,
      mode: 'readmission',
      patientName: 'Suman Dutta',
      patientId: 'BSF-PAT-2026-0042',
      admissionDate: expectedTodayIst,
      admissionStatus: 'Admitted',
      previousTreatmentPeriodsCount: 1,
      b2Deleted: true,
    });
    expect(activePresent).toBe(true);
    expect(objectStore.size).toBe(0);

    const firstRestored = createdAdmissions[0];
    expect(firstRestored.admissionStatus).toBe('Admitted');
    expect((firstRestored.admissionDate as Date).toISOString().slice(0, 10)).toBe(
      expectedTodayIst,
    );
    expect(firstRestored.dischargeDate).toBeNull();
    expect(firstRestored.totalTreatmentDays).toBeNull();
    expect(firstRestored.reasonForDischarge).toBeNull();
    expect(firstRestored.counsellorFinalRemarks).toBeNull();
    expect(firstRestored.doctorFinalRemarks).toBeNull();
    expect(firstRestored.followUpAppointmentDate).toBeNull();
    expect(firstRestored.aftercarePlan).toBeNull();
    expect(firstRestored.familyHandoverDetails).toBeNull();
    expect(firstRestored.currentEpisodeId).toBeNull();
    expect(firstRestored.previousTreatmentPeriods).toEqual([
      {
        admissionDate: '2026-11-01',
        dischargeDate: '2026-12-20',
        totalTreatmentDays: 50,
        reasonForDischarge: 'Completed',
      },
    ]);
    // Archive step updated ep-1 to inactive, restore step MUST NOT reactivate ep-1
    expect(episodeUpdates).toHaveLength(1);

    // Idempotent second restore click succeeds safely
    const restore2 = await service.restoreArchiveById('arc-1', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(restore2.alreadyRestored).toBe(true);

    // Second treatment cycle: re-discharge, re-archive, and restore again -> appends #2
    currentAdmissionRow = {
      ...currentAdmissionRow,
      admissionDate: new Date('2027-01-05T00:00:00.000Z'),
      dischargeDate: new Date('2027-02-10T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      totalTreatmentDays: 37,
      reasonForDischarge: 'Completed cycle 2',
      currentEpisodeId: 'ep-2',
    };
    await service.archivePatientByName('Suman Dutta', {}, ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    const restoreCycle2 = await service.restoreArchiveById(
      'arc-1',
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      { mode: 'readmission' },
    );
    expect(restoreCycle2.previousTreatmentPeriodsCount).toBe(2);
    expect(createdAdmissions[1].previousTreatmentPeriods).toEqual([
      {
        admissionDate: '2026-11-01',
        dischargeDate: '2026-12-20',
        totalTreatmentDays: 50,
        reasonForDischarge: 'Completed',
      },
      {
        admissionDate: '2027-01-05',
        dischargeDate: '2027-02-10',
        totalTreatmentDays: 37,
        reasonForDischarge: 'Completed cycle 2',
      },
    ]);
    expect(createdAdmissions[1].dischargeDate).toBeNull();
    expect(createdAdmissions[1].reasonForDischarge).toBeNull();
    expect(createdAdmissions[1].admissionStatus).toBe('Admitted');

    // Exact snapshot restore preserves discharged state & #06 fields without appending
    currentAdmissionRow = {
      ...currentAdmissionRow,
      admissionDate: new Date('2027-03-01T00:00:00.000Z'),
      dischargeDate: new Date('2027-03-10T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      totalTreatmentDays: 10,
      reasonForDischarge: 'Accidental archive test',
      currentEpisodeId: 'ep-3',
    };
    await service.archivePatientByName('Suman Dutta', {}, ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    const restoreExact = await service.restoreArchiveById(
      'arc-1',
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      { mode: 'exact' },
    );
    expect(restoreExact.mode).toBe('exact');
    expect(restoreExact.admissionStatus).toBe('Discharged');
    expect(restoreExact.admissionDate).toBe('2027-03-01');
    expect(createdAdmissions[2].reasonForDischarge).toBe(
      'Accidental archive test',
    );
    expect(createdAdmissions[2].totalTreatmentDays).toBe(10);
    expect(
      (createdAdmissions[2].dischargeDate as Date).toISOString().slice(0, 10),
    ).toBe('2027-03-10');
    expect(createdAdmissions[2].currentEpisodeId).toBe('ep-1');
    expect(createdAdmissions[2].previousTreatmentPeriods).toHaveLength(2);

    // Conflict if ARCHIVED row tries to overwrite a different existing active patient row
    indexState.archiveStatus = AdmissionArchiveStatus.ARCHIVED;
    await expect(
      service.restoreArchiveById('arc-1', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('permanently deletes every exact-match B2 object version and delete marker, and reports failures', async () => {
    const storage = new AdmissionArchiveStorageService();
    const sentCommands: unknown[] = [];
    const mockSend = vi.fn(async (cmd: unknown) => {
      sentCommands.push(cmd);
      if (cmd instanceof ListObjectVersionsCommand) {
        if (cmd.input.Prefix === 'archives/preprod/2026/12/P1/admission.sql.zst.enc') {
          return {
            IsTruncated: false,
            Versions: [
              { Key: 'archives/preprod/2026/12/P1/admission.sql.zst.enc', VersionId: 'v1' },
              { Key: 'archives/preprod/2026/12/P1/admission.sql.zst.enc.bak', VersionId: 'other' },
            ],
            DeleteMarkers: [
              { Key: 'archives/preprod/2026/12/P1/admission.sql.zst.enc', VersionId: 'dm1' },
            ],
          };
        }
        return {
          IsTruncated: false,
          Versions: [
            { Key: 'archives/preprod/2026/12/P1/metadata.json.enc', VersionId: 'v2' },
          ],
          DeleteMarkers: [],
        };
      }
      if (cmd instanceof DeleteObjectCommand) {
        if (cmd.input.VersionId === 'v2') {
          throw new Error('AccessDenied');
        }
        return {};
      }
      return {};
    });

    vi.spyOn(
      storage as unknown as { getClient: () => { send: typeof mockSend } },
      'getClient',
    ).mockReturnValue({ send: mockSend });

    const res = await storage.deleteArchivePair(
      {
        environment: 'preprod',
        bucket: 'bsf-patient-admission-archive-preprod',
        endpoint: 'https://s3.us-east-005.backblazeb2.com',
        region: 'us-east-005',
        accessKeyId: 'k',
        secretAccessKey: 's',
        encryptionKey: Buffer.alloc(32, 1),
      },
      {
        archiveKey: 'archives/preprod/2026/12/P1/admission.sql.zst.enc',
        sidecarKey: 'archives/preprod/2026/12/P1/metadata.json.enc',
      },
    );

    const deleteCalls = sentCommands
      .filter((c): c is DeleteObjectCommand => c instanceof DeleteObjectCommand)
      .map((c) => ({ key: c.input.Key, versionId: c.input.VersionId }));

    expect(deleteCalls).toEqual([
      { key: 'archives/preprod/2026/12/P1/admission.sql.zst.enc', versionId: 'v1' },
      { key: 'archives/preprod/2026/12/P1/admission.sql.zst.enc', versionId: 'dm1' },
      { key: 'archives/preprod/2026/12/P1/metadata.json.enc', versionId: 'v2' },
    ]);
    expect(res.deletedKeys).toEqual([
      'archives/preprod/2026/12/P1/admission.sql.zst.enc',
    ]);
    expect(res.deletedVersionsCount).toBe(2);
    expect(res.failedKeys).toEqual([
      {
        key: 'archives/preprod/2026/12/P1/metadata.json.enc',
        error: 'AccessDenied',
      },
    ]);
  });

  it('falls back to unversioned DeleteObject when ListObjectVersions is unsupported', async () => {
    const storage = new AdmissionArchiveStorageService();
    const sentCommands: unknown[] = [];
    const mockSend = vi.fn(async (cmd: unknown) => {
      sentCommands.push(cmd);
      if (cmd instanceof ListObjectVersionsCommand) {
        throw new Error('NotImplemented');
      }
      return {};
    });

    vi.spyOn(
      storage as unknown as { getClient: () => { send: typeof mockSend } },
      'getClient',
    ).mockReturnValue({ send: mockSend });

    const res = await storage.deleteArchivePair(
      {
        environment: 'preprod',
        bucket: 'bsf-patient-admission-archive-preprod',
        endpoint: 'https://s3.us-east-005.backblazeb2.com',
        region: 'us-east-005',
        accessKeyId: 'k',
        secretAccessKey: 's',
        encryptionKey: Buffer.alloc(32, 1),
      },
      {
        archiveKey: 'archives/preprod/2026/12/P1/admission.sql.zst.enc',
      },
    );

    const deleteCalls = sentCommands
      .filter((c): c is DeleteObjectCommand => c instanceof DeleteObjectCommand)
      .map((c) => ({ key: c.input.Key, versionId: c.input.VersionId }));

    expect(deleteCalls).toEqual([
      {
        key: 'archives/preprod/2026/12/P1/admission.sql.zst.enc',
        versionId: undefined,
      },
    ]);
    expect(res.deletedKeys).toEqual([
      'archives/preprod/2026/12/P1/admission.sql.zst.enc',
    ]);
    expect(res.failedKeys).toEqual([]);
  });
});
