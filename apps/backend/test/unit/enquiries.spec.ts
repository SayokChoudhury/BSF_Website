import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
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
import { buildEnquiriesXlsxWorkbook } from '../../src/modules/enquiries/enquiries-xlsx-export.util.js';
import {
  computeRetentionExpiry,
  DEFAULT_ENQUIRY_MAX_TERMINAL_ROWS,
  EnquiriesService,
  escapeCsvCell,
  extractReferenceSequence,
  formatEnquiryReferenceCode,
  resolveEnquiryMaxTerminalRows,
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
        status: 'PENDING',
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

  it('builds a valid styled .xlsx workbook buffer containing enquiry headers and inline strings', () => {
    const buffer = buildEnquiriesXlsxWorkbook(
      [
        {
          referenceCode: 'BSF-2026-000099',
          status: 'FOLLOW_UP_REQUIRED',
          category: 'ADMISSION',
          enquirerName: 'Arup Roy',
          relationship: 'Brother',
          phone: '+919876543210',
          email: 'arup@example.com',
          preferredContactMethod: 'PHONE',
          assignedToLabel: 'Staff One (staff@bsf.local)',
          sourcePage: '/enquire',
          consentGiven: true,
          consentAt: new Date('2026-12-01T05:00:00.000Z'),
          createdAt: new Date('2026-12-01T05:00:00.000Z'),
          message: '=SUM(1,2) Seeking counselling details\nPlease call back.',
        },
      ],
      { filterSummary: 'Status=PENDING' },
    );

    expect(buffer.subarray(0, 2).toString('ascii')).toBe('PK');
    expect(buffer.includes(Buffer.from('xl/workbook.xml'))).toBe(true);
    expect(buffer.includes(Buffer.from('xl/styles.xml'))).toBe(true);
    expect(buffer.includes(Buffer.from('xl/worksheets/sheet1.xml'))).toBe(true);
  });

  it('sends assignment notification email with updated status and link when assignee changes', async () => {
    const sendEnquiryAssignedEmail = vi.fn().mockResolvedValue(true);
    const updatedRow = {
      id: 'enq-123',
      referenceCode: 'BSF-2026-000012',
      enquirerName: 'Sumita Das',
      relationship: 'Mother',
      phone: '+919876543211',
      email: null,
      preferredContactMethod: ContactMethod.PHONE,
      category: EnquiryCategory.ADMISSION,
      status: EnquiryStatus.IN_PROGRESS,
      message: 'Need admission info',
      assignedToId: 'staff-2',
      assignedTo: {
        id: 'staff-2',
        email: 'counsellor@bsf.local',
        fullName: 'Counsellor Two',
      },
      _count: { followUps: 0 },
      followUps: [],
      sourcePage: '/enquire',
      consentGiven: true,
      consentAt: new Date('2026-12-01T05:00:00.000Z'),
      retentionExpiresAt: null,
      createdAt: new Date('2026-12-01T05:00:00.000Z'),
      updatedAt: new Date('2026-12-01T06:00:00.000Z'),
    };
    const prisma = {
      enquiry: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'enq-123',
          referenceCode: 'BSF-2026-000012',
          status: EnquiryStatus.NEW,
          assignedToId: 'staff-1',
        }),
        update: vi.fn().mockResolvedValue(updatedRow),
      },
      adminUser: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'staff-2',
          email: 'counsellor@bsf.local',
          fullName: 'Counsellor Two',
        }),
      },
    } as unknown as PrismaService;

    const service = new EnquiriesService(
      prisma,
      { sendEnquiryAssignedEmail } as unknown as MailerService,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
    );

    await service.updateAdminEnquiry(
      'enq-123',
      {
        status: EnquiryStatus.IN_PROGRESS,
        assignedToId: 'staff-2',
      },
      {
        id: 'admin-1',
        email: 'admin@bsf.local',
        fullName: 'Admin',
        lastLoginAt: null,
        roles: ['ADMIN'],
        permissions: ['enquiry:update'],
      },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(sendEnquiryAssignedEmail).toHaveBeenCalledTimes(1);
    expect(sendEnquiryAssignedEmail).toHaveBeenCalledWith({
      to: 'counsellor@bsf.local',
      assigneeName: 'Counsellor Two',
      referenceCode: 'BSF-2026-000012',
      category: EnquiryCategory.ADMISSION,
      status: EnquiryStatus.IN_PROGRESS,
      enquiryId: 'enq-123',
    });

    // Updating status again without changing assignee must not re-send assignment email
    (prisma.enquiry.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'enq-123',
      referenceCode: 'BSF-2026-000012',
      status: EnquiryStatus.IN_PROGRESS,
      assignedToId: 'staff-2',
    });
    await service.updateAdminEnquiry(
      'enq-123',
      { status: EnquiryStatus.RESOLVED, assignedToId: 'staff-2' },
      {
        id: 'admin-1',
        email: 'admin@bsf.local',
        fullName: 'Admin',
        lastLoginAt: null,
        roles: ['ADMIN'],
        permissions: ['enquiry:update'],
      },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );
    expect(sendEnquiryAssignedEmail).toHaveBeenCalledTimes(1);
  });

  it('rejects public enquiry submissions with HTTP 503 while Maintenance Mode is active', async () => {
    const createTx = vi.fn();
    const sendMail = vi.fn();
    const prisma = {
      websiteSetting: {
        findUnique: vi.fn().mockResolvedValue({
          valueJson: { maintenanceMode: true },
        }),
      },
      $transaction: createTx,
    } as unknown as PrismaService;
    const service = new EnquiriesService(
      prisma,
      { sendEnquiryNotificationEmail: sendMail } as unknown as MailerService,
      { record: vi.fn() } as unknown as AuditLogsService,
    );

    await expect(
      service.submitPublicEnquiry({
        enquirerName: 'Test Family',
        relationship: 'Brother',
        phone: '+919876543210',
        preferredContactMethod: ContactMethod.PHONE,
        category: EnquiryCategory.ADMISSION,
        message: 'Looking for help',
        consentGiven: true,
        website: '',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(createTx).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('resolves ENQUIRY_MAX_RESOLVED_ROWS safely with default 500', () => {
    expect(DEFAULT_ENQUIRY_MAX_TERMINAL_ROWS).toBe(500);
    expect(resolveEnquiryMaxTerminalRows(undefined)).toBe(500);
    expect(resolveEnquiryMaxTerminalRows('')).toBe(500);
    expect(resolveEnquiryMaxTerminalRows('abc')).toBe(500);
    expect(resolveEnquiryMaxTerminalRows('9')).toBe(500);
    expect(resolveEnquiryMaxTerminalRows('50001')).toBe(500);
    expect(resolveEnquiryMaxTerminalRows('12.5')).toBe(500);
    expect(resolveEnquiryMaxTerminalRows('10')).toBe(10);
    expect(resolveEnquiryMaxTerminalRows('500')).toBe(500);
    expect(resolveEnquiryMaxTerminalRows(' 1500 ')).toBe(1500);
  });

  it('runs in-place FIFO cap for RESOLVED and CLOSED rows on public enquiry submission and stays non-fatal on DB errors', async () => {
    const prevEnv = process.env.ENQUIRY_MAX_RESOLVED_ROWS;
    delete process.env.ENQUIRY_MAX_RESOLVED_ROWS;
    try {
      const executeRaw = vi.fn().mockResolvedValue(1);
      const tx = {
        enquiry: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ referenceCode: 'BSF-2026-000010' }),
          create: vi.fn().mockResolvedValue({
            referenceCode: 'BSF-2026-000011',
            createdAt: new Date('2026-12-01T10:00:00.000Z'),
          }),
        },
      };
      const prisma = {
        $transaction: vi.fn(async (cb: (client: typeof tx) => unknown) =>
          cb(tx),
        ),
        $executeRaw: executeRaw,
      } as unknown as PrismaService;
      const service = new EnquiriesService(
        prisma,
        { sendNewEnquiryAlert: vi.fn().mockResolvedValue(true) } as unknown as MailerService,
        { record: vi.fn() } as unknown as AuditLogsService,
      );

      await service.submitPublicEnquiry({
        enquirerName: 'Cap Test',
        relationship: 'Self',
        phone: '+919876543210',
        preferredContactMethod: ContactMethod.PHONE,
        category: EnquiryCategory.GENERAL,
        message: 'Testing in-place FIFO pruning invocation.',
        consentGiven: true,
        website: '',
      });

      expect(executeRaw).toHaveBeenCalledTimes(1);
      const [strings, offsetValue] = executeRaw.mock.calls[0] as [
        TemplateStringsArray,
        number,
      ];
      const sql = strings.join('?');
      expect(sql).toContain(`DELETE FROM "enquiries"`);
      expect(sql).toContain(`WHERE "status" IN ('RESOLVED', 'CLOSED')`);
      expect(sql).toContain(`ORDER BY "created_at" DESC, "id" DESC`);
      expect(offsetValue).toBe(500);

      // Verify non-fatal behavior when prune query fails
      process.env.ENQUIRY_MAX_RESOLVED_ROWS = '25';
      executeRaw.mockRejectedValueOnce(new Error('transient db lock'));
      const receipt = await service.submitPublicEnquiry({
        enquirerName: 'Cap Non-Fatal Test',
        relationship: 'Self',
        phone: '+919876543210',
        preferredContactMethod: ContactMethod.PHONE,
        category: EnquiryCategory.GENERAL,
        message: 'Submission must succeed even if prune fails.',
        consentGiven: true,
        website: '',
      });
      expect(receipt.referenceCode).toBe('BSF-2026-000011');
      const [, customOffset] = executeRaw.mock.calls[1] as [
        TemplateStringsArray,
        number,
      ];
      expect(customOffset).toBe(25);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.ENQUIRY_MAX_RESOLVED_ROWS;
      } else {
        process.env.ENQUIRY_MAX_RESOLVED_ROWS = prevEnv;
      }
    }
  });

  it('triggers FIFO cap on updateAdminEnquiry and addFollowUp only when transitioning into RESOLVED or CLOSED', async () => {
    const actor = {
      id: 'admin-1',
      email: 'admin@bsf.local',
      fullName: 'Admin',
      lastLoginAt: null,
      roles: ['ADMIN'],
      permissions: ['enquiry:update'],
    };
    const clientInfo = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
    const executeRaw = vi.fn().mockResolvedValue(1);
    const makeRow = (status: EnquiryStatus) => ({
      id: 'enq-cap-1',
      referenceCode: 'BSF-2026-000050',
      enquirerName: 'Status Transition Test',
      relationship: 'Brother',
      phone: '+919876543211',
      email: null,
      preferredContactMethod: ContactMethod.PHONE,
      category: EnquiryCategory.ADMISSION,
      status,
      message: 'Testing terminal transition pruning.',
      assignedToId: null,
      assignedTo: null,
      _count: { followUps: 0 },
      followUps: [],
      sourcePage: '/enquire',
      consentGiven: true,
      consentAt: new Date('2026-12-01T05:00:00.000Z'),
      retentionExpiresAt: null,
      createdAt: new Date('2026-12-01T05:00:00.000Z'),
      updatedAt: new Date('2026-12-01T06:00:00.000Z'),
    });

    const txFindFirst = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'enq-cap-1',
        referenceCode: 'BSF-2026-000050',
        status: EnquiryStatus.CONTACTED,
      })
      .mockResolvedValueOnce({
        id: 'enq-cap-1',
        referenceCode: 'BSF-2026-000050',
        status: EnquiryStatus.RESOLVED,
      });

    const prisma = {
      enquiry: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'enq-cap-1',
            referenceCode: 'BSF-2026-000050',
            status: EnquiryStatus.NEW,
            assignedToId: null,
          })
          .mockResolvedValueOnce({
            id: 'enq-cap-1',
            referenceCode: 'BSF-2026-000050',
            status: EnquiryStatus.IN_PROGRESS,
            assignedToId: null,
          }),
        update: vi
          .fn()
          .mockResolvedValueOnce(makeRow(EnquiryStatus.IN_PROGRESS))
          .mockResolvedValueOnce(makeRow(EnquiryStatus.CLOSED)),
      },
      $executeRaw: executeRaw,
      $transaction: vi.fn(async (cb: (tx: unknown) => unknown) =>
        cb({
          enquiry: {
            findFirst: txFindFirst,
            update: vi.fn().mockResolvedValue({}),
          },
          enquiryFollowUp: {
            create: vi.fn().mockResolvedValue({
              id: 'fu-1',
              enquiryId: 'enq-cap-1',
              note: 'Follow-up note',
              previousStatus: EnquiryStatus.CONTACTED,
              newStatus: EnquiryStatus.RESOLVED,
              followUpDate: null,
              createdAt: new Date('2026-12-01T06:00:00.000Z'),
              author: {
                id: actor.id,
                email: actor.email,
                fullName: actor.fullName,
              },
            }),
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new EnquiriesService(
      prisma,
      { sendEnquiryAssignedEmail: vi.fn() } as unknown as MailerService,
      { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditLogsService,
    );

    // Active -> Active: no prune
    await service.updateAdminEnquiry(
      'enq-cap-1',
      { status: EnquiryStatus.IN_PROGRESS },
      actor,
      clientInfo,
    );
    expect(executeRaw).not.toHaveBeenCalled();

    // Active -> CLOSED: prune fires
    await service.updateAdminEnquiry(
      'enq-cap-1',
      { status: EnquiryStatus.CLOSED },
      actor,
      clientInfo,
    );
    expect(executeRaw).toHaveBeenCalledTimes(1);

    // Follow-up Active -> RESOLVED: prune fires
    await service.addFollowUp(
      'enq-cap-1',
      { note: 'Resolved via phone call', newStatus: EnquiryStatus.RESOLVED },
      actor,
      clientInfo,
    );
    expect(executeRaw).toHaveBeenCalledTimes(2);

    // Follow-up RESOLVED -> CLOSED (already terminal): no extra prune needed
    await service.addFollowUp(
      'enq-cap-1',
      { note: 'Closing already resolved ticket', newStatus: EnquiryStatus.CLOSED },
      actor,
      clientInfo,
    );
    expect(executeRaw).toHaveBeenCalledTimes(2);
  });
});
