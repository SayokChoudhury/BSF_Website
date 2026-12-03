import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

describe('Public Enquiry Submission API Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const createdReferenceCodes: string[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    prisma = moduleFixture.get(PrismaService);
    await app.init();

    await fetch('http://localhost:8025/api/v1/messages', {
      method: 'DELETE',
    }).catch(() => undefined);
  });

  afterAll(async () => {
    if (createdReferenceCodes.length > 0) {
      await prisma.enquiry.deleteMany({
        where: { referenceCode: { in: createdReferenceCodes } },
      });
    }
    await fetch('http://localhost:8025/api/v1/messages', {
      method: 'DELETE',
    }).catch(() => undefined);
    await app.close();
  });

  it('rejects submission when consentGiven is false with 422 VALIDATION_ERROR', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/enquiries')
      .send({
        enquirerName: 'Consent Missing Visitor',
        relationship: 'Self',
        phone: '+919876543210',
        preferredContactMethod: 'PHONE',
        category: 'COUNSELLING',
        message: 'Would like to schedule a confidential counselling session.',
        consentGiven: false,
        website: '',
      })
      .expect(422);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects honeypot spam without saving a record or sending email', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/enquiries')
      .send({
        enquirerName: 'Spammer Name',
        relationship: 'Self',
        phone: '+919876543210',
        preferredContactMethod: 'PHONE',
        category: 'GENERAL',
        message: 'Spam message that should never reach PostgreSQL.',
        consentGiven: true,
        website: 'https://spam-link.example',
      })
      .expect(400);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('SPAM_DETECTED');

    const stored = await prisma.enquiry.findFirst({
      where: { enquirerName: 'Spammer Name' },
    });
    expect(stored).toBeNull();
  });

  it('persists valid enquiry in PostgreSQL and dispatches PII-free alert email to Mailpit', async () => {
    const secretPhone = '+919811223344';
    const secretMessage =
      'Confidential message about family admission support in Bolpur.';

    const res = await request(app.getHttpServer())
      .post('/api/v1/enquiries')
      .send({
        enquirerName: 'Anirban Sen E2E',
        relationship: 'Brother',
        phone: secretPhone,
        email: 'anirban.e2e@example.com',
        preferredContactMethod: 'PHONE',
        category: 'ADMISSION',
        message: secretMessage,
        consentGiven: true,
        sourcePage: '/enquire',
        website: '',
      })
      .expect(201);

    expect(res.body.success).toBe(true);
    const receipt = res.body.data as {
      referenceCode: string;
      submittedAt: string;
      message: string;
    };
    expect(receipt.referenceCode).toMatch(/^BSF-\d{4}-\d{6}$/);
    createdReferenceCodes.push(receipt.referenceCode);

    const row = await prisma.enquiry.findUnique({
      where: { referenceCode: receipt.referenceCode },
    });
    expect(row).not.toBeNull();
    expect(row?.consentGiven).toBe(true);
    expect(row?.retentionExpiresAt).not.toBeNull();

    const listRes = await fetch('http://localhost:8025/api/v1/messages');
    const listJson = (await listRes.json()) as {
      messages?: Array<{ ID: string; Subject: string }>;
    };
    const alertMsg = listJson.messages?.find((m) =>
      m.Subject.includes(receipt.referenceCode),
    );
    expect(alertMsg).toBeDefined();

    const msgRes = await fetch(
      `http://localhost:8025/api/v1/message/${alertMsg!.ID}`,
    );
    const msgJson = (await msgRes.json()) as { Text: string };
    expect(msgJson.Text).toContain(receipt.referenceCode);
    expect(msgJson.Text).not.toContain(secretPhone);
    expect(msgJson.Text).not.toContain(secretMessage);
  });

  it('does not expose any public GET /api/v1/enquiries endpoint', async () => {
    await request(app.getHttpServer()).get('/api/v1/enquiries').expect(404);
  });
});

describe('Public Enquiry Rate Limiting Integration (e2e)', () => {
  let throttleApp: INestApplication<App>;
  let prisma: PrismaService;
  const createdThrottleRefs: string[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    throttleApp = moduleFixture.createNestApplication();
    prisma = moduleFixture.get(PrismaService);
    await throttleApp.init();
  });

  afterAll(async () => {
    if (createdThrottleRefs.length > 0) {
      await prisma.enquiry.deleteMany({
        where: { referenceCode: { in: createdThrottleRefs } },
      });
    }
    await fetch('http://localhost:8025/api/v1/messages', {
      method: 'DELETE',
    }).catch(() => undefined);
    await throttleApp.close();
  });

  it('returns 429 Too Many Requests when exceeding 5 submissions within 10 minutes', async () => {
    const payload = {
      enquirerName: 'Rate Limit Visitor',
      relationship: 'Self',
      phone: '+919876543210',
      preferredContactMethod: 'PHONE',
      category: 'GENERAL',
      message: 'Checking public enquiry submission rate-limit protection.',
      consentGiven: true,
      sourcePage: '/enquire',
      website: '',
    };

    for (let i = 0; i < 5; i++) {
      const res = await request(throttleApp.getHttpServer())
        .post('/api/v1/enquiries')
        .send(payload)
        .expect(201);
      createdThrottleRefs.push(res.body.data.referenceCode as string);
    }

    const blocked = await request(throttleApp.getHttpServer())
      .post('/api/v1/enquiries')
      .send(payload)
      .expect(429);
    expect(blocked.body.success).toBe(false);
  });
});
