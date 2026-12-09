import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

type RoleName =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'CONTENT_MANAGER'
  | 'ENQUIRY_MANAGER';

interface SessionCreds {
  cookies: string[];
  csrfToken: string;
}

interface RbacCase {
  label: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  deniedRoles: RoleName[];
  allowedGetRoles?: RoleName[];
}

const SAMPLE_UUID = '00000000-0000-4000-8000-000000000000';

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(
    csrfCookie.split(';')[0].split('=').slice(1).join('='),
  );
}

describe('Comprehensive Admin RBAC Endpoint Matrix (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const testUsers: Record<RoleName, string> = {
    SUPER_ADMIN: 'e2e-matrix-super@bsf.local',
    ADMIN: 'e2e-matrix-admin@bsf.local',
    CONTENT_MANAGER: 'e2e-matrix-cm@bsf.local',
    ENQUIRY_MANAGER: 'e2e-matrix-em@bsf.local',
  };
  const testPassword = 'MatrixRbacPassword@123';
  const sessions = {} as Record<RoleName, SessionCreds>;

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

    const emails = Object.values(testUsers);
    await prisma.adminUser.deleteMany({
      where: { email: { in: emails } },
    });

    const passwordHash = await argon2.hash(testPassword, {
      type: argon2.argon2id,
    });

    for (const [roleName, email] of Object.entries(testUsers) as Array<
      [RoleName, string]
    >) {
      const role = await prisma.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      const user = await prisma.adminUser.create({
        data: {
          email,
          fullName: `Matrix ${roleName}`,
          passwordHash,
          isActive: true,
        },
      });
      await prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId: role.id },
      });

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'supertest-rbac-matrix-e2e')
        .send({ email, password: testPassword })
        .expect(200);

      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      sessions[roleName] = {
        cookies,
        csrfToken: extractCsrfValue(cookies),
      };
    }
  });

  afterAll(async () => {
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-rbac-matrix-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-rbac-matrix-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: Object.values(testUsers) } },
    });
    await app.close();
  });

  const matrixCases: RbacCase[] = [
    {
      label: 'Dashboard summary',
      method: 'GET',
      path: '/api/v1/admin/dashboard',
      deniedRoles: [],
      allowedGetRoles: [
        'SUPER_ADMIN',
        'ADMIN',
        'CONTENT_MANAGER',
        'ENQUIRY_MANAGER',
      ],
    },
    {
      label: 'Enquiries list',
      method: 'GET',
      path: '/api/v1/admin/enquiries',
      deniedRoles: ['CONTENT_MANAGER'],
      allowedGetRoles: ['SUPER_ADMIN', 'ADMIN', 'ENQUIRY_MANAGER'],
    },
    {
      label: 'Enquiry assignees list',
      method: 'GET',
      path: '/api/v1/admin/enquiries/assignees',
      deniedRoles: ['CONTENT_MANAGER'],
    },
    {
      label: 'Enquiries CSV export',
      method: 'GET',
      path: '/api/v1/admin/enquiries/export',
      deniedRoles: ['CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
    },
    {
      label: 'Enquiry update status/assignee',
      method: 'PATCH',
      path: `/api/v1/admin/enquiries/${SAMPLE_UUID}`,
      body: { status: 'CONTACTED' },
      deniedRoles: ['CONTENT_MANAGER'],
    },
    {
      label: 'Pages list',
      method: 'GET',
      path: '/api/v1/admin/pages',
      deniedRoles: ['ENQUIRY_MANAGER'],
      allowedGetRoles: ['SUPER_ADMIN', 'ADMIN', 'CONTENT_MANAGER'],
    },
    {
      label: 'Preview token generation',
      method: 'POST',
      path: '/api/v1/admin/preview-token',
      body: { entityType: 'page', slug: 'home' },
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'Services list & delete',
      method: 'GET',
      path: '/api/v1/admin/services',
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'Services soft delete',
      method: 'DELETE',
      path: `/api/v1/admin/services/${SAMPLE_UUID}`,
      deniedRoles: ['CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
    },
    {
      label: 'Staff management list',
      method: 'GET',
      path: '/api/v1/admin/staff',
      deniedRoles: ['CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
      allowedGetRoles: ['SUPER_ADMIN', 'ADMIN'],
    },
    {
      label: 'Gallery admin list',
      method: 'GET',
      path: '/api/v1/admin/gallery',
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'Testimonials admin list',
      method: 'GET',
      path: '/api/v1/admin/testimonials',
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'Announcements admin list',
      method: 'GET',
      path: '/api/v1/admin/announcements',
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'Blog admin list',
      method: 'GET',
      path: '/api/v1/admin/blog',
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'FAQs & categories admin list',
      method: 'GET',
      path: '/api/v1/admin/faqs',
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'FAQ categories admin list',
      method: 'GET',
      path: '/api/v1/admin/faq-categories',
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'Media library list',
      method: 'GET',
      path: '/api/v1/admin/media',
      deniedRoles: ['ENQUIRY_MANAGER'],
      allowedGetRoles: ['SUPER_ADMIN', 'ADMIN', 'CONTENT_MANAGER'],
    },
    {
      label: 'Media upload',
      method: 'POST',
      path: '/api/v1/admin/media',
      body: {},
      deniedRoles: ['ENQUIRY_MANAGER'],
    },
    {
      label: 'Media soft delete',
      method: 'DELETE',
      path: `/api/v1/admin/media/${SAMPLE_UUID}`,
      deniedRoles: ['CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
    },
    {
      label: 'Website settings read',
      method: 'GET',
      path: '/api/v1/admin/settings',
      deniedRoles: ['CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
      allowedGetRoles: ['SUPER_ADMIN', 'ADMIN'],
    },
    {
      label: 'Website settings update',
      method: 'PATCH',
      path: '/api/v1/admin/settings/announcement_banner',
      body: { enabled: false, text: 'Test' },
      deniedRoles: ['CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
    },
    {
      label: 'Admin users list',
      method: 'GET',
      path: '/api/v1/admin/users',
      deniedRoles: ['ADMIN', 'CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
      allowedGetRoles: ['SUPER_ADMIN'],
    },
    {
      label: 'Admin user creation',
      method: 'POST',
      path: '/api/v1/admin/users',
      body: {},
      deniedRoles: ['ADMIN', 'CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
    },
    {
      label: 'Roles list',
      method: 'GET',
      path: '/api/v1/admin/roles',
      deniedRoles: ['ADMIN', 'CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
      allowedGetRoles: ['SUPER_ADMIN'],
    },
    {
      label: 'Immutable audit logs viewer',
      method: 'GET',
      path: '/api/v1/admin/audit-logs',
      deniedRoles: ['ADMIN', 'CONTENT_MANAGER', 'ENQUIRY_MANAGER'],
      allowedGetRoles: ['SUPER_ADMIN'],
    },
  ];

  function sendRequest(
    method: RbacCase['method'],
    path: string,
    creds?: SessionCreds,
    body?: Record<string, unknown>,
  ) {
    const server = app.getHttpServer();
    let req: request.Test;
    if (method === 'GET') {
      req = request(server).get(path);
    } else if (method === 'POST') {
      req = request(server).post(path);
    } else if (method === 'PATCH') {
      req = request(server).patch(path);
    } else {
      req = request(server).delete(path);
    }

    req.set('User-Agent', 'supertest-rbac-matrix-e2e');
    if (creds) {
      req.set('Cookie', creds.cookies);
      if (method !== 'GET') {
        req.set('Origin', trustedOrigin).set('X-CSRF-Token', creds.csrfToken);
      }
    } else if (method !== 'GET') {
      req.set('Origin', trustedOrigin);
    }

    if (body && method !== 'GET') {
      req.send(body);
    }

    return req;
  }

  it.each(matrixCases)(
    'returns 401 when unauthenticated on $method $path ($label)',
    async ({ method, path, body }) => {
      const res = await sendRequest(method, path, undefined, body).expect(401);
      expect(res.body.success).toBe(false);
    },
  );

  it.each(matrixCases.filter((c) => c.deniedRoles.length > 0))(
    'returns 403 Forbidden for unauthorized roles on $method $path ($label)',
    async ({ method, path, body, deniedRoles }) => {
      for (const role of deniedRoles) {
        const res = await sendRequest(method, path, sessions[role], body).expect(
          403,
        );
        expect(res.body.success).toBe(false);
      }
    },
  );

  it.each(
    matrixCases.filter(
      (c) => c.method === 'GET' && (c.allowedGetRoles?.length ?? 0) > 0,
    ),
  )(
    'returns 200 OK for authorized roles on $method $path ($label)',
    async ({ method, path, allowedGetRoles }) => {
      for (const role of allowedGetRoles ?? []) {
        const res = await sendRequest(method, path, sessions[role]).expect(200);
        expect(res.body.success).toBe(true);
      }
    },
  );
});
