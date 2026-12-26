import {
  DeleteObjectCommand,
  ListObjectVersionsCommand,
} from '@aws-sdk/client-s3';
import { ConflictException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdmissionArchiveStatus } from '../../src/generated/prisma/client.js';
import {
  ARCHIVE_FORMAT_VERSION,
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  compressAndEncryptAdmissionSqlAsync,
  decryptAndDecompressAdmissionSql,
  decryptAndDecompressAdmissionSqlAsync,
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
import {
  B2_CLEANUP_FAILED_PREFIX,
  B2_CLEANUP_PENDING_PREFIX,
  MAX_AUTO_B2_CLEANUP_RETRIES,
  formatB2CleanupPendingMarker,
  formatRestorePendingMarker,
  parseB2CleanupMarker,
  parseRestorePendingMarker,
} from '../../src/modules/admissions/admission-archive-retry.util.js';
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

  it('compiles deterministic SQL, Zstd-compresses & AES-256-GCM encrypts/decrypts, and rejects public/invoice buckets', async () => {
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

    // Async threadpool helpers are byte-compatible with sync archives in both directions
    const asyncEnc = await compressAndEncryptAdmissionSqlAsync(sql, encKey);
    expect(
      await decryptAndDecompressAdmissionSqlAsync(
        compressedEnc.encryptedBuffer,
        encKey,
        compressedEnc.encryptedSha256,
      ),
    ).toBe(sql);
    expect(
      decryptAndDecompressAdmissionSql(
        asyncEnc.encryptedBuffer,
        encKey,
        asyncEnc.encryptedSha256,
      ),
    ).toBe(sql);
    await expect(
      decryptAndDecompressAdmissionSqlAsync(
        asyncEnc.encryptedBuffer,
        encKey,
        asyncEnc.encryptedSha256,
        16,
      ),
    ).rejects.toThrow();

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
    const indexRows = new Map<string, Record<string, unknown>>([
      ['arc-1', indexState],
    ]);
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
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          episodeSequence: Number(where.id.replace('ep-', '')) || 1,
        })),
        update: vi.fn(async (args: Record<string, unknown>) => {
          episodeUpdates.push(args);
          return {};
        }),
      },
      patientArchiveIndex: {
        findFirst: vi.fn(async ({ where }: { where: { episodeId?: string; patientId?: string } }) => {
          for (const row of indexRows.values()) {
            if (where.episodeId && row.episodeId === where.episodeId) return row;
            if (where.patientId && row.patientId === where.patientId) return row;
          }
          return null;
        }),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const created = { ...indexState, ...data, id: `arc-${indexRows.size + 1}` };
          indexRows.set(created.id as string, created);
          indexState = created;
          return created;
        }),
        update: vi.fn(async ({ where, data }: { where?: { id: string }; data: Record<string, unknown> }) => {
          const targetId = where?.id ?? (indexState.id as string);
          const updated = { ...(indexRows.get(targetId) ?? indexState), ...data };
          indexRows.set(targetId, updated);
          indexState = updated;
          return updated;
        }),
        findUnique: vi.fn(async ({ where }: { where?: { id: string } }) =>
          where?.id ? (indexRows.get(where.id) ?? indexState) : indexState,
        ),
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
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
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
    const restore1 = await service.restoreArchiveById(
      'arc-1',
      ACTOR,
      {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      },
      {
        mode: 'readmission',
        readmissionDate: expectedTodayIst,
      },
    );
    expect(restore1).toMatchObject({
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
    // Archive step marked ep-1 inactive; readmission restore preserves full previous admission
    // details onto ep-1 and MUST keep it inactive (isCurrentActive: false, isHistorical: true).
    expect(episodeUpdates).toHaveLength(2);
    expect(
      episodeUpdates.every(
        (u) => (u.data as Record<string, unknown>).isCurrentActive === false,
      ),
    ).toBe(true);
    expect(episodeUpdates[1].data).toMatchObject({
      isCurrentActive: false,
      isHistorical: true,
      source: 'READMISSION_SNAPSHOT',
      reasonForDischarge: 'Completed',
    });

    // Idempotent second restore click succeeds safely
    const restore2 = await service.restoreArchiveById(
      'arc-1',
      ACTOR,
      {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      },
      {
        mode: 'readmission',
        readmissionDate: expectedTodayIst,
      },
    );
    expect(restore2.alreadyRestored).toBe(true);

    // Second treatment cycle: re-discharge, re-archive -> creates independent Episode 2 archive row!
    currentAdmissionRow = {
      ...currentAdmissionRow,
      admissionDate: new Date('2026-12-21T00:00:00.000Z'),
      dischargeDate: new Date('2026-12-22T00:00:00.000Z'),
      admissionStatus: 'Discharged',
      totalTreatmentDays: 2,
      reasonForDischarge: 'Completed cycle 2',
      currentEpisodeId: 'ep-2',
    };
    const archivedEp2 = await service.archivePatientByName(
      'Suman Dutta',
      {},
      ACTOR,
      {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      },
    );
    const restoreCycle2 = await service.restoreArchiveById(
      archivedEp2.id,
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      { mode: 'readmission', readmissionDate: expectedTodayIst },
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
        admissionDate: '2026-12-21',
        dischargeDate: '2026-12-22',
        totalTreatmentDays: 2,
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
    const archivedEp3 = await service.archivePatientByName(
      'Suman Dutta',
      {},
      ACTOR,
      {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      },
    );
    const restoreExact = await service.restoreArchiveById(
      archivedEp3.id,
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
    expect(createdAdmissions[2].currentEpisodeId).toBe('ep-3');
    expect(createdAdmissions[2].previousTreatmentPeriods).toHaveLength(2);
    // Owner-approved §3.1: Re-archiving across multiple treatment episodes creates
    // ONE independent archive index row per admission episode (never overwriting!).
    expect(indexRows.size).toBe(3);

    // Conflict if ARCHIVED row tries to overwrite a different existing active patient row
    indexRows.get(archivedEp3.id)!.archiveStatus =
      AdmissionArchiveStatus.ARCHIVED;
    await expect(
      service.restoreArchiveById(
        archivedEp3.id,
        ACTOR,
        {
          ipAddress: '127.0.0.1',
          userAgent: 'vitest',
        },
        { mode: 'exact' },
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('permanently deletes every exact-match B2 object version and delete marker, and reports failures', async () => {
    const storage = new AdmissionArchiveStorageService();
    const sentCommands: unknown[] = [];
    const mockSend = vi.fn(async (cmd: unknown) => {
      sentCommands.push(cmd);
      if (cmd instanceof ListObjectVersionsCommand) {
        const key = cmd.input.Prefix ?? '';
        const deletedForKey = sentCommands.some(
          (c) => c instanceof DeleteObjectCommand && c.input.Key === key,
        );
        if (deletedForKey) {
          return { IsTruncated: false, Versions: [], DeleteMarkers: [] };
        }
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

  it('fails closed without issuing unversioned DeleteObject when ListObjectVersions fails', async () => {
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

    const deleteCalls = sentCommands.filter(
      (c): c is DeleteObjectCommand => c instanceof DeleteObjectCommand,
    );
    expect(deleteCalls).toEqual([]);
    expect(res.deletedKeys).toEqual([]);
    expect(res.failedKeys).toHaveLength(1);
    expect(res.failedKeys[0]?.key).toBe(
      'archives/preprod/2026/12/P1/admission.sql.zst.enc',
    );
    expect(res.failedKeys[0]?.error).toMatch(/fail-closed/i);
  });

  it('syncs opt-out/cutoff/photo fields on archive upsert, exposes hasFinanceArchive, and decrypts finance-ledger.json.enc read-only', async () => {
    const { encryptArchiveBuffer } = await import(
      '../../src/infrastructure/backup/admission-archive-crypto.util.js'
    );
    const encKey = parseAdmissionArchiveEncryptionKey('e'.repeat(64));
    const upsertSpy = vi.fn().mockResolvedValue({ id: 'acct-sync' });
    const dischargeDate = new Date('2026-08-10T00:00:00.000Z');
    const cutoff = new Date('2026-08-10T18:29:59.999Z');

    const admissionRow = {
      patientName: 'Synced Patient',
      patientId: 'BSF-PAT-2026-0077',
      fatherName: null,
      guardianName: 'Guardian A',
      guardianPhoneNumber: '9876543210',
      guardianEmail: 'g@example.org',
      guardianEmailVerified: true,
      guardianEmailVerifiedAt: new Date('2026-07-01T00:00:00.000Z'),
      guardianEmailVerificationNote: 'Verified manually',
      guardianEmailVerifiedById: ACTOR.id,
      statementEmailExcluded: true,
      statementEmailExclusionReason: 'Requested opt-out',
      lastSettledCutoffAt: cutoff,
      patientPhotoUrl: null,
      patientPhotoKey: 'patient-photos/synced.webp',
      admissionDate: new Date('2026-06-01T00:00:00.000Z'),
      dischargeDate,
      admissionStatus: 'Discharged',
      fullAddress: 'Bolpur',
      assignedRoomBedNo: 'B1',
      currentEpisodeId: 'ep-sync',
    };

    const sidecarPayload = {
      archiveFormatVersion: 'v1',
      encryptionKeyId: 'BSFARC01',
      archivedAtIso: '2026-12-20T00:00:00.000Z',
      patient: admissionRow,
      episode: null,
    };
    const encryptedSidecar = encryptArchiveSidecar(sidecarPayload, encKey);
    const financePayload = {
      archiveFormatVersion: 'v1',
      exportedAtIso: '2026-12-22T05:00:00.000Z',
      previousExportedAtIso: '2026-11-22T05:00:00.000Z',
      mergedFromExistingArchive: true,
      environment: 'preprod',
      profile: {
        id: 'acct-sync',
        patientId: admissionRow.patientId,
        patientName: admissionRow.patientName,
        admissionStatus: 'Discharged',
        admissionDate: '2026-06-01',
        dischargeDate: '2026-08-10',
        lastSettledCutoffAt: cutoff.toISOString(),
      },
      financeSummary: {
        totalBilledInr: 1000,
        completedPaidInr: 1000,
        advanceInr: 0,
        totalAdjustmentsInr: 0,
        totalRefundedInr: 0,
        balanceDueInr: 0,
        pendingCount: 0,
        completedCount: 1,
        refundedCount: 0,
        cancelledCount: 0,
        totalCount: 1,
      },
      transactions: [{ id: 'tx-1', transactionAmountInr: '1000.00' }],
      statements: [{ id: 'st-1' }],
      emailDeliveriesCount: 2,
    };
    const encryptedFinance = encryptArchiveBuffer(
      Buffer.from(JSON.stringify(financePayload), 'utf8'),
      encKey,
    );
    const financeKey =
      'finance-archives/preprod/2026/08/Synced_Patient_BSF-PAT-2026-0077/finance-ledger.json.enc';

    const indexRow = {
      id: 'arc-sync',
      episodeId: 'ep-sync',
      patientAccountId: 'acct-sync',
      patientId: admissionRow.patientId,
      patientName: admissionRow.patientName,
      guardianName: 'Guardian A',
      guardianPhoneNumber: '9876543210',
      admissionDate: admissionRow.admissionDate,
      dischargeDate,
      archiveBucket: 'bsf-patient-admission-archive-preprod',
      archiveKey: 'archives/preprod/2026/08/Synced_Patient_BSF-PAT-2026-0077/admission_ep1.sql.zst.enc',
      sidecarKey: 'archives/preprod/2026/08/Synced_Patient_BSF-PAT-2026-0077/metadata_ep1.json.enc',
      archiveStatus: AdmissionArchiveStatus.PENDING,
      archiveChecksumSha256: 'x',
      sidecarChecksumSha256: encryptedSidecar.encryptedSha256,
      archiveFormatVersion: 'v1',
      encryptionKeyId: 'BSFARC01',
      archivedAt: new Date('2026-12-20T00:00:00.000Z'),
      restoredAt: null,
      updatedAt: new Date('2026-12-20T00:00:00.000Z'),
    };

    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue(admissionRow),
        delete: vi.fn().mockResolvedValue(admissionRow),
      },
      patientFinanceProfile: { upsert: upsertSpy },
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({ id: 'ep-sync', episodeSequence: 1 }),
        update: vi.fn().mockResolvedValue({}),
      },
      patientArchiveIndex: {
        findFirst: vi.fn().mockResolvedValue(indexRow),
        create: vi.fn().mockResolvedValue(indexRow),
        update: vi.fn().mockResolvedValue(indexRow),
        findUnique: vi.fn().mockResolvedValue(indexRow),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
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
      uploadArchivePair: vi.fn().mockResolvedValue(undefined),
      archiveObjectExists: vi.fn(async (_cfg, key) => key === financeKey),
      downloadArchiveObject: vi.fn().mockResolvedValue(encryptedSidecar.encryptedBuffer),
      downloadArchiveObjectIfExists: vi.fn(async (_cfg, key) =>
        key === financeKey ? encryptedFinance : null,
      ),
      deleteArchivePair: vi.fn().mockResolvedValue({ deletedKeys: [], deletedVersionsCount: 0, failedKeys: [] }),
    } as unknown as AdmissionArchiveStorageService;

    const auditRecord = vi.fn().mockResolvedValue(undefined);
    const service = new AdmissionArchiveService(
      prisma,
      archiveStorage,
      { record: auditRecord } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );

    await service.archivePatientByName('Synced Patient', {}, ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          statementEmailExcluded: true,
          statementEmailExclusionReason: 'Requested opt-out',
          lastSettledCutoffAt: cutoff,
          patientPhotoKey: 'patient-photos/synced.webp',
          guardianEmailVerificationNote: 'Verified manually',
        }),
      }),
    );

    const detail = await service.viewArchiveDossier('arc-sync', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(detail.hasFinanceArchive).toBe(true);
    expect(detail.liveTransactionsCount).toBe(0);

    const ledger = await service.getArchivedFinanceLedger('arc-sync', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(ledger.readOnly).toBe(true);
    expect(ledger.mergedFromExistingArchive).toBe(true);
    expect(ledger.transactions).toHaveLength(1);
    expect(ledger.statementsCount).toBe(1);
    expect(ledger.emailDeliveriesCount).toBe(2);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADMISSION_FINANCE_ARCHIVE_VIEWED' }),
    );
  });

  it('round-trips RESTORE_PENDING and B2_CLEANUP markers cleanly', () => {
    const rp = formatRestorePendingMarker('exact', 2, 'Transient DB reset');
    expect(parseRestorePendingMarker(rp)).toEqual({
      mode: 'exact',
      attempt: 2,
      readmissionDate: null,
    });
    expect(parseRestorePendingMarker(null)).toEqual({
      mode: 'exact',
      attempt: 0,
      readmissionDate: null,
    });

    const pending = formatB2CleanupPendingMarker(2, [
      { key: 'archives/preprod/k1', error: 'B2 503' },
    ]);
    expect(pending.startsWith(B2_CLEANUP_PENDING_PREFIX)).toBe(true);
    expect(parseB2CleanupMarker(pending)).toEqual({
      pending: true,
      failed: false,
      attempt: 2,
      errorSummary: 'archives/preprod/k1 (B2 503)',
    });

    const exhausted = formatB2CleanupPendingMarker(
      MAX_AUTO_B2_CLEANUP_RETRIES,
      [{ key: 'archives/preprod/k1', error: 'AccessDenied' }],
      true,
    );
    expect(exhausted.startsWith(B2_CLEANUP_FAILED_PREFIX)).toBe(true);
    expect(parseB2CleanupMarker(exhausted)).toMatchObject({
      pending: false,
      failed: true,
      attempt: MAX_AUTO_B2_CLEANUP_RETRIES,
    });
  });

  it('retries transient DB failures on restore, reverts RESTORE_PENDING to ARCHIVED on persistent failure, and persists B2_CLEANUP_PENDING when post-restore B2 deletion fails', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('c'.repeat(64));
    const patientPayload = {
      patientName: 'Retry Patient',
      patientId: 'BSF-PAT-RETRY-1',
      admissionDate: '2026-10-01',
      dischargeDate: '2026-12-01',
      admissionStatus: 'Discharged',
      previousTreatmentPeriods: null,
    };
    const sqlEnc = compressAndEncryptAdmissionSql(
      buildDeterministicAdmissionSql(patientPayload),
      encKey,
    );
    const sidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: 'v1',
        encryptionKeyId: 'BSFARC01',
        archivedAtIso: '2026-12-02T00:00:00.000Z',
        patient: patientPayload,
        episode: null,
      },
      encKey,
    );

    let archiveRow: Record<string, unknown> = {
      id: 'arc-retry-1',
      episodeId: 'ep-r1',
      patientAccountId: 'acct-r1',
      patientId: 'BSF-PAT-RETRY-1',
      patientName: 'Retry Patient',
      guardianName: null,
      guardianPhoneNumber: null,
      admissionDate: new Date('2026-10-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-12-01T00:00:00.000Z'),
      archiveBucket: 'bsf-patient-admission-archive-preprod',
      archiveKey: 'archives/preprod/2026/12/Retry_Patient/admission_ep1.sql.zst.enc',
      sidecarKey: 'archives/preprod/2026/12/Retry_Patient/metadata_ep1.json.enc',
      archiveStatus: AdmissionArchiveStatus.ARCHIVED,
      archiveChecksumSha256: sqlEnc.encryptedSha256,
      sidecarChecksumSha256: sidecarEnc.encryptedSha256,
      archiveFormatVersion: 'v1',
      encryptionKeyId: 'BSFARC01',
      errorMessage: null,
      archivedAt: new Date('2026-12-02T00:00:00.000Z'),
      restoredAt: null,
      restoredById: null,
      updatedAt: new Date('2026-12-02T00:00:00.000Z'),
    };

    let activeRow: { patientName: string; patientId: string } | null = null;
    let txCalls = 0;
    let failAllTx = true;
    const deletePairMock = vi.fn().mockResolvedValue({
      deletedKeys: [],
      deletedVersionsCount: 0,
      failedKeys: [
        {
          key: 'archives/preprod/2026/12/Retry_Patient/admission_ep1.sql.zst.enc',
          error: 'ServiceUnavailable',
        },
      ],
    });

    const prisma = {
      patientArchiveIndex: {
        findUnique: vi.fn(async () => archiveRow),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          archiveRow = { ...archiveRow, ...data };
          return archiveRow;
        }),
      },
      patientAdmission: {
        findUnique: vi.fn(async () => activeRow),
        create: vi.fn(async () => {
          activeRow = {
            patientName: 'Retry Patient',
            patientId: 'BSF-PAT-RETRY-1',
          };
          return activeRow;
        }),
      },
      patientFinanceProfile: {
        upsert: vi.fn().mockResolvedValue({ id: 'acct-r1' }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      admissionEpisode: {
        update: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
        txCalls += 1;
        if (failAllTx || txCalls === 4) {
          throw new Error('ECONNRESET: transient database hiccup');
        }
        return cb(prisma);
      }),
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
      downloadArchiveObject: vi.fn(async (_cfg, key: string) =>
        key.includes('metadata')
          ? sidecarEnc.encryptedBuffer
          : sqlEnc.encryptedBuffer,
      ),
      deleteArchivePair: deletePairMock,
    } as unknown as AdmissionArchiveStorageService;

    const service = new AdmissionArchiveService(
      prisma,
      storage,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );

    // 1. Persistent failure retries 3x then reverts back to ARCHIVED (never stuck in RESTORE_PENDING)
    await expect(
      service.restoreArchiveById(
        'arc-retry-1',
        ACTOR,
        {
          ipAddress: '127.0.0.1',
          userAgent: 'vitest',
        },
        { mode: 'exact' },
      ),
    ).rejects.toThrow(/ECONNRESET/);
    expect(txCalls).toBe(3);
    expect(archiveRow.archiveStatus).toBe(AdmissionArchiveStatus.ARCHIVED);
    expect(String(archiveRow.errorMessage)).toContain('reverted to ARCHIVED');

    // 2. Transient failure on first attempt succeeds on retry; B2 deletion fails -> B2_CLEANUP_PENDING persisted
    failAllTx = false;
    const restored = await service.restoreArchiveById(
      'arc-retry-1',
      ACTOR,
      {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      },
      { mode: 'exact' },
    );
    expect(restored.restored).toBe(true);
    expect(restored.b2Deleted).toBe(false);
    expect(restored.b2CleanupPending).toBe(true);
    expect(restored.b2CleanupWarning).toContain('Automatic retry');
    expect(archiveRow.archiveStatus).toBe(AdmissionArchiveStatus.RESTORED);
    expect(String(archiveRow.errorMessage)).toContain(B2_CLEANUP_PENDING_PREFIX);
    // Immediate B2 deletion retry ran twice
    expect(deletePairMock).toHaveBeenCalledTimes(2);

    // 3. Subsequent idempotent restore call retries B2 cleanup and clears marker on success
    deletePairMock.mockResolvedValueOnce({
      deletedKeys: [
        'archives/preprod/2026/12/Retry_Patient/admission_ep1.sql.zst.enc',
      ],
      deletedVersionsCount: 1,
      failedKeys: [],
    });
    const retryCleanup = await service.restoreArchiveById(
      'arc-retry-1',
      ACTOR,
      {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      },
      { mode: 'exact' },
    );
    expect(retryCleanup.alreadyRestored).toBe(true);
    expect(retryCleanup.b2Deleted).toBe(true);
    expect(archiveRow.errorMessage).toBeNull();
  });

  it('reconcilePendingArchives finalizes committed RESTORE_PENDING, auto-retries pending restores, handles conflicts, and retries/exhausts B2 cleanups', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('d'.repeat(64));
    const patientPayload = {
      patientName: 'Auto Retry Patient',
      patientId: 'BSF-PAT-AUTO-1',
      admissionDate: '2026-11-01',
      dischargeDate: '2026-12-01',
      admissionStatus: 'Discharged',
      previousTreatmentPeriods: null,
    };
    const sqlEnc = compressAndEncryptAdmissionSql(
      buildDeterministicAdmissionSql(patientPayload),
      encKey,
    );
    const sidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: 'v1',
        encryptionKeyId: 'BSFARC01',
        archivedAtIso: '2026-12-02T00:00:00.000Z',
        patient: patientPayload,
        episode: null,
      },
      encKey,
    );

    const oldDate = new Date(Date.now() - 30 * 60 * 1000);
    const rows = new Map<string, Record<string, unknown>>([
      [
        'arc-archiving',
        {
          id: 'arc-archiving',
          patientId: 'BSF-PAT-ARC-1',
          patientName: 'Stale Archiving',
          archiveBucket: 'bsf-patient-admission-archive-preprod',
          archiveKey: 'k-arc',
          sidecarKey: 'k-arc-sidecar',
          archiveStatus: AdmissionArchiveStatus.ARCHIVING,
          errorMessage: null,
          updatedAt: oldDate,
        },
      ],
      [
        'arc-rp-committed',
        {
          id: 'arc-rp-committed',
          patientId: 'BSF-PAT-COM-1',
          patientName: 'Already Committed',
          archiveBucket: 'bsf-patient-admission-archive-preprod',
          archiveKey: 'k-com',
          sidecarKey: 'k-com-sidecar',
          archiveStatus: AdmissionArchiveStatus.RESTORE_PENDING,
          errorMessage: formatRestorePendingMarker('readmission', 0),
          restoredAt: null,
          restoredById: null,
          updatedAt: oldDate,
        },
      ],
      [
        'arc-rp-conflict',
        {
          id: 'arc-rp-conflict',
          patientId: 'BSF-PAT-CONF-1',
          patientName: 'Name Conflict',
          archiveBucket: 'bsf-patient-admission-archive-preprod',
          archiveKey: 'k-conf',
          sidecarKey: 'k-conf-sidecar',
          archiveStatus: AdmissionArchiveStatus.RESTORE_PENDING,
          errorMessage: formatRestorePendingMarker('readmission', 0),
          updatedAt: oldDate,
        },
      ],
      [
        'arc-rp-retry',
        {
          id: 'arc-rp-retry',
          episodeId: 'ep-auto-1',
          patientId: 'BSF-PAT-AUTO-1',
          patientName: 'Auto Retry Patient',
          admissionDate: new Date('2026-11-01T00:00:00.000Z'),
          dischargeDate: new Date('2026-12-01T00:00:00.000Z'),
          archiveBucket: 'bsf-patient-admission-archive-preprod',
          archiveKey: 'k-auto',
          sidecarKey: 'k-auto-sidecar',
          archiveStatus: AdmissionArchiveStatus.RESTORE_PENDING,
          archiveChecksumSha256: sqlEnc.encryptedSha256,
          sidecarChecksumSha256: sidecarEnc.encryptedSha256,
          errorMessage: formatRestorePendingMarker('exact', 1),
          restoredById: ACTOR.id,
          updatedAt: oldDate,
        },
      ],
      [
        'arc-b2-pending',
        {
          id: 'arc-b2-pending',
          patientId: 'BSF-PAT-B2-1',
          patientName: 'Pending B2 Cleanup',
          archiveBucket: 'bsf-patient-admission-archive-preprod',
          archiveKey: 'k-b2-ok',
          sidecarKey: 'k-b2-ok-sidecar',
          archiveStatus: AdmissionArchiveStatus.RESTORED,
          errorMessage: formatB2CleanupPendingMarker(1, [
            { key: 'k-b2-ok', error: 'Transient 500' },
          ]),
          updatedAt: oldDate,
        },
      ],
      [
        'arc-b2-exhausted',
        {
          id: 'arc-b2-exhausted',
          patientId: 'BSF-PAT-B2-2',
          patientName: 'Exhausted B2 Cleanup',
          archiveBucket: 'bsf-patient-admission-archive-preprod',
          archiveKey: 'k-b2-fail',
          sidecarKey: null,
          archiveStatus: AdmissionArchiveStatus.RESTORED,
          errorMessage: formatB2CleanupPendingMarker(MAX_AUTO_B2_CLEANUP_RETRIES, [
            { key: 'k-b2-fail', error: 'AccessDenied' },
          ]),
          updatedAt: oldDate,
        },
      ],
    ]);

    const activePatients = new Map<
      string,
      { patientName: string; patientId: string }
    >([
      [
        'Already Committed',
        { patientName: 'Already Committed', patientId: 'BSF-PAT-COM-1' },
      ],
      [
        'Name Conflict',
        { patientName: 'Name Conflict', patientId: 'BSF-PAT-DIFFERENT' },
      ],
    ]);

    const prisma = {
      patientArchiveIndex: {
        findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          const all = [...rows.values()];
          return all.filter((r) => {
            if (where.archiveStatus && r.archiveStatus !== where.archiveStatus) {
              return false;
            }
            const errFilter = where.errorMessage as
              | { startsWith?: string }
              | undefined;
            if (errFilter?.startsWith) {
              return (
                typeof r.errorMessage === 'string' &&
                r.errorMessage.startsWith(errFilter.startsWith)
              );
            }
            return true;
          });
        }),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          rows.get(where.id) ?? null,
        ),
        update: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) => {
            const updated = { ...rows.get(where.id)!, ...data };
            rows.set(where.id, updated);
            return updated;
          },
        ),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string | { in: string[] } };
            data: Record<string, unknown>;
          }) => {
            const ids =
              typeof where.id === 'string' ? [where.id] : where.id.in;
            let count = 0;
            for (const id of ids) {
              const cur = rows.get(id);
              if (cur) {
                rows.set(id, { ...cur, ...data });
                count += 1;
              }
            }
            return { count };
          },
        ),
      },
      patientAdmission: {
        findUnique: vi.fn(
          async ({ where }: { where: { patientName: string } }) =>
            activePatients.get(where.patientName) ?? null,
        ),
        create: vi.fn(async ({ data }: { data: { patientName: string; patientId: string } }) => {
          activePatients.set(data.patientName, {
            patientName: data.patientName,
            patientId: data.patientId,
          });
          return data;
        }),
      },
      patientFinanceProfile: {
        upsert: vi.fn().mockResolvedValue({ id: 'acct-auto-1' }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      admissionEpisode: {
        update: vi.fn().mockResolvedValue({}),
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
      downloadArchiveObject: vi.fn(async (_cfg, key: string) =>
        key.includes('sidecar')
          ? sidecarEnc.encryptedBuffer
          : sqlEnc.encryptedBuffer,
      ),
      deleteArchivePair: vi.fn(async (_cfg, keys) => ({
        deletedKeys: [keys.archiveKey, keys.sidecarKey].filter(Boolean),
        deletedVersionsCount: 2,
        failedKeys: [],
      })),
    } as unknown as AdmissionArchiveStorageService;

    const auditRecord = vi.fn().mockResolvedValue(undefined);
    const service = new AdmissionArchiveService(
      prisma,
      storage,
      { record: auditRecord } as unknown as AuditLogsService,
      {
        isLocked: vi.fn().mockResolvedValue(false),
        withLockOrThrow: vi.fn((_op, fn) =>
          fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() }),
        ),
        tryWithLock: vi.fn(async (_op, fn) => ({
          status: 'ACQUIRED',
          value: await fn({
            abortSignal: undefined,
            assertOwned: vi.fn(),
            setStage: vi.fn(),
          }),
        })),
      } as never,
    );

    const summary = await service.reconcilePendingArchives({ dryRun: false });
    expect(summary).toMatchObject({
      b2Configured: true,
      staleArchivingFound: 1,
      resetArchivingToFailedCount: 1,
      staleRestorePendingFound: 3,
      finalizedRestoredCount: 1,
      retriedRestoreCount: 1,
      failedRestoreCount: 1,
      b2CleanupPendingFound: 2,
      b2CleanupCompletedCount: 1,
      b2CleanupExhaustedCount: 1,
    });
    expect(rows.get('arc-archiving')!.archiveStatus).toBe(
      AdmissionArchiveStatus.FAILED,
    );
    expect(rows.get('arc-rp-committed')!.archiveStatus).toBe(
      AdmissionArchiveStatus.RESTORED,
    );
    expect(rows.get('arc-rp-committed')!.errorMessage).toBeNull();
    expect(rows.get('arc-rp-conflict')!.archiveStatus).toBe(
      AdmissionArchiveStatus.FAILED,
    );
    expect(rows.get('arc-rp-retry')!.archiveStatus).toBe(
      AdmissionArchiveStatus.RESTORED,
    );
    expect(rows.get('arc-b2-pending')!.errorMessage).toBeNull();
    expect(String(rows.get('arc-b2-exhausted')!.errorMessage)).toContain(
      B2_CLEANUP_FAILED_PREFIX,
    );
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ADMISSION_ARCHIVE_RESTORE_AUTO_RETRIED',
        metadata: expect.objectContaining({ mode: 'exact', retryAttempt: 2 }),
      }),
    );
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ADMISSION_ARCHIVE_B2_CLEANUP_COMPLETED',
      }),
    );
  });

  it('serves RESTORED archive dossiers from live active table, preserved episode snapshot, or throws clear NotFound without touching B2', async () => {
    const baseArchiveRow = {
      id: 'arc-restored-1',
      episodeId: 'ep-old-1',
      episode: { episodeSequence: 1 },
      patientId: 'BSF-PAT-2026-0901',
      patientName: 'Restored Patient',
      guardianName: 'Guardian',
      guardianPhoneNumber: '9876543210',
      admissionDate: new Date('2026-01-10T00:00:00.000Z'),
      dischargeDate: new Date('2026-02-10T00:00:00.000Z'),
      archiveBucket: 'bsf-archive-preprod',
      archiveKey: 'archives/preprod/2026/02/restored-1.sql.zst.enc',
      sidecarKey: 'archives/preprod/2026/02/restored-1.meta.json.enc',
      archiveStatus: AdmissionArchiveStatus.RESTORED,
      archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
      archivedAt: new Date('2026-02-15T00:00:00.000Z'),
      restoredAt: new Date('2026-03-01T00:00:00.000Z'),
      updatedAt: new Date('2026-03-01T00:00:00.000Z'),
      errorMessage: null,
    };

    const downloadSpy = vi.fn().mockRejectedValue(new Error('Should not hit B2'));
    const storage = {
      loadConfig: vi.fn().mockReturnValue({
        environment: 'preprod',
        bucket: 'bsf-archive-preprod',
        encryptionKey: Buffer.alloc(32, 7),
      }),
      downloadArchiveObject: downloadSpy,
    } as unknown as AdmissionArchiveStorageService;
    const auditRecord = vi.fn().mockResolvedValue(undefined);

    // 1. Exact restore: active row matches episodeId -> RESTORED_ACTIVE_TABLE
    const prismaExact = {
      patientArchiveIndex: {
        findUnique: vi.fn().mockResolvedValue(baseArchiveRow),
      },
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Restored Patient',
          patientId: 'BSF-PAT-2026-0901',
          currentEpisodeId: 'ep-old-1',
          admissionStatus: 'Discharged',
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const svcExact = new AdmissionArchiveService(
      prismaExact,
      storage,
      { record: auditRecord } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );
    const exactRes = await svcExact.viewArchiveDossier('arc-restored-1', ACTOR, {
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    expect(exactRes.source).toBe('RESTORED_ACTIVE_TABLE');
    expect(exactRes.liveTransactionsCount).toBe(0);
    expect(downloadSpy).not.toHaveBeenCalled();

    // 2. Readmission restore: active row has a newer currentEpisodeId -> RESTORED_EPISODE_SNAPSHOT
    const prismaReadmitted = {
      patientArchiveIndex: {
        findUnique: vi.fn().mockResolvedValue(baseArchiveRow),
      },
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Restored Patient',
          patientId: 'BSF-PAT-2026-0901',
          currentEpisodeId: 'ep-new-2',
          admissionStatus: 'Admitted',
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ep-old-1',
          episodeSequence: 1,
          admissionDate: new Date('2026-01-10T00:00:00.000Z'),
          dischargeDate: new Date('2026-02-10T00:00:00.000Z'),
          clinicalSnapshotJson: {
            patientName: 'Restored Patient',
            patientId: 'BSF-PAT-2026-0901',
            reasonForDischarge: 'Completed programme',
          },
        }),
      },
    } as unknown as PrismaService;

    const svcReadmitted = new AdmissionArchiveService(
      prismaReadmitted,
      storage,
      { record: auditRecord } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );
    const snapRes = await svcReadmitted.viewArchiveDossier(
      'arc-restored-1',
      ACTOR,
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(snapRes.source).toBe('RESTORED_EPISODE_SNAPSHOT');
    expect(snapRes.patient).toMatchObject({
      patientName: 'Restored Patient',
      reasonForDischarge: 'Completed programme',
    });
    expect(downloadSpy).not.toHaveBeenCalled();

    // 3. Restored with no active match and no episode snapshot -> clear NotFound, never hits B2
    const prismaGone = {
      patientArchiveIndex: {
        findUnique: vi.fn().mockResolvedValue(baseArchiveRow),
      },
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      admissionEpisode: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaService;

    const svcGone = new AdmissionArchiveService(
      prismaGone,
      storage,
      { record: auditRecord } as unknown as AuditLogsService,
      { withLockOrThrow: vi.fn((_op, fn) => fn({ abortSignal: undefined, assertOwned: vi.fn(), setStage: vi.fn() })) } as never,
    );
    await expect(
      svcGone.viewArchiveDossier('arc-restored-1', ACTOR, {
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(/already been restored.*permanently deleted/i);
    expect(downloadSpy).not.toHaveBeenCalled();
  });
});
