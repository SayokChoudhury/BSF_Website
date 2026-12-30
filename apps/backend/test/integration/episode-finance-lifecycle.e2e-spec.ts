import { inflateRawSync } from 'node:zlib';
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

function readZipXmlEntries(zipBuf: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    if (zipBuf.readUInt32LE(offset) !== 0x04034b50) break;
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const name = zipBuf
      .subarray(offset + 30, offset + 30 + nameLen)
      .toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const compressed = zipBuf.subarray(dataStart, dataStart + compSize);
    result[name] = inflateRawSync(compressed).toString('utf8');
    offset = dataStart + compSize;
  }
  return result;
}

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

  const p5Name = 'E2E EPFIN Carry Due Patient';
  const p5Id = 'BSF-PAT-2026-9705';

  const p6Name = 'E2E EPFIN SameMonth Readmit';
  const p6Id = 'BSF-PAT-2026-9706';

  const allNames = [p1Name, p2Name, p3Name, p4Name, p5Name, p6Name];
  const allIds = [p1Id, p2Id, p3Id, p5Id, p6Id, p1Id.toLowerCase(), p3Id.toLowerCase()];

  async function cleanup() {
    const p6Statements = await prisma.patientStatement.findMany({
      where: { patientName: p6Name },
      select: { id: true },
    });
    const p6StmtIds = p6Statements.map((s) => s.id);
    await prisma.patientStatement.deleteMany({
      where: { patientName: { in: allNames } },
    });
    await prisma.invoiceBatch.deleteMany({
      where: {
        OR: [
          { idempotencyKey: { startsWith: `DISCHARGE:${p5Id}` } },
          { idempotencyKey: { startsWith: `INDIVIDUAL:${p5Id}` } },
          { idempotencyKey: { startsWith: `DISCHARGE:${p6Id}` } },
          { idempotencyKey: { startsWith: `INDIVIDUAL:${p6Id}` } },
          ...(p6StmtIds.length > 0
            ? p6StmtIds.map((id) => ({ idempotencyKey: { startsWith: `REGEN:${id}:` } }))
            : []),
        ],
      },
    });
    // Remove synthetic MONTHLY:2026-08 batches only if no invoice jobs remain attached
    await prisma.invoiceBatch.deleteMany({
      where: {
        billingYearMonth: '2026-08',
        jobs: { none: {} },
      },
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

    // 7. Archive patient -> strict Restore -> Edit -> Re-archive flow:
    //    finance ledger is read-only (isArchived=true), all finance mutations & episode date edits
    //    return 409 Conflict until restored, while clinical-only episode remarks still rebuild cleanly.
    const archRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/archive`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ dischargeDate: '2026-02-15' })
      .expect(201);
    const archiveId = (archRes.body.data.id ??
      archRes.body.data.archive?.id) as string;

    const archivedDashRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Cookie', session.cookies)
      .expect(200);
    expect(archivedDashRes.body.data.patient.isArchived).toBe(true);
    const existingTxId = String(archivedDashRes.body.data.transactions[0].id);

    await request(app.getHttpServer())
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
      .expect(409);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/finance/${encodeURIComponent(existingTxId)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ transactionDate: '2026-02-10' })
      .expect(409);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/finance/${encodeURIComponent(existingTxId)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .expect(409);

    // Changing archived episode dischargeDate MUST fail with 409 Conflict
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/episodes/${encodeURIComponent(ep1Id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ dischargeDate: '2026-02-05' })
      .expect(409);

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

    // After Restore/Readmission, adding the Episode #1 transaction now succeeds and auto-links to ep1!
    const restoredEp1TxRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'PAYMENT',
        category: 'MEDICINE',
        transactionAmountInr: 750,
        transactionDate: '2026-02-10',
        transactionReason: 'Post-restore stay medicine bill',
        paymentMethod: 'CASH',
        status: 'COMPLETED',
      })
      .expect(201);
    expect(restoredEp1TxRes.body.data.episodeId).toBe(ep1Id);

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

    // Invalid export scope MUST be rejected with 422 (Zod validation)
    await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance/export?format=xlsx&scope=invalid_scope`,
      )
      .set('Cookie', session.cookies)
      .expect(422);

    // Current-episode Excel export summarizes Episode #1 advance credit (5750) and excludes prior line items
    const epXlsxRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance/export?format=xlsx&scope=current_episode`,
      )
      .set('Cookie', session.cookies)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(epXlsxRes.headers['content-disposition']).toMatch(
      /_Episode2_Finance_\d{4}-\d{2}-\d{2}\.xlsx/,
    );
    const epEntries = readZipXmlEntries(epXlsxRes.body as Buffer);
    expect(epEntries['xl/workbook.xml']).toContain('Episode 2 Ledger');
    const epSheet = epEntries['xl/worksheets/sheet1.xml'];
    expect(epSheet).toContain('EPISODE #2 FINANCIAL STATEMENT');
    expect(epSheet).toContain('Brought Forward (Ep #1) — Advance Credit');
    expect(epSheet).toContain('Combined Advance Credit');
    expect(epSheet).toContain('>B/F<');
    expect(epSheet).toContain('<v>5750</v>');
    expect(epSheet).toContain('Episode 2 room bill');
    expect(epSheet).not.toContain('Episode 1 payment');
    expect(epSheet).not.toContain('Archived stay medicine bill');

    const epExportAudit = await prisma.auditLog.findFirst({
      where: {
        action: 'FINANCE_HISTORY_EXPORTED',
        metadataJson: {
          path: ['patientId'],
          equals: p1Id,
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(epExportAudit?.metadataJson).toMatchObject({
      patientId: p1Id,
      scope: 'current_episode',
      episodeSequence: 2,
      priorBalanceDueInr: 0,
      priorAdvanceInr: 5750,
    });

    // Full-history Excel export includes Episode column and line items from both episodes
    const fullXlsxRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/${encodeURIComponent(p1Name)}/finance/export?format=xlsx`,
      )
      .set('Cookie', session.cookies)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const fullSheet = readZipXmlEntries(fullXlsxRes.body as Buffer)[
      'xl/worksheets/sheet1.xml'
    ];
    expect(fullSheet).toContain('>Episode<');
    expect(fullSheet).toContain('Ep #1');
    expect(fullSheet).toContain('Ep #2');
    expect(fullSheet).toContain('Episode 1 payment');
    expect(fullSheet).toContain('Post-restore stay medicine bill');
    expect(fullSheet).toContain('Episode 2 room bill');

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
    // AND must NOT jump past high manual outliers (e.g. 9701/9702/9795).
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
    const autoId = String(autoRes.body.data.patientId);
    const autoParsed = parsePatientIdYearSeq(autoId);
    expect(autoParsed).not.toBeNull();
    expect(autoParsed!.year).toBe(2026);
    expect(autoParsed!.seq).not.toBe(9795);
    expect(autoParsed!.seq).toBeLessThan(9700);
    const autoRetiredHit = await prisma.retiredPatientId.findUnique({
      where: { patientIdHash: hashPatientId(autoId) },
    });
    expect(autoRetiredHit).toBeNull();
  });

  it('carries over prior-episode PENDING due into Final Discharge Settlement (compact top strip) and current-episode Excel export', async () => {
    // 1. Create p5 admitted on 2026-01-10 with Ep #1 PENDING BILL ₹6,000
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p5Name,
        patientId: p5Id,
        admissionDate: '2026-01-10',
        admissionStatus: 'Active',
      })
      .expect(201);

    const p5Ep1 = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: p5Id },
    });

    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p5Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 6000,
        transactionDate: '2026-01-15',
        transactionReason: 'Ep1 Unpaid Due Secret',
        paymentMethod: 'N_A',
        status: 'PENDING',
      })
      .expect(201);

    // Attempting to discharge the latest episode via Edit Episode Modal while ₹6,000 due exists MUST fail with 400
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/episodes/${encodeURIComponent(p5Ep1.id)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        admissionStatus: 'Discharged',
        dischargeDate: '2026-02-10',
      })
      .expect(400);

    // Episode list exposes overall patientBalanceDueInr = 6000 for the latest-episode badge
    const p5DueCheck = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${encodeURIComponent(p5Id)}/episodes`)
      .set('Cookie', session.cookies)
      .expect(200);
    expect(p5DueCheck.body.data.episodes[0]).toMatchObject({
      patientBalanceDueInr: 6000,
      patientAdvanceInr: 0,
    });

    // Simulate historical Episode #1 already discharged (prior due carried forward into Ep #2)
    await prisma.admissionEpisode.update({
      where: { id: p5Ep1.id },
      data: {
        admissionStatus: 'Discharged',
        dischargeDate: new Date('2026-02-10T00:00:00.000Z'),
        isCurrentActive: false,
        isHistorical: true,
      },
    });
    await prisma.patientAdmission.update({
      where: { patientName: p5Name },
      data: {
        admissionStatus: 'Discharged',
        dischargeDate: new Date('2026-02-10T00:00:00.000Z'),
      },
    });

    // Attempting to create a brand-new latest episode directly as Discharged while ₹6,000 due exists MUST fail with 400
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${encodeURIComponent(p5Id)}/episodes`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        admissionDate: '2026-05-01',
        dischargeDate: '2026-05-10',
        admissionStatus: 'Discharged',
      })
      .expect(400);

    // Create Ep #2 (2026-05-01 -> ongoing)
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${encodeURIComponent(p5Id)}/episodes`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        admissionDate: '2026-05-01',
        admissionStatus: 'Admitted',
      })
      .expect(201);

    // Ep #2: PENDING BILL ₹10,000 + COMPLETED PAYMENT ₹16,000 (covers Ep #1 ₹6,000 + Ep #2 ₹10,000)
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p5Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 10000,
        transactionDate: '2026-05-05',
        transactionReason: 'Ep2 Room Charge',
        paymentMethod: 'N_A',
        status: 'PENDING',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p5Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 16000,
        transactionDate: '2026-05-15',
        transactionReason: 'Ep2 Full Combined Settlement',
        paymentMethod: 'UPI',
        status: 'COMPLETED',
      })
      .expect(201);

    // Once settled, overall patientBalanceDueInr === 0 and patientAdvanceInr === 0
    const p5SettledCheck = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/patients/${encodeURIComponent(p5Id)}/episodes`)
      .set('Cookie', session.cookies)
      .expect(200);
    expect(p5SettledCheck.body.data.episodes[1]).toMatchObject({
      patientBalanceDueInr: 0,
      patientAdvanceInr: 0,
    });

    // 2. Verify current-episode Excel export shows ₹6,000 due carry-over & ₹0 combined balance
    const epDueXlsxRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/${encodeURIComponent(p5Name)}/finance/export?format=xlsx&scope=current_episode`,
      )
      .set('Cookie', session.cookies)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const epDueSheet = readZipXmlEntries(epDueXlsxRes.body as Buffer)[
      'xl/worksheets/sheet1.xml'
    ];
    expect(epDueSheet).toContain('Brought Forward (Ep #1) — Due');
    expect(epDueSheet).toContain('Carry-Over Due');
    expect(epDueSheet).toContain('Combined Net Balance (Settled)');
    expect(epDueSheet).not.toContain('Ep1 Unpaid Due Secret');

    // 3. Mark patient Discharged first (overall balanceDueInr === 0), then trigger Final Discharge Settlement
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(p5Name)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ admissionStatus: 'Discharged', dischargeDate: '2026-05-20' })
      .expect(200);

    const settleRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p5Name)}/discharge-settlement`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ dischargeDate: '2026-05-20', dispatchWorker: false })
      .expect(201);
    const statementId = settleRes.body.data.statementId as string;

    // 4. Inspect stored snapshotPayloadJson: priorEpisodeDuePaise = 600000, closing = 0
    const stmtVer = await prisma.patientStatementVersion.findFirstOrThrow({
      where: { statementId },
      orderBy: { versionNumber: 'desc' },
    });
    const snap = stmtVer.snapshotPayloadJson as {
      totals: {
        priorEpisodeDuePaise?: string;
        openingBalancePaise: string;
        previousOutstandingPaise: string;
        closingBalancePaise: string;
      };
      receivedEntries: unknown[];
      expenseEntries: unknown[];
    };
    expect(snap.totals.priorEpisodeDuePaise).toBe('600000');
    expect(snap.totals.openingBalancePaise).toBe('-600000');
    expect(snap.totals.previousOutstandingPaise).toBe('600000');
    expect(snap.totals.closingBalancePaise).toBe('0');
    expect(snap.receivedEntries).toHaveLength(1);
    expect(snap.expenseEntries).toHaveLength(1);

    // 5. Stored preview HTML uses compact top strip (no duplicate banners, no Ep #1 line items)
    const previewRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/statements/${encodeURIComponent(statementId)}/preview`)
      .set('Cookie', session.cookies)
      .expect(200);
    const html = previewRes.body.data.html as string;
    expect(html).toContain('Previous Outstanding (₹)');
    expect(html).toContain('due-cell');
    expect(html).toContain('Carried forward from prior episode(s)');
    expect(html).toContain('6,000.00');
    expect(html).toContain('Ep2 Room Charge');
    expect(html).toContain('Ep2 Full Combined Settlement');
    expect(html).not.toContain('Previous Pending Due');
    expect(html).not.toContain('Previous Advance');
    expect(html).not.toContain('Ep1 Unpaid Due Secret');
  });

  it('carries over prior-episode PENDING due across monthly batch (initial + reissue), custom split, overall, preview, and regenerate even with stale currentEpisodeId', async () => {
    // 1. Create p6 admitted 2026-08-01 with verified guardian email (needed for monthly batch)
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p6Name,
        patientId: p6Id,
        admissionDate: '2026-08-01',
        admissionStatus: 'Admitted',
        guardianEmail: 'guardian-p6@bsf.local',
      })
      .expect(201);

    await prisma.patientAdmission.update({
      where: { patientName: p6Name },
      data: { guardianEmailVerified: true, guardianEmail: 'guardian-p6@bsf.local' },
    });

    const p6Ep1 = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId: p6Id },
    });

    // Ep #1: PENDING BILL ₹6,000 + CANCELLED BILL ₹9,999
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p6Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 6000,
        transactionDate: '2026-08-05',
        transactionReason: 'Ep1 Unpaid SameMonth Secret',
        paymentMethod: 'N_A',
        status: 'PENDING',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p6Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'BILL',
        category: 'MEDICINE',
        transactionAmountInr: 9999,
        transactionDate: '2026-08-06',
        transactionReason: 'Ep1 Cancelled Secret',
        paymentMethod: 'N_A',
        status: 'CANCELLED',
      })
      .expect(201);

    // Mark Ep #1 discharged (simulating historical discharged Ep #1 prior to same-month readmission)
    await prisma.admissionEpisode.update({
      where: { id: p6Ep1.id },
      data: {
        admissionStatus: 'Discharged',
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
        isCurrentActive: false,
        isHistorical: true,
      },
    });
    await prisma.patientAdmission.update({
      where: { patientName: p6Name },
      data: {
        admissionStatus: 'Discharged',
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
      },
    });

    // Readmit same month: Ep #2 starts 2026-08-20 -> Active
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/patients/${encodeURIComponent(p6Id)}/episodes`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        admissionDate: '2026-08-20',
        admissionStatus: 'Admitted',
      })
      .expect(201);

    // Ep #2: COMPLETED PAYMENT ₹4,000 (covers part of Ep #1's ₹6,000 due -> net ₹2,000 due)
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(p6Name)}/finance`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionAmountInr: 4000,
        transactionDate: '2026-08-22',
        transactionReason: 'Ep2 SameMonth Partial Pay',
        paymentMethod: 'UPI',
        status: 'COMPLETED',
      })
      .expect(201);

    // Intentionally revert patientAdmission pointer & fields back to Ep #1 (matching Ep #1 so
    // trg_bsf_sync_admission_to_finance_profile doesn't overwrite Ep #1 with Ep #2's active status)
    // to test stale-pointer resilience when Ep #2 is already active in admission_episodes.
    await prisma.patientAdmission.update({
      where: { patientName: p6Name },
      data: {
        currentEpisodeId: p6Ep1.id,
        admissionDate: new Date('2026-08-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
        admissionStatus: 'Discharged',
      },
    });

    // 2. Monthly batch for 2026-08 (referenceDate = 2026-09-01) -> emits separate :EP1 and :EP2
    await request(app.getHttpServer())
      .post('/api/v1/admin/finance/batches/monthly')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ referenceDate: '2026-09-01', dispatchWorker: false })
      .expect(201);

    const ep1Monthly = await prisma.patientStatement.findUniqueOrThrow({
      where: { idempotencyKey: `STMT:MONTHLY:2026-08:${p6Id}:EP1` },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    const ep2Monthly = await prisma.patientStatement.findUniqueOrThrow({
      where: { idempotencyKey: `STMT:MONTHLY:2026-08:${p6Id}:EP2` },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });

    const ep1Snap = ep1Monthly.versions[0].snapshotPayloadJson as {
      totals: { priorEpisodeDuePaise?: string; closingBalancePaise: string };
    };
    expect(ep1Snap.totals.priorEpisodeDuePaise).toBeUndefined();
    expect(ep1Snap.totals.closingBalancePaise).toBe('-600000');

    const ep2Snap = ep2Monthly.versions[0].snapshotPayloadJson as {
      totals: {
        priorEpisodeDuePaise?: string;
        openingBalancePaise: string;
        previousOutstandingPaise: string;
        totalPaymentsPaise: string;
        closingBalancePaise: string;
        outstandingAmountPaise: string;
      };
      receivedEntries: unknown[];
      expenseEntries: unknown[];
    };
    expect(ep2Snap.totals.priorEpisodeDuePaise).toBe('600000');
    expect(ep2Snap.totals.openingBalancePaise).toBe('-600000');
    expect(ep2Snap.totals.previousOutstandingPaise).toBe('600000');
    expect(ep2Snap.totals.totalPaymentsPaise).toBe('400000');
    expect(ep2Snap.totals.closingBalancePaise).toBe('-200000');
    expect(ep2Snap.totals.outstandingAmountPaise).toBe('200000');
    expect(ep2Snap.receivedEntries).toHaveLength(1);
    expect(ep2Snap.expenseEntries).toHaveLength(0);

    // 3. Stored :EP2 preview HTML shows compact top strip with carry-over due & excludes EP1 line items
    const ep2PreviewRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/statements/${encodeURIComponent(ep2Monthly.id)}/preview`)
      .set('Cookie', session.cookies)
      .expect(200);
    const ep2Html = ep2PreviewRes.body.data.html as string;
    expect(ep2Html).toContain('Previous Outstanding (₹)');
    expect(ep2Html).toContain('due-cell');
    expect(ep2Html).toContain('Carried forward from prior episode(s)');
    expect(ep2Html).toContain('6,000.00');
    expect(ep2Html).toContain('Ep2 SameMonth Partial Pay');
    expect(ep2Html).not.toContain('Ep1 Unpaid SameMonth Secret');
    expect(ep2Html).not.toContain('Ep1 Cancelled Secret');

    // 4. Reissue monthly batch (POST /batches/monthly always sets reissueExisting=true) -> v2 preserves priorEpisodeDuePaise!
    await prisma.invoiceJob.updateMany({
      where: { statementId: { in: [ep1Monthly.id, ep2Monthly.id] } },
      data: { status: 'COMPLETED' },
    });
    await prisma.patientStatementVersion.updateMany({
      where: { statementId: { in: [ep1Monthly.id, ep2Monthly.id] } },
      data: { artifactStatus: 'READY' },
    });
    await request(app.getHttpServer())
      .post('/api/v1/admin/finance/batches/monthly')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ referenceDate: '2026-09-01', dispatchWorker: false })
      .expect(201);

    const ep2V2 = await prisma.patientStatementVersion.findFirstOrThrow({
      where: { statementId: ep2Monthly.id, versionNumber: 2 },
    });
    const ep2V2Snap = ep2V2.snapshotPayloadJson as {
      totals: { priorEpisodeDuePaise?: string; openingBalancePaise: string; closingBalancePaise: string };
    };
    expect(ep2V2Snap.totals.priorEpisodeDuePaise).toBe('600000');
    expect(ep2V2Snap.totals.openingBalancePaise).toBe('-600000');
    expect(ep2V2Snap.totals.closingBalancePaise).toBe('-200000');

    // 5. Custom range ad-hoc preview spanning 2026-08-01..2026-08-31 splits into 2 previews (EP2 carries due)
    const customPrevRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/statements/ad-hoc-preview')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p6Name,
        preset: 'custom',
        fromDate: '2026-08-01',
        toDate: '2026-08-31',
      })
      .expect(200);
    expect(customPrevRes.body.data.previews).toHaveLength(2);
    const customEp2Html = customPrevRes.body.data.previews[1].html as string;
    expect(customEp2Html).toContain('6,000.00');
    expect(customEp2Html).toContain('due-cell');
    expect(customEp2Html).not.toContain('Ep1 Unpaid SameMonth Secret');

    // 6. Custom range generate splits into 2 statements (EP2 carries due)
    const customGenRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/statements/generate')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({
        patientName: p6Name,
        preset: 'custom',
        fromDate: '2026-08-01',
        toDate: '2026-08-31',
        dispatchWorker: false,
      })
      .expect(201);
    expect(customGenRes.body.data.splitCount).toBe(2);
    const customEp2StmtId = customGenRes.body.data.statements[1].statementId as string;
    const customEp2Ver = await prisma.patientStatementVersion.findFirstOrThrow({
      where: { statementId: customEp2StmtId },
      orderBy: { versionNumber: 'desc' },
    });
    expect(
      (customEp2Ver.snapshotPayloadJson as { totals: { priorEpisodeDuePaise?: string; closingBalancePaise: string } }).totals,
    ).toMatchObject({
      priorEpisodeDuePaise: '600000',
      closingBalancePaise: '-200000',
    });

    // 7. Overall ad-hoc preview targets EP2 (ignores stale currentEpisodeId = Ep #1) & carries ₹6,000 due
    const overallPrevRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/statements/ad-hoc-preview')
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ patientName: p6Name, preset: 'overall' })
      .expect(200);
    expect(overallPrevRes.body.data.previews).toHaveLength(1);
    expect(overallPrevRes.body.data.previews[0].episodeSequence).toBe(2);
    expect(overallPrevRes.body.data.previews[0].html).toContain('6,000.00');
    expect(overallPrevRes.body.data.previews[0].html).not.toContain('Ep1 Unpaid SameMonth Secret');

    // 8. Regenerate :EP2 monthly statement -> v3 preserves priorEpisodeDuePaise = '600000'
    // Mark prior pending jobs/versions for p6 as COMPLETED/READY so regenerate queues a fresh v3
    await prisma.invoiceJob.updateMany({
      where: { statement: { patientName: p6Name } },
      data: { status: 'COMPLETED' },
    });
    await prisma.patientStatementVersion.updateMany({
      where: { statement: { patientName: p6Name } },
      data: { artifactStatus: 'READY' },
    });
    const regenRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/finance/statements/${encodeURIComponent(ep2Monthly.id)}/regenerate`)
      .set('Origin', trustedOrigin)
      .set('Cookie', session.cookies)
      .set('X-CSRF-Token', session.csrf)
      .send({ reason: 'Verify carry-over due after regen', dispatchWorker: false })
      .expect(201);
    expect(regenRes.body.data.versionNumber).toBe(3);
    const ep2V3 = await prisma.patientStatementVersion.findFirstOrThrow({
      where: { statementId: ep2Monthly.id, versionNumber: 3 },
    });
    expect(
      (ep2V3.snapshotPayloadJson as { totals: { priorEpisodeDuePaise?: string; closingBalancePaise: string } }).totals,
    ).toMatchObject({
      priorEpisodeDuePaise: '600000',
      openingBalancePaise: '-600000',
      closingBalancePaise: '-200000',
    });
  });
});
