import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { AuditAction } from '../../src/common/decorators/audit-action.decorator.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

@Controller('api/v1/test-audit')
class TestAuditController {
  @Post()
  @AuditAction('TEST_AUDIT_CREATED', 'TEST_RESOURCE')
  create(@Body() body: Record<string, unknown>) {
    return {
      id: '33333333-3333-4333-8333-333333333333',
      title: body.title,
    };
  }
}

describe('AuditLogInterceptor PostgreSQL Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestAuditController],
    }).compile();

    app = moduleFixture.createNestApplication();
    prisma = moduleFixture.get(PrismaService);
    await app.init();
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({
      where: { action: 'TEST_AUDIT_CREATED' },
    });
    await app.close();
  });

  it('persists sanitized audit log row in PostgreSQL when decorated route succeeds', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/test-audit')
      .send({ title: 'Audit Verification', password: 'must-not-be-logged' })
      .expect(201);

    expect(res.body.success).toBe(true);

    // Poll briefly for the fire-and-forget tap write to settle in PostgreSQL
    let logRow = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      logRow = await prisma.auditLog.findFirst({
        where: { action: 'TEST_AUDIT_CREATED' },
        orderBy: { createdAt: 'desc' },
      });
      if (logRow) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    expect(logRow).not.toBeNull();
    expect(logRow?.resourceType).toBe('TEST_RESOURCE');
    expect(logRow?.resourceId).toBe('33333333-3333-4333-8333-333333333333');
    expect(logRow?.metadataJson).toMatchObject({
      method: 'POST',
      path: '/api/v1/test-audit',
      payload: {
        title: 'Audit Verification',
        password: '[REDACTED]',
      },
    });
  });
});
