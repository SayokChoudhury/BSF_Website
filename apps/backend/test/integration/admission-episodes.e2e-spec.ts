import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { AdmissionArchiveStatus } from '../../src/generated/prisma/client.js';
import {
  ARCHIVE_ENCRYPTION_KEY_ID,
  ARCHIVE_FORMAT_VERSION,
  buildDeterministicAdmissionSql,
  compressAndEncryptAdmissionSql,
  encryptArchiveSidecar,
  parseAdmissionArchiveEncryptionKey,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Admission Episodes & Prior History (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const archiveBucket = 'bsf-patient-admission-archive-preprod';
  const archiveEncKeyHex =
    'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  const encKeyBuf = parseAdmissionArchiveEncryptionKey(archiveEncKeyHex);
  const inMemoryB2 = new Map<string, Buffer>();

  const users = {
    ADMIN: 'e2e-ep-admin@bsf.local',
    ENQUIRY_MANAGER: 'e2e-ep-em@bsf.local',
  };
  const password = 'EpisodeE2ePassword@123';
  const sessions = {} as Record<
    keyof typeof users,
    { cookies: string[]; csrf: string }
  >;

  const currentPatientName = 'E2E EP Current Multi Patient';
  const currentPatientId = 'BSF-PAT-2026-9901';
  const archivedPatientName = 'E2E EP Archived History Patient';
  const archivedPatientId = 'BSF-PAT-2025-9902';
  const readmitPatientName = 'E2E EP Readmitted Snapshot Patient';
  const readmitPatientId = 'BSF-PAT-2025-9903';
  const allPatientNames = [
    currentPatientName,
    archivedPatientName,
    readmitPatientName,
  ];
  const allPatientIds = [
    currentPatientId,
    archivedPatientId,
    readmitPatientId,
  ];

  async function cleanupSynthetic() {
    await prisma.admissionArchiveOperation.deleteMany({
      where: { patientId: { in: allPatientIds } },
    });
    await prisma.patientArchiveIndex.deleteMany({
      where: { patientId: { in: allPatientIds } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: { in: allPatientNames } },
    });
    await prisma.admissionEpisode.deleteMany({
      where: { patientId: { in: allPatientIds } },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientId: { in: allPatientIds } },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: Object.values(users) } },
    });
  }

  beforeAll(async () => {
    process.env.ADMISSION_ARCHIVE_S3_BUCKET = archiveBucket;
    process.env.ADMISSION_ARCHIVE_ENCRYPTION_KEY = archiveEncKeyHex;

    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const mockArchiveStorage = {
      loadConfig: () => ({
        environment: 'preprod' as const,
        bucket: archiveBucket,
        endpoint: 'https://s3.us-east-005.backblazeb2.com',
        region: 'us-east-005',
        accessKeyId: 'mock-key',
        secretAccessKey: 'mock-secret',
        encryptionKey: encKeyBuf,
      }),
      listArchiveKeysByPrefix: async (_cfg: unknown, prefix: string) =>
        [...inMemoryB2.keys()].filter((k) => k.startsWith(prefix)),
      downloadArchiveObjectIfExists: async (_cfg: unknown, key: string) =>
        inMemoryB2.get(key) ?? null,
      downloadArchiveObject: async (_cfg: unknown, key: string) => {
        const buf = inMemoryB2.get(key);
        if (!buf) {
          throw Object.assign(new Error(`NoSuchKey: ${key}`), {
            name: 'NoSuchKey',
            $metadata: { httpStatusCode: 404 },
          });
        }
        return buf;
      },
      archiveObjectExists: async (_cfg: unknown, key: string) =>
        inMemoryB2.has(key),
      uploadArchivePair: async (
        _cfg: unknown,
        payload: {
          archiveKey: string;
          archiveBuffer: Buffer;
          sidecarKey: string;
          sidecarBuffer: Buffer;
        },
      ) => {
        inMemoryB2.set(payload.archiveKey, payload.archiveBuffer);
        inMemoryB2.set(payload.sidecarKey, payload.sidecarBuffer);
      },
      deleteArchivePair: async (
        _cfg: unknown,
        keys: { archiveKey?: string | null; sidecarKey?: string | null },
      ) => {
        const deletedKeys: string[] = [];
        if (keys.archiveKey && inMemoryB2.delete(keys.archiveKey)) {
          deletedKeys.push(keys.archiveKey);
        }
        if (keys.sidecarKey && inMemoryB2.delete(keys.sidecarKey)) {
          deletedKeys.push(keys.sidecarKey);
        }
        return {
          deletedKeys,
          deletedVersionsCount: deletedKeys.length,
          failedKeys: [],
        };
      },
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AdmissionArchiveStorageService)
      .useValue(mockArchiveStorage)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    prisma = moduleFixture.get(PrismaService);
    await app.init();

    await cleanupSynthetic();

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    for (const [roleName, email] of Object.entries(users) as Array<
      [keyof typeof users, string]
    >) {
      const role = await prisma.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      const user = await prisma.adminUser.create({
        data: {
          email,
          fullName: `E2E EP ${roleName}`,
          passwordHash,
          isActive: true,
        },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId: role.id },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'supertest-episodes-e2e')
        .send({ email, password })
        .expect(200);
      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      sessions[roleName] = { cookies, csrf: extractCsrfValue(cookies) };
    }
  }, 60_000);

  afterAll(async () => {
    inMemoryB2.clear();
    if (prisma) {
      await cleanupSynthetic();
    }
    if (app) {
      await app.close();
    }
  });

  it('enforces auth, RBAC, UUID validation, and matches /episodes routes before :patientName', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/episodes')
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/episodes')
      .set('Cookie', sessions.ENQUIRY_MANAGER.cookies)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions/episodes/sync-all')
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ENQUIRY_MANAGER.cookies)
      .set('X-CSRF-Token', sessions.ENQUIRY_MANAGER.csrf)
      .send({})
      .expect(403);

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/episodes')
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(Array.isArray(listRes.body.data.items)).toBe(true);
    expect(typeof listRes.body.data.summary.totalEpisodes).toBe('number');

    await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/episodes/not-a-uuid')
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(422);

    await request(app.getHttpServer())
      .get(
        '/api/v1/admin/admissions/episodes/00000000-0000-4000-8000-000000000000',
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(404);
  });

  it('creates chronological episodes for a current patient with out-of-order prior history, supports editing/adding, and syncs back to patient_admissions', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        patientName: currentPatientName,
        patientId: currentPatientId,
        admissionDate: '2026-01-10',
        admissionStatus: 'Admitted',
        admissionType: 'Voluntary',
        assignedCounsellor: 'Dr. Current',
        assignedRoomBedNo: 'Room 301',
        mainAddiction: 'Alcohol',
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
      })
      .expect(201);

    // Fetch patient episodes -> strictly chronological 1..3
    const epRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${currentPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);

    expect(epRes.body.data.patient.isArchived).toBe(false);
    expect(epRes.body.data.patient.totalEpisodes).toBe(3);
    expect(epRes.body.data.patient.historicalEpisodesCount).toBe(2);

    const episodes = epRes.body.data.episodes as Array<Record<string, unknown>>;
    expect(episodes.map((e) => e.episodeSequence)).toEqual([1, 2, 3]);
    expect(episodes.map((e) => e.admissionDate)).toEqual([
      '2024-02-01',
      '2025-05-01',
      '2026-01-10',
    ]);
    expect(episodes[0]).toMatchObject({
      isHistorical: true,
      isCurrentActive: false,
      totalTreatmentDays: 61,
      reasonForDischarge: 'Completed 60-day stay',
      source: 'PREVIOUS_PERIOD_BACKFILL',
    });
    expect(episodes[1]).toMatchObject({
      isHistorical: true,
      isCurrentActive: false,
      totalTreatmentDays: 62,
      reasonForDischarge: 'Family request',
    });
    expect(episodes[2]).toMatchObject({
      isHistorical: false,
      isCurrentActive: true,
      assignedCounsellor: 'Dr. Current',
      assignedRoomBedNo: 'Room 301',
    });

    const ep1Id = String(episodes[0].id);
    const ep3Id = String(episodes[2].id);

    // Edit historical Episode #1 -> persists & syncs back to active patient_admissions.previousTreatmentPeriods
    const patchHist = await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/episodes/${ep1Id}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        reasonForDischarge: 'Updated completion note',
        assignedCounsellor: 'Dr. History',
        doctorFinalRemarks: 'Stable vitals at discharge',
        medicationRecords: 'Tab Thiamine 100mg OD',
        clinicalSnapshotJson: {
          allergies: 'Penicillin',
          withdrawalSymptoms: 'Mild tremors',
        },
      })
      .expect(200);

    expect(patchHist.body.data).toMatchObject({
      id: ep1Id,
      reasonForDischarge: 'Updated completion note',
      assignedCounsellor: 'Dr. History',
      doctorFinalRemarks: 'Stable vitals at discharge',
      medicationRecords: 'Tab Thiamine 100mg OD',
      clinicalSnapshotJson: {
        allergies: 'Penicillin',
        withdrawalSymptoms: 'Mild tremors',
      },
    });

    const activeRowAfterHistEdit = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: currentPatientName },
    });
    expect(activeRowAfterHistEdit.previousTreatmentPeriods).toEqual([
      {
        admissionDate: '2024-02-01',
        dischargeDate: '2024-04-01',
        totalTreatmentDays: 61,
        reasonForDischarge: 'Updated completion note',
      },
      {
        admissionDate: '2025-05-01',
        dischargeDate: '2025-07-01',
        totalTreatmentDays: 62,
        reasonForDischarge: 'Family request',
      },
    ]);

    // Reject invalid dates on PATCH
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/episodes/${ep1Id}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        admissionDate: '2024-05-10',
        dischargeDate: '2024-04-01',
      })
      .expect(400);

    // Add an even earlier manual historical episode -> triggers 2-phase resequencing in Postgres!
    const createManual = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${currentPatientId}/episodes`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        admissionDate: '2023-03-01',
        dischargeDate: '2023-04-15',
        admissionStatus: 'Discharged',
        reasonForDischarge: 'Initial detox completed',
        assignedCounsellor: 'Dr. Early',
      })
      .expect(201);

    expect(createManual.body.data).toMatchObject({
      episodeSequence: 1,
      totalTreatmentDays: 46,
      source: 'MANUAL_ENTRY',
      isHistorical: true,
    });

    // Verify existing episode UUIDs were preserved across resequencing!
    const reseqRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${currentPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    const afterSeq = reseqRes.body.data.episodes as Array<Record<string, unknown>>;
    expect(afterSeq.map((e) => e.episodeSequence)).toEqual([1, 2, 3, 4]);
    expect(afterSeq[1].id).toBe(ep1Id);
    expect(afterSeq[3].id).toBe(ep3Id);

    // Editing the current active episode syncs back to patient_admissions
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/episodes/${ep3Id}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        assignedCounsellor: 'Dr. Updated Current',
        assignedRoomBedNo: 'Room 402',
      })
      .expect(200);

    const activeRowAfterCurrEdit = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: currentPatientName },
    });
    expect(activeRowAfterCurrEdit.assignedCounsellor).toBe('Dr. Updated Current');
    expect(activeRowAfterCurrEdit.assignedRoomBedNo).toBe('Room 402');

    // Syncing again is idempotent (no duplicate rows created)
    const syncAgain = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${currentPatientId}/episodes/sync`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({})
      .expect(201);
    expect(syncAgain.body.data.episodesCreated).toBe(0);
  });

  it('syncs and edits previous admission history for an archived patient via encrypted B2 sidecar', async () => {
    const profile = await prisma.patientFinanceProfile.create({
      data: {
        patientId: archivedPatientId,
        patientName: archivedPatientName,
        admissionStatus: 'Discharged',
        admissionDate: new Date('2025-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-08-01T00:00:00.000Z'),
      },
    });
    const archEp = await prisma.admissionEpisode.create({
      data: {
        patientAccountId: profile.id,
        patientId: archivedPatientId,
        patientName: archivedPatientName,
        admissionDate: new Date('2025-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-08-01T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        episodeSequence: 1,
        isCurrentActive: false,
      },
    });

    const patientPayload = {
      patientName: archivedPatientName,
      patientId: archivedPatientId,
      admissionDate: '2025-06-01',
      dischargeDate: '2025-08-01',
      admissionStatus: 'Discharged',
      totalTreatmentDays: 62,
      reasonForDischarge: 'Graduated programme',
      doctorFinalRemarks: 'Cleared for home care',
      allergies: 'Dust',
      currentEpisodeId: archEp.id,
      previousTreatmentPeriods: [
        {
          admissionDate: '2023-09-01',
          dischargeDate: '2023-10-15',
          totalTreatmentDays: 45,
          reasonForDischarge: 'Archived prior stay',
        },
      ],
    };
    const sidecarKey = `archives/preprod/2025/08/${archivedPatientId}/metadata_ep1.json.enc`;
    const sqlKey = `archives/preprod/2025/08/${archivedPatientId}/admission_ep1.sql.zst.enc`;
    const sqlEnc = compressAndEncryptAdmissionSql(
      buildDeterministicAdmissionSql(patientPayload),
      encKeyBuf,
    );
    const sidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
        encryptionKeyId: ARCHIVE_ENCRYPTION_KEY_ID,
        archivedAtIso: '2025-08-02T00:00:00.000Z',
        patient: patientPayload,
        episode: {
          id: archEp.id,
          episodeSequence: 1,
          admissionDate: '2025-06-01',
          dischargeDate: '2025-08-01',
        },
      },
      encKeyBuf,
    );
    inMemoryB2.set(sqlKey, sqlEnc.encryptedBuffer);
    inMemoryB2.set(sidecarKey, sidecarEnc.encryptedBuffer);

    await prisma.patientArchiveIndex.create({
      data: {
        patientAccountId: profile.id,
        episodeId: archEp.id,
        patientId: archivedPatientId,
        patientName: archivedPatientName,
        admissionDate: new Date('2025-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-08-01T00:00:00.000Z'),
        archiveBucket: archiveBucket,
        archiveKey: sqlKey,
        sidecarKey,
        archiveStatus: AdmissionArchiveStatus.ARCHIVED,
        archiveChecksumSha256: sqlEnc.encryptedSha256,
        sidecarChecksumSha256: sidecarEnc.encryptedSha256,
        archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
        encryptionKeyId: ARCHIVE_ENCRYPTION_KEY_ID,
        archivedAt: new Date('2025-08-02T00:00:00.000Z'),
      },
    });

    // Sync archived patient episodes from encrypted sidecar
    const syncRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${archivedPatientId}/episodes/sync`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({})
      .expect(201);

    expect(syncRes.body.data.archivesScanned).toBe(1);
    expect(syncRes.body.data.episodesCreated).toBe(1);

    const epList = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${archivedPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);

    expect(epList.body.data.patient.isArchived).toBe(true);
    expect(epList.body.data.episodes).toHaveLength(2);
    expect(epList.body.data.episodes[0]).toMatchObject({
      episodeSequence: 1,
      admissionDate: '2023-09-01',
      dischargeDate: '2023-10-15',
      source: 'ARCHIVE_SYNC',
      isHistorical: true,
      isPatientArchived: true,
    });
    expect(epList.body.data.episodes[1]).toMatchObject({
      id: archEp.id,
      episodeSequence: 2,
      doctorFinalRemarks: 'Cleared for home care',
      clinicalSnapshotJson: expect.objectContaining({ allergies: 'Dust' }),
    });

    // Default list (cohort=all, no search) hides archived-only patients while keeping KPI counts global
    const defaultList = await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/episodes?cohort=all&limit=100')
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    const defaultIds = new Set(
      (defaultList.body.data.items as Array<{ patientId: string }>).map(
        (i) => i.patientId,
      ),
    );
    expect(defaultIds.has(archivedPatientId)).toBe(false);
    expect(defaultList.body.data.summary.archivedPatientEpisodes).toBeGreaterThanOrEqual(2);

    // Searching by ID finds archived patients under cohort=all
    const searchArch = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/episodes?cohort=all&search=${encodeURIComponent(archivedPatientId)}`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(searchArch.body.data.items).toHaveLength(2);

    // Verify archived cohort filter works
    const archFilter = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/episodes?cohort=archived&search=${encodeURIComponent(archivedPatientId)}`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(archFilter.body.data.items).toHaveLength(2);

    // Reject overlapping previous episode creation with 400
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${archivedPatientId}/episodes`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        admissionDate: '2023-10-15',
        dischargeDate: '2023-11-15',
        admissionStatus: 'Discharged',
      })
      .expect(400);

    // Edit the archived patient's historical episode directly -> replaces B2 archive object & deletes old keys
    const priorEpId = String(epList.body.data.episodes[0].id);
    const editRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/episodes/${priorEpId}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        aftercarePlan: 'Monthly outpatient check-in',
        counsellorFinalRemarks: 'Cooperative family support',
      })
      .expect(200);

    expect(editRes.body.data).toMatchObject({
      aftercarePlan: 'Monthly outpatient check-in',
      counsellorFinalRemarks: 'Cooperative family support',
    });

    const refreshedArchive = await prisma.patientArchiveIndex.findFirstOrThrow({
      where: { patientAccountId: profile.id, archiveStatus: AdmissionArchiveStatus.ARCHIVED },
    });
    expect(refreshedArchive.archiveKey).not.toBe(sqlKey);
    expect(refreshedArchive.archiveKey).toContain('_r');
    expect(inMemoryB2.has(refreshedArchive.archiveKey)).toBe(true);
    expect(inMemoryB2.has(refreshedArchive.sidecarKey!)).toBe(true);
    expect(inMemoryB2.has(sqlKey)).toBe(false);
    expect(inMemoryB2.has(sidecarKey)).toBe(false);

    // Adding a NEWER episode promotes it as primary for View Dossier & replaces B2 again
    const oldReplacedKey = refreshedArchive.archiveKey;
    const oldReplacedSidecar = refreshedArchive.sidecarKey!;
    const newerEpRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${archivedPatientId}/episodes`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        admissionDate: '2025-10-01',
        dischargeDate: '2025-11-15',
        admissionStatus: 'Discharged',
        assignedCounsellor: 'Dr. Latest',
        assignedRoomBedNo: 'Room 309',
        reasonForDischarge: 'Completed newer treatment stay',
        doctorFinalRemarks: 'Latest episode doctor remarks',
        clinicalSnapshotJson: {
          allergies: 'Peanuts (updated)',
          doctorFinalRemarks: 'Latest episode doctor remarks',
        },
      })
      .expect(201);

    const latestArchive = await prisma.patientArchiveIndex.findFirstOrThrow({
      where: { patientAccountId: profile.id, archiveStatus: AdmissionArchiveStatus.ARCHIVED },
    });
    expect(latestArchive.episodeId).toBe(newerEpRes.body.data.id);
    expect(latestArchive.admissionDate.toISOString().slice(0, 10)).toBe('2025-10-01');
    expect(latestArchive.dischargeDate.toISOString().slice(0, 10)).toBe('2025-11-15');
    expect(latestArchive.archiveKey).not.toBe(oldReplacedKey);
    expect(inMemoryB2.has(oldReplacedKey)).toBe(false);
    expect(inMemoryB2.has(oldReplacedSidecar)).toBe(false);

    // View Dossier serves the NEWEST episode's primary details & clinical snapshot
    const dossierRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/archives/${latestArchive.id}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);

    expect(dossierRes.body.data.source).toBe('B2_ENCRYPTED_SIDECAR');
    expect(dossierRes.body.data.patient).toMatchObject({
      admissionDate: '2025-10-01',
      dischargeDate: '2025-11-15',
      assignedCounsellor: 'Dr. Latest',
      assignedRoomBedNo: 'Room 309',
      reasonForDischarge: 'Completed newer treatment stay',
      doctorFinalRemarks: 'Latest episode doctor remarks',
      allergies: 'Peanuts (updated)',
      currentEpisodeId: newerEpRes.body.data.id,
    });
    expect(dossierRes.body.data.patient.previousTreatmentPeriods).toHaveLength(2);
  });

  it('preserves full prior admission snapshot & earlier periods as separate episodes when readmitting from archive', async () => {
    const profile = await prisma.patientFinanceProfile.create({
      data: {
        patientId: readmitPatientId,
        patientName: readmitPatientName,
        admissionStatus: 'Discharged',
        admissionDate: new Date('2025-01-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
      },
    });
    const priorEp = await prisma.admissionEpisode.create({
      data: {
        patientAccountId: profile.id,
        patientId: readmitPatientId,
        patientName: readmitPatientName,
        admissionDate: new Date('2025-01-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
        admissionStatus: 'Discharged',
        episodeSequence: 1,
        isCurrentActive: false,
      },
    });

    const patientPayload = {
      patientName: readmitPatientName,
      patientId: readmitPatientId,
      admissionDate: '2025-01-01',
      dischargeDate: '2025-03-01',
      admissionStatus: 'Discharged',
      totalTreatmentDays: 60,
      allergies: 'Sulfa drugs',
      currentMedications: 'Tab B-Complex OD',
      medicationRecords: 'Episode 1 medication chart',
      reasonForDischarge: 'Completed treatment',
      doctorFinalRemarks: 'Good initial recovery',
      assignedRoomBedNo: 'Room 101',
      assignedCounsellor: 'Dr. First',
      currentEpisodeId: priorEp.id,
      previousTreatmentPeriods: [
        {
          admissionDate: '2023-11-01',
          dischargeDate: '2023-12-15',
          totalTreatmentDays: 45,
          reasonForDischarge: 'First historic stay',
        },
      ],
    };
    const sqlKey = `archives/preprod/2025/03/${readmitPatientId}/admission_ep1.sql.zst.enc`;
    const sidecarKey = `archives/preprod/2025/03/${readmitPatientId}/metadata_ep1.json.enc`;
    const sqlEnc = compressAndEncryptAdmissionSql(
      buildDeterministicAdmissionSql(patientPayload),
      encKeyBuf,
    );
    const sidecarEnc = encryptArchiveSidecar(
      {
        archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
        encryptionKeyId: ARCHIVE_ENCRYPTION_KEY_ID,
        archivedAtIso: '2025-03-02T00:00:00.000Z',
        patient: patientPayload,
        episode: {
          id: priorEp.id,
          episodeSequence: 1,
          admissionDate: '2025-01-01',
          dischargeDate: '2025-03-01',
        },
      },
      encKeyBuf,
    );
    inMemoryB2.set(sqlKey, sqlEnc.encryptedBuffer);
    inMemoryB2.set(sidecarKey, sidecarEnc.encryptedBuffer);

    const archiveRow = await prisma.patientArchiveIndex.create({
      data: {
        patientAccountId: profile.id,
        episodeId: priorEp.id,
        patientId: readmitPatientId,
        patientName: readmitPatientName,
        admissionDate: new Date('2025-01-01T00:00:00.000Z'),
        dischargeDate: new Date('2025-03-01T00:00:00.000Z'),
        archiveBucket: archiveBucket,
        archiveKey: sqlKey,
        sidecarKey,
        archiveStatus: AdmissionArchiveStatus.ARCHIVED,
        archiveChecksumSha256: sqlEnc.encryptedSha256,
        sidecarChecksumSha256: sidecarEnc.encryptedSha256,
        archiveFormatVersion: ARCHIVE_FORMAT_VERSION,
        encryptionKeyId: ARCHIVE_ENCRYPTION_KEY_ID,
        archivedAt: new Date('2025-03-02T00:00:00.000Z'),
      },
    });

    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/archives/${archiveRow.id}/restore`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        mode: 'readmission',
        readmissionDate: '2025-09-01',
        allergiesConfirmed: true,
        assignedRoomBedNo: 'Room 205',
        assignedCounsellor: 'Dr. Second',
      })
      .expect(201);

    const epRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${readmitPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);

    expect(epRes.body.data.patient.isArchived).toBe(false);
    const eps = epRes.body.data.episodes as Array<Record<string, unknown>>;
    expect(eps).toHaveLength(3);
    expect(eps.map((e) => e.episodeSequence)).toEqual([1, 2, 3]);
    expect(eps.map((e) => e.admissionDate)).toEqual([
      '2023-11-01',
      '2025-01-01',
      '2025-09-01',
    ]);

    expect(eps[0]).toMatchObject({
      isHistorical: true,
      isCurrentActive: false,
      reasonForDischarge: 'First historic stay',
    });
    expect(eps[1]).toMatchObject({
      id: priorEp.id,
      isHistorical: true,
      isCurrentActive: false,
      source: 'READMISSION_SNAPSHOT',
      doctorFinalRemarks: 'Good initial recovery',
      clinicalSnapshotJson: expect.objectContaining({
        allergies: 'Sulfa drugs',
        currentMedications: 'Tab B-Complex OD',
      }),
    });
    expect(eps[2]).toMatchObject({
      isHistorical: false,
      isCurrentActive: true,
      admissionStatus: 'Admitted',
      assignedRoomBedNo: 'Room 205',
      assignedCounsellor: 'Dr. Second',
    });

    // Multi-episode filter includes all 3 test patients
    const multiRes = await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/episodes?cohort=multi_episode&limit=100')
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    const returnedIds = new Set(
      (multiRes.body.data.items as Array<{ patientId: string }>).map(
        (i) => i.patientId,
      ),
    );
    expect(returnedIds.has(currentPatientId)).toBe(true);
    expect(returnedIds.has(archivedPatientId)).toBe(true);
    expect(returnedIds.has(readmitPatientId)).toBe(true);

    // sync-all endpoint completes cleanly & idempotently
    const syncAllRes = await request(app.getHttpServer())
      .post('/api/v1/admin/admissions/episodes/sync-all')
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({})
      .expect(201);
    expect(syncAllRes.body.data.episodesCreated).toBe(0);

    // RBAC: ENQUIRY_MANAGER cannot delete episodes
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/admissions/episodes/${String(eps[0].id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ENQUIRY_MANAGER.cookies)
      .set('X-CSRF-Token', sessions.ENQUIRY_MANAGER.csrf)
      .expect(403);

    // Delete mistaken historical episode #1 -> syncs patient_admissions & resequences remaining [1, 2]
    const deleteRes = await request(app.getHttpServer())
      .delete(`/api/v1/admin/admissions/episodes/${String(eps[0].id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);
    expect(deleteRes.body.data).toMatchObject({
      deleted: true,
      id: eps[0].id,
      patientId: readmitPatientId,
      remainingEpisodesCount: 2,
    });

    const afterDelEpRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${readmitPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    const afterDelEps = afterDelEpRes.body.data.episodes as Array<{
      id: string;
      episodeSequence: number;
      admissionDate: string;
    }>;
    expect(afterDelEps.map((e) => e.episodeSequence)).toEqual([1, 2]);
    expect(afterDelEps.map((e) => e.admissionDate)).toEqual([
      '2025-01-01',
      '2025-09-01',
    ]);

    const readmitDossierRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodeURIComponent(readmitPatientName)}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(readmitDossierRes.body.data.previousTreatmentPeriods).toHaveLength(1);
    expect(readmitDossierRes.body.data.previousTreatmentPeriods[0].admissionDate).toBe(
      '2025-01-01',
    );

    // Audit log recorded
    const deleteAudit = await prisma.auditLog.findFirst({
      where: {
        action: 'ADMISSION_EPISODE_DELETED',
        resourceType: 'ADMISSION_EPISODE',
        resourceId: String(eps[0].id),
      },
    });
    expect(deleteAudit).not.toBeNull();

    // Deleting a previous period via Edit Dossier PATCH is blocked (must use DELETE /episodes/:id)
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(readmitPatientName)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({ previousTreatmentPeriods: [] })
      .expect(400);

    // Explicitly delete the remaining historical episode via DELETE /episodes/:id
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/admissions/episodes/${String(afterDelEps[0].id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);

    const afterPruneRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${readmitPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(afterPruneRes.body.data.episodes).toHaveLength(1);
    expect(afterPruneRes.body.data.episodes[0].admissionDate).toBe('2025-09-01');

    // Guard: deleting the ONLY remaining episode delegates to Permanent Patient Delete (SUPER_ADMIN admission:delete only)
    await request(app.getHttpServer())
      .delete(
        `/api/v1/admin/admissions/episodes/${String(afterPruneRes.body.data.episodes[0].id)}`,
      )
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(403);

    // Syncing again does NOT resurrect deleted episodes
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions/episodes/sync-all')
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({})
      .expect(201);
    const afterResyncRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${readmitPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(afterResyncRes.body.data.episodes).toHaveLength(1);

    // Archived patient: deleting a non-archived historical episode succeeds & rebuilds B2,
    // AND deleting the primary ARCHIVED episode (when other episodes remain) also succeeds,
    // promotes the next newest episode as primary, replaces the B2 object pair, and removes the old B2 objects.
    const archEpList = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${archivedPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    const archEps = archEpList.body.data.episodes as Array<{
      id: string;
      hasArchiveRecord: boolean;
      archiveStatus: string | null;
      isHistorical: boolean;
      admissionDate: string;
    }>;
    const lockedArchEp = archEps.find((e) => e.archiveStatus === 'ARCHIVED');
    const deletableArchHistEp = archEps.find((e) => e.isHistorical && !e.hasArchiveRecord);
    expect(lockedArchEp).toBeDefined();
    expect(deletableArchHistEp).toBeDefined();

    const beforeCount = archEps.length;
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/admissions/episodes/${deletableArchHistEp!.id}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);

    const activeArch = await prisma.patientArchiveIndex.findFirstOrThrow({
      where: { patientId: archivedPatientId, archiveStatus: AdmissionArchiveStatus.ARCHIVED },
    });
    const rebuiltDossier = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/archives/${activeArch.id}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(rebuiltDossier.body.data.patient.previousTreatmentPeriods).toHaveLength(
      beforeCount - 2,
    );

    // Delete the primary newer ARCHIVED episode -> promotes the remaining episode & replaces B2 pair
    const keyBeforePrimaryDelete = activeArch.archiveKey;
    const sidecarBeforePrimaryDelete = activeArch.sidecarKey!;
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/admissions/episodes/${lockedArchEp!.id}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);

    const promotedArch = await prisma.patientArchiveIndex.findFirstOrThrow({
      where: { patientId: archivedPatientId, archiveStatus: AdmissionArchiveStatus.ARCHIVED },
    });
    expect(promotedArch.episodeId).not.toBe(lockedArchEp!.id);
    expect(promotedArch.archiveKey).not.toBe(keyBeforePrimaryDelete);
    expect(inMemoryB2.has(keyBeforePrimaryDelete)).toBe(false);
    expect(inMemoryB2.has(sidecarBeforePrimaryDelete)).toBe(false);
    expect(inMemoryB2.has(promotedArch.archiveKey)).toBe(true);

    const finalArchList = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${archivedPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(finalArchList.body.data.episodes).toHaveLength(1);
    expect(finalArchList.body.data.episodes[0].episodeSequence).toBe(1);
    expect(finalArchList.body.data.episodes[0].isHistorical).toBe(false);

    // Deleting the sole remaining episode of an archived patient delegates to Permanent Patient Delete (403 for non-SUPER_ADMIN)
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/admissions/episodes/${String(finalArchList.body.data.episodes[0].id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(403);
  });

  it('blocks open episodes on archived patients (HIGH-A4), blocks deleting active current episode with missing predecessor snapshot (HIGH-A7), and syncs episodes on rename (HIGH-A8)', async () => {
    // HIGH-A4: Creating an open non-Discharged episode on an archived patient returns 409 Conflict
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${archivedPatientId}/episodes`)
      .set('Origin', trustedOrigin)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(409);

    // HIGH-A7: Active patient whose preceding historical episode lacks clinicalSnapshotJson blocks deleting current episode
    const curListRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${currentPatientId}/episodes`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    const curEpisodes = curListRes.body.data.episodes as Array<{
      id: string;
      isCurrentActive: boolean;
      episodeSequence: number;
    }>;
    const latestCurEp = curEpisodes[curEpisodes.length - 1]!;
    const prevCurEp = curEpisodes[curEpisodes.length - 2];
    if (prevCurEp) {
      await prisma.$executeRaw`UPDATE admission_episodes SET clinical_snapshot_json = NULL WHERE id = ${prevCurEp.id}::uuid`;

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/admissions/episodes/${latestCurEp.id}`)
        .set('Origin', trustedOrigin)
        .set('Cookie', sessions.ADMIN.cookies)
        .set('X-CSRF-Token', sessions.ADMIN.csrf)
        .expect(409);
    }

    // HIGH-A8: Renaming active patient updates admission_episodes.patientName atomically (then restore original name)
    const renamedName = `${currentPatientName} Renamed`;
    try {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/admissions/${encodeURIComponent(currentPatientName)}`)
        .set('Origin', trustedOrigin)
        .set('Cookie', sessions.ADMIN.cookies)
        .set('X-CSRF-Token', sessions.ADMIN.csrf)
        .send({ patientName: renamedName })
        .expect(200);

      const syncedEpisodes = await prisma.admissionEpisode.findMany({
        where: { patientId: currentPatientId },
        select: { patientName: true },
      });
      expect(syncedEpisodes.length).toBeGreaterThanOrEqual(1);
      expect(syncedEpisodes.every((e) => e.patientName === renamedName)).toBe(true);
    } finally {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/admissions/${encodeURIComponent(renamedName)}`)
        .set('Origin', trustedOrigin)
        .set('Cookie', sessions.ADMIN.cookies)
        .set('X-CSRF-Token', sessions.ADMIN.csrf)
        .send({ patientName: currentPatientName })
        .catch(() => undefined);
    }
  });
});
