import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { GithubActionsDispatchService } from '../../src/modules/finance/github-actions-dispatch.service.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Step 64 Milestone 8 — Finance Statements, Regenerations, Discharge Settlement & Worker Dispatch (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';
  let dispatchStatementMock: ReturnType<typeof vi.fn>;

  const adminEmail = 'e2e-m8-admin@bsf.local';
  const cmEmail = 'e2e-m8-cm@bsf.local';
  const password = 'Milestone8Password@123';
  let adminSession = { cookies: [] as string[], csrf: '' };
  let cmSession = { cookies: [] as string[], csrf: '' };

  const patientName = 'E2E M8 Statements Patient';
  const patientId = 'BSF-M8-001';

  async function cleanupM8() {
    await prisma.invoiceBatch.deleteMany({
      where: {
        OR: [
          { billingYearMonth: '2023-05' },
          { idempotencyKey: { startsWith: 'DISCHARGE:BSF-M8-' } },
          { idempotencyKey: { startsWith: 'INDIVIDUAL:BSF-M8-' } },
          { idempotencyKey: { startsWith: 'REGEN:' } },
        ],
      },
    });
    await prisma.patientStatement.deleteMany({
      where: { patientName },
    });
    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName },
    });
    await prisma.patientFinanceProfile.deleteMany({
      where: { patientName },
    });
  }

  beforeAll(async () => {
    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    dispatchStatementMock = vi.fn().mockResolvedValue({
      configured: true,
      dispatched: true,
      workflowFile: 'financial-statement-worker.yml',
      targetEnvironment: 'preprod',
      message: 'Triggered financial-statement-worker.yml for preprod.',
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GithubActionsDispatchService)
      .useValue({
        dispatchStatementWorker: dispatchStatementMock,
        dispatchEmailWorker: vi.fn().mockResolvedValue({
          configured: true,
          dispatched: true,
          workflowFile: 'financial-email-worker.yml',
          targetEnvironment: 'preprod',
          message: 'Triggered financial-email-worker.yml for preprod.',
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    prisma = moduleFixture.get(PrismaService);
    await app.init();

    await cleanupM8();
    await prisma.adminUser.deleteMany({
      where: { email: { in: [adminEmail, cmEmail] } },
    });

    const [passwordHash, adminRole, cmRole] = await Promise.all([
      argon2.hash(password, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
    ]);

    const [adminUser, cmUser] = await Promise.all([
      prisma.adminUser.create({
        data: {
          email: adminEmail,
          fullName: 'E2E M8 Admin',
          passwordHash,
          isActive: true,
        },
      }),
      prisma.adminUser.create({
        data: {
          email: cmEmail,
          fullName: 'E2E M8 CM',
          passwordHash,
          isActive: true,
        },
      }),
    ]);

    await prisma.userRoleAssignment.createMany({
      data: [
        { userId: adminUser.id, roleId: adminRole.id },
        { userId: cmUser.id, roleId: cmRole.id },
      ],
    });

    const loginAdmin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password })
      .expect(200);
    const adminCookies = loginAdmin.headers['set-cookie'] as unknown as string[];
    adminSession = { cookies: adminCookies, csrf: extractCsrfValue(adminCookies) };

    const loginCm = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: cmEmail, password })
      .expect(200);
    const cmCookies = loginCm.headers['set-cookie'] as unknown as string[];
    cmSession = { cookies: cmCookies, csrf: extractCsrfValue(cmCookies) };

    await prisma.patientAdmission.create({
      data: {
        patientName,
        patientId,
        admissionDate: new Date('2023-05-02'),
        admissionStatus: 'Admitted',
        guardianName: 'E2E M8 Guardian',
        guardianEmail: 'm8.guardian@example.test',
        guardianEmailVerified: true,
        guardianEmailVerifiedAt: new Date('2023-05-02T00:00:00.000Z'),
      },
    });
    const ep = await prisma.admissionEpisode.findFirstOrThrow({
      where: { patientId },
    });
    await prisma.patientFinancialTransaction.createMany({
      data: [
        {
          patientName,
          patientAccountId: ep.patientAccountId,
          episodeId: ep.id,
          transactionType: 'BILL',
          category: 'TREATMENT_FEE',
          transactionAmountInr: '18500.00',
          transactionDate: new Date('2023-05-05T06:00:00.000Z'),
          transactionReason: 'Monthly clinical bill',
          status: 'COMPLETED',
          isSettled: true,
        },
        {
          patientName,
          patientAccountId: ep.patientAccountId,
          episodeId: ep.id,
          transactionType: 'ADVANCE',
          category: 'ADMISSION_ADVANCE',
          transactionAmountInr: '5000.00',
          transactionDate: new Date('2023-05-06T06:00:00.000Z'),
          transactionReason: 'Admission advance receipt',
          paymentMethod: 'UPI',
          status: 'COMPLETED',
          isSettled: true,
        },
      ],
    });
  });

  afterAll(async () => {
    if (prisma) {
      await cleanupM8();
      await prisma.adminUser.deleteMany({
        where: { email: { in: [adminEmail, cmEmail] } },
      });
    }
    if (app) {
      await app.close();
    }
  });

  it('enforces RBAC, serves unstored ad-hoc SF-REP-04 HTML preview, creates idempotent monthly batches, regenerates immutable versions, and triggers discharge settlement', async () => {
    // 1. RBAC guard: CONTENT_MANAGER rejected cleanly
    await request(app.getHttpServer())
      .post('/api/v1/admin/finance/batches/monthly')
      .set('Origin', trustedOrigin)
      .set('Cookie', cmSession.cookies)
      .set('x-csrf-token', cmSession.csrf)
      .send({ referenceDate: '2023-06-01' })
      .expect(403);

    // 2. Unstored ad-hoc preview renders SF-REP-04 HTML without creating any DB rows
    const adHocRes = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/statements/ad-hoc-preview')
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({
        patientName,
        preset: 'custom',
        fromDate: '2023-05-01',
        toDate: '2023-05-31',
      })
      .expect(200);
    expect(adHocRes.body.data.html).toContain('Bolpur Shanti Foundation');
    expect(adHocRes.body.data.html).toContain(patientId);

    const zeroStoredCount = await prisma.patientStatement.count({
      where: { patientName },
    });
    expect(zeroStoredCount).toBe(0);

    // 3. Monthly batch creation idempotency + GitHub workflow_dispatch trigger
    const monthlyOne = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/batches/monthly')
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ referenceDate: '2023-06-01', dispatchWorker: true })
      .expect(201);
    expect(monthlyOne.body.data.billingYearMonth).toBe('2023-05');
    expect(monthlyOne.body.data.created).toBe(true);
    expect(monthlyOne.body.data.totalQueuedJobs).toBe(1);
    expect(monthlyOne.body.data.dispatch.dispatched).toBe(true);
    expect(dispatchStatementMock).toHaveBeenCalledTimes(1);

    const monthlyTwo = await request(app.getHttpServer())
      .post('/api/v1/admin/finance/batches/monthly')
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ referenceDate: '2023-06-01', dispatchWorker: false })
      .expect(201);
    expect(monthlyTwo.body.data.created).toBe(false);
    expect(monthlyTwo.body.data.batchId).toBe(monthlyOne.body.data.batchId);

    // 4. List statements & inspect batch detail -> regenerate statement -> verify v2 queued without destroying v1
    const stmtsRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/finance/statements?patientName=${encodeURIComponent(patientName)}`)
      .set('Cookie', adminSession.cookies)
      .expect(200);
    expect(stmtsRes.body.data.items).toHaveLength(1);
    const stmtId = stmtsRes.body.data.items[0].id as string;

    // While v1 is still PENDING, calling regenerate is ignored gracefully without duplicating records
    const ignoredPendingRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/finance/statements/${stmtId}/regenerate`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({
        reason: 'Attempted while v1 is still queued in PENDING state',
        dispatchWorker: false,
      })
      .expect(201);
    expect(ignoredPendingRes.body.data.ignored).toBe(true);
    expect(ignoredPendingRes.body.data.alreadyPending).toBe(true);

    // Mark v1 job completed & version READY (as worker does) so regeneration creates v2
    await prisma.invoiceJob.updateMany({
      where: { statementId: stmtId },
      data: { status: 'COMPLETED' },
    });
    await prisma.patientStatementVersion.updateMany({
      where: { statementId: stmtId },
      data: { artifactStatus: 'READY' },
    });

    const regenRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/finance/statements/${stmtId}/regenerate`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({
        reason: 'Updated lab fee adjustment recorded after initial run',
        dispatchWorker: true,
      })
      .expect(201);
    expect(regenRes.body.data.versionNumber).toBe(2);

    const versionsCount = await prisma.patientStatementVersion.count({
      where: { statementId: stmtId },
    });
    expect(versionsCount).toBe(2);

    // 5. Discharge final settlement rejects Admitted patients, then succeeds once marked Discharged
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(patientName)}/discharge-settlement`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ dischargeDate: '2023-05-25', dispatchWorker: true })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(patientName)}`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ admissionStatus: 'Discharged', dischargeDate: '2023-05-25' })
      .expect(200);

    const dischargeRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodeURIComponent(patientName)}/discharge-settlement`)
      .set('Origin', trustedOrigin)
      .set('Cookie', adminSession.cookies)
      .set('x-csrf-token', adminSession.csrf)
      .send({ dischargeDate: '2023-05-25', dispatchWorker: true })
      .expect(201);
    expect(dischargeRes.body.data.created).toBe(true);

    const updatedAdmission = await prisma.patientAdmission.findUniqueOrThrow({
      where: { patientName },
    });
    expect(updatedAdmission.admissionStatus).toBe('Discharged');

    // 6. Guardian email readiness KPIs & pagination (HIGH-U7)
    await request(app.getHttpServer())
      .get('/api/v1/admin/finance/settings/guardian-email-readiness?page=1&limit=1')
      .set('Cookie', cmSession.cookies)
      .expect(403);

    const readinessRes = await request(app.getHttpServer())
      .get('/api/v1/admin/finance/settings/guardian-email-readiness?page=1&limit=1')
      .set('Cookie', adminSession.cookies)
      .expect(200);
    expect(readinessRes.body.data.meta).toMatchObject({ page: 1, limit: 1 });
    expect(readinessRes.body.data.summary.totalPatients).toBeGreaterThanOrEqual(1);
    expect(readinessRes.body.data.items.length).toBeLessThanOrEqual(1);
  });
});
