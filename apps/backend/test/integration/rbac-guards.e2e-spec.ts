import {
  Controller,
  Get,
  INestApplication,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { AuditAction } from '../../src/common/decorators/audit-action.decorator.js';
import { CurrentUser } from '../../src/common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../src/common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../src/common/guards/auth.guard.js';
import { CsrfGuard } from '../../src/common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../src/common/guards/rbac.guard.js';
import { loadAndValidateEnv } from '../../src/config/env.schema.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';

@Controller('api/v1/admin/test-rbac')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
class TestRbacController {
  @Get('users')
  @RequirePermissions('users:manage')
  listUsers(@CurrentUser() user: AuthenticatedUserView) {
    return { accessedBy: user.email, roles: user.roles };
  }

  @Post('users')
  @RequirePermissions('users:manage')
  @AuditAction('TEST_RBAC_CREATE', 'ADMIN_USER')
  createUser(@CurrentUser('email') actorEmail: string) {
    return { createdBy: actorEmail };
  }

  @Get('enquiries')
  @RequirePermissions('enquiry:read')
  listEnquiries(@CurrentUser('email') actorEmail: string) {
    return { accessedBy: actorEmail };
  }
}

function extractCsrfValue(setCookies: string[]): string {
  const csrfCookie = setCookies.find((cookie) => cookie.startsWith('bsf_csrf='));
  if (!csrfCookie) {
    throw new Error('Expected bsf_csrf cookie in response headers.');
  }
  return decodeURIComponent(csrfCookie.split(';')[0].split('=').slice(1).join('='));
}

describe('AuthGuard, CsrfGuard & RbacPermissionsGuard Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let trustedOrigin = '';

  const enquiryManagerEmail = 'e2e-enquiry-mgr@bsf.local';
  const superAdminEmail = 'e2e-super-admin@bsf.local';
  const testPassword = 'GuardTestPassword@123';

  beforeAll(async () => {
    const env = loadAndValidateEnv();
    trustedOrigin = new URL(env.FRONTEND_ORIGIN).origin;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestRbacController],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    prisma = moduleFixture.get(PrismaService);
    await app.init();

    await prisma.adminUser.deleteMany({
      where: { email: { in: [enquiryManagerEmail, superAdminEmail] } },
    });

    const passwordHash = await argon2.hash(testPassword, {
      type: argon2.argon2id,
    });

    const [enquiryRole, superRole] = await Promise.all([
      prisma.role.findUniqueOrThrow({ where: { name: 'ENQUIRY_MANAGER' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'SUPER_ADMIN' } }),
    ]);

    const enquiryUser = await prisma.adminUser.create({
      data: {
        email: enquiryManagerEmail,
        fullName: 'E2E Enquiry Manager',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: enquiryUser.id, roleId: enquiryRole.id },
    });

    const superUser = await prisma.adminUser.create({
      data: {
        email: superAdminEmail,
        fullName: 'E2E Super Admin',
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRoleAssignment.create({
      data: { userId: superUser.id, roleId: superRole.id },
    });
  });

  afterAll(async () => {
    await prisma.authSession.deleteMany({
      where: { userAgent: 'supertest-rbac-e2e' },
    });
    await prisma.auditLog.deleteMany({
      where: { userAgent: 'supertest-rbac-e2e' },
    });
    await prisma.adminUser.deleteMany({
      where: { email: { in: [enquiryManagerEmail, superAdminEmail] } },
    });
    await app.close();
  });

  it('rejects unauthenticated requests with 401 UNAUTHORIZED', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/test-rbac/users')
      .expect(401);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('blocks ENQUIRY_MANAGER with 403 on users:manage while allowing enquiry:read', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-rbac-e2e')
      .send({ email: enquiryManagerEmail, password: testPassword })
      .expect(200);
    const cookies = loginRes.headers['set-cookie'] as unknown as string[];

    const forbiddenRes = await request(app.getHttpServer())
      .get('/api/v1/admin/test-rbac/users')
      .set('Cookie', cookies)
      .expect(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');

    const allowedRes = await request(app.getHttpServer())
      .get('/api/v1/admin/test-rbac/enquiries')
      .set('Cookie', cookies)
      .expect(200);
    expect(allowedRes.body.data.accessedBy).toBe(enquiryManagerEmail);
  });

  it('enforces CsrfGuard on POST mutations and succeeds for SUPER_ADMIN with valid Origin + CSRF token', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'supertest-rbac-e2e')
      .send({ email: superAdminEmail, password: testPassword })
      .expect(200);

    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    const csrfToken = extractCsrfValue(cookies);

    // Missing Origin and CSRF token -> 403 FORBIDDEN
    await request(app.getHttpServer())
      .post('/api/v1/admin/test-rbac/users')
      .set('User-Agent', 'supertest-rbac-e2e')
      .set('Cookie', cookies)
      .expect(403);

    // Untrusted Origin -> 403 FORBIDDEN
    await request(app.getHttpServer())
      .post('/api/v1/admin/test-rbac/users')
      .set('User-Agent', 'supertest-rbac-e2e')
      .set('Cookie', cookies)
      .set('Origin', 'https://attacker.example')
      .set('X-CSRF-Token', csrfToken)
      .expect(403);

    // Mismatched CSRF header -> 403 FORBIDDEN
    await request(app.getHttpServer())
      .post('/api/v1/admin/test-rbac/users')
      .set('User-Agent', 'supertest-rbac-e2e')
      .set('Cookie', cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', 'wrong-csrf-token')
      .expect(403);

    // Valid Origin + matching X-CSRF-Token + SUPER_ADMIN permission -> 201 Created
    const successRes = await request(app.getHttpServer())
      .post('/api/v1/admin/test-rbac/users')
      .set('User-Agent', 'supertest-rbac-e2e')
      .set('Cookie', cookies)
      .set('Origin', trustedOrigin)
      .set('X-CSRF-Token', csrfToken)
      .expect(201);
    expect(successRes.body.data.createdBy).toBe(superAdminEmail);
  });
});
