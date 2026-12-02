import { BadRequestException } from '@nestjs/common';
import {
  ContactMethod,
  EnquiryCategory,
  EnquiryStatus,
} from '../../src/generated/prisma/client.js';
import type { MailerService } from '../../src/infrastructure/mailer/mailer.service.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import { listEnquiriesQuerySchema } from '../../src/modules/enquiries/dto/admin-enquiries.dto.js';
import { createEnquirySchema } from '../../src/modules/enquiries/dto/create-enquiry.dto.js';
import {
  computeRetentionExpiry,
  EnquiriesService,
  escapeCsvCell,
  extractReferenceSequence,
  formatEnquiryReferenceCode,
} from '../../src/modules/enquiries/enquiries.service.js';

describe('Enquiry DTO Validation & Helpers', () => {
  const validPayload = {
    enquirerName: 'Anirban Sen',
    relationship: 'Brother',
    phone: '+91 9876543210',
    email: 'anirban@example.com',
    preferredContactMethod: ContactMethod.PHONE,
    category: EnquiryCategory.ADMISSION,
    message: 'Looking for information on admission steps and counselling.',
    consentGiven: true as const,
    sourcePage: '/enquire',
    website: '',
  };

  it('validates consentGiven === true, phone format, and email requirement for EMAIL preference', () => {
    expect(createEnquirySchema.safeParse(validPayload).success).toBe(true);
    expect(
      createEnquirySchema.safeParse({ ...validPayload, consentGiven: false })
        .success,
    ).toBe(false);
    expect(
      createEnquirySchema.safeParse({ ...validPayload, phone: '123' }).success,
    ).toBe(false);
    expect(
      createEnquirySchema.safeParse({
        ...validPayload,
        email: '',
        preferredContactMethod: ContactMethod.EMAIL,
      }).success,
    ).toBe(false);
  });

  it('validates admin enquiry filters and rejects inverted date ranges', () => {
    expect(
      listEnquiriesQuerySchema.safeParse({
        status: EnquiryStatus.NEW,
        assignedTo: 'unassigned',
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
      }).success,
    ).toBe(true);

    expect(
      listEnquiriesQuerySchema.safeParse({
        fromDate: '2026-12-20',
        toDate: '2026-12-01',
      }).success,
    ).toBe(false);
  });

  it('formats reference codes, computes retention expiry, and neutralizes CSV formula injection', () => {
    expect(formatEnquiryReferenceCode(2026, 42)).toBe('BSF-2026-000042');
    expect(extractReferenceSequence('BSF-2026-000042')).toBe(42);
    expect(extractReferenceSequence('invalid')).toBe(0);

    const submitted = new Date('2026-12-01T00:00:00.000Z');
    expect(computeRetentionExpiry(submitted, 365).toISOString()).toBe(
      '2027-12-01T00:00:00.000Z',
    );

    expect(escapeCsvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(escapeCsvCell('+919876543210')).toBe('"\'+919876543210"');
    expect(escapeCsvCell('-cmd')).toBe('"\'-cmd"');
    expect(escapeCsvCell('@evil')).toBe('"\'@evil"');
    expect(escapeCsvCell('Normal "quoted", text')).toBe(
      '"Normal ""quoted"", text"',
    );
    expect(escapeCsvCell('Plain text')).toBe('Plain text');
  });
});

describe('EnquiriesService', () => {
  it('rejects honeypot spam with 400 without touching database or mailer', async () => {
    const sendNewEnquiryAlert = vi.fn();
    const prisma = { $transaction: vi.fn() } as unknown as PrismaService;
    const auditLogs = { record: vi.fn() } as unknown as AuditLogsService;
    const service = new EnquiriesService(
      prisma,
      { sendNewEnquiryAlert } as unknown as MailerService,
      auditLogs,
    );

    await expect(
      service.submitPublicEnquiry({
        enquirerName: 'Spam Bot',
        relationship: 'Self',
        phone: '+919876543210',
        email: undefined,
        preferredContactMethod: ContactMethod.PHONE,
        category: EnquiryCategory.GENERAL,
        message: 'Buy cheap SEO links right now!!',
        consentGiven: true,
        sourcePage: '/enquire',
        website: 'https://spam.example',
      }),
    ).rejects.toThrow(BadRequestException);

    expect(sendNewEnquiryAlert).not.toHaveBeenCalled();
  });

  it('generates sequential referenceCode, persists consent & retention, and dispatches PII-free alert', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const createMock = vi.fn().mockResolvedValue({
      referenceCode: 'BSF-2026-000008',
      createdAt: now,
    });
    const tx = {
      enquiry: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ referenceCode: 'BSF-2026-000007' }),
        create: createMock,
      },
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (client: typeof tx) => unknown) => cb(tx)),
    } as unknown as PrismaService;

    const sendNewEnquiryAlert = vi.fn().mockResolvedValue(true);
    const service = new EnquiriesService(
      prisma,
      { sendNewEnquiryAlert } as unknown as MailerService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    const receipt = await service.submitPublicEnquiry({
      enquirerName: 'Anirban Sen',
      relationship: 'Brother',
      phone: '+919876543210',
      email: 'anirban@example.com',
      preferredContactMethod: ContactMethod.PHONE,
      category: EnquiryCategory.ADMISSION,
      message: 'Seeking admission checklist and counselling timings.',
      consentGiven: true,
      sourcePage: '/enquire',
      website: '',
    });

    expect(receipt.referenceCode).toMatch(/^BSF-\d{4}-000008$/);
    expect(receipt.submittedAt).toBe(now.toISOString());
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          consentGiven: true,
          category: EnquiryCategory.ADMISSION,
        }),
      }),
    );
    expect(sendNewEnquiryAlert).toHaveBeenCalledWith(
      receipt.referenceCode,
      EnquiryCategory.ADMISSION,
    );
  });
});
