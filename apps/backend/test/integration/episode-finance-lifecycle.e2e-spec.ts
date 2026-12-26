import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { ObjectStorageService } from '../../src/infrastructure/storage/object-storage.service.js';
import { getTodayIstDateSlice } from '../../src/modules/admissions/admission-episodes.util.js';
import {
  hashPatientId,
  parsePatientIdYearSeq,
} from '../../src/modules/admissions/patient-id.util.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) throw new Error('Expected bsf_csrf cookie in response.');
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Episode Finance Linking, Strict Ranges, Immutable Patient ID & Non-Reuse (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const archiveBucket = 'bsf-patient-admission-archive-preprod';
  const invoiceBucket = 'bsf-preprod-invoices';
  const encKeyBuf = Buffer.alloc(32, 0xcd);
  const inMemoryB2 = new Map<string, Buffer>();

  const adminEmail = 'e2e-epfin-super@bsf.local';
  const password = 'EpFinPassword@123';
  let session = { cookies: [] as string[], csrf: '' };

  const p1Name = 'E2E EPFIN Readmit Patient';
  const p1Id = 'BSF-PAT-2026-9701';

  const p2Name = 'E2E EPFIN Immutable Patient';
  const p2Id = 'BSF-PAT-2026-9702';

  const p3Name = 'E2E EPFIN Retire Patient';
  const p3Id = 'BSF-PAT-2026-9795';

  const p4Name = 'E2E EPFIN Reuse Blocked';

  const allNames = [p1Name, p2Name, p3Name, p4Name];
  const allIds = [p1Id, p2Id, p3Id, p1Id.toLowerCase(), p3Id.toLowerCase()];

  async function cleanup() {
    await prisma.patientStatement.deleteMany({
      where: { patientName: { in: allNames } },
    });
    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName: { in: allNames } },
    });
    await prisma.admissionArchiveOperation.deleteMany({
      where: { patientId: { in: allIds } },
    });
    await prisma.patientArchiveIndex.deleteMany({
      where: { patientId: { in: allIds } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: { in: allNames } },
    });
    await prisma.admissionEpisode.deleteMany({
      where: {
        OR: [
          { patientId: { in: allIds } },
          { patientName: { in: allNames } },
        ],
      },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: {
        OR: [
          { patientId: { in: allIds } },
          { patientName: { in: allNames } },
        ],
      },
    });
    await prisma.retiredPatientId.deleteMany({
      where: { patientIdHash: { in: allIds.map((id) => hashPatientId(id)) } },
    });
    await prisma.adminUser.deleteMany({ where: { email: adminEmail } });
  }

  beforeAll(async () => {
    process.env.ADMISSION_ARCHIVE_S3_BUCKET = archiveBucket;
    process.env.ADMISSION_ARCHIVE_ENCRYPTION_KEY = encKeyBuf.toString('hex');

    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const mockArchiveStorage = {
      loadConfig: () => ({
        environment: 'preprod' as const,
        bucket: archiveBucket,
        endpoint: 'https://s3.us-east-005.backblazeb2.com',
        region: 'us-east-005',
        accessKeyId: 'mock',
        secretAccessKey: 'mock',
        encryptionKey: encKeyBuf,
      }),
      listArchiveKeysByPrefix: async (_cfg: unknown, prefix: string) =>
        [...inMemoryB2.keys()].filter((k) => k.startsWith(prefix)),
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
        keys: { archiveKey: string; sidecarKey?: string | null },
      ) => {
        inMemoryB2.delete(keys.archiveKey);
        if (keys.sidecarKey) inMemoryB2.delete(keys.sidecarKey);
        return {
          deletedKeys: [keys.archiveKey],
          deletedVersionsCount: 1,
          failedKeys: [],
        };
      },
      deleteAndVerifyExactKeys: async (_cfg: unknown, keys: string[]) => {
        for (const key of keys) inMemoryB2.delete(key);
        return {
          deletedKeys: keys,
          deletedVersionsCount: keys.length,
          failedKeys: [],
        };
      },
    };

    const mockObjectStorage = {
      getInvoiceBucket: () => invoiceBucket,
      listPrivateInvoiceObjects: async () => [],
      deleteAndVerifyPrivateInvoiceObject: async () => undefined,
      deleteAndVerifyMediaObject: async () => undefined,
      fetchMediaObjectAsDataUri: async () => null,
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AdmissionArchiveStorageService)
      .useValue(mockArchiveStorage)
      .overrideProvider(ObjectStorageService)
      .useValue(mockObjectStorage)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();

    prisma = app.get(PrismaService);
    await cleanup();

    const role = await prisma.role.findUniqueOrThrow({
      where: { name: 'SUPER_ADMIN' },
    });
    const user = await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'E2E EpFin Super',
        passwordHash: await argon2.hash(password),
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: user.id, roleId: role.id },
    });

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', trustedOrigin)
      .send({ email: adminEmail, password })
      .expect(200);
    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    session = { cookies, csrf: extractCsrfValue(cookies) };
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('auto-links transactions to episodes across active/discharged/archived states, enforces strict date ranges, blocks orphaning edits, and promotes prior episode on delete', async () => {
    const todayIst = getTodayIstDateSlice();
    const tomorrowDate = new Date(`${todayIst}T00:00:00Z`);
    tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
    const tomorrowIst = tomorrowDate.toISOString().slice(0, 10);

    // 1. Create active Episode #1 (2026-01-01)
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p1Name,
        patientId: p1Id,
        admissionDate: '2026-01-01',
        admissionStatus: 'Admitted',
        assignedRoomBedNo: 'A-101',
        assignedCounsellor: 'Counsellor One',
      })
      .expect(201);

    const epRes1 = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${encodeURIComponent(p1Id)}/episodes`)
      .set('Cookie', session.cookies)
      .expect(200);
    const ep1Id = epRes1.body.data.episodes[0].id as string;

    // 2. Reject pre-admission date & future date (after today IST) on active patient
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'ADVANCE',
        category: 'ADMISSION_ADVANCE',
        transactionAmountInr: 1000,
        transactionDate: '2025-12-31',
        transactionReason: 'Too early',
        paymentMethod: 'CASH',
        status: 'COMPLETED',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 1000,
        transactionDate: tomorrowIst,
        transactionReason: 'Future bill rejected',
        paymentMethod: 'N_A',
        status: 'COMPLETED',
      })
      .expect(400);

    // 3. Payment during Episode #1 -> auto-linked to ep1
    const txEp1Res = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 5000,
        transactionDate: '2026-01-15',
        transactionReason: 'Episode 1 payment',
        paymentMethod: 'UPI',
        status: 'COMPLETED',
      })
      .expect(201);
    expect(txEp1Res.body.data.episodeId).toBe(ep1Id);

    // 4. Reject shrinking admissionDate past existing transaction (2026-01-15)
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ admissionDate: '2026-01-20' })
      .expect(400);

    // 5. Discharge Episode #1 (2026-02-15)
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        admissionStatus: 'Discharged',
        dischargeDate: '2026-02-15',
        reasonForDischarge: 'Completed Stay 1',
      })
      .expect(200);

    // 6. Reject post-discharge date on discharged patient
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'ADVANCE',
        category: 'ADMISSION_ADVANCE',
        transactionAmountInr: 8000,
        transactionDate: '2026-03-28',
        transactionReason: 'Inter-episode rejected',
        paymentMethod: 'CASH',
        status: 'COMPLETED',
      })
      .expect(400);

    // 7. Archive patient -> adding transaction WITHIN archived Episode #1 window MUST succeed and auto-link!
    const archRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/archive`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ dischargeDate: '2026-02-15' })
      .expect(201);
    const archiveId = (archRes.body.data.id ??
      archRes.body.data.archive?.id) as string;

    const archivedTxRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'PAYMENT',
        category: 'MEDICINE',
        transactionAmountInr: 750,
        transactionDate: '2026-02-10',
        transactionReason: 'Archived stay medicine bill',
        paymentMethod: 'CASH',
        status: 'COMPLETED',
      })
      .expect(201);
    expect(archivedTxRes.body.data.episodeId).toBe(ep1Id);

    // Updating transaction date outside archived episode range MUST fail
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/finance/${encodeURIComponent(archivedTxRes.body.data.id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ transactionDate: '2026-03-01' })
      .expect(400);

    // Editing archived episode dischargeDate before 2026-02-10 MUST fail
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/episodes/${encodeURIComponent(ep1Id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ dischargeDate: '2026-02-05' })
      .expect(400);

    // 8. Readmit on 2026-04-01
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/archives/${encodeURIComponent(archiveId)}/restore`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        mode: 'readmission',
        readmissionDate: '2026-04-01',
        assignedRoomBedNo: 'B-202',
        assignedCounsellor: 'Counsellor Two',
      })
      .expect(201);

    const epRes2 = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${encodeURIComponent(p1Id)}/episodes`)
      .set('Cookie', session.cookies)
      .expect(200);
    expect(epRes2.body.data.episodes).toHaveLength(2);
    const ep2Id = epRes2.body.data.episodes[1].id as string;

    // Inter-episode gap date (2026-03-28) MUST STILL be rejected after readmission!
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'ADVANCE',
        category: 'ADMISSION_ADVANCE',
        transactionAmountInr: 2000,
        transactionDate: '2026-03-28',
        transactionReason: 'Gap date rejected',
        paymentMethod: 'CASH',
        status: 'COMPLETED',
      })
      .expect(400);

    // Episode #2 transaction on 2026-04-05 -> auto-linked to ep2
    const ep2BillRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 12000,
        transactionDate: '2026-04-05',
        transactionReason: 'Episode 2 room bill',
        paymentMethod: 'N_A',
        status: 'COMPLETED',
      })
      .expect(201);
    expect(ep2BillRes.body.data.episodeId).toBe(ep2Id);

    // Dashboard returns episodes & todayIst
    const dashRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Cookie', session.cookies)
      .expect(200);
    expect(dashRes.body.data.episodes).toHaveLength(2);
    expect(dashRes.body.data.todayIst).toBe(todayIst);

    // Episode list exposes exact linked transaction counts & INR totals for Deletion Warning modal
    const epImpactRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${encodeURIComponent(p1Id)}/episodes`)
      .set('Cookie', session.cookies)
      .expect(200);
    expect(epImpactRes.body.data.episodes[0]).toMatchObject({
      id: ep1Id,
      linkedTransactionsCount: 2,
      linkedTransactionsTotalInr: 5750,
    });
    expect(epImpactRes.body.data.episodes[1]).toMatchObject({
      id: ep2Id,
      linkedTransactionsCount: 1,
      linkedTransactionsTotalInr: 12000,
    });

    // Attempting to silently remove Episode #1 via Edit Dossier previousTreatmentPeriods MUST fail with 400
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ previousTreatmentPeriods: [] })
      .expect(400);

    // Episode #1 and both of its linked transactions MUST remain untouched
    expect(
      await prisma.patientFinancialTransaction.count({
        where: { episodeId: ep1Id },
      }),
    ).toBe(2);

    // Custom preview spanning both Episode #1 and Episode #2 MUST split into 2 separate episode statements
    const splitPreviewRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/statements/ad-hoc-preview')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p1Name,
        preset: 'custom',
        fromDate: '2026-01-01',
        toDate: '2026-04-10',
      })
      .expect(200);
    expect(splitPreviewRes.body.data.previews).toHaveLength(2);
    expect(splitPreviewRes.body.data.previews[0].episodeSequence).toBe(1);
    expect(splitPreviewRes.body.data.previews[1].episodeSequence).toBe(2);
    expect(splitPreviewRes.body.data.previews[1].html).toContain('Previous Advance');
    expect(splitPreviewRes.body.data.previews[1].html).toContain('5,750.00');
    expect(splitPreviewRes.body.data.previews[1].html).not.toContain('Episode 1 payment');

    // Create an episode-linked statement for Episode #2 to verify cascade deletion
    const p1Profile = await prisma.patientFinanceProfile.findUniqueOrThrow({
      where: { patientId: p1Id },
    });
    const ep2Stmt = await prisma.patientStatement.create({
      data: {
        statementNumber: `BSF-E2E-EP2-${Date.now()}`,
        patientName: p1Name,
        patientAccountId: p1Profile.id,
        episodeId: ep2Id,
        periodType: 'CUSTOM',
        periodStart: new Date('2026-04-01T00:00:00Z'),
        periodEnd: new Date('2026-04-10T18:29:59Z'),
        idempotencyKey: `STMT-E2E-EP2-${Date.now()}`,
      },
    });

    // 9. Delete latest episode (Episode #2) -> removes linked tx + linked statement & promotes Episode #1
    const delEpRes = await request(app.getHttpServer())
      .delete(`/api/v1/admin/admissions/episodes/${encodeURIComponent(ep2Id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .expect(200);

    expect(delEpRes.body.data).toMatchObject({
      deleted: true,
      remainingEpisodesCount: 1,
      deletedTransactionsCount: 1,
      deletedStatementsCount: 1,
      promotedEpisodeId: ep1Id,
    });

    expect(
      await prisma.patientStatement.findUnique({ where: { id: ep2Stmt.id } }),
    ).toBeNull();

    expect(
      await prisma.patientFinancialTransaction.findUnique({
        where: { id: ep2BillRes.body.data.id },
      }),
    ).toBeNull();
    expect(
      await prisma.patientFinancialTransaction.findUnique({
        where: { id: txEp1Res.body.data.id },
      }),
    ).not.toBeNull();

    const admAfter = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: p1Name },
    });
    expect(admAfter.currentEpisodeId).toBe(ep1Id);
    expect(admAfter.admissionDate.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(admAfter.dischargeDate?.toISOString().slice(0, 10)).toBe('2026-02-15');
    expect(admAfter.admissionStatus).toBe('Discharged');
  });

  it('enforces strict patientId immutability (API + DB trigger) and never reuses permanently deleted IDs', async () => {
    // 1. Create active patient p2 with NO archives and NO statements
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p2Name,
        patientId: p2Id,
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(201);

    // 2. Changing patientId (different value or lowercase) MUST be rejected with 409
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p2Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ patientId: 'BSF-PAT-2026-9799' })
      .expect(409);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p2Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ patientId: p2Id.toLowerCase() })
      .expect(409);

    // 3. Direct SQL UPDATE of patient_id on patient_admissions, patient_finance_profiles & admission_episodes MUST fail via trigger
    await expect(
      prisma.$executeRaw`UPDATE "patient_admissions" SET "patient_id" = 'BSF-PAT-2026-9788' WHERE "patient_name" = ${p2Name}`,
    ).rejects.toThrow(/permanent once assigned/i);

    await expect(
      prisma.$executeRaw`UPDATE "patient_finance_profiles" SET "patient_id" = 'BSF-PAT-2026-9788' WHERE "patient_id" = ${p2Id}`,
    ).rejects.toThrow(/permanent once assigned/i);

    await expect(
      prisma.$executeRaw`UPDATE "admission_episodes" SET "patient_id" = 'BSF-PAT-2026-9788' WHERE "patient_id" = ${p2Id}`,
    ).rejects.toThrow(/permanent once assigned/i);

    // 4. Case-insensitive duplicate on create MUST be rejected with 409
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p4Name,
        patientId: p2Id.toLowerCase(),
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(409);

    // 5. Create p3, then permanently delete p3 -> retired_patient_ids holds SHA-256 hash + year/seq (no raw ID)
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p3Name,
        patientId: p3Id,
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${encodeURIComponent(p3Id)}/permanent-delete`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ confirmPatientName: p3Name, acknowledged: true })
      .expect(200);

    const retiredRow = await prisma.retiredPatientId.findUnique({
      where: { patientIdHash: hashPatientId(p3Id) },
    });
    expect(retiredRow).not.toBeNull();
    expect(retiredRow!.idYear).toBe(2026);
    expect(retiredRow!.idSeq).toBe(9795);

    // 6. Manual reuse of permanently deleted p3Id (exact & lowercase) MUST be rejected via API (409) AND DB trigger (23505)
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p4Name,
        patientId: p3Id,
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(409);

    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p4Name,
        patientId: p3Id.toLowerCase(),
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(409);

    await expect(
      prisma.$executeRaw`
        INSERT INTO "patient_admissions" ("patient_name", "patient_id", "admission_date", "admission_status", "updated_at")
        VALUES (${p4Name}, ${p3Id}, DATE '2026-06-01', 'Admitted', NOW())
      `,
    ).rejects.toThrow(/permanently retired/i);

    // 7. Auto-generating next Patient ID for 2026 MUST skip retired sequence 9795
    const autoRes = await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p4Name,
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(201);
    const autoParsed = parsePatientIdYearSeq(String(autoRes.body.data.patientId));
    expect(autoParsed).not.toBeNull();
    expect(autoParsed!.year).toBe(2026);
    expect(autoParsed!.seq).toBeGreaterThan(9795);
  });
});
