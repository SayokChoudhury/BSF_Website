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
import {
  StatementPeriodType,
  TriggerSource,
} from '../../src/generated/prisma/client.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) throw new Error('Expected bsf_csrf cookie in response.');
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Episode Finance Linking, Latest Episode Delete & Patient ID Hardening (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const archiveBucket = 'bsf-patient-admission-archive-preprod';
  const encKeyBuf = Buffer.alloc(32, 0xcd);
  const inMemoryB2 = new Map<string, Buffer>();

  const adminEmail = 'e2e-epfin-super@bsf.local';
  const password = 'EpFinPassword@123';
  let session = { cookies: [] as string[], csrf: '' };

  const p1Name = 'E2E EPFIN Readmit Patient';
  const p1Id = 'BSF-PAT-2026-9701';

  const p2Name = 'E2E EPFIN Rename Patient';
  const p2OldId = 'BSF-PAT-2026-9702';
  const p2NewId = 'BSF-PAT-2026-9799';

  const p3Name = 'E2E EPFIN Stmt Lock Patient';
  const p3Id = 'BSF-PAT-2026-9703';

  const allNames = [p1Name, p2Name, p3Name];
  const allIds = [p1Id, p2OldId, p2NewId, p3Id, p1Id.toLowerCase()];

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
      where: { patientId: { in: allIds } },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientId: { in: allIds } },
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
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AdmissionArchiveStorageService)
      .useValue(mockArchiveStorage)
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

  it('links pre-admission advance to readmission episode, deletes linked tx on episode delete, and promotes previous episode details', async () => {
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

    // 2. Payment during Episode #1 -> linked to ep1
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

    // 3. Discharge Episode #1 (2026-02-15)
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

    // 4. Advance payment AFTER discharge (2026-03-28), BEFORE 2026-04-01 readmission
    const advRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'ADVANCE',
        category: 'ADMISSION_ADVANCE',
        transactionAmountInr: 8000,
        transactionDate: '2026-03-28',
        transactionReason: 'Pre-admission advance for April stay',
        paymentMethod: 'CASH',
        status: 'COMPLETED',
      })
      .expect(201);
    // Must NOT attach to discharged Episode #1!
    expect(advRes.body.data.episodeId).toBeNull();
    const advTxId = advRes.body.data.id as string;

    // 5. Archive patient, then readmit on 2026-04-01
    const archRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/archive`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ dischargeDate: '2026-02-15' })
      .expect(201);
    const archiveId = (archRes.body.data.id ??
      archRes.body.data.archive?.id) as string;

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

    // Verify 2026-03-28 advance automatically linked to Episode #2 (2026-04-01)!
    const advDb = await prisma.patientFinancialTransaction.findUniqueOrThrow({
      where: { id: advTxId },
    });
    expect(advDb.episodeId).toBe(ep2Id);

    // 6. Add another Episode #2 transaction on 2026-04-05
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

    // 7. Delete the LATEST episode (Episode #2)
    const delEpRes = await request(app.getHttpServer())
      .delete(`/api/v1/admin/admissions/episodes/${encodeURIComponent(ep2Id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .expect(200);

    expect(delEpRes.body.data).toMatchObject({
      deleted: true,
      remainingEpisodesCount: 1,
      deletedTransactionsCount: 2,
      promotedEpisodeId: ep1Id,
    });

    // Episode #2 transactions MUST be deleted; Episode #1 transaction MUST stay intact
    expect(
      await prisma.patientFinancialTransaction.findUnique({
        where: { id: advTxId },
      }),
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

    // Primary patient details on BOTH patient_admissions & patient_finance_profiles MUST match Episode #1
    const admAfter = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName: p1Name },
    });
    expect(admAfter.currentEpisodeId).toBe(ep1Id);
    expect(admAfter.admissionDate.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(admAfter.dischargeDate?.toISOString().slice(0, 10)).toBe('2026-02-15');
    expect(admAfter.admissionStatus).toBe('Discharged');
    expect(admAfter.assignedRoomBedNo).toBe('A-101');
    expect(admAfter.assignedCounsellor).toBe('Counsellor One');
    expect(admAfter.reasonForDischarge).toBe('Completed Stay 1');

    const profileAfter = await prisma.patientFinanceProfile.findUniqueOrThrow({
      where: { patientId: p1Id },
    });
    expect(profileAfter.admissionDate.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(profileAfter.dischargeDate?.toISOString().slice(0, 10)).toBe('2026-02-15');
    expect(profileAfter.admissionStatus).toBe('Discharged');
    expect(profileAfter.assignedRoomBedNo).toBe('A-101');
  });

  it('enforces case-insensitive patientId uniqueness, syncs rename across tables, and blocks rename after statements exist', async () => {
    // 1. Lowercase duplicate of p1Id MUST be rejected with 409
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: 'E2E EPFIN Case Collision',
        patientId: p1Id.toLowerCase(),
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(409);

    // 2. Rename unarchived patientId with no archives/statements -> propagates everywhere
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p2Name,
        patientId: p2OldId,
        admissionDate: '2026-06-01',
        admissionStatus: 'Admitted',
      })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p2Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ patientId: p2NewId })
      .expect(200);

    const p2Profile = await prisma.patientFinanceProfile.findUnique({
      where: { patientId: p2NewId },
    });
    expect(p2Profile).not.toBeNull();
    expect(
      await prisma.patientFinanceProfile.findUnique({
        where: { patientId: p2OldId },
      }),
    ).toBeNull();
    const p2Eps = await prisma.admissionEpisode.findMany({
      where: { patientAccountId: p2Profile!.id },
    });
    expect(p2Eps.every((ep) => ep.patientId === p2NewId)).toBe(true);

    // GET /patients/<NEW_ID>/episodes works immediately
    await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${encodeURIComponent(p2NewId)}/episodes`)
      .set('Cookie', session.cookies)
      .expect(200);

    // 3. Block renaming patientId once a statement exists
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
    const p3Profile = await prisma.patientFinanceProfile.findUniqueOrThrow({
      where: { patientId: p3Id },
    });
    await prisma.patientStatement.create({
      data: {
        statementNumber: `BSF-E2E-LOCK-${Date.now()}`,
        patientName: p3Name,
        patientAccountId: p3Profile.id,
        periodType: StatementPeriodType.MONTHLY,
        billingYearMonth: '2026-06',
        periodStart: new Date('2026-06-01T00:00:00Z'),
        periodEnd: new Date('2026-06-30T23:59:59Z'),
        idempotencyKey: `STMT-E2E-LOCK-${Date.now()}`,
      },
    });
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p3Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ patientId: 'BSF-PAT-2026-9788' })
      .expect(409);

    // Keep unused import check clean
    expect(TriggerSource.MANUAL).toBe('MANUAL');
  });
});
