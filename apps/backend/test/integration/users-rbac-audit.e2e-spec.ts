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

describe('Admin Users, Roles & Audit Logs Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const adminEmail = 'e2e-regular-admin@bsf.local';
  const superAdminEmail = 'e2e-users-superadmin@bsf.local';
  const createdEmail = 'e2e-created-cm@bsf.local';
  const testPassword = 'Step24E2EPassword@123';
  const createdUserPassword = 'CreatedContentMgr@123';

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
      where: { email: { in: [adminEmail, superAdminEmail, createdEmail] } },
    });

    const [passwordHash, adminRole, superRole] = await Promise.all([
      argon2.hash(testPassword, { type: argon2.argon2id }),
      prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'SUPER_ADMIN' } }),
    ]);

    const regularAdmin = await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'E2E Regular Admin',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: regularAdmin.id, roleId: adminRole.id },
    });

    const superAdmin = await prisma.adminUser.create({
      data: {
        email: superAdminEmail,
        fullName: 'E2E Users Super Admin',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: superAdmin.id, roleId: superRole.id },
    });
  });

  afterAll(async () => {
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-step24-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-step24-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [adminEmail, superAdminEmail, createdEmail] } },
    });
    await app.close();
  });

  it('blocks non-Super-Admin (ADMIN role) with 403 Forbidden on users, roles, and audit-logs endpoints', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-step24-e2e')
      .send({ email: adminEmail, password: testPassword })
      .expect(200);
    const cookies = loginRes.headers['set-cookie'] as unknown as string[];

    await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set('Cookie', cookies)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/admin/roles')
      .set('Cookie', cookies)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs')
      .set('Cookie', cookies)
      .expect(403);
  });

  it('allows SUPER_ADMIN to list roles, create/update/reassign/deactivate user, block self-deactivation, and inspect audit logs', async () => {
    const superLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-step24-e2e')
      .send({ email: superAdminEmail, password: testPassword })
      .expect(200);

    const superCookies = superLogin.headers['set-cookie'] as unknown as string[];
    const superCsrf = extractCsrfValue(superCookies);
    const superId = superLogin.body.data.user.id as string;

    // 1. List roles & permissions
    const rolesRes = await request(app.getHttpServer())
      .get('/api/v1/admin/roles')
      .set('Cookie', superCookies)
      .expect(200);
    expect(rolesRes.body.data.map((r: { name: string }) => r.name)).toEqual(
      expect.arrayContaining([
        'SUPER_ADMIN',
        'ADMIN',
        'CONTENT_MANAGER',
        'ENQUIRY_MANAGER',
      ]),
    );

    // 2. Create test CONTENT_MANAGER user
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .set('User-Agent', 'supertest-step24-e2e')
      .set('Cookie', superCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', superCsrf)
      .send({
        email: createdEmail,
        fullName: 'E2E Created Content Manager',
        password: createdUserPassword,
        roleNames: ['CONTENT_MANAGER'],
      })
      .expect(201);

    const createdUser = createRes.body.data as {
      id: string;
      email: string;
      roles: string[];
      passwordHash?: string;
    };
    expect(createdUser.email).toBe(createdEmail);
    expect(createdUser.roles).toEqual(['CONTENT_MANAGER']);
    expect(createdUser.passwordHash).toBeUndefined();

    // Duplicate email -> 409 Conflict
    await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .set('User-Agent', 'supertest-step24-e2e')
      .set('Cookie', superCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', superCsrf)
      .send({
        email: createdEmail,
        fullName: 'Duplicate',
        password: createdUserPassword,
        roleNames: ['CONTENT_MANAGER'],
      })
      .expect(409);

    // 3. List users with filter & pagination
    const listUsersRes = await request(app.getHttpServer())
      .get('/api/v1/admin/users?page=1&limit=10&role=CONTENT_MANAGER')
      .set('Cookie', superCookies)
      .expect(200);
    expect(
      listUsersRes.body.data.some((u: { id: string }) => u.id === createdUser.id),
    ).toBe(true);
    expect(listUsersRes.body.meta).toMatchObject({ page: 1, limit: 10 });

    // 4. Verify newly created user can log in
    const createdLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-step24-e2e')
      .send({ email: createdEmail, password: createdUserPassword })
      .expect(200);
    const createdUserCookies = createdLogin.headers['set-cookie'] as unknown as string[];

    // 5. Prevent self-deactivation on PATCH and DELETE
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${superId}`)
      .set('User-Agent', 'supertest-step24-e2e')
      .set('Cookie', superCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', superCsrf)
      .send({ isActive: false })
      .expect(400);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/users/${superId}`)
      .set('User-Agent', 'supertest-step24-e2e')
      .set('Cookie', superCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', superCsrf)
      .expect(400);

    // 6. Update user profile & reassign role to ENQUIRY_MANAGER
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${createdUser.id}`)
      .set('User-Agent', 'supertest-step24-e2e')
      .set('Cookie', superCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', superCsrf)
      .send({ fullName: 'Renamed E2E Staff' })
      .expect(200);
    expect(patchRes.body.data.fullName).toBe('Renamed E2E Staff');

    const rolesPatchRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${createdUser.id}/roles`)
      .set('User-Agent', 'supertest-step24-e2e')
      .set('Cookie', superCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', superCsrf)
      .send({ roleNames: ['ENQUIRY_MANAGER'] })
      .expect(200);
    expect(rolesPatchRes.body.data.roles).toEqual(['ENQUIRY_MANAGER']);

    // 7. Soft-deactivate created user -> existing session invalidated (401 on /me)
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/users/${createdUser.id}`)
      .set('User-Agent', 'supertest-step24-e2e')
      .set('Cookie', superCookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', superCsrf)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', createdUserCookies)
      .expect(401);

    // 8. Query filtered audit logs -> contains ADMIN_USER_CREATED for createdUser.id
    const today = new Date().toISOString().slice(0, 10);
    const auditRes = await request(app.getHttpServer())
      .get(
        `/api/v1/admin/audit-logs?actorId=${superId}&action=ADMIN_USER_CREATED&resourceType=ADMIN_USER&from=${today}&to=${today}`,
      )
      .set('Cookie', superCookies)
      .expect(200);

    expect(
      auditRes.body.data.some(
        (row: { resourceId: string | null; action: string }) =>
          row.action === 'ADMIN_USER_CREATED' &&
          row.resourceId === createdUser.id,
      ),
    ).toBe(true);
    expect(auditRes.body.meta).toMatchObject({ page: 1, limit: 20 });
  });

  it('prevents delegated non-SUPER_ADMIN with users:manage + roles:manage from escalating to SUPER_ADMIN or granting higher permissions (HIGH-S3)', async () => {
    const delegatedRoleName = 'E2E_DELEGATED_RBAC_MGR';
    const delegatedEmail = 'e2e-delegated-rbac@bsf.local';

    await prisma.adminUser.deleteMany({ where: { email: delegatedEmail } });
    await prisma.role.deleteMany({ where: { name: delegatedRoleName } });

    try {
      const perms = await prisma.permission.findMany({
        where: {
          code: { in: ['users:manage', 'roles:manage', 'dashboard:read'] },
        },
        select: { id: true },
      });
      const role = await prisma.role.create({
        data: {
          name: delegatedRoleName,
          description: 'E2E delegated RBAC manager',
          isSystem: false,
        },
      });
      await prisma.rolePermission.createMany({
        data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })),
      });
      const passwordHash = await argon2.hash(testPassword, {
        type: argon2.argon2id,
      });
      const delegatedUser = await prisma.adminUser.create({
        data: {
          email: delegatedEmail,
          fullName: 'E2E Delegated RBAC',
          passwordHash,
          isActive: true,
        },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: delegatedUser.id, roleId: role.id },
      });

      const superUser = await prisma.adminUser.findFirstOrThrow({
        where: { email: superAdminEmail, deletedAt: null },
        select: { id: true },
      });
      const regularAdmin = await prisma.adminUser.findFirstOrThrow({
        where: { email: adminEmail, deletedAt: null },
        select: { id: true },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'supertest-step24-e2e')
        .send({ email: delegatedEmail, password: testPassword })
        .expect(200);
      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      const csrf = extractCsrfValue(cookies);

      // Cannot create SUPER_ADMIN or ADMIN (permissions not held)
      await request(app.getHttpServer())
        .post('/api/v1/admin/users')
        .set('User-Agent', 'supertest-step24-e2e')
        .set('Cookie', cookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', csrf)
        .send({
          email: 'e2e-blocked-super@bsf.local',
          fullName: 'Blocked Super',
          password: createdUserPassword,
          roleNames: ['SUPER_ADMIN'],
        })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/admin/users')
        .set('User-Agent', 'supertest-step24-e2e')
        .set('Cookie', cookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', csrf)
        .send({
          email: 'e2e-blocked-admin@bsf.local',
          fullName: 'Blocked Admin',
          password: createdUserPassword,
          roleNames: ['ADMIN'],
        })
        .expect(403);

      // Cannot promote regular admin to SUPER_ADMIN or demote/deactivate SUPER_ADMIN
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/users/${regularAdmin.id}/roles`)
        .set('User-Agent', 'supertest-step24-e2e')
        .set('Cookie', cookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', csrf)
        .send({ roleNames: ['SUPER_ADMIN'] })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/api/v1/admin/users/${superUser.id}/roles`)
        .set('User-Agent', 'supertest-step24-e2e')
        .set('Cookie', cookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', csrf)
        .send({ roleNames: ['CONTENT_MANAGER'] })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/users/${superUser.id}`)
        .set('User-Agent', 'supertest-step24-e2e')
        .set('Cookie', cookies)
        .set('Origin', trustedOrigin)
        .set('X-CSRF-Token', csrf)
        .expect(403);
    } finally {
      await prisma.adminUser.deleteMany({ where: { email: delegatedEmail } });
      await prisma.role.deleteMany({ where: { name: delegatedRoleName } });
    }
  });

  it('serializes concurrent SUPER_ADMIN guard sections via PostgreSQL pg_advisory_xact_lock (HIGH-S4)', async () => {
    const events: string[] = [];
    const runTx = (label: string, holdMs: number) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bsf_super_admin_guard'))`;
        events.push(`${label}:enter`);
        await new Promise((resolve) => setTimeout(resolve, holdMs));
        events.push(`${label}:exit`);
      });

    await Promise.all([runTx('tx1', 120), runTx('tx2', 40)]);
    expect(events).toHaveLength(4);
    expect(events[1]).toBe(`${events[0]!.split(':')[0]}:exit`);
    expect(events[3]).toBe(`${events[2]!.split(':')[0]}:exit`);
  });
});
