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
    // Archive step updated each episode to inactive (3 times across ep-1, ep-2, ep-3);
    // restore step MUST NOT reactivate an archived episode.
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
    expect(createdAdmissions[2].currentEpisodeId).toBe('ep-3');
    expect(createdAdmissions[2].previousTreatmentPeriods).toHaveLength(2);
    // Re-archiving across multiple treatment episodes MUST keep strictly 1 index entry per patient
    expect(indexRows.size).toBe(1);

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
      archiveStatus: AdmissionArchiveStatus.ARCHIVED,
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
});
