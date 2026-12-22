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
  assertPrivateArchiveBucket,
  buildAdmissionArchiveKeys,
  type AdmissionArchiveStorageService,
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
      patientId: 'BSF-PAT-2026-0001',
      episodeId: 'ep-uuid-1',
    });
    expect(keys.archiveKey).toBe(
      'archives/preprod/2026/12/BSF-PAT-2026-0001_ep-uuid-1/admission.sql.zst.enc',
    );
    expect(keys.sidecarKey).toBe(
      'archives/preprod/2026/12/BSF-PAT-2026-0001_ep-uuid-1/metadata.json.enc',
    );

    const encKey = parseAdmissionArchiveEncryptionKey('a'.repeat(64));
    const sql = buildDeterministicAdmissionSql({
      patientName: "Aarav O'Neil",
      patientId: 'BSF-PAT-2026-0001',
      admissionDate: new Date('2026-10-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-12-20T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      needsDateReview: false,
    });
    expect(sql).toContain("Aarav O''Neil");
    expect(sql).toContain('ON CONFLICT ("patient_name") DO UPDATE');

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

    const prisma = {
      patientAdmission: {
        findUnique: vi.fn(async () => (activePresent ? admissionRow : null)),
        create: vi.fn(async () => {
          activePresent = true;
          return admissionRow;
        }),
        delete: vi.fn(async () => {
          activePresent = false;
          return admissionRow;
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
        update: vi.fn().mockResolvedValue({}),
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

    // Verified restore -> re-inserts DB row -> deletes B2 objects AFTER verify
    const restore1 = await service.restoreArchiveById('arc-1', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(restore1).toEqual({
      restored: true,
      alreadyRestored: false,
      patientName: 'Suman Dutta',
      patientId: 'BSF-PAT-2026-0042',
    });
    expect(activePresent).toBe(true);
    expect(objectStore.size).toBe(0);

    // Idempotent second restore click succeeds safely
    const restore2 = await service.restoreArchiveById('arc-1', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(restore2.alreadyRestored).toBe(true);

    // Conflict if ARCHIVED row tries to overwrite a different existing active patient row
    indexState.archiveStatus = AdmissionArchiveStatus.ARCHIVED;
    await expect(
      service.restoreArchiveById('arc-1', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(ConflictException);
  });
});
