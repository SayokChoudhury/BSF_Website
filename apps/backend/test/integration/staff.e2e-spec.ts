import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(csrfCookie.split(';')[0].split('=').slice(1).join('='));
}

describe('Staff Management API Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';
  const createdStaffIds: string[] = [];

  const cmEmail = 'e2e-staff-cm@bsf.local';
  const adminEmail = 'e2e-staff-admin@bsf.local';
  const testPassword = 'StaffE2EPassword@123';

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
      where: { email: { in: [cmEmail, adminEmail] } },
    });

    const [passwordHash, cmRole, adminRole] = await Promise.all([
      argon2.hash(testPassword, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'CONTENT_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
    ]);

    for (const [email, fullName, roleId] of [
      [cmEmail, 'E2E Staff Content Manager', cmRole.id],
      [adminEmail, 'E2E Staff Admin', adminRole.id],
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
    if (createdStaffIds.length > 0) {
      await prisma.staffMember.deleteMany({
        where: { id: { in: createdStaffIds } },
      });
    }
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-staff-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-staff-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [cmEmail, adminEmail] } },
    });
    await app.close();
  });

  it('hides unverified qualifications publicly until verified, supports reorder, and enforces staff:manage RBAC', async () => {
    // 1. CONTENT_MANAGER lacks staff:manage -> 403 Forbidden
    const cmLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-staff-e2e')
      .send({ email: cmEmail, password: testPassword })
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/admin/staff')
      .set('Cookie', cmLogin.headers['set-cookie'] as unknown as string[])
      .expect(403);

    // 2. ADMIN creates two staff profiles (first with qualificationsVerified: false)
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-staff-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const adminCookies = adminLogin.headers['set-cookie'] as unknown as string[];
    const adminCsrf = extractCsrfValue(adminCookies);

    const staff1Res = await request(app.getHttpServer())
      .post('/api/v1/admin/staff')
      .set('User-Agent', 'supertest-staff-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        fullName: '[PLACEHOLDER: E2E Counsellor One]',
        designation: 'Counsellor',
        qualifications: 'Pending Verification M.Sc.',
        qualificationsVerified: false,
        bio: 'Supports individuals and families during rehabilitation.',
        displayOrder: 2,
      })
      .expect(201);
    const staff1Id = staff1Res.body.data.id as string;
    createdStaffIds.push(staff1Id);

    const staff2Res = await request(app.getHttpServer())
      .post('/api/v1/admin/staff')
      .set('User-Agent', 'supertest-staff-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        fullName: '[PLACEHOLDER: E2E Coordinator Two]',
        designation: 'Programme Coordinator',
        qualifications: 'Verified MSW',
        qualificationsVerified: true,
        bio: 'Coordinates structured outreach and recovery workshops.',
        displayOrder: 1,
      })
      .expect(201);
    const staff2Id = staff2Res.body.data.id as string;
    createdStaffIds.push(staff2Id);

    // 3. Publish both profiles
    for (const id of [staff1Id, staff2Id]) {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/staff/${id}/publish`)
        .set('User-Agent', 'supertest-staff-e2e')
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', adminCsrf)
        .expect(200);
    }

    // 4. Public GET /api/v1/staff hides unverified qualifications for staff1
    const pubBeforeVerify = await request(app.getHttpServer())
      .get('/api/v1/staff')
      .expect(200);
    const pubStaff1Before = (
      pubBeforeVerify.body.data as Array<{
        id: string;
        qualifications: string | null;
        qualificationsVerified: boolean;
      }>
    ).find((item) => item.id === staff1Id);
    expect(pubStaff1Before).toBeDefined();
    expect(pubStaff1Before?.qualificationsVerified).toBe(false);
    expect(pubStaff1Before?.qualifications).toBeNull();

    // 5. Verify qualifications and reorder staff1 ahead of staff2
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/staff/${staff1Id}`)
      .set('User-Agent', 'supertest-staff-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({ qualificationsVerified: true })
      .expect(200);

    await request(app.getHttpServer())
      .patch('/api/v1/admin/staff/reorder')
      .set('User-Agent', 'supertest-staff-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        items: [
          { id: staff1Id, displayOrder: 1 },
          { id: staff2Id, displayOrder: 2 },
        ],
      })
      .expect(200);

    const pubAfterVerify = await request(app.getHttpServer())
      .get('/api/v1/staff')
      .expect(200);
    const pubList = pubAfterVerify.body.data as Array<{
      id: string;
      qualifications: string | null;
      qualificationsVerified: boolean;
      displayOrder: number;
    }>;
    const idx1 = pubList.findIndex((item) => item.id === staff1Id);
    const idx2 = pubList.findIndex((item) => item.id === staff2Id);
    expect(idx1).toBeGreaterThanOrEqual(0);
    expect(idx1).toBeLessThan(idx2);
    expect(pubList[idx1].qualifications).toBe('Pending Verification M.Sc.');
    expect(pubList[idx1].qualificationsVerified).toBe(true);

    // 6. Delete hides from public endpoint
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/staff/${staff1Id}`)
      .set('User-Agent', 'supertest-staff-e2e')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', adminCsrf)
      .expect(200);

    const pubAfterDelete = await request(app.getHttpServer())
      .get('/api/v1/staff')
      .expect(200);
    expect(
      (pubAfterDelete.body.data as Array<{ id: string }>).some(
        (item) => item.id === staff1Id,
      ),
    ).toBe(false);
  });
});
