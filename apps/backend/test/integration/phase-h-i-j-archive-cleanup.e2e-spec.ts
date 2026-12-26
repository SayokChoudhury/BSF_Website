import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import {
  AdmissionArchiveStatus,
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
} from '../../src/generated/prisma/client.js';
import {
  decryptArchiveBuffer,
  parseAdmissionArchiveEncryptionKey,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import { AdmissionArchiveStorageService } from '../../src/infrastructure/backup/admission-archive-storage.service.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { runFinanceRetentionCleanup } from '../../src/workers/finance-retention-cleanup.util.js';
import { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';
import { WorkerModule } from '../../src/workers/worker.module.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Phase K — Phases H, I & J Admission Date Rules, Encrypted B2 Archive/Restore & Finance Cleanup (e2e)', () => {
  let app: INestApplication<App>;
  let workerModule: TestingModule;
  let prisma: PrismaService;
  let workerPrisma: WorkerPrismaService;
  let archiveStorage: AdmissionArchiveStorageService;
  let s3Client: S3Client;
  let trustedOrigin = '';

  const archiveBucket = 'bsf-patient-admission-archive-preprod';
  const archiveEncKeyHex =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const users = {
    ADMIN: 'e2e-pk2-admin@bsf.local',
    ENQUIRY_MANAGER: 'e2e-pk2-em@bsf.local',
  };
  const password = 'PhaseK2Password@123';
  const sessions = {} as Record<
    keyof typeof users,
    { cookies: string[]; csrf: string }
  >;

  const patientName = 'E2E PK2 Archive Patient';
  const oldSettledPatient = 'E2E PK2 Settled Cleanup Patient';
  const oldPendingOffsetPatient = 'E2E PK2 Pending Offset Patient';
  const oldPartialDuePatient = 'E2E PK2 Partial Due Patient';
  const patientNames = [
    patientName,
    oldSettledPatient,
    oldPendingOffsetPatient,
    oldPartialDuePatient,
  ];
  const uploadedKeysToCleanup: string[] = [];

  async function cleanupSynthetic() {
    await prisma.emailDeliveryJob.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientStatement.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.admissionArchiveOperation.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientArchiveIndex.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.admissionEpisode.deleteMany({
      where: { patientName: { in: patientNames } },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientName: { in: patientNames } },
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

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    prisma = moduleFixture.get(PrismaService);
    archiveStorage = moduleFixture.get(AdmissionArchiveStorageService);
    await app.init();

    workerModule = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await workerModule.init();
    workerPrisma = workerModule.get(WorkerPrismaService);

    s3Client = new S3Client({
      region: env.STORAGE_REGION,
      endpoint: env.STORAGE_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.STORAGE_ACCESS_KEY,
        secretAccessKey: env.STORAGE_SECRET_KEY,
      },
    });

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
          fullName: `Phase K2 ${roleName}`,
          passwordHash,
          isActive: true,
        },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId: role.id },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'supertest-phase-k2')
        .send({ email, password })
        .expect(200);
      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      sessions[roleName] = { cookies, csrf: extractCsrfValue(cookies) };
    }
  }, 60_000);

  afterAll(async () => {
    const cfg = archiveStorage?.loadConfig();
    if (cfg) {
      for (const k of uploadedKeysToCleanup) {
        await archiveStorage
          .deleteArchivePair(cfg, { archiveKey: k })
          .catch(() => undefined);
      }
    }
    if (prisma) {
      await cleanupSynthetic();
    }
    if (workerModule) {
      await workerModule.close();
    }
    if (app) {
      await app.close();
    }
  });

  it('Phases H & I: enforces #7 date rules, archives Discharged dossier as encrypted .sql.zst.enc + sidecar to S3, allows read-only viewing, and restores idempotently', async () => {
    // 1. Discharged without dischargeDate MUST fail (#7)
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        patientName,
        admissionDate: '2026-10-01',
        admissionStatus: 'Discharged',
      })
      .expect(400);

    // 2. Discharged with dischargeDate < admissionDate MUST fail (#7)
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        patientName,
        admissionDate: '2026-10-01',
        dischargeDate: '2026-09-20',
        admissionStatus: 'Discharged',
      })
      .expect(400);

    // 3. Create valid Discharged admission + completed settled transaction
    const createdRes = await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        patientName,
        patientId: 'BSF-PK2-001',
        admissionDate: '2026-10-01',
        dischargeDate: '2026-11-15',
        totalTreatmentDays: 46,
        reasonForDischarge: 'Recovered episode 1',
        admissionStatus: 'Discharged',
        guardianName: 'Archive Guardian',
        guardianPhoneNumber: '9876540000',
        treatmentPlan: 'Recovered cleanly and ready for archive test',
      })
      .expect(201);
    expect(createdRes.body.data.patientId).toBe('BSF-PK2-001');

    const ep1 = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: 'BSF-PK2-001' },
    });
    await prisma.patientFinancialTransaction.create({
      data: {
        patientName,
        patientAccountId: ep1.patientAccountId,
        episodeId: ep1.id,
        transactionType: FinanceTransactionType.BILL,
        category: FinanceCategory.TREATMENT_FEE,
        transactionAmountInr: '6200.00',
        transactionDate: new Date('2026-10-15T06:00:00.000Z'),
        transactionReason: 'Settled Discharge Bill',
        paymentMethod: FinancePaymentMethod.CASH,
        status: FinanceTransactionStatus.COMPLETED,
      },
    });

    // 4. Archive dossier via API -> stores encrypted .sql.zst.enc + sidecar -> deletes active admission row -> preserves finance tx
    const archRes = await request(app.getHttpServer())
      .post(
        `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/archive`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({})
      .expect(201);

    const archiveId = archRes.body.data.id as string;
    expect(archRes.body.data.archiveStatus).toBe(
      AdmissionArchiveStatus.ARCHIVED,
    );

    const activeCountAfterArchive = await prisma.patientAdmission.count({
      where: { patientName },
    });
    expect(activeCountAfterArchive).toBe(0);

    const preservedTxCount = await prisma.patientFinancialTransaction.count({
      where: { patientName },
    });
    expect(preservedTxCount).toBe(1);

    // 4b. Stats endpoint must still count the archived discharged patient (not drop to 0)
    const statsAfterArchive = await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/stats')
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(statsAfterArchive.body.data.dischargedArchived).toBeGreaterThanOrEqual(
      1,
    );
    expect(statsAfterArchive.body.data.discharged).toBe(
      statsAfterArchive.body.data.dischargedActive +
        statsAfterArchive.body.data.dischargedArchived,
    );

    // 4c. Creating a new patient with the same name (different casing) while archived MUST fail with 409
    const dupArchiveRes = await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        patientName: patientName.toLowerCase(),
        admissionDate: '2026-11-20',
        admissionStatus: 'Admitted',
      })
      .expect(409);
    expect(String(dupArchiveRes.body.error?.message ?? '')).toContain(
      '/admin/admissions/archives',
    );

    // 4d. Autocomplete omits archived patient by default (for /admin/admissions)
    //     and returns it with isArchived=true when includeArchived=true (for /admin/finance)
    const defaultSuggRes = await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/suggestions?q=BSF-PK2-001')
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(defaultSuggRes.body.data).toHaveLength(0);

    const financeSuggRes = await request(app.getHttpServer())
      .get(
        '/api/v1/admin/admissions/suggestions?q=BSF-PK2-001&includeArchived=true',
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(financeSuggRes.body.data).toHaveLength(1);
    expect(financeSuggRes.body.data[0].patientName).toBe(patientName);
    expect(financeSuggRes.body.data[0].isArchived).toBe(true);

    // 5. Read-only archive listing + decryption viewer (RBAC guarded, zero DB writes to patient_admissions)
    await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/archives')
      .set('Cookie', sessions.ENQUIRY_MANAGER.cookies)
      .expect(403);

    const listRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/archives?search=${encodeURIComponent('BSF-PK2-001')}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(listRes.body.data.items).toHaveLength(1);

    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/archives/${archiveId}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(detailRes.body.data.readOnly).toBe(true);
    expect(detailRes.body.data.source).toBe('B2_ENCRYPTED_SIDECAR');
    expect(detailRes.body.data.patient.treatmentPlan).toBe(
      'Recovered cleanly and ready for archive test',
    );
    expect(
      await prisma.patientAdmission.count({ where: { patientName } }),
    ).toBe(0);

    // Capture index S3 keys before restore deletes them so we verify post-restore S3 deletion
    const idxBeforeRestore = await prisma.patientArchiveIndex.findUniqueOrThrow({
      where: { id: archiveId },
    });
    expect(idxBeforeRestore.archiveKey).toBe(
      'archives/preprod/2026/11/E2E_PK2_Archive_Patient_BSF-PK2-001/admission_ep1.sql.zst.enc',
    );
    expect(idxBeforeRestore.sidecarKey).toBe(
      'archives/preprod/2026/11/E2E_PK2_Archive_Patient_BSF-PK2-001/metadata_ep1.json.enc',
    );

    // 6. Verified readmission restore -> re-inserts into patient_admissions as Admitted
    //    with today's IST date, clears #06 Discharge Information, appends previous period,
    //    preserves episode 1 history, and deletes S3/B2 objects AFTER DB verify.
    const expectedTodayIst = new Date(Date.now() + 330 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const restoreRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/archives/${archiveId}/restore`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({ mode: 'readmission', readmissionDate: expectedTodayIst })
      .expect(201);
    expect(restoreRes.body.data.restored).toBe(true);
    expect(restoreRes.body.data.alreadyRestored).toBe(false);
    expect(restoreRes.body.data.mode).toBe('readmission');
    expect(restoreRes.body.data.admissionStatus).toBe('Admitted');
    expect(restoreRes.body.data.admissionDate).toBe(expectedTodayIst);
    expect(restoreRes.body.data.previousTreatmentPeriodsCount).toBe(1);

    const restoredRow = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName },
    });
    expect(restoredRow.treatmentPlan).toBe(
      'Recovered cleanly and ready for archive test',
    );
    expect(restoredRow.admissionStatus).toBe('Admitted');
    expect(restoredRow.admissionDate.toISOString().slice(0, 10)).toBe(
      expectedTodayIst,
    );
    expect(restoredRow.dischargeDate).toBeNull();
    expect(restoredRow.totalTreatmentDays).toBeNull();
    expect(restoredRow.reasonForDischarge).toBeNull();
    expect(restoredRow.previousTreatmentPeriods).toEqual([
      {
        admissionDate: '2026-10-01',
        dischargeDate: '2026-11-15',
        totalTreatmentDays: 46,
        reasonForDischarge: 'Recovered episode 1',
      },
    ]);

    const episodesAfterReadmit = await prisma.admissionEpisode.findMany({
      where: { patientName },
      orderBy: { episodeSequence: 'asc' },
    });
    expect(episodesAfterReadmit).toHaveLength(2);
    expect(episodesAfterReadmit[0].isCurrentActive).toBe(false);
    expect(episodesAfterReadmit[0].admissionStatus).toBe('Discharged');
    expect(episodesAfterReadmit[1].isCurrentActive).toBe(true);
    expect(episodesAfterReadmit[1].admissionStatus).toBe('Admitted');

    const idxAfterRestore = await prisma.patientArchiveIndex.findUniqueOrThrow({
      where: { id: archiveId },
    });
    expect(idxAfterRestore.archiveStatus).toBe(AdmissionArchiveStatus.RESTORED);

    // Confirm encrypted objects deleted from S3 post-DB verification
    await expect(
      s3Client.send(
        new HeadObjectCommand({
          Bucket: idxBeforeRestore.archiveBucket,
          Key: idxBeforeRestore.archiveKey,
        }),
      ),
    ).rejects.toThrow();

    // Idempotent second restore succeeds cleanly
    const idempRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/archives/${archiveId}/restore`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({ mode: 'readmission', readmissionDate: expectedTodayIst })
      .expect(201);
    expect(idempRes.body.data.alreadyRestored).toBe(true);

    // 7. Re-discharge & re-archive in the SAME calendar month (2026-11) must NOT hit P2002
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(patientName)}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        admissionDate: '2026-11-20',
        dischargeDate: '2026-11-28',
        totalTreatmentDays: 9,
        reasonForDischarge: 'Completed episode 2',
        admissionStatus: 'Discharged',
      })
      .expect(200);

    const arch2Res = await request(app.getHttpServer())
      .post(
        `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/archive`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({})
      .expect(201);
    const archive2Id = arch2Res.body.data.id as string;
    // Owner-approved §3.1: Episode 2 MUST create an independent archive index row (never overwriting Episode 1)
    expect(archive2Id).not.toBe(archiveId);
    const idx2 = await prisma.patientArchiveIndex.findUniqueOrThrow({
      where: { id: archive2Id },
    });
    expect(idx2.archiveKey).toBe(
      'archives/preprod/2026/11/E2E_PK2_Archive_Patient_BSF-PK2-001/admission_ep2.sql.zst.enc',
    );

    // Owner-approved §12: Archive & Restore Operation History API tracks all operations
    const opsRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/archive-operations?search=${encodeURIComponent('BSF-PK2-001')}`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(opsRes.body.data.items.length).toBeGreaterThanOrEqual(3);

    // 8. Exact snapshot restore restores episode 2 verbatim without clearing #06 or appending
    const exactRestoreRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/archives/${archive2Id}/restore`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({ mode: 'exact' })
      .expect(201);
    expect(exactRestoreRes.body.data.mode).toBe('exact');
    expect(exactRestoreRes.body.data.admissionStatus).toBe('Discharged');
    const exactRow = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName },
    });
    expect(exactRow.admissionDate.toISOString().slice(0, 10)).toBe('2026-11-20');
    expect(exactRow.dischargeDate?.toISOString().slice(0, 10)).toBe('2026-11-28');
    expect(exactRow.totalTreatmentDays).toBe(9);
    expect(exactRow.reasonForDischarge).toBe('Completed episode 2');
    expect(exactRow.previousTreatmentPeriods).toHaveLength(1);
  });

  it('Phase J: exports settled >=3-month post-discharge finance ledger encrypted to B2 first, verifies checksum, and cleans DB ledger rows', async () => {
    await prisma.patientAdmission.create({
      data: {
        patientName: oldSettledPatient,
        patientId: 'BSF-PK2-002',
        admissionDate: new Date('2026-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-05T00:00:00.000Z'),
        admissionStatus: 'Discharged',
      },
    });
    const ep2 = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: 'BSF-PK2-002' },
    });
    await prisma.patientFinancialTransaction.create({
      data: {
        patientName: oldSettledPatient,
        patientAccountId: ep2.patientAccountId,
        episodeId: ep2.id,
        transactionType: FinanceTransactionType.BILL,
        category: FinanceCategory.TREATMENT_FEE,
        transactionAmountInr: '9000.00',
        transactionDate: new Date('2026-07-15T06:00:00.000Z'),
        transactionReason: 'Old Settled Admission Bill',
        paymentMethod: FinancePaymentMethod.CASH,
        status: FinanceTransactionStatus.COMPLETED,
      },
    });

    const encKey = parseAdmissionArchiveEncryptionKey(archiveEncKeyHex);
    const uploadedArchives: Array<{ key: string; buffer: Buffer; sha: string }> =
      [];

    // 1. Dry-run preserves rows
    const dry = await runFinanceRetentionCleanup(
      workerPrisma,
      {
        bucket: archiveBucket,
        encryptionKey: encKey,
        uploadAndVerifyArchive: async () => undefined,
      },
      {
        dryRun: true,
        environment: 'preprod',
        referenceDate: new Date('2026-12-22T06:00:00.000Z'),
      },
    );
    expect(dry.eligibleCount).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.patientFinancialTransaction.count({
        where: { patientName: oldSettledPatient },
      }),
    ).toBe(1);

    // 2. Live execute uploads encrypted ledger to RustFS S3 FIRST, verifies HeadObject, then cleans DB tx rows
    const exec = await runFinanceRetentionCleanup(
      workerPrisma,
      {
        bucket: archiveBucket,
        encryptionKey: encKey,
        uploadAndVerifyArchive: async (target) => {
          await s3Client.send(
            new PutObjectCommand({
              Bucket: target.bucket,
              Key: target.key,
              Body: target.encryptedBuffer,
              ContentLength: target.encryptedBuffer.byteLength,
              ContentType: 'application/octet-stream',
            }),
          );
          const head = await s3Client.send(
            new HeadObjectCommand({ Bucket: target.bucket, Key: target.key }),
          );
          expect(head.ContentLength).toBe(target.encryptedBuffer.byteLength);
          uploadedArchives.push({
            key: target.key,
            buffer: target.encryptedBuffer,
            sha: target.encryptedSha256,
          });
          uploadedKeysToCleanup.push(target.key);
        },
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-12-22T06:00:00.000Z'),
      },
    );

    expect(exec.cleanedCount).toBeGreaterThanOrEqual(1);
    expect(exec.failedCount).toBe(0);
    expect(
      await prisma.patientFinancialTransaction.count({
        where: { patientName: oldSettledPatient },
      }),
    ).toBe(0);

    const oldArchive = uploadedArchives.find((a) =>
      a.key.includes('BSF-PK2-002'),
    );
    expect(oldArchive).toBeDefined();
    const decrypted = JSON.parse(
      decryptArchiveBuffer(
        oldArchive!.buffer,
        encKey,
        oldArchive!.sha,
      ).toString('utf8'),
    ) as { profile: { patientId: string }; transactions: unknown[] };
    expect(decrypted.profile.patientId).toBe('BSF-PK2-002');
    expect(decrypted.transactions).toHaveLength(1);
  });

  it('Phase J: cleans discharged profile whose PENDING BILL is offset by COMPLETED PAYMENT (balanceDueInr === 0) while skipping partial due', async () => {
    await prisma.patientAdmission.create({
      data: {
        patientName: oldPendingOffsetPatient,
        patientId: 'BSF-PK2-003',
        admissionDate: new Date('2026-05-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-05T00:00:00.000Z'),
        admissionStatus: 'Discharged',
      },
    });
    const epOffset = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: 'BSF-PK2-003' },
    });
    await prisma.patientFinancialTransaction.createMany({
      data: [
        {
          patientName: oldPendingOffsetPatient,
          patientAccountId: epOffset.patientAccountId,
          episodeId: epOffset.id,
          transactionType: FinanceTransactionType.BILL,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '6000.00',
          transactionDate: new Date('2026-06-01T06:00:00.000Z'),
          transactionReason: 'Offset Pending Bill',
          paymentMethod: FinancePaymentMethod.N_A,
          status: FinanceTransactionStatus.PENDING,
        },
        {
          patientName: oldPendingOffsetPatient,
          patientAccountId: epOffset.patientAccountId,
          episodeId: epOffset.id,
          transactionType: FinanceTransactionType.PAYMENT,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '6000.00',
          transactionDate: new Date('2026-07-01T06:00:00.000Z'),
          transactionReason: 'Offsetting Payment',
          paymentMethod: FinancePaymentMethod.UPI,
          status: FinanceTransactionStatus.COMPLETED,
        },
      ],
    });

    await prisma.patientAdmission.create({
      data: {
        patientName: oldPartialDuePatient,
        patientId: 'BSF-PK2-004',
        admissionDate: new Date('2026-05-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-05T00:00:00.000Z'),
        admissionStatus: 'Discharged',
      },
    });
    const epPartial = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: 'BSF-PK2-004' },
    });
    await prisma.patientFinancialTransaction.createMany({
      data: [
        {
          patientName: oldPartialDuePatient,
          patientAccountId: epPartial.patientAccountId,
          episodeId: epPartial.id,
          transactionType: FinanceTransactionType.BILL,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '6000.00',
          transactionDate: new Date('2026-06-01T06:00:00.000Z'),
          transactionReason: 'Partial Due Bill',
          paymentMethod: FinancePaymentMethod.N_A,
          status: FinanceTransactionStatus.PENDING,
        },
        {
          patientName: oldPartialDuePatient,
          patientAccountId: epPartial.patientAccountId,
          episodeId: epPartial.id,
          transactionType: FinanceTransactionType.PAYMENT,
          category: FinanceCategory.TREATMENT_FEE,
          transactionAmountInr: '4000.00',
          transactionDate: new Date('2026-07-01T06:00:00.000Z'),
          transactionReason: 'Partial Payment',
          paymentMethod: FinancePaymentMethod.CASH,
          status: FinanceTransactionStatus.COMPLETED,
        },
      ],
    });

    const encKey = parseAdmissionArchiveEncryptionKey(archiveEncKeyHex);
    const uploadedArchives: Array<{ key: string; buffer: Buffer; sha: string }> =
      [];

    const exec = await runFinanceRetentionCleanup(
      workerPrisma,
      {
        bucket: archiveBucket,
        encryptionKey: encKey,
        uploadAndVerifyArchive: async (target) => {
          uploadedArchives.push({
            key: target.key,
            buffer: target.encryptedBuffer,
            sha: target.encryptedSha256,
          });
        },
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-12-22T06:00:00.000Z'),
      },
    );

    expect(exec.failedCount).toBe(0);
    expect(
      await prisma.patientFinancialTransaction.count({
        where: { patientName: oldPendingOffsetPatient },
      }),
    ).toBe(0);
    expect(
      await prisma.patientFinancialTransaction.count({
        where: { patientName: oldPartialDuePatient },
      }),
    ).toBe(2);
    const offsetArchive = uploadedArchives.find((a) =>
      a.key.includes('BSF-PK2-003'),
    );
    expect(offsetArchive).toBeDefined();
    const decrypted = JSON.parse(
      decryptArchiveBuffer(
        offsetArchive!.buffer,
        encKey,
        offsetArchive!.sha,
      ).toString('utf8'),
    ) as { transactions: unknown[] };
    expect(decrypted.transactions).toHaveLength(2);
  });
});
