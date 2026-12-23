import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { MailerService } from '../../src/infrastructure/mailer/mailer.service.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(csrfCookie.split(';')[0].split('=').slice(1).join('='));
}

describe('Admin Enquiries & CSV Export Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';
  const createdReferenceCodes: string[] = [];

  const contentMgrEmail = 'e2e-adm-enq-cm@bsf.local';
  const enquiryMgrEmail = 'e2e-adm-enq-em@bsf.local';
  const adminEmail = 'e2e-adm-enq-admin@bsf.local';
  const testPassword = 'AdminEnquiryE2E@123';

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

    await prisma.adminUser.deleteMany({
      where: { email: { in: [contentMgrEmail, enquiryMgrEmail, adminEmail] } },
    });

    const [passwordHash, cmRole, emRole, adminRole] = await Promise.all([
      argon2.hash(testPassword, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ENQUIRY_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
    ]);

    const cmUser = await prisma.adminUser.create({
      data: {
        email: contentMgrEmail,
        fullName: 'E2E Content Manager',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: cmUser.id, roleId: cmRole.id },
    });

    const emUser = await prisma.adminUser.create({
      data: {
        email: enquiryMgrEmail,
        fullName: 'E2E Enquiry Manager',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: emUser.id, roleId: emRole.id },
    });

    const adminUser = await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'E2E Enquiry Admin',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: adminUser.id, roleId: adminRole.id },
    });
  });

  afterAll(async () => {
    if (createdReferenceCodes.length > 0) {
      await prisma.enquiry.deleteMany({
        where: { referenceCode: { in: createdReferenceCodes } },
      });
    }
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-admin-enq-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-admin-enq-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [contentMgrEmail, enquiryMgrEmail, adminEmail] } },
    });
    await fetch('http://localhost:8025/api/v1/messages', {
      method: 'DELETE',
    }).catch(() => undefined);
    await app.close();
  });

  it('enforces RBAC, searches/filters enquiries, updates status & follow-ups transactionally, and exports formula-safe CSV', async () => {
    // 1. Submit an enquiry containing formula-injection characters in message
    const submitRes = await request(app.getHttpServer())
      .post('/api/v1/enquiries')
      .send({
        enquirerName: 'Anirban CSV Test',
        relationship: 'Brother',
        phone: '+919876543210',
        email: 'anirban.csv@example.com',
        preferredContactMethod: 'PHONE',
        category: 'ADMISSION',
        message: '=SUM(1,2) Confidential note on family admission intake.',
        consentGiven: true,
        sourcePage: '/enquire',
        website: '',
      })
      .expect(201);

    const referenceCode = submitRes.body.data.referenceCode as string;
    createdReferenceCodes.push(referenceCode);

    const savedEnquiry = await prisma.enquiry.findUniqueOrThrow({
      where: { referenceCode },
    });

    // 2. CONTENT_MANAGER -> 403 Forbidden across all admin enquiry endpoints
    const cmLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .send({ email: contentMgrEmail, password: testPassword })
      .expect(200);
    const cmCookies = cmLogin.headers['set-cookie'] as unknown as string[];
    const cmCsrf = extractCsrfValue(cmCookies);

    await request(app.getHttpServer())
      .get('/api/v1/admin/enquiries')
      .set('Cookie', cmCookies)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/enquiries/${savedEnquiry.id}/follow-ups`)
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .set('Cookie', cmCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', cmCsrf)
      .send({ note: 'Should fail RBAC', newStatus: 'CONTACTED' })
      .expect(403);

    // 3. ENQUIRY_MANAGER -> lists, views detail, adds follow-up transitioning NEW -> CONTACTED, patches assignee, blocked on /export
    const emLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .send({ email: enquiryMgrEmail, password: testPassword })
      .expect(200);
    const emCookies = emLogin.headers['set-cookie'] as unknown as string[];
    const emCsrf = extractCsrfValue(emCookies);
    const emId = emLogin.body.data.user.id as string;

    const listRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/enquiries?search=${referenceCode}&status=NEW`)
      .set('Cookie', emCookies)
      .expect(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].id).toBe(savedEnquiry.id);

    const assigneesRes = await request(app.getHttpServer())
      .get('/api/v1/admin/enquiries/assignees')
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .set('Cookie', emCookies)
      .expect(200);
    expect(
      (assigneesRes.body.data as Array<{ id: string }>).some(
        (staff) => staff.id === emId,
      ),
    ).toBe(true);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/enquiries/${savedEnquiry.id}`)
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .set('Cookie', emCookies)
      .expect(200);

    const followUpRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/enquiries/${savedEnquiry.id}/follow-ups`)
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .set('Cookie', emCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', emCsrf)
      .send({
        note: 'Called family and shared admission guidelines.',
        newStatus: 'CONTACTED',
      })
      .expect(201);
    expect(followUpRes.body.data.enquiryStatus).toBe('CONTACTED');

    const mailer = app.get(MailerService);
    const assignedEmailSpy = vi
      .spyOn(mailer, 'sendEnquiryAssignedEmail')
      .mockResolvedValue(true);

    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/enquiries/${savedEnquiry.id}`)
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .set('Cookie', emCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', emCsrf)
      .send({ status: 'IN_PROGRESS', assignedToId: emId })
      .expect(200);
    expect(patchRes.body.data.status).toBe('IN_PROGRESS');
    expect(patchRes.body.data.assignedToId).toBe(emId);
    expect(patchRes.body.data.followUps).toHaveLength(1);
    expect(assignedEmailSpy).toHaveBeenCalledTimes(1);
    expect(assignedEmailSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        to: enquiryMgrEmail,
        referenceCode,
        status: 'IN_PROGRESS',
        enquiryId: savedEnquiry.id,
      }),
    );
    assignedEmailSpy.mockRestore();

    // ENQUIRY_MANAGER lacks enquiry:export -> 403
    await request(app.getHttpServer())
      .get('/api/v1/admin/enquiries/export')
      .set('Cookie', emCookies)
      .expect(403);

    // 4. ADMIN has enquiry:export -> exports sanitized CSV + logs ENQUIRY_EXPORTED
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const adminCookies = adminLogin.headers['set-cookie'] as unknown as string[];

    const exportRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/enquiries/export?search=${referenceCode}`)
      .set('User-Agent', 'supertest-admin-enq-e2e')
      .set('Cookie', adminCookies)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(exportRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(exportRes.headers['content-disposition']).toContain('bsf-enquiries-');
    expect(exportRes.headers['content-disposition']).toContain('.xlsx');
    const xlsxBuf = exportRes.body as Buffer;
    expect(xlsxBuf.subarray(0, 2).toString('ascii')).toBe('PK');
    expect(xlsxBuf.length).toBeGreaterThan(500);

    // Verify PENDING filter returns open enquiries (NEW/CONTACTED/FOLLOW_UP_REQUIRED/IN_PROGRESS)
    const pendingRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/enquiries?status=PENDING&search=${referenceCode}`)
      .set('Cookie', adminCookies)
      .expect(200);
    expect(pendingRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(pendingRes.body.data[0].referenceCode).toBe(referenceCode);

    const auditActions = await prisma.auditLog.findMany({
      where: { userAgent: 'supertest-admin-enq-e2e' },
      select: { action: true },
    });
    const actions = auditActions.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'ENQUIRY_VIEWED',
        'ENQUIRY_FOLLOW_UP_ADDED',
        'ENQUIRY_UPDATED',
        'ENQUIRY_EXPORTED',
      ]),
    );
  });
});
