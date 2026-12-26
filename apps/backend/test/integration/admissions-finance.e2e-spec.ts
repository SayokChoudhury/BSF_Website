import { inflateRawSync } from 'node:zlib';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

type RoleName = 'SUPER_ADMIN' | 'ADMIN' | 'CONTENT_MANAGER' | 'ENQUIRY_MANAGER';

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
    await prisma.patientFinanceProfile.deleteMany({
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
      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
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
    await prisma.patientFinanceProfile.deleteMany({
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
        guardianName: 'Sample Guardian',
        guardianPhoneNumber: '+91 9876500022',
        guardianEmail: 'guardian.e2e@example.com',
        age: 34,
        patientMobileNumber: '+91 9876500011',
        admissionStatus: 'Admitted',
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
        admissionStatus: 'Active',
      })
      .expect(200);
    expect(patchRes.body.data.assignedRoomBedNo).toBe('Room-12');
    expect(patchRes.body.data.admissionStatus).toBe('Active');

    // Export Simple Text (.txt) named <PATIENT_NAME>_<PATIENT_ID>.txt
    const expectedPatientId = createRes.body.data.patientId as string;
    const txtRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/${encodeURIComponent(patientOneName)}/export?format=txt`,
      )
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .expect(200);
    expect(txtRes.headers['content-disposition']).toContain(
      `_${expectedPatientId}.txt`,
    );
    expect(txtRes.text).toContain('Patient Full Name');
    expect(txtRes.text).toContain(patientOneName);

    // Export Word (.docx) named <PATIENT_NAME>_<PATIENT_ID>.docx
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
    expect(docxRes.headers['content-disposition']).toContain(
      `_${expectedPatientId}.docx`,
    );
    expect((docxRes.body as Buffer).subarray(0, 4).toString('binary')).toBe(
      'PK\x03\x04',
    );

    // Reject removed CSV export format on admissions dossier
    await request(app.getHttpServer())
      .get(
        `/api/v1/admin/admissions/${encodeURIComponent(patientOneName)}/export?format=csv`,
      )
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .expect(422);

    // Upload and delete patient photograph in RustFS without adding to media_assets
    const mediaCountBefore = await prisma.mediaAsset.count();
    const rawPhoto = await sharp({
      create: {
        width: 800,
        height: 800,
        channels: 3,
        background: { r: 30, g: 95, b: 91 },
      },
    })
      .png()
      .toBuffer();

    const photoRes = await request(app.getHttpServer())
      .post(
        `/api/v1/admin/admissions/${encodeURIComponent(patientOneName)}/photo`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .attach('file', rawPhoto, 'patient.png')
      .expect(201);
    expect(photoRes.body.data.patientPhotoUrl).toMatch(
      /\/api\/v1\/admin\/admissions\/.*\/photo\?v=\d+$/,
    );
    expect(await prisma.mediaAsset.count()).toBe(mediaCountBefore);

    const removePhotoRes = await request(app.getHttpServer())
      .delete(
        `/api/v1/admin/admissions/${encodeURIComponent(patientOneName)}/photo`,
      )
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);
    expect(removePhotoRes.body.data.patientPhotoUrl).toBeNull();
  });

  it('manages INR Patient Finance transactions, pending/settled toggles, cancellations, and Excel CSV export', async () => {
    const encodedName = encodeURIComponent(patientOneName);

    // Create pending BILL: 10000 INR
    const billRes = await request(app.getHttpServer())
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
        isSettled: false,
      })
      .expect(201);
    const billId = billRes.body.data.id as string;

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

    // Dashboard before checking pending payment: Pending Bill (10000) + Pending Payment (4000) = 14000
    const dashBefore = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .expect(200);
    expect(dashBefore.body.data.summary.balanceDueInr).toBe(14000);
    expect(dashBefore.body.data.summary.pendingPaymentsInr).toBe(4000);
    expect(dashBefore.body.data.summary.pendingTotalInr).toBe(14000);

    // Toggle pending payment -> completed (Advance = 4000, Balance Due = 10000 - 4000 = 6000)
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
    expect(dashAfterCheck.body.data.summary.completedPaidInr).toBe(4000);
    expect(dashAfterCheck.body.data.summary.pendingTotalInr).toBe(10000);

    // Mark CANCELLED on payment -> Balance Due reverts to 10000 (from pending bill)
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

    // Mark pending BILL as Made (COMPLETED) -> completed transaction does NOT add to balance due (Balance Due = 0)
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/finance/${billId}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({ isSettled: true })
      .expect(200);

    const dashAfterBillMade = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(dashAfterBillMade.body.data.summary.balanceDueInr).toBe(0);
    expect(dashAfterBillMade.body.data.summary.advanceInr).toBe(0);

    // Overpayment scenario: 16000 due + 20000 completed payment -> Balance Due = 0, Advance = 4000
    const dueBillRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionDate: '2026-12-09',
        transactionAmountInr: 16000,
        transactionReason: 'Monthly Rehab Stay',
        isSettled: false,
      })
      .expect(201);

    const overPayRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        transactionType: 'PAYMENT',
        category: 'ADMISSION_ADVANCE',
        transactionDate: '2026-12-09',
        transactionAmountInr: 20000,
        transactionReason: 'Advance Family Deposit',
        paymentMethod: 'UPI',
        isSettled: true,
      })
      .expect(201);

    const dashAdvance = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(dashAdvance.body.data.summary.balanceDueInr).toBe(0);
    expect(dashAdvance.body.data.summary.advanceInr).toBe(4000);
    expect(dashAdvance.body.data.summary.completedPaidInr).toBe(20000);

    // Formatted Excel (.xlsx) Export uses <PATIENT_NAME>_Finance_<CURRENT_DATE>.xlsx & structured OOXML sheets
    const xlsxRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance/export?format=xlsx`)
      .set('Cookie', sessions.SUPER_ADMIN.cookies)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(xlsxRes.headers['cache-control']).toContain('no-store');
    expect(xlsxRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(xlsxRes.headers['content-disposition']).toMatch(
      /_Finance_\d{4}-\d{2}-\d{2}\.xlsx/,
    );
    const workbookEntries = readZipXmlEntries(xlsxRes.body as Buffer);
    expect(workbookEntries['xl/styles.xml']).toContain('<b/>');
    expect(workbookEntries['xl/styles.xml']).toContain('indent="1"');
    const sheetXml = workbookEntries['xl/worksheets/sheet1.xml'];
    expect(sheetXml).toContain('BOLPUR SHANTI FOUNDATION');
    expect(sheetXml).toContain('2. FINANCIAL SUMMARY (INR)');
    expect(sheetXml).toContain('3. ITEMIZED TRANSACTION LEDGER');
    expect(sheetXml).toContain('>Episode<');
    expect(sheetXml).toContain('30-Day Recovery Package');
    expect(sheetXml).toContain('=UPI Cheque Clearance Pending');
    expect(sheetXml).toContain('Total Payments Received');
    expect(sheetXml).toContain('Pending Dues');
    expect(sheetXml).toContain('Refunded');
    expect(sheetXml).toContain('<v>20000</v>');
    expect(sheetXml).toContain('Net Balance Due');
    const summarySectionXml = sheetXml.split('3. ITEMIZED TRANSACTION LEDGER')[0];
    expect(summarySectionXml).not.toContain('Advance (Credit Balance)');
    expect(summarySectionXml).not.toContain('Completed Bills &amp; Charges');
    expect(summarySectionXml).not.toContain('Adjustments / Discounts');
    expect(summarySectionXml).not.toContain('Cancelled');

    // Adding a Payment Refunded (transactionType: REFUND, 1500) reduces Advance (4000 -> 2500)
    const advanceRefundRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        transactionType: 'REFUND',
        category: 'ADMISSION_ADVANCE',
        transactionDate: '2026-12-09',
        transactionAmountInr: 1500,
        transactionReason: 'Partial Advance Refund',
        paymentMethod: 'UPI',
        status: 'REFUNDED',
        isSettled: false,
      })
      .expect(201);

    const dashAfterAdvanceRefund = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(dashAfterAdvanceRefund.body.data.summary.advanceInr).toBe(2500);
    expect(dashAfterAdvanceRefund.body.data.summary.balanceDueInr).toBe(0);
    expect(dashAfterAdvanceRefund.body.data.summary.refundedTotalInr).toBe(1500);

    // Clean up extra overpayment & refund rows before due-state refund check & non-finance deletion test
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/finance/${advanceRefundRes.body.data.id as string}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/finance/${overPayRes.body.data.id as string}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);

    // With pending due 16000 and no completed payments, adding REFUNDED 1500 increases Net Balance Due -> 17500
    const dueRefundRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .send({
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionDate: '2026-12-09',
        transactionAmountInr: 1500,
        transactionReason: 'Post-Discharge Fee Refund',
        paymentMethod: 'CASH',
        status: 'REFUNDED',
        isSettled: false,
      })
      .expect(201);

    const dashAfterDueRefund = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(dashAfterDueRefund.body.data.summary.advanceInr).toBe(0);
    expect(dashAfterDueRefund.body.data.summary.balanceDueInr).toBe(17500);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/finance/${dueRefundRes.body.data.id as string}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/finance/${dueBillRes.body.data.id as string}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);

    // Non-finance roles cannot delete a transaction
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/finance/${txId}`)
      .set('Cookie', sessions.CONTENT_MANAGER.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.CONTENT_MANAGER.csrf)
      .expect(403);

    // ADMIN deletes mistaken transaction and ledger recalculates
    const delRes = await request(app.getHttpServer())
      .delete(`/api/v1/admin/finance/${txId}`)
      .set('Cookie', sessions.ADMIN.cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', sessions.ADMIN.csrf)
      .expect(200);
    expect(delRes.body.data).toEqual({ deleted: true, id: txId });

    const dashAfterDelete = await request(app.getHttpServer())
      .get(`/api/v1/admin/admissions/${encodedName}/finance`)
      .set('Cookie', sessions.ADMIN.cookies)
      .expect(200);
    expect(dashAfterDelete.body.data.transactions).toHaveLength(1);
    expect(dashAfterDelete.body.data.summary.cancelledTotalInr).toBe(0);
  });
});
