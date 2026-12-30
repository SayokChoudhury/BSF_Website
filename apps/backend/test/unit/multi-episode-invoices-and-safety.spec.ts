import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  buildInvoiceStatementObjectKey,
  buildInvoiceStatementPdfFilename,
} from '../../src/infrastructure/storage/invoice-s3.util.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import { FinanceStatementsService } from '../../src/modules/finance/finance-statements.service.js';
import {
  createSinglePatientStatementJobInDb,
  ensureMonthlyBatchInDb,
} from '../../src/modules/finance/statement-queue.util.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';
import {
  JobQueueStatus,
  StatementArtifactStatus,
  StatementBatchStatus,
  StatementPeriodType,
} from '../../src/generated/prisma/client.js';

const CLIENT = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
const ACTOR: AuthenticatedUserView = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@bsf.local',
  fullName: 'Admin',
  lastLoginAt: null,
  roles: ['SUPER_ADMIN'],
  permissions: ['admission:read', 'admission:write', 'finance:statements:generate'],
};

describe('Multi-Episode Invoice & Regression Safety Fixes', () => {
  it('Q1: OVERALL statements get distinct S3 keys and downloaded filenames (never overwrite monthly)', () => {
    const base = {
      environment: 'preprod',
      billingYearMonth: '2026-12',
      periodStart: new Date('2026-12-01T00:00:00+05:30'),
      periodEnd: new Date('2026-12-15T23:59:59+05:30'),
      statementId: 'stmt-1',
      patientName: 'Aarav Sen',
      patientId: 'BSF-PAT-2026-0001',
      episodeSequence: 2,
      versionNumber: 1,
    };
    const monthlyKey = buildInvoiceStatementObjectKey({
      ...base,
      periodType: 'MONTHLY',
    });
    const customKey = buildInvoiceStatementObjectKey({
      ...base,
      periodType: 'CUSTOM',
    });
    const overallKey = buildInvoiceStatementObjectKey({
      ...base,
      periodType: 'OVERALL',
    });
    const dischargeKey = buildInvoiceStatementObjectKey({
      ...base,
      periodType: 'DISCHARGE_FINAL',
      isFinalSettlement: true,
    });

    expect(monthlyKey).toContain('/ep2/monthly-statement_v1.pdf');
    expect(customKey).toContain('/ep2/custom-2026-12-01_2026-12-15_v1.pdf');
    expect(overallKey).toContain('/ep2/overall-2026-12-01_2026-12-15_v1.pdf');
    expect(dischargeKey).toContain('/ep2/discharge-settlement_v1.pdf');
    expect(new Set([monthlyKey, customKey, overallKey, dischargeKey]).size).toBe(4);

    expect(
      buildInvoiceStatementPdfFilename({ ...base, periodType: 'MONTHLY' }),
    ).toBe('Aarav_Sen_BSF-PAT-2026-0001_ep2_2026-12_v1.pdf');
    expect(
      buildInvoiceStatementPdfFilename({ ...base, periodType: 'CUSTOM' }),
    ).toBe('Aarav_Sen_BSF-PAT-2026-0001_ep2_2026-12_custom_v1.pdf');
    expect(
      buildInvoiceStatementPdfFilename({ ...base, periodType: 'OVERALL' }),
    ).toBe('Aarav_Sen_BSF-PAT-2026-0001_ep2_2026-12_overall_v1.pdf');
    expect(
      buildInvoiceStatementPdfFilename({
        ...base,
        periodType: 'DISCHARGE_FINAL',
        isFinalSettlement: true,
      }),
    ).toBe('Aarav_Sen_BSF-PAT-2026-0001_ep2_2026-12_discharge_v1.pdf');
  });

  it('Q1: finalizeReadyJob scopes priorReady pruning by periodType + exact period and audits failed superseded deletes', async () => {
    const findManyVersions = vi.fn().mockResolvedValue([
      {
        id: 'ver-old-custom',
        statementId: 'stmt-custom',
        storageBucket: 'bsf-preprod-invoices',
        storageKey: 'invoices/preprod/2026/12/old-custom.pdf',
      },
    ]);
    const auditCreate = vi.fn().mockResolvedValue({});
    const prisma = {
      patientStatementVersion: {
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: findManyVersions,
      },
      patientStatement: { update: vi.fn().mockResolvedValue({}) },
      emailDeliveryJob: { findMany: vi.fn().mockResolvedValue([]) },
      invoiceJob: { update: vi.fn().mockResolvedValue({}), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      auditLog: { create: auditCreate },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    const storage = {
      deleteStatementObject: vi.fn().mockRejectedValue(new Error('S3 503')),
    };
    const processor = new StatementJobProcessor(
      prisma as never,
      {} as never,
      {} as never,
      storage as never,
    );

    const pStart = new Date('2026-12-01T00:00:00Z');
    const pEnd = new Date('2026-12-10T23:59:59Z');
    await (
      processor as unknown as {
        finalizeReadyJob: (job: unknown, meta: unknown) => Promise<void>;
      }
    ).finalizeReadyJob(
      { id: 'job-1', batchId: 'batch-1', attemptCount: 1, maxAttempts: 3 },
      {
        statementId: 'stmt-custom',
        statementVersionId: 'ver-new',
        episodeId: 'ep-2',
        periodType: 'CUSTOM',
        isFinalSettlement: false,
        billingYearMonth: '2026-12',
        patientName: 'Aarav Sen',
        periodStart: pStart,
        periodEnd: pEnd,
        storageBucket: 'bsf-preprod-invoices',
        storageKey: 'invoices/preprod/2026/12/new-custom.pdf',
        originalFilename: 'new.pdf',
        sha256Checksum: 'abc',
        fileSizeBytes: 100,
      },
    );

    expect(findManyVersions).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            expect.objectContaining({
              statement: expect.objectContaining({
                periodType: 'CUSTOM',
                periodStart: pStart,
                periodEnd: pEnd,
                episodeId: 'ep-2',
                isFinalSettlement: false,
              }),
            }),
          ]),
        }),
      }),
    );
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'FINANCE_STATEMENT_PDF_CLEANUP_PENDING',
        }),
      }),
    );
  });

  it('Q2: ensureMonthlyBatchInDb emits separate :EP1 and :EP2 statements for same-month readmission', async () => {
    const createdKeys: string[] = [];
    const prisma = {
      invoiceBatch: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'batch-dec',
          status: StatementBatchStatus.PENDING,
          totalPatients: 0,
        }),
        update: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
          id: 'batch-dec',
          ...data,
        })),
      },
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([
          {
            patientName: 'Readmit Same Month',
            patientId: 'BSF-PAT-2026-0800',
            patientAccountId: 'acct-rm',
            currentEpisodeId: 'ep-2',
            admissionDate: new Date('2026-12-15T00:00:00Z'),
            admissionStatus: 'Active',
            assignedRoomBedNo: '101',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            previousTreatmentPeriods: [],
            createdAt: new Date('2026-12-15T00:00:00Z'),
            guardianEmail: 'g@example.com',
          },
        ]),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-12-01T00:00:00Z'),
            dischargeDate: new Date('2026-12-10T00:00:00Z'),
          },
          {
            id: 'ep-2',
            episodeSequence: 2,
            admissionDate: new Date('2026-12-15T00:00:00Z'),
            dischargeDate: null,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-1',
            episodeId: 'ep-1',
            transactionType: 'BILL',
            transactionAmountInr: '5000.00',
            status: 'COMPLETED',
            transactionDate: new Date('2026-12-05T05:00:00Z'),
            transactionReason: 'Stay 1',
            category: 'TREATMENT_FEE',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-12-05T05:00:00Z'),
          },
          {
            id: 'tx-2',
            episodeId: 'ep-2',
            transactionType: 'BILL',
            transactionAmountInr: '3000.00',
            status: 'PENDING',
            transactionDate: new Date('2026-12-18T05:00:00Z'),
            transactionReason: 'Stay 2',
            category: 'TREATMENT_FEE',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-12-18T05:00:00Z'),
          },
        ]),
      },
      patientStatement: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(({ data }: { data: { idempotencyKey: string; statementNumber: string } }) => {
          createdKeys.push(data.idempotencyKey);
          return { id: `stmt-${createdKeys.length}`, statementNumber: data.statementNumber };
        }),
      },
      patientStatementVersion: {
        create: vi.fn().mockResolvedValue({ id: 'ver-1' }),
      },
      invoiceJob: {
        create: vi.fn().mockResolvedValue({ id: 'job-1' }),
        count: vi.fn().mockResolvedValue(2),
      },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const res = await ensureMonthlyBatchInDb(prisma as never, {
      billingYearMonth: '2026-12',
    });

    expect(res.newlyQueuedJobs).toBe(2);
    expect(createdKeys).toEqual([
      'STMT:MONTHLY:2026-12:BSF-PAT-2026-0800:EP1',
      'STMT:MONTHLY:2026-12:BSF-PAT-2026-0800:EP2',
    ]);
  });

  it('Q3: multi-episode split reports alreadyPending=false when Ep #2 is newly queued even if Ep #1 is already pending', async () => {
    const prisma = {
      patientAdmission: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          patientName: 'Split Dispatch',
          patientId: 'BSF-PAT-2026-0801',
          patientAccountId: 'acct-sd',
          currentEpisodeId: 'ep-2',
          admissionDate: new Date('2026-12-15T00:00:00Z'),
          admissionStatus: 'Active',
          assignedRoomBedNo: '102',
          dischargeDate: null,
          lastSettledCutoffAt: null,
          previousTreatmentPeriods: [],
          createdAt: new Date('2026-12-15T00:00:00Z'),
        }),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-11-01T00:00:00Z'),
            dischargeDate: new Date('2026-11-20T00:00:00Z'),
          },
          {
            id: 'ep-2',
            episodeSequence: 2,
            admissionDate: new Date('2026-12-01T00:00:00Z'),
            dischargeDate: null,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-1',
            episodeId: 'ep-1',
            transactionType: 'BILL',
            transactionAmountInr: '1000.00',
            status: 'COMPLETED',
            transactionDate: new Date('2026-11-10T05:00:00Z'),
            transactionReason: 'Ep1',
            category: 'TREATMENT_FEE',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-11-10T05:00:00Z'),
          },
          {
            id: 'tx-2',
            episodeId: 'ep-2',
            transactionType: 'BILL',
            transactionAmountInr: '2000.00',
            status: 'PENDING',
            transactionDate: new Date('2026-12-05T05:00:00Z'),
            transactionReason: 'Ep2',
            category: 'TREATMENT_FEE',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-12-05T05:00:00Z'),
          },
        ]),
      },
      invoiceJob: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'job-ep1-pending',
            batchId: 'batch-ep1',
            statementId: 'stmt-ep1',
            statementVersionId: 'ver-ep1',
            status: JobQueueStatus.PENDING,
            statement: { statementNumber: 'BSF-STMT-EP1' },
          })
          .mockResolvedValueOnce(null),
        create: vi.fn().mockResolvedValue({ id: 'job-ep2-new' }),
      },
      invoiceBatch: {
        create: vi.fn().mockResolvedValue({ id: 'batch-ep2' }),
      },
      patientStatement: {
        create: vi.fn().mockResolvedValue({
          id: 'stmt-ep2',
          statementNumber: 'BSF-STMT-EP2',
          periodType: StatementPeriodType.CUSTOM,
        }),
      },
      patientStatementVersion: {
        create: vi.fn().mockResolvedValue({
          id: 'ver-ep2',
          artifactStatus: StatementArtifactStatus.PENDING,
        }),
      },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const res = await createSinglePatientStatementJobInDb(prisma as never, {
      patientName: 'Split Dispatch',
      preset: 'custom',
      fromDate: '2026-11-01',
      toDate: '2026-12-20',
    });

    expect(res.splitCount).toBe(2);
    expect(res.alreadyPending).toBe(false);
    expect(res.created).toBe(true);
    expect(res.statementId).toBe('stmt-ep2');
  });

  it('Q4: triggerDischargeSettlement blocks non-Discharged patients until marked Discharged in active admissions (HIGH-F3)', async () => {
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Dues Prior Ep',
          patientId: 'BSF-PAT-2026-0802',
          patientAccountId: 'acct-dp',
          currentEpisodeId: 'ep-2',
          admissionDate: new Date('2026-12-01T00:00:00Z'),
          admissionStatus: 'Active',
          dischargeDate: null,
          previousTreatmentPeriods: [
            { admissionDate: '2026-10-01', dischargeDate: '2026-10-20' },
          ],
        }),
      },
      patientArchiveIndex: { findFirst: vi.fn().mockResolvedValue(null) },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-10-01T00:00:00Z'),
            dischargeDate: new Date('2026-10-20T00:00:00Z'),
          },
          {
            id: 'ep-2',
            episodeSequence: 2,
            admissionDate: new Date('2026-12-01T00:00:00Z'),
            dischargeDate: null,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-old-due',
            episodeId: 'ep-1',
            transactionDate: new Date('2026-10-10T05:00:00Z'),
            transactionType: 'BILL',
            transactionAmountInr: '1500.00',
            status: 'PENDING',
          },
          {
            id: 'tx-cur-paid',
            episodeId: 'ep-2',
            transactionDate: new Date('2026-12-05T05:00:00Z'),
            transactionType: 'BILL',
            transactionAmountInr: '2000.00',
            status: 'COMPLETED',
          },
        ]),
      },
    };
    const svc = new FinanceStatementsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      {} as never,
    );

    await expect(
      svc.triggerDischargeSettlement(
        'Dues Prior Ep',
        { dischargeDate: '2026-12-20', dispatchWorker: false },
        ACTOR,
        CLIENT,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('Q5: Edit Dossier allows unrelated edits when submitted previousTreatmentPeriods matches DB unchanged', async () => {
    const existingPeriods = [
      { admissionDate: '2025-01-01', dischargeDate: '2025-01-20' },
    ];
    const updateMock = vi.fn().mockResolvedValue({
      patientName: 'Legacy Dossier',
      patientId: 'BSF-PAT-2026-0803',
      patientAccountId: 'acct-ld',
      currentEpisodeId: 'ep-2',
      admissionDate: new Date('2026-01-01T00:00:00Z'),
      dischargeDate: null,
      admissionStatus: 'Active',
      previousTreatmentPeriods: existingPeriods,
      followUpAppointmentDate: null,
      initialAssessmentDate: null,
      dateOfBirth: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const episodeFindMany = vi.fn().mockResolvedValue([]);
    const prisma = {
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientName: 'Legacy Dossier',
          patientId: 'BSF-PAT-2026-0803',
          patientAccountId: 'acct-ld',
          currentEpisodeId: 'ep-2',
          admissionDate: new Date('2026-01-01T00:00:00Z'),
          dischargeDate: null,
          admissionStatus: 'Active',
          previousTreatmentPeriods: existingPeriods,
        }),
        update: updateMock,
      },
      admissionEpisode: {
        findMany: episodeFindMany,
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn().mockResolvedValue({}),
        create: vi.fn().mockResolvedValue({ id: 'ep-1', episodeSequence: 1 }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      patientFinancialTransaction: { findMany: vi.fn().mockResolvedValue([]) },
      emailDeliveryJob: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    const lock = {
      withLockOrThrow: vi.fn((_op: string, fn: (l: unknown) => unknown) =>
        fn({ assertOwned: vi.fn() }),
      ),
    };
    const svc = new AdmissionsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      lock as never,
    );

    await svc.updateAdmissionByName(
      'Legacy Dossier',
      {
        previousTreatmentPeriods: existingPeriods,
        assignedRoomBedNo: 'Room 5',
      },
      ACTOR,
      CLIENT,
    );

    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('Q6: ensureMonthlyBatchInDb carries forward EP1 PENDING due into EP2 on both initial issue AND reissueExisting=true', async () => {
    const capturedSnapshots: Array<{
      statementNumber: string;
      versionNumber: number;
      totals: {
        priorEpisodeDuePaise?: string;
        openingBalancePaise: string;
        previousOutstandingPaise: string;
        closingBalancePaise: string;
        outstandingAmountPaise: string;
      };
    }> = [];

    const basePatient = {
      patientName: 'Carry Monthly Pt',
      patientId: 'BSF-PAT-2026-0810',
      patientAccountId: 'acct-cm',
      currentEpisodeId: 'ep-1', // intentionally stale
      admissionDate: new Date('2026-08-20T00:00:00Z'),
      admissionStatus: 'Active',
      assignedRoomBedNo: '105',
      dischargeDate: null,
      lastSettledCutoffAt: null,
      previousTreatmentPeriods: [],
      createdAt: new Date('2026-08-20T00:00:00Z'),
      guardianEmail: 'g@example.com',
    };
    const episodes = [
      {
        id: 'ep-1',
        episodeSequence: 1,
        admissionDate: new Date('2026-08-01T00:00:00Z'),
        dischargeDate: new Date('2026-08-10T00:00:00Z'),
      },
      {
        id: 'ep-2',
        episodeSequence: 2,
        admissionDate: new Date('2026-08-20T00:00:00Z'),
        dischargeDate: null,
      },
    ];
    const txs = [
      {
        id: 'tx-1-due',
        episodeId: 'ep-1',
        transactionType: 'BILL',
        transactionAmountInr: '6000.00',
        status: 'PENDING',
        transactionDate: new Date('2026-08-05T05:00:00Z'),
        transactionReason: 'Ep1 Pending Bill',
        category: 'TREATMENT_FEE',
        paymentMethod: null,
        referenceNo: null,
        createdAt: new Date('2026-08-05T05:00:00Z'),
      },
      {
        id: 'tx-2-pay',
        episodeId: 'ep-2',
        transactionType: 'PAYMENT',
        transactionAmountInr: '4000.00',
        status: 'COMPLETED',
        transactionDate: new Date('2026-08-22T05:00:00Z'),
        transactionReason: 'Ep2 Partial Payment',
        category: 'TREATMENT_FEE',
        paymentMethod: 'UPI',
        referenceNo: null,
        createdAt: new Date('2026-08-22T05:00:00Z'),
      },
    ];

    const prismaInitial = {
      invoiceBatch: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'batch-aug',
          status: StatementBatchStatus.PENDING,
          totalPatients: 0,
        }),
        update: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
          id: 'batch-aug',
          ...data,
        })),
      },
      patientAdmission: { findMany: vi.fn().mockResolvedValue([basePatient]) },
      admissionEpisode: { findMany: vi.fn().mockResolvedValue(episodes) },
      patientFinancialTransaction: { findMany: vi.fn().mockResolvedValue(txs) },
      patientStatement: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(({ data }: { data: { statementNumber: string } }) => ({
          id: `stmt-${capturedSnapshots.length + 1}`,
          statementNumber: data.statementNumber,
        })),
      },
      patientStatementVersion: {
        create: vi.fn().mockImplementation(({ data }: { data: { snapshotPayloadJson: (typeof capturedSnapshots)[number] } }) => {
          capturedSnapshots.push(data.snapshotPayloadJson);
          return { id: `ver-${capturedSnapshots.length}` };
        }),
      },
      invoiceJob: { create: vi.fn().mockResolvedValue({ id: 'job-1' }), count: vi.fn().mockResolvedValue(2) },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prismaInitial)),
    };

    const initialRes = await ensureMonthlyBatchInDb(prismaInitial as never, {
      billingYearMonth: '2026-08',
    });
    expect(initialRes.newlyQueuedJobs).toBe(2);
    expect(capturedSnapshots).toHaveLength(2);
    // EP1 has no prior due
    expect(capturedSnapshots[0].totals.priorEpisodeDuePaise).toBeUndefined();
    expect(capturedSnapshots[0].totals.closingBalancePaise).toBe('-600000');
    // EP2 carries EP1's ₹6,000 pending due and applies ₹4,000 payment -> -₹2,000 closing
    expect(capturedSnapshots[1].totals.priorEpisodeDuePaise).toBe('600000');
    expect(capturedSnapshots[1].totals.openingBalancePaise).toBe('-600000');
    expect(capturedSnapshots[1].totals.previousOutstandingPaise).toBe('600000');
    expect(capturedSnapshots[1].totals.closingBalancePaise).toBe('-200000');
    expect(capturedSnapshots[1].totals.outstandingAmountPaise).toBe('200000');

    // Now simulate reissueExisting=true -> v2 of EP2 MUST STILL carry forward priorEpisodeDuePaise!
    const reissuedSnapshots: typeof capturedSnapshots = [];
    const prismaReissue = {
      invoiceBatch: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'batch-aug-2',
          status: StatementBatchStatus.PENDING,
          totalPatients: 0,
        }),
        update: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
          id: 'batch-aug-2',
          ...data,
        })),
      },
      patientAdmission: { findMany: vi.fn().mockResolvedValue([basePatient]) },
      admissionEpisode: { findMany: vi.fn().mockResolvedValue(episodes) },
      patientFinancialTransaction: { findMany: vi.fn().mockResolvedValue(txs) },
      patientStatement: {
        findUnique: vi.fn().mockImplementation(({ where }: { where: { idempotencyKey: string } }) => ({
          id: where.idempotencyKey.endsWith(':EP1') ? 'stmt-ep1' : 'stmt-ep2',
          statementNumber: where.idempotencyKey.endsWith(':EP1') ? 'STMT-EP1' : 'STMT-EP2',
          episodeId: where.idempotencyKey.endsWith(':EP1') ? 'ep-1' : 'ep-2',
          currentVersion: 1,
          versions: [{ versionNumber: 1, artifactStatus: StatementArtifactStatus.READY }],
          invoiceJobs: [],
        })),
        update: vi.fn().mockResolvedValue({}),
      },
      patientStatementVersion: {
        create: vi.fn().mockImplementation(({ data }: { data: { snapshotPayloadJson: (typeof capturedSnapshots)[number] } }) => {
          reissuedSnapshots.push(data.snapshotPayloadJson);
          return { id: `ver-r-${reissuedSnapshots.length}` };
        }),
      },
      invoiceJob: { create: vi.fn().mockResolvedValue({ id: 'job-r' }), count: vi.fn().mockResolvedValue(2) },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prismaReissue)),
    };

    const reissueRes = await ensureMonthlyBatchInDb(prismaReissue as never, {
      billingYearMonth: '2026-08',
      reissueExisting: true,
    });
    expect(reissueRes.reissuedExistingStatements).toBe(2);
    expect(reissuedSnapshots[1].versionNumber).toBe(2);
    expect(reissuedSnapshots[1].totals.priorEpisodeDuePaise).toBe('600000');
    expect(reissuedSnapshots[1].totals.openingBalancePaise).toBe('-600000');
    expect(reissuedSnapshots[1].totals.closingBalancePaise).toBe('-200000');
  });

  it('Q7: ensureMonthlyBatchInDb includes active EP2 with zero EP2 tx when prior EP1 has unpaid due', async () => {
    let ep2Snap: { totals: { priorEpisodeDuePaise?: string; closingBalancePaise: string } } | null = null;
    const prisma = {
      invoiceBatch: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'batch-sep',
          status: StatementBatchStatus.PENDING,
          totalPatients: 0,
        }),
        update: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
          id: 'batch-sep',
          ...data,
        })),
      },
      patientAdmission: {
        findMany: vi.fn().mockResolvedValue([
          {
            patientName: 'Carry Only Pt',
            patientId: 'BSF-PAT-2026-0811',
            patientAccountId: 'acct-co',
            currentEpisodeId: 'ep-1', // intentionally stale
            admissionDate: new Date('2026-09-01T00:00:00Z'),
            admissionStatus: 'Active',
            assignedRoomBedNo: '106',
            dischargeDate: null,
            lastSettledCutoffAt: null,
            previousTreatmentPeriods: [],
            createdAt: new Date('2026-09-01T00:00:00Z'),
            guardianEmail: 'g@example.com',
          },
        ]),
      },
      admissionEpisode: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ep-1',
            episodeSequence: 1,
            admissionDate: new Date('2026-07-01T00:00:00Z'),
            dischargeDate: new Date('2026-07-15T00:00:00Z'),
          },
          {
            id: 'ep-2',
            episodeSequence: 2,
            admissionDate: new Date('2026-09-01T00:00:00Z'),
            dischargeDate: null,
          },
        ]),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-july-due',
            episodeId: 'ep-1',
            transactionType: 'BILL',
            transactionAmountInr: '6000.00',
            status: 'PENDING',
            transactionDate: new Date('2026-07-05T05:00:00Z'),
            transactionReason: 'July Unpaid',
            category: 'TREATMENT_FEE',
            paymentMethod: null,
            referenceNo: null,
            createdAt: new Date('2026-07-05T05:00:00Z'),
          },
        ]),
      },
      patientStatement: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'stmt-sep-ep2', statementNumber: 'STMT-SEP-EP2' }),
      },
      patientStatementVersion: {
        create: vi.fn().mockImplementation(({ data }: { data: { snapshotPayloadJson: typeof ep2Snap } }) => {
          ep2Snap = data.snapshotPayloadJson;
          return { id: 'ver-sep-ep2' };
        }),
      },
      invoiceJob: { create: vi.fn().mockResolvedValue({ id: 'job-sep' }), count: vi.fn().mockResolvedValue(1) },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const res = await ensureMonthlyBatchInDb(prisma as never, {
      billingYearMonth: '2026-09',
    });
    expect(res.newlyQueuedJobs).toBe(1);
    expect(ep2Snap?.totals.priorEpisodeDuePaise).toBe('600000');
    expect(ep2Snap?.totals.closingBalancePaise).toBe('-600000');
  });

  it('Q8: regenerateStatement legacy fallback (no episodeId) carries forward prior same-month readmission due', async () => {
    let savedSnapshot: {
      totals: {
        priorEpisodeDuePaise?: string;
        openingBalancePaise: string;
        closingBalancePaise: string;
      };
      expenseEntries: Array<{ id: string }>;
      receivedEntries: Array<{ id: string }>;
    } | null = null;

    const prisma = {
      patientStatement: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'stmt-legacy',
          statementNumber: 'BSF-STMT-LEG-1',
          currentVersion: 1,
          episodeId: null,
          episode: null,
          patientAccountId: null,
          isFinalSettlement: false,
          billingYearMonth: '2026-08',
          periodStart: new Date('2026-08-01T00:00:00.000Z'),
          periodEnd: new Date('2026-08-31T18:29:59.999Z'),
          patient: {
            patientName: 'Legacy SameMonth',
            patientId: 'BSF-PAT-2026-0812',
            admissionDate: new Date('2026-08-20T00:00:00.000Z'),
            admissionStatus: 'Active',
            assignedRoomBedNo: '108',
            dischargeDate: null,
          },
          versions: [{ versionNumber: 1, artifactStatus: StatementArtifactStatus.READY }],
          invoiceJobs: [],
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      patientAdmission: {
        findUnique: vi.fn().mockResolvedValue({
          patientAccountId: null,
          currentEpisodeId: null,
          admissionDate: new Date('2026-08-20T00:00:00.000Z'),
          admissionStatus: 'Active',
          previousTreatmentPeriods: [
            { admissionDate: '2026-08-01', dischargeDate: '2026-08-10' },
          ],
          createdAt: new Date('2026-08-20T00:00:00.000Z'),
        }),
      },
      patientFinancialTransaction: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'tx-prev-due',
            transactionType: 'BILL',
            category: 'TREATMENT_FEE',
            transactionAmountInr: '7000.00',
            transactionDate: new Date('2026-08-05T05:00:00.000Z'),
            transactionReason: 'Old Stay Due',
            paymentMethod: null,
            referenceNo: null,
            status: 'PENDING',
            createdAt: new Date('2026-08-05T05:00:00.000Z'),
          },
          {
            id: 'tx-cur-pay',
            transactionType: 'PAYMENT',
            category: 'TREATMENT_FEE',
            transactionAmountInr: '5000.00',
            transactionDate: new Date('2026-08-22T05:00:00.000Z'),
            transactionReason: 'New Stay Payment',
            paymentMethod: 'UPI',
            referenceNo: null,
            status: 'COMPLETED',
            createdAt: new Date('2026-08-22T05:00:00.000Z'),
          },
        ]),
      },
      invoiceBatch: { create: vi.fn().mockResolvedValue({ id: 'batch-leg-r' }) },
      patientStatementVersion: {
        create: vi.fn().mockImplementation(({ data }: { data: { snapshotPayloadJson: typeof savedSnapshot; versionNumber: number } }) => {
          savedSnapshot = data.snapshotPayloadJson;
          return { id: 'ver-leg-2', versionNumber: data.versionNumber };
        }),
      },
      invoiceJob: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'job-leg-2' }),
      },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const svc = new FinanceStatementsService(
      prisma as never,
      {} as never,
      { record: vi.fn() } as never,
      { dispatchStatementWorker: vi.fn() } as never,
    );

    const res = await svc.regenerateStatement(
      'stmt-legacy',
      { reason: 'Carry-over parity check', dispatchWorker: false },
      ACTOR,
      CLIENT,
    );
    expect(res.versionNumber).toBe(2);
    expect(savedSnapshot?.totals.priorEpisodeDuePaise).toBe('700000');
    expect(savedSnapshot?.totals.openingBalancePaise).toBe('-700000');
    expect(savedSnapshot?.totals.closingBalancePaise).toBe('-200000');
    expect(savedSnapshot?.expenseEntries).toHaveLength(0);
    expect(savedSnapshot?.receivedEntries.map((r) => r.id)).toEqual(['tx-cur-pay']);
  });

  it('POST-H12: deleteStatement aborts inside transaction without deleting rows or PDFs when a worker claims PROCESSING concurrently', async () => {
    const deleteDeliveries = vi.fn();
    const deleteStatement = vi.fn();
    const deletePdf = vi.fn();
    const queryRaw = vi.fn().mockResolvedValue([{ id: 'stmt-race' }]);
    const prisma = {
      patientStatement: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'stmt-race',
          statementNumber: 'BSF-STMT-202612-001',
          patientName: 'Race Patient',
          patient: { patientId: 'BSF-PAT-2026-0999' },
          versions: [
            {
              id: 'ver-1',
              storageBucket: 'bsf-preprod-invoices',
              storageKey: 'invoices/preprod/2026/12/Race_Patient_BSF-PAT-2026-0999/monthly-statement_v1.pdf',
            },
          ],
          invoiceJobs: [{ id: 'ij-1', batchId: 'batch-1', status: JobQueueStatus.PENDING }],
          emailDeliveries: [],
        }),
        delete: deleteStatement,
      },
      patientArchiveIndex: { findFirst: vi.fn().mockResolvedValue(null) },
      invoiceJob: {
        // Worker claimed job right after pre-tx read!
        count: vi.fn().mockResolvedValue(1),
      },
      emailDeliveryJob: {
        count: vi.fn().mockResolvedValue(0),
        deleteMany: deleteDeliveries,
      },
      invoiceBatch: { deleteMany: vi.fn() },
      $queryRaw: queryRaw,
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const svc = new FinanceStatementsService(
      prisma as never,
      { deleteAndVerifyPrivateInvoiceObject: deletePdf } as never,
      { record: vi.fn() } as never,
      {} as never,
    );

    await expect(
      svc.deleteStatement('stmt-race', ACTOR, CLIENT),
    ).rejects.toThrow(ConflictException);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(deleteDeliveries).not.toHaveBeenCalled();
    expect(deleteStatement).not.toHaveBeenCalled();
    expect(deletePdf).not.toHaveBeenCalled();
  });
});
