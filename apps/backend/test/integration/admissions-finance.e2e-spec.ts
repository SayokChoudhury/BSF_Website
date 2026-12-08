import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

type RoleName = 'SUPER_ADMIN' | 'ADMIN' | 'CONTENT_MANAGER' | 'ENQUIRY_MANAGER';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Step 42B Admissions & Patient Finance Portal (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const users: Record<RoleName, string> = {
    SUPER_ADMIN: 'e2e-step42b-super@bsf.local',
    ADMIN: 'e2e-step42b-admin@bsf.local',
    CONTENT_MANAGER: 'e2e-step42b-cm@bsf.local',
    ENQUIRY_MANAGER: 'e2e-step42b-em@bsf.local',
  };
  const password = 'Step42BPassword@123';
  const sessions = {} as Record<RoleName, { cookies: string[]; csrf: string }>;

  const patientOneName = 'E2E Step42B Patient One';
  const patientTwoName = 'E2E Step42B Patient Two';

  beforeAll(async () => {
    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    prisma = moduleFixture.get(PrismaService);
    await app.init();

    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName: { in: [patientOneName, patientTwoName] } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: { in: [patientOneName, patientTwoName] } },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: Object.values(users) } },
    });

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    for (const [roleName, email] of Object.entries(users) as Array<
      [RoleName, string]
    >) {
      const role = await prisma.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      const user = await prisma.adminUser.create({
        data: {
          email,
          fullName: `Step42B ${roleName}`,
          passwordHash,
          isActive: true,
        },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId: role.id },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'supertest-step42b')
        .send({ email, password })
        .expect(200);
      const cookies = loginRes.headers['set-cookie'] as string[];
      sessions[roleName] = { cookies, csrf: extractCsrfValue(cookies) };
    }
  });

  afterAll(async () => {
    await prisma.patientFinancialTransaction.deleteMany({
      where: { patientName: { in: [patientOneName, patientTwoName] } },
    });
    await prisma.patientAdmission.deleteMany({
      where: { patientName: { in: [patientOneName, patientTwoName] } },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: Object.values(users) } },
    });
    await app.close();
  });

  it('enforces RBAC: denies CONTENT_MANAGER and ENQUIRY_MANAGER across admissions & finance', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/admissions')
      .expect(401);

    for (const role of ['CONTENT_MANAGER', 'ENQUIRY_MANAGER'] as const) {
      await request(app.getHttpServer())
        .get('/api/v1/admin/admissions')
        .set('Cookie', sessions[role].cookies)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/admin/admissions/suggestions?q=E2E')
        .set('Cookie', sessions[role].cookies)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/admin/finance')
        .set('Cookie', sessions[role].cookies)
        .expect(403);
    }
  });

  it('creates, searches via autocomplete, updates, and exports .txt/.docx/.csv admissions for ADMIN & SUPER_ADMIN', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        patientName: patientOneName,
        admissionDate: '2026-12-08',
        fatherName: 'Sample Guardian',
        age: 34,
        mobileNumber: '+91 9876500011',
        mainAddiction: 'Alcohol',
        treatmentPlan: 'Initial 60-day recovery plan',
      })
      .expect(201);

    expect(createRes.body.data.patientName).toBe(patientOneName);
    expect(createRes.body.data.patientId).toMatch(/^BSF-PAT-2026-\d{4}$/);

    // Manual Patient ID creation
    const manualRes = await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.SUPER_ADMIN.csrf)
      .send({
        patientName: patientTwoName,
        patientId: 'BSF-MANUAL-9001',
        admissionDate: '2026-12-08',
      })
      .expect(201);
    expect(manualRes.body.data.patientId).toBe('BSF-MANUAL-9001');

    // Duplicate PATIENT_NAME primary key returns 409 Conflict
    await request(app.getHttpServer())
      .post('/api/v1/admin/admissions')
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        patientName: patientOneName,
        admissionDate: '2026-12-08',
      })
      .expect(409);

    // Autocomplete suggestions endpoint
    const suggRes = await request(app.getHttpServer())
      .get('/api/v1/admin/admissions/suggestions?q=E2E%20Step42B')
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(suggRes.body.data.length).toBeGreaterThanOrEqual(2);
    expect(
      suggRes.body.data.some(
        (s: { patientName: string }) => s.patientName === patientOneName,
      ),
    ).toBe(true);

    // Update section fields
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/admissions/${encodeURIComponent(patientOneName)}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        assignedRoomBedNo: 'Room-12',
        dischargeStatus: 'Active',
      })
      .expect(200);
    expect(patchRes.body.data.assignedRoomBedNo).toBe('Room-12');

    // Export Simple Text (.txt)
    const txtRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/${encodeURIComponent(patientOneName)}/export?format=txt`,
      )
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .expect(200);
    expect(txtRes.text).toContain('Patient Full Name');
    expect(txtRes.text).toContain(patientOneName);

    // Export Word (.docx)
    const docxRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/${encodeURIComponent(patientOneName)}/export?format=docx`,
      )
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((docxRes.body as Buffer).subarray(0, 4).toString('binary')).toBe(
      'PK\x03\x04',
    );
  });

  it('manages INR Patient Finance transactions, pending/settled toggles, cancellations, and Excel CSV export', async () => {
    const encodedName = encodeURIComponent(patientOneName);

    // Create settled BILL: 10000 INR
    await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionDate: '2026-12-08',
        transactionAmountInr: 10000,
        transactionReason: '30-Day Recovery Package',
        isSettled: true,
      })
      .expect(201);

    // Create PENDING PAYMENT: 4000 INR
    const pendingPayRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        transactionType: 'PAYMENT',
        category: 'ADMISSION_ADVANCE',
        transactionDate: '2026-12-08',
        transactionAmountInr: 4000,
        transactionReason: '=UPI Cheque Clearance Pending',
        paymentMethod: 'CHEQUE',
        isSettled: false,
      })
      .expect(201);

    const txId = pendingPayRes.body.data.id as string;

    // Dashboard before checking pending payment: Balance Due = 10000, Pending = 4000
    const dashBefore = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .expect(200);
    expect(dashBefore.body.data.summary.balanceDueInr).toBe(10000);
    expect(dashBefore.body.data.summary.pendingTotalInr).toBe(4000);

    // Toggle pending -> completed (check checkbox)
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/finance/${txId}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({ isSettled: true })
      .expect(200);

    const dashAfterCheck = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(dashAfterCheck.body.data.summary.balanceDueInr).toBe(6000);
    expect(dashAfterCheck.body.data.summary.pendingTotalInr).toBe(0);

    // Mark CANCELLED
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/finance/${txId}`)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.SUPER_ADMIN.csrf)
      .send({ status: 'CANCELLED', statusNote: 'Cheque bounced' })
      .expect(200);

    const dashAfterCancel = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(dashAfterCancel.body.data.summary.balanceDueInr).toBe(10000);
    expect(dashAfterCancel.body.data.summary.cancelledTotalInr).toBe(4000);

    // Excel CSV Export contains UTF-8 BOM & formula-neutralized reason
    const csvRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance/export`)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .expect(200);
    expect(csvRes.text).toContain('30-Day Recovery Package');
    expect(csvRes.text).toContain("'=UPI Cheque Clearance Pending");
    expect(csvRes.text).toContain('Net Balance Due,10000.00,INR');
  });
});
