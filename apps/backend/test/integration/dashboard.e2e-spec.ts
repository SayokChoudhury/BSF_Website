import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { DashboardMetricsResponse } from '../../src/modules/dashboard/dashboard.schemas.js';

describe('Admin Dashboard Metrics API Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const emEmail = 'e2e-dashboard-em@bsf.local';
  const cmEmail = 'e2e-dashboard-cm@bsf.local';
  const adminEmail = 'e2e-dashboard-admin@bsf.local';
  const superAdminEmail = 'e2e-dashboard-super@bsf.local';
  const testPassword = 'DashboardE2EPassword@123';
  const createdReferenceCodes: string[] = [];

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

    await prisma.enquiry.deleteMany({
      where: { enquirerName: 'Dashboard E2E Enquirer' },
    });
    await prisma.adminUser.deleteMany({
      where: {
        email: { in: [emEmail, cmEmail, adminEmail, superAdminEmail] },
      },
    });

    const [passwordHash, emRole, cmRole, adminRole, superAdminRole] =
      await Promise.all([
        argon2.hash(testPassword, { type: argon2.argon2id }),
        prisma.role.findUniqueOrThrow({ where: { name: 'ENQUIRY_MANAGER' } }),
        prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
        prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
        prisma.role.findUniqueOrThrow({ where: { name: 'SUPER_ADMIN' } }),
      ]);

    for (const [email, fullName, roleId] of [
      [emEmail, 'E2E Dashboard Enquiry Manager', emRole.id],
      [cmEmail, 'E2E Dashboard Content Manager', cmRole.id],
      [adminEmail, 'E2E Dashboard Admin', adminRole.id],
      [superAdminEmail, 'E2E Dashboard Super Admin', superAdminRole.id],
    ] as const) {
      const user = await prisma.adminUser.create({
        data: { email, fullName, passwordHash, isActive: true },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId },
      });
    }
  });

  afterAll(async () => {
    if (createdReferenceCodes.length > 0) {
      await prisma.enquiry.deleteMany({
        where: { referenceCode: { in: createdReferenceCodes } },
      });
    }
    await prisma.enquiry.deleteMany({
      where: { enquirerName: 'Dashboard E2E Enquirer' },
    });
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-dashboard-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-dashboard-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: {
        email: { in: [emEmail, cmEmail, adminEmail, superAdminEmail] },
      },
    });
    await app.close();
  });

  async function loginAgent(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/v1/auth/login')
      .set('Origin', trustedOrigin)
      .set('User-Agent', 'supertest-dashboard-e2e')
      .send({ email, password: testPassword })
      .expect(200);
    return agent;
  }

  it('rejects unauthenticated requests and scopes dashboard metrics to each role permissions while reflecting live enquiry inserts', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard')
      .expect(401);

    const emAgent = await loginAgent(emEmail);
    const baselineRes = await emAgent
      .get('/api/v1/admin/dashboard')
      .set('User-Agent', 'supertest-dashboard-e2e')
      .expect(200);
    const baseline = (baselineRes.body as { data: DashboardMetricsResponse })
      .data;
    expect(baseline.enquiries).toBeDefined();
    expect(baseline.publishedVsDraftCounts).toBeUndefined();
    expect(baseline.recentAdminActions).toBeUndefined();

    // Submit 1 public enquiry and confirm real-time newEnquiries increments by exactly 1
    const enquiryRes = await request(app.getHttpServer())
      .post('/api/v1/enquiries')
      .set('Origin', trustedOrigin)
      .set('User-Agent', 'supertest-dashboard-e2e')
      .send({
        enquirerName: 'Dashboard E2E Enquirer',
        relationship: 'Sibling',
        phone: '+919830011223',
        preferredContactMethod: 'PHONE',
        category: 'ADMISSION',
        message: 'Testing real-time dashboard enquiry counter increment.',
        consentGiven: true,
        sourcePage: '/enquire',
        website: '',
      })
      .expect(201);
    createdReferenceCodes.push(
      (enquiryRes.body as { data: { referenceCode: string } }).data
        .referenceCode,
    );

    const afterEnquiryRes = await emAgent
      .get('/api/v1/admin/dashboard')
      .set('User-Agent', 'supertest-dashboard-e2e')
      .expect(200);
    const afterEnquiry = (
      afterEnquiryRes.body as { data: DashboardMetricsResponse }
    ).data;
    expect(afterEnquiry.enquiries?.totalEnquiries).toBe(
      (baseline.enquiries?.totalEnquiries ?? 0) + 1,
    );
    expect(afterEnquiry.enquiries?.newEnquiries).toBe(
      (baseline.enquiries?.newEnquiries ?? 0) + 1,
    );
    expect(afterEnquiry.enquiries?.countsByCategory.ADMISSION).toBe(
      (baseline.enquiries?.countsByCategory.ADMISSION ?? 0) + 1,
    );

    // CONTENT_MANAGER receives only publishedVsDraftCounts
    const cmAgent = await loginAgent(cmEmail);
    const cmRes = await cmAgent
      .get('/api/v1/admin/dashboard')
      .set('User-Agent', 'supertest-dashboard-e2e')
      .expect(200);
    const cmData = (cmRes.body as { data: DashboardMetricsResponse }).data;
    expect(cmData.enquiries).toBeUndefined();
    expect(cmData.recentAdminActions).toBeUndefined();
    expect(cmData.publishedVsDraftCounts?.pages.published).toBeGreaterThanOrEqual(
      7,
    );

    // ADMIN receives enquiries + content counts, but NOT recentAdminActions
    const adminAgent = await loginAgent(adminEmail);
    const adminRes = await adminAgent
      .get('/api/v1/admin/dashboard')
      .set('User-Agent', 'supertest-dashboard-e2e')
      .expect(200);
    const adminData = (adminRes.body as { data: DashboardMetricsResponse })
      .data;
    expect(adminData.enquiries).toBeDefined();
    expect(adminData.publishedVsDraftCounts).toBeDefined();
    expect(adminData.recentAdminActions).toBeUndefined();

    // SUPER_ADMIN receives enquiries, content counts, and recentAdminActions (max 10)
    const superAgent = await loginAgent(superAdminEmail);
    const superRes = await superAgent
      .get('/api/v1/admin/dashboard')
      .set('User-Agent', 'supertest-dashboard-e2e')
      .expect(200);
    const superData = (superRes.body as { data: DashboardMetricsResponse })
      .data;
    expect(superData.enquiries).toBeDefined();
    expect(superData.publishedVsDraftCounts).toBeDefined();
    expect(Array.isArray(superData.recentAdminActions)).toBe(true);
    expect(superData.recentAdminActions?.length).toBeGreaterThan(0);
    expect(superData.recentAdminActions?.length).toBeLessThanOrEqual(10);
  });
});
