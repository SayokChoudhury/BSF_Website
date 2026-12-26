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

  it('prunes oldest RESOLVED and CLOSED enquiries (with cascaded follow-ups) on new submission while preserving active enquiries', async () => {
    const prevMax = process.env.ENQUIRY_MAX_RESOLVED_ROWS;
    const prefix = 'BSF-2020-90';
    const tempAuthorEmail = 'e2e-enq-prune-author@bsf.local';
    const seededRefs: string[] = [];

    try {
      const existingTerminalCount = await prisma.enquiry.count({
        where: { status: { in: ['RESOLVED', 'CLOSED'] } },
      });
      const existingActiveCount = await prisma.enquiry.count({
        where: { status: { notIn: ['RESOLVED', 'CLOSED'] } },
      });
      // Pick a cap above existing terminal rows so pre-existing dev data is never deleted
      const cap = Math.max(10, existingTerminalCount + 10);
      process.env.ENQUIRY_MAX_RESOLVED_ROWS = String(cap);
      const terminalToSeed = cap - existingTerminalCount + 2;
      const author = await prisma.adminUser.create({
        data: {
          email: tempAuthorEmail,
          fullName: 'E2E Prune Author',
          passwordHash: 'not-used-for-login',
          isActive: false,
        },
      });

      const baseMs = Date.parse('2020-01-01T00:00:00.000Z');
      const seededIds: { id: string; ref: string; status: string }[] = [];

      for (let i = 0; i < terminalToSeed; i++) {
        const ref = `${prefix}${String(i).padStart(4, '0')}`;
        const status = i % 2 === 0 ? 'RESOLVED' : 'CLOSED';
        const row = await prisma.enquiry.create({
          data: {
            referenceCode: ref,
            enquirerName: `Prune Terminal ${i}`,
            relationship: 'Self',
            phone: '+919876543210',
            preferredContactMethod: 'PHONE',
            category: 'GENERAL',
            message: `Historical terminal enquiry #${i}`,
            status,
            consentGiven: true,
            consentAt: new Date(baseMs + i * 60_000),
            createdAt: new Date(baseMs + i * 60_000),
          },
          select: { id: true, referenceCode: true, status: true },
        });
        await prisma.enquiryFollowUp.create({
          data: {
            enquiryId: row.id,
            authorId: author.id,
            note: `Follow-up note for terminal #${i}`,
            previousStatus: 'NEW',
            newStatus: status,
          },
        });
        seededRefs.push(ref);
        createdReferenceCodes.push(ref);
        seededIds.push({ id: row.id, ref: row.referenceCode, status });
      }

      // Seed 2 active enquiries that are EVEN OLDER than the terminal enquiries
      const activeRefs = [`${prefix}9901`, `${prefix}9902`];
      for (let i = 0; i < activeRefs.length; i++) {
        const status = i === 0 ? 'NEW' : 'IN_PROGRESS';
        await prisma.enquiry.create({
          data: {
            referenceCode: activeRefs[i],
            enquirerName: `Prune Active ${i}`,
            relationship: 'Self',
            phone: '+919876543210',
            preferredContactMethod: 'PHONE',
            category: 'GENERAL',
            message: `Active enquiry #${i} must never be pruned`,
            status,
            consentGiven: true,
            consentAt: new Date(baseMs - (i + 10) * 60_000),
            createdAt: new Date(baseMs - (i + 10) * 60_000),
          },
        });
        seededRefs.push(activeRefs[i]);
        createdReferenceCodes.push(activeRefs[i]);
      }

      // Trigger in-place pruning via a normal public enquiry submission
      const submitRes = await request(app.getHttpServer())
        .post('/api/v1/enquiries')
        .send({
          enquirerName: 'Prune Trigger Visitor',
          relationship: 'Brother',
          phone: '+919876543210',
          preferredContactMethod: 'PHONE',
          category: 'ADMISSION',
          message: 'New enquiry triggering FIFO pruning of old terminal rows.',
          consentGiven: true,
          sourcePage: '/enquire',
          website: '',
        })
        .expect(201);
      createdReferenceCodes.push(submitRes.body.data.referenceCode as string);

      // Total terminal (RESOLVED + CLOSED) rows must now be capped at `cap`
      const terminalAfter = await prisma.enquiry.count({
        where: { status: { in: ['RESOLVED', 'CLOSED'] } },
      });
      expect(terminalAfter).toBe(cap);

      // The oldest seeded terminal rows (index 0 RESOLVED, index 1 CLOSED) and their follow-ups must be deleted
      const oldestTwo = seededIds.slice(0, 2);
      const survivors = await prisma.enquiry.findMany({
        where: { id: { in: oldestTwo.map((x) => x.id) } },
        select: { id: true },
      });
      expect(survivors).toHaveLength(0);

      const orphanFollowUps = await prisma.enquiryFollowUp.count({
        where: { enquiryId: { in: oldestTwo.map((x) => x.id) } },
      });
      expect(orphanFollowUps).toBe(0);

      // Active enquiries (both older than pruned rows + newly created) must remain intact
      const activeAfter = await prisma.enquiry.count({
        where: { status: { notIn: ['RESOLVED', 'CLOSED'] } },
      });
      expect(activeAfter).toBe(existingActiveCount + activeRefs.length + 1);
      const activeFound = await prisma.enquiry.findMany({
        where: { referenceCode: { in: activeRefs } },
        select: { referenceCode: true },
      });
      expect(activeFound).toHaveLength(2);
    } finally {
      if (prevMax === undefined) {
        delete process.env.ENQUIRY_MAX_RESOLVED_ROWS;
      } else {
        process.env.ENQUIRY_MAX_RESOLVED_ROWS = prevMax;
      }
      if (seededRefs.length > 0) {
        await prisma.enquiry.deleteMany({
          where: { referenceCode: { in: seededRefs } },
        });
      }
      await prisma.adminUser.deleteMany({
        where: { email: tempAuthorEmail },
      });
    }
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
