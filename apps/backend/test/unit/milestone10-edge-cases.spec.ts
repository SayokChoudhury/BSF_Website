import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  EmailCampaignStatus,
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementBatchType,
} from '../../src/generated/prisma/client.js';
import type { AuditLogsService } from '../../src/modules/audit-logs/audit-logs.service.js';
import { FinanceEmailService } from '../../src/modules/finance/finance-email.service.js';
import {
  calculatePatientStatementSnapshot,
  type StatementLedgerEntryInput,
} from '../../src/modules/finance/financial-statement-calculator.util.js';
import type { GithubActionsDispatchService } from '../../src/modules/finance/github-actions-dispatch.service.js';
import { resolveStatementPeriod } from '../../src/modules/finance/statement-period.util.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { EmailCampaignProcessor } from '../../src/workers/email-campaign.processor.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

describe('Step 64 Milestone 10 — Multi-Month Carry-Forward Consistency & Campaign Edge Cases', () => {
  it('maintains exact opening/closing balance continuity across consecutive IST months across all 6 transaction types', () => {
    const patient = {
      patientName: 'Synthetic M10 Continuity Patient',
      patientId: 'BSF-M10-CONT',
      admissionDate: new Date('2026-12-01T00:00:00.000Z'),
      admissionStatus: 'Admitted',
      assignedRoomBedNo: 'A-12',
      dischargeDate: null,
    };

    const transactions: StatementLedgerEntryInput[] = [
      // Month 1 (Dec 2026 IST)
      {
        id: 't1',
        transactionType: 'BILL',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '20000.00',
        transactionDate: new Date('2026-12-05T06:00:00.000Z'),
        transactionReason: 'Dec monthly fee',
        paymentMethod: null,
        referenceNo: null,
        status: 'COMPLETED',
      },
      {
        id: 't2',
        transactionType: 'EXPENSE',
        category: 'MEDICINE',
        transactionAmountInr: '2500.50',
        transactionDate: new Date('2026-12-10T06:00:00.000Z'),
        transactionReason: 'Dec pharmacy',
        paymentMethod: null,
        referenceNo: null,
        status: 'COMPLETED',
      },
      {
        id: 't3',
        transactionType: 'ADVANCE',
        category: 'ADMISSION_ADVANCE',
        transactionAmountInr: '15000.00',
        transactionDate: new Date('2026-12-02T06:00:00.000Z'),
        transactionReason: 'Initial admission advance',
        paymentMethod: 'BANK_TRANSFER',
        referenceNo: 'NEFT-1',
        status: 'COMPLETED',
      },
      {
        id: 't4',
        transactionType: 'ADJUSTMENT',
        category: 'OTHER',
        transactionAmountInr: '500.50',
        transactionDate: new Date('2026-12-20T06:00:00.000Z'),
        transactionReason: 'Counseling waiver credit',
        paymentMethod: 'N_A',
        referenceNo: null,
        status: 'COMPLETED',
      },
      {
        id: 't5',
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '1000.00',
        transactionDate: new Date('2026-12-28T06:00:00.000Z'),
        transactionReason: 'Pending UPI check',
        paymentMethod: 'UPI',
        referenceNo: 'UPI-P',
        status: 'PENDING',
      },
      // Cancelled entries MUST never change balances
      {
        id: 't6',
        transactionType: 'BILL',
        category: 'OTHER',
        transactionAmountInr: '99999.00',
        transactionDate: new Date('2026-12-29T06:00:00.000Z'),
        transactionReason: 'Voided duplicate bill',
        paymentMethod: null,
        referenceNo: null,
        status: 'CANCELLED',
      },
      // Month 2 (Jan 2027 IST)
      {
        id: 't7',
        transactionType: 'PAYMENT',
        category: 'TREATMENT_FEE',
        transactionAmountInr: '10000.00',
        transactionDate: new Date('2027-01-04T06:00:00.000Z'),
        transactionReason: 'Jan settlement payment',
        paymentMethod: 'UPI',
        referenceNo: 'UPI-JAN',
        status: 'COMPLETED',
      },
      {
        id: 't8',
        transactionType: 'REFUND',
        category: 'OTHER',
        transactionAmountInr: '1000.00',
        transactionDate: new Date('2027-01-15T06:00:00.000Z'),
        transactionReason: 'Overpayment refund',
        paymentMethod: 'BANK_TRANSFER',
        referenceNo: 'REF-1',
        status: 'COMPLETED',
      },
    ];

    const decPeriod = resolveStatementPeriod({
      preset: 'previous_month',
      admissionDate: patient.admissionDate,
      referenceDate: new Date('2027-01-01T02:30:00.000Z'), // Dec 2026 IST
    });
    const decSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202612-M10',
      versionNumber: 1,
      generatedAt: new Date('2027-01-01T03:00:00.000Z'),
      isFinalSettlement: false,
      patient,
      period: decPeriod,
      transactions,
    });

    // Dec charges: 20,000 + 2,500.50 = 22,500.50; Dec credits: 15,000 + 500.50 = 15,500.50
    // Closing balance = -7,000.00 (7,000.00 outstanding due); Pending = 1,000.00
    expect(decSnap.totals.totalChargesPaise).toBe(2250050n);
    expect(decSnap.totals.totalPaymentsPaise).toBe(1550050n);
    expect(decSnap.totals.closingBalancePaise).toBe(-700000n);
    expect(decSnap.totals.outstandingAmountPaise).toBe(700000n);
    expect(decSnap.totals.pendingAmountPaise).toBe(100000n);

    const janPeriod = resolveStatementPeriod({
      preset: 'previous_month',
      admissionDate: patient.admissionDate,
      referenceDate: new Date('2027-02-01T02:30:00.000Z'), // Jan 2027 IST
    });
    const janSnap = calculatePatientStatementSnapshot({
      statementNumber: 'BSF-STMT-202701-M10',
      versionNumber: 1,
      generatedAt: new Date('2027-02-01T03:00:00.000Z'),
      isFinalSettlement: false,
      patient,
      period: janPeriod,
      transactions,
    });

    // Continuity invariant: Month 2 opening balance === Month 1 closing balance
    expect(janSnap.totals.openingBalancePaise).toBe(
      decSnap.totals.closingBalancePaise,
    );
    expect(janSnap.totals.previousOutstandingPaise).toBe(
      decSnap.totals.outstandingAmountPaise,
    );
    // Jan activity: opening (-7,000) + paid (10,000) - charges (0) - refund (1,000) = +2,000 credit advance
    expect(janSnap.totals.totalChargesPaise).toBe(0n);
    expect(janSnap.totals.refundsPaise).toBe(100000n);
    expect(janSnap.totals.closingBalancePaise).toBe(200000n);
    expect(janSnap.totals.advanceCreditPaise).toBe(200000n);
    expect(janSnap.totals.outstandingAmountPaise).toBe(0n);
  });

  it('finalizes EmailCampaign immediately as COMPLETED when all recipients in a batch are unverified/excluded', async () => {
    const campaignUpdateMock = vi.fn().mockResolvedValue({
      id: 'camp-zero',
      batchId: 'batch-zero',
      billingYearMonth: '2027-01',
      totalRecipients: 1,
      verifiedRecipients: 0,
      excludedRecipients: 1,
      status: EmailCampaignStatus.COMPLETED,
    });

    const fakePrisma = {
      invoiceBatch: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-zero',
          billingYearMonth: '2027-01',
          status: StatementBatchStatus.COMPLETED,
        }),
      },
      emailCampaign: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'camp-zero' }),
        update: campaignUpdateMock,
      },
      invoiceJob: {
        findMany: vi.fn().mockResolvedValue([
          {
            statementId: 's1',
            statementVersionId: 'v1',
            statement: {
              statementNumber: 'BSF-STMT-1',
              isFinalSettlement: false,
              periodType: 'MONTHLY',
              patient: {
                patientName: 'Unverified Patient',
                patientId: 'BSF-1',
                admissionStatus: 'Admitted',
                guardianName: 'Guardian',
                guardianEmail: 'unverified@example.com',
                guardianEmailVerified: false,
                guardianEmailVerifiedAt: null,
                statementEmailExcluded: false,
              },
            },
            statementVersion: {
              id: 'v1',
              artifactStatus: StatementArtifactStatus.READY,
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'invoices/preprod/2027/01/s1/version-1.pdf',
              outstandingAmountInr: '1000.00',
            },
          },
        ]),
      },
      emailDeliveryJob: {
        create: vi.fn(),
      },
    } as unknown as WorkerPrismaService;

    const processor = new EmailCampaignProcessor(fakePrisma);
    const res = await processor.createCampaignForBatch({ batchId: 'batch-zero' });

    expect(res.verifiedRecipients).toBe(0);
    expect(res.excludedRecipients).toBe(1);
    expect(res.status).toBe(EmailCampaignStatus.COMPLETED);
    expect(campaignUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: EmailCampaignStatus.COMPLETED,
          verifiedRecipients: 0,
          excludedRecipients: 1,
        }),
      }),
    );
  });

  it('allows createCampaign for INDIVIDUAL_MANUAL batches when no active campaign exists for same patient + period, and blocks only active same-patient same-period campaigns', async () => {
    const campaignCountMock = vi
      .fn()
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1);
    const invoiceJobCountMock = vi.fn();

    const fakePrisma = {
      invoiceBatch: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-ind-1',
          billingYearMonth: '2026-12',
          periodStart: new Date('2026-11-30T18:30:00.000Z'),
          periodEnd: new Date('2026-12-31T18:29:59.999Z'),
          batchType: StatementBatchType.INDIVIDUAL_MANUAL,
          jobs: [{ statement: { patientName: 'Synthetic Individual' } }],
        }),
      },
      invoiceJob: {
        count: invoiceJobCountMock,
        findMany: vi.fn().mockResolvedValue([]),
      },
      emailCampaign: {
        count: campaignCountMock,
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'camp-ind-1' }),
        update: vi.fn().mockResolvedValue({
          id: 'camp-ind-1',
          status: EmailCampaignStatus.COMPLETED,
          totalRecipients: 0,
          verifiedRecipients: 0,
          excludedRecipients: 0,
        }),
      },
      emailDeliveryJob: {
        create: vi.fn(),
      },
    } as unknown as PrismaService;

    const auditMock = {
      record: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogsService;
    const dispatchMock = {} as unknown as GithubActionsDispatchService;
    const service = new FinanceEmailService(fakePrisma, auditMock, dispatchMock);

    const actor = {
      id: 'admin-1',
      email: 'admin@example.com',
      fullName: 'Admin User',
      roles: ['ADMIN'],
      permissions: [],
    };
    const clientInfo = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

    // 1. No active campaign for same patient + period -> succeeds even without touching invoiceJob.count
    const created = await service.createCampaign(
      { batchId: 'batch-ind-1' },
      actor,
      clientInfo,
    );
    expect(created.created).toBe(true);
    expect(invoiceJobCountMock).not.toHaveBeenCalled();
    expect(campaignCountMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          batchId: { not: 'batch-ind-1' },
          status: {
            in: [
              EmailCampaignStatus.DRAFT,
              EmailCampaignStatus.PENDING,
              EmailCampaignStatus.PROCESSING,
            ],
          },
          batch: {
            is: {
              periodStart: new Date('2026-11-30T18:30:00.000Z'),
              periodEnd: new Date('2026-12-31T18:29:59.999Z'),
              jobs: {
                some: {
                  statement: {
                    patientName: { in: ['Synthetic Individual'] },
                  },
                },
              },
            },
          },
        }),
      }),
    );

    // 2. Active/queued campaign exists for the same patient + same period -> throws BadRequestException
    await expect(
      service.createCampaign({ batchId: 'batch-ind-1' }, actor, clientInfo),
    ).rejects.toThrow(BadRequestException);
  });
});
