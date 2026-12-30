import { describe, expect, it, vi } from 'vitest';
import {
  EmailDeliveryStatus,
  JobQueueStatus,
  StatementArtifactStatus,
} from '../../src/generated/prisma/client.js';
import {
  decryptArchiveBuffer,
  parseAdmissionArchiveEncryptionKey,
} from '../../src/infrastructure/backup/admission-archive-crypto.util.js';
import { computeFinanceSummary } from '../../src/modules/finance/finance-summary.util.js';
import {
  hasUnappliedAdvanceCredit,
  purgeExpiredFinanceB2Archives,
  resolveFinanceB2ArchiveRetentionMonths,
  runFinanceRetentionCleanup,
} from '../../src/workers/finance-retention-cleanup.util.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

describe('Phase J — B2-Backed 3-Month Post-Discharge Finance Retention Cleanup', () => {
  it('enforces DRY_RUN=true default, skips unapplied advance > 0 and pending dues, archives settled BILL+PAYMENT ledgers, clears in-flight PDFs automatically after B2 export, and preserves audit_logs', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('f'.repeat(64));
    const uploadedArchives: Array<{ key: string; buffer: Buffer; sha: string }> = [];
    const deletedPdfObjects: Array<{ bucket: string; key: string }> = [];
    const deletedDeliveryNames: string[] = [];
    const deletedStatementNames: string[] = [];
    const deletedTransactionNames: string[] = [];

    const profiles = [
      // 1. Eligible: Discharged 4+ months ago, settled, PDFs PURGED
      {
        id: 'prof-eligible',
        patientId: 'BSF-PAT-2026-0001',
        patientName: 'Eligible Patient',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
        lastSettledCutoffAt: new Date('2026-08-10T18:29:59.999Z'),
        admissions: [],
        transactions: [
          {
            id: 'tx-1',
            transactionType: 'BILL',
            transactionAmountInr: '5000.00',
            status: 'COMPLETED',
          },
          {
            id: 'tx-2',
            transactionType: 'BILL',
            transactionAmountInr: '1500.00',
            status: 'CANCELLED',
          },
        ],
        statements: [
          {
            id: 'st-1',
            versions: [
              {
                id: 'v-1',
                artifactStatus: StatementArtifactStatus.PURGED,
                storageBucket: 'bsf-preprod-invoices',
                storageKey: 'invoices/preprod/2026/08/old.pdf',
              },
            ],
            invoiceJobs: [{ id: 'ij-1', status: JobQueueStatus.COMPLETED }],
          },
        ],
        emailDeliveries: [
          {
            id: 'ed-1',
            queueStatus: JobQueueStatus.COMPLETED,
            deliveryStatus: EmailDeliveryStatus.DELIVERED,
          },
        ],
      },
      // 2. Skip: Has unapplied unused Advance > 0 (must remain live in PostgreSQL until refunded/applied)
      {
        id: 'prof-advance',
        patientId: 'BSF-PAT-2026-0002',
        patientName: 'Advance Patient',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
        lastSettledCutoffAt: null,
        admissions: [],
        transactions: [
          {
            id: 'tx-3',
            transactionType: 'ADVANCE',
            transactionAmountInr: '1200.00',
            status: 'COMPLETED',
          },
        ],
        statements: [],
        emailDeliveries: [],
      },
      // 2b. Eligible: Fully settled COMPLETED BILL + matching COMPLETED PAYMENT (no unapplied advance)
      {
        id: 'prof-settled-paid',
        patientId: 'BSF-PAT-2026-0008',
        patientName: 'Settled Paid Patient',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
        lastSettledCutoffAt: null,
        admissions: [],
        transactions: [
          {
            id: 'tx-8a',
            transactionType: 'BILL',
            transactionAmountInr: '5000.00',
            status: 'COMPLETED',
          },
          {
            id: 'tx-8b',
            transactionType: 'PAYMENT',
            transactionAmountInr: '5000.00',
            status: 'COMPLETED',
          },
        ],
        statements: [],
        emailDeliveries: [],
      },
      // 3. Eligible: Still has READY/UPLOADING PDF with completed jobs -> cleared automatically
      {
        id: 'prof-ready-pdf',
        patientId: 'BSF-PAT-2026-0003',
        patientName: 'Ready Pdf Patient',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
        lastSettledCutoffAt: null,
        admissions: [],
        transactions: [
          {
            id: 'tx-4',
            transactionType: 'BILL',
            transactionAmountInr: '1000.00',
            status: 'COMPLETED',
          },
        ],
        statements: [
          {
            id: 'st-2',
            versions: [
              {
                id: 'v-2',
                artifactStatus: StatementArtifactStatus.READY,
                storageBucket: 'bsf-preprod-invoices',
                storageKey: 'invoices/preprod/2026/08/Ready_Pdf_Patient_BSF-PAT-2026-0003/monthly-statement.pdf',
              },
              {
                id: 'v-3',
                artifactStatus: StatementArtifactStatus.UPLOADING,
                storageBucket: null,
                storageKey: 'invoices/preprod/2026/08/Ready_Pdf_Patient_BSF-PAT-2026-0003/discharge-settlement.pdf',
              },
            ],
            invoiceJobs: [{ id: 'ij-2', status: JobQueueStatus.COMPLETED }],
          },
        ],
        emailDeliveries: [
          {
            id: 'ed-2',
            queueStatus: JobQueueStatus.COMPLETED,
            deliveryStatus: EmailDeliveryStatus.DELIVERED,
          },
        ],
      },
      // 3b. Skip: Has an active/in-flight PENDING or PROCESSING email/invoice job
      {
        id: 'prof-active-job',
        patientId: 'BSF-PAT-2026-0005',
        patientName: 'Active Job Patient',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
        lastSettledCutoffAt: null,
        admissions: [],
        transactions: [
          {
            id: 'tx-active-1',
            transactionType: 'BILL',
            transactionAmountInr: '500.00',
            status: 'COMPLETED',
          },
        ],
        statements: [
          {
            id: 'st-active-1',
            versions: [
              {
                id: 'v-active-1',
                artifactStatus: StatementArtifactStatus.READY,
                storageBucket: 'bsf-preprod-invoices',
                storageKey: 'invoices/preprod/2026/08/Active_Job_Patient_BSF-PAT-2026-0005/monthly-statement.pdf',
              },
            ],
            invoiceJobs: [{ id: 'ij-active-1', status: JobQueueStatus.PROCESSING }],
          },
        ],
        emailDeliveries: [
          {
            id: 'ed-active-1',
            queueStatus: JobQueueStatus.RETRY,
            deliveryStatus: EmailDeliveryStatus.PENDING,
          },
        ],
      },
      // 4. Skip: Still has pending dues
      {
        id: 'prof-due',
        patientId: 'BSF-PAT-2026-0004',
        patientName: 'Pending Due Patient',
        admissionStatus: 'Discharged',
        admissionDate: new Date('2026-06-01T00:00:00.000Z'),
        dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
        lastSettledCutoffAt: null,
        admissions: [],
        transactions: [
          {
            id: 'tx-5',
            transactionType: 'BILL',
            transactionAmountInr: '2500.00',
            status: 'PENDING',
          },
        ],
        statements: [],
        emailDeliveries: [],
      },
    ];

    const prisma = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue(profiles),
      },
      emailDeliveryJob: {
        deleteMany: vi.fn(async ({ where }: { where: { patientName: string } }) => {
          deletedDeliveryNames.push(where.patientName);
          return { count: 1 };
        }),
      },
      patientStatement: {
        deleteMany: vi.fn(async ({ where }: { where: { patientName: string } }) => {
          deletedStatementNames.push(where.patientName);
          return { count: 1 };
        }),
      },
      patientFinancialTransaction: {
        deleteMany: vi.fn(async ({ where }: { where: { patientName: string } }) => {
          deletedTransactionNames.push(where.patientName);
          return { count: 2 };
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<void>) =>
        cb(prisma),
      ),
    } as unknown as WorkerPrismaService;

    const deleteStatementObject = vi.fn(async (bucket: string, key: string) => {
      deletedPdfObjects.push({ bucket, key });
    });

    // 1. Dry-run reports 3 eligible, 1 skipped (pending dues), 2 PDFs to clear, zero mutations
    const dry = await runFinanceRetentionCleanup(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        deleteStatementObject,
        uploadAndVerifyArchive: vi.fn(async (t) => {
          uploadedArchives.push({
            key: t.key,
            buffer: t.encryptedBuffer,
            sha: t.encryptedSha256,
          });
        }),
      },
      {
        dryRun: true,
        environment: 'preprod',
        referenceDate: new Date('2026-12-22T06:00:00.000Z'),
      },
    );
    expect(dry.eligibleCount).toBe(3);
    expect(dry.cleanedCount).toBe(0);
    expect(dry.clearedPdfObjectsCount).toBe(2);
    expect(dry.skippedUnsettledOrAdvanceCount).toBe(2);
    expect(dry.skippedActiveQueueOrPdfCount).toBe(1);
    expect(uploadedArchives).toHaveLength(0);
    expect(deletedPdfObjects).toHaveLength(0);
    expect(deletedTransactionNames).toHaveLength(0);

    // 2. B2 upload failure MUST abort BOTH PDF deletion and DB deletion (#6 export-first invariant)
    const failedRun = await runFinanceRetentionCleanup(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        deleteStatementObject,
        uploadAndVerifyArchive: vi
          .fn()
          .mockRejectedValue(new Error('Backblaze B2 unavailable')),
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-12-22T06:00:00.000Z'),
      },
    );
    expect(failedRun.failedCount).toBe(3);
    expect(failedRun.cleanedCount).toBe(0);
    expect(deletedPdfObjects).toHaveLength(0);
    expect(deletedTransactionNames).toHaveLength(0);

    // 3. Execute succeeds -> B2 upload verified FIRST, in-flight PDFs cleared, then DB cleaned
    const execRun = await runFinanceRetentionCleanup(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
        defaultInvoiceBucket: 'bsf-preprod-invoices',
        deleteStatementObject,
        uploadAndVerifyArchive: vi.fn(async (t) => {
          uploadedArchives.push({
            key: t.key,
            buffer: t.encryptedBuffer,
            sha: t.encryptedSha256,
          });
        }),
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-12-22T06:00:00.000Z'),
      },
    );

    expect(execRun.cleanedCount).toBe(3);
    expect(execRun.clearedPdfObjectsCount).toBe(2);
    expect(execRun.failedCount).toBe(0);
    expect(execRun.skippedUnsettledOrAdvanceCount).toBe(2);
    expect(execRun.skippedActiveQueueOrPdfCount).toBe(1);
    expect(uploadedArchives).toHaveLength(3);
    expect(uploadedArchives[0]?.key).toBe(
      'finance-archives/preprod/2026/08/Eligible_Patient_BSF-PAT-2026-0001/finance-ledger.json.enc',
    );
    expect(deletedPdfObjects).toEqual([
      {
        bucket: 'bsf-preprod-invoices',
        key: 'invoices/preprod/2026/08/Ready_Pdf_Patient_BSF-PAT-2026-0003/monthly-statement.pdf',
      },
      {
        bucket: 'bsf-preprod-invoices',
        key: 'invoices/preprod/2026/08/Ready_Pdf_Patient_BSF-PAT-2026-0003/discharge-settlement.pdf',
      },
    ]);
    const decryptedSettledPaid = JSON.parse(
      decryptArchiveBuffer(
        uploadedArchives[1]!.buffer,
        encKey,
        uploadedArchives[1]!.sha,
      ).toString('utf8'),
    ) as { profile: { patientId: string }; financeSummary: { completedBilledInr: number; completedPaidInr: number } };
    expect(decryptedSettledPaid.profile.patientId).toBe('BSF-PAT-2026-0008');
    expect(decryptedSettledPaid.financeSummary.completedBilledInr).toBe(5000);
    expect(decryptedSettledPaid.financeSummary.completedPaidInr).toBe(5000);
    expect(deletedDeliveryNames).toEqual([
      'Eligible Patient',
      'Settled Paid Patient',
      'Ready Pdf Patient',
    ]);
    expect(deletedStatementNames).toEqual([
      'Eligible Patient',
      'Settled Paid Patient',
      'Ready Pdf Patient',
    ]);
    expect(deletedTransactionNames).toEqual([
      'Eligible Patient',
      'Settled Paid Patient',
      'Ready Pdf Patient',
    ]);
    expect(deletedTransactionNames).not.toContain('Advance Patient');
  });

  it('purges expired B2 finance archives past 24 months (IST), protects clinical archives/, enforces env isolation, and skips active readmissions', async () => {
    expect(resolveFinanceB2ArchiveRetentionMonths(undefined)).toBe(24);
    expect(resolveFinanceB2ArchiveRetentionMonths('36')).toBe(36);
    expect(() => resolveFinanceB2ArchiveRetentionMonths('0')).toThrow(
      /between 1 and 120/,
    );
    expect(() => resolveFinanceB2ArchiveRetentionMonths('abc')).toThrow(
      /between 1 and 120/,
    );

    const listedKeys = [
      // Expired (2024-11 < cutoff 2024-12) -> PURGE
      'finance-archives/preprod/2024/11/Old_Patient_BSF-PAT-2024-0001/finance-ledger.json.enc',
      // Expired legacy format, patient is currently re-admitted -> SKIP
      'finance-archives/preprod/2024/05/BSF-PAT-2024-0002_prof-uuid/finance-ledger.json.enc',
      // Expired new format, patient is currently re-admitted -> SKIP
      'finance-archives/preprod/2024/06/Return_Patient_BSF-PAT-2024-0003/finance-ledger.json.enc',
      // Boundary (2024-12 == cutoff 2024-12) -> KEEP
      'finance-archives/preprod/2024/12/Boundary_Patient_BSF-PAT-2024-0004/finance-ledger.json.enc',
      // Wrong env -> SKIP (never touch production from preprod run)
      'finance-archives/production/2023/01/Prod_Patient_BSF-PAT-2023-0009/finance-ledger.json.enc',
      // Clinical admission dossier -> MUST NEVER TOUCH
      'archives/preprod/2023/01/Clinical_Patient_BSF-PAT-2023-0010/admission_ep1.sql.zst.enc',
      // Expired that fails delete -> counted in failedCount
      'finance-archives/preprod/2024/02/Fail_Patient_BSF-PAT-2024-0005/finance-ledger.json.enc',
    ];

    const auditCreate = vi.fn().mockResolvedValue({});
    const prisma = {
      patientAdmission: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { patientId: 'BSF-PAT-2024-0002' },
            { patientId: 'BSF-PAT-2024-0003' },
          ]),
      },
      auditLog: { create: auditCreate },
    } as unknown as WorkerPrismaService;

    const deleted: string[] = [];
    const dry = await purgeExpiredFinanceB2Archives(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        listArchiveKeys: vi.fn().mockResolvedValue(listedKeys),
        deleteArchiveObject: vi.fn(async (_b, key) => {
          deleted.push(key);
          return { deletedVersionsCount: 1 };
        }),
      },
      {
        dryRun: true,
        environment: 'preprod',
        retentionMonths: 24,
        referenceDate: new Date('2026-12-22T06:00:00.000Z'),
      },
    );
    expect(dry.cutoffYearMonth).toBe('2024-12');
    expect(dry.expiredB2ArchivesCount).toBe(2);
    expect(dry.purgedB2ArchivesCount).toBe(0);
    expect(dry.skippedActiveReadmissionCount).toBe(2);
    expect(dry.skippedNonMatchingOrEnvCount).toBe(2);
    expect(deleted).toHaveLength(0);
    expect(auditCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'FINANCE_B2_ARCHIVES_PURGE_DRY_RUN',
        }),
      }),
    );

    const exec = await purgeExpiredFinanceB2Archives(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        listArchiveKeys: vi.fn().mockResolvedValue(listedKeys),
        deleteArchiveObject: vi.fn(async (_b, key) => {
          if (key.includes('BSF-PAT-2024-0005')) {
            return { deletedVersionsCount: 0, failedError: 'AccessDenied' };
          }
          deleted.push(key);
          return { deletedVersionsCount: 2 };
        }),
      },
      {
        dryRun: false,
        environment: 'preprod',
        retentionMonths: 24,
        referenceDate: new Date('2026-12-22T06:00:00.000Z'),
      },
    );
    expect(exec.expiredB2ArchivesCount).toBe(2);
    expect(exec.purgedB2ArchivesCount).toBe(1);
    expect(exec.deletedVersionsCount).toBe(2);
    expect(exec.failedCount).toBe(1);
    expect(deleted).toEqual([
      'finance-archives/preprod/2024/11/Old_Patient_BSF-PAT-2024-0001/finance-ledger.json.enc',
    ]);
    expect(auditCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'FINANCE_B2_ARCHIVES_PURGED',
        }),
      }),
    );
  });

  it('merges subsequent settled transactions into the single per-patient B2 archive without overwriting prior history, and aborts on corrupt prior archive', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('c'.repeat(64));
    const store = new Map<string, Buffer>();
    const deletedTxNames: string[] = [];

    const makeProfile = (txs: Array<Record<string, unknown>>, emailCount: number) => ({
      id: 'prof-merge',
      patientId: 'BSF-PAT-2026-0099',
      patientName: 'Merge Patient',
      admissionStatus: 'Discharged',
      admissionDate: new Date('2026-06-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
      lastSettledCutoffAt: null,
      admissions: [],
      transactions: txs,
      statements: [
        {
          id: emailCount === 2 ? 'st-old' : 'st-new',
          versions: [],
          invoiceJobs: [],
        },
      ],
      emailDeliveries: Array.from({ length: emailCount }, (_, idx) => ({
        id: `ed-${emailCount}-${idx}`,
        queueStatus: JobQueueStatus.COMPLETED,
        deliveryStatus: EmailDeliveryStatus.DELIVERED,
      })),
    });

    const prisma = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValueOnce([
          makeProfile(
            [
              {
                id: 'tx-old',
                transactionType: 'PAYMENT',
                transactionAmountInr: '5000.00',
                transactionDate: '2026-07-01T00:00:00.000Z',
                createdAt: '2026-07-01T01:00:00.000Z',
                status: 'COMPLETED',
              },
            ],
            2,
          ),
        ]).mockResolvedValueOnce([
          makeProfile(
            [
              {
                id: 'tx-new',
                transactionType: 'PAYMENT',
                transactionAmountInr: '1500.00',
                transactionDate: '2026-08-05T00:00:00.000Z',
                createdAt: '2026-08-05T01:00:00.000Z',
                status: 'COMPLETED',
              },
            ],
            1,
          ),
        ]).mockResolvedValueOnce([
          makeProfile(
            [
              {
                id: 'tx-corrupt-test',
                transactionType: 'PAYMENT',
                transactionAmountInr: '100.00',
                transactionDate: '2026-08-06T00:00:00.000Z',
                createdAt: '2026-08-06T01:00:00.000Z',
                status: 'COMPLETED',
              },
            ],
            0,
          ),
        ]),
      },
      emailDeliveryJob: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      patientStatement: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      patientFinancialTransaction: {
        deleteMany: vi.fn(async ({ where }: { where: { patientName: string } }) => {
          deletedTxNames.push(where.patientName);
          return { count: 1 };
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<void>) =>
        cb(prisma),
      ),
    } as unknown as WorkerPrismaService;

    const deps = {
      bucket: 'bsf-patient-admission-archive-preprod',
      encryptionKey: encKey,
      downloadExistingArchive: vi.fn(async (_b: string, key: string) =>
        store.get(key) ?? null,
      ),
      uploadAndVerifyArchive: vi.fn(async (t: { key: string; encryptedBuffer: Buffer }) => {
        store.set(t.key, t.encryptedBuffer);
      }),
    };

    const opts = {
      dryRun: false,
      environment: 'preprod' as const,
      referenceDate: new Date('2026-12-22T06:00:00.000Z'),
    };

    await runFinanceRetentionCleanup(prisma, deps, opts);
    expect(store.size).toBe(1);

    await runFinanceRetentionCleanup(prisma, deps, opts);
    // Still strictly 1 B2 archive object per patient!
    expect(store.size).toBe(1);
    const key =
      'finance-archives/preprod/2026/08/Merge_Patient_BSF-PAT-2026-0099/finance-ledger.json.enc';
    const merged = JSON.parse(
      decryptArchiveBuffer(store.get(key)!, encKey).toString('utf8'),
    ) as {
      mergedFromExistingArchive: boolean;
      emailDeliveriesCount: number;
      financeSummary: { completedPaidInr: number };
      transactions: Array<{ id: string }>;
      statements: Array<{ id: string }>;
    };
    expect(merged.mergedFromExistingArchive).toBe(true);
    expect(merged.transactions.map((t) => t.id)).toEqual(['tx-old', 'tx-new']);
    expect(merged.statements.map((s) => s.id)).toEqual(['st-old', 'st-new']);
    expect(merged.financeSummary.completedPaidInr).toBe(6500);
    expect(merged.emailDeliveriesCount).toBe(3);

    // Corrupt prior archive MUST fail safely without overwriting or deleting DB rows
    store.set(key, Buffer.from('corrupt-bytes'));
    const beforeDeleteCount = deletedTxNames.length;
    const corruptRun = await runFinanceRetentionCleanup(prisma, deps, opts);
    expect(corruptRun.failedCount).toBe(1);
    expect(corruptRun.cleanedCount).toBe(0);
    expect(deletedTxNames.length).toBe(beforeDeleteCount);
    expect(store.get(key)!.toString('utf8')).toBe('corrupt-bytes');
  });

  it('distinguishes true unapplied advance credit from fully settled BILL + PAYMENT ledgers', () => {
    // Fully settled completed bill + matching payment -> NOT an unused advance
    expect(
      hasUnappliedAdvanceCredit(
        computeFinanceSummary([
          { transactionType: 'BILL', transactionAmountInr: '5000.00', status: 'COMPLETED' },
          { transactionType: 'PAYMENT', transactionAmountInr: '5000.00', status: 'COMPLETED' },
        ]),
      ),
    ).toBe(false);

    // Completed bill + payment + internal expense -> NOT an unused advance
    expect(
      hasUnappliedAdvanceCredit(
        computeFinanceSummary([
          { transactionType: 'BILL', transactionAmountInr: '5000.00', status: 'COMPLETED' },
          { transactionType: 'PAYMENT', transactionAmountInr: '5000.00', status: 'COMPLETED' },
          { transactionType: 'EXPENSE', transactionAmountInr: '1500.00', status: 'COMPLETED' },
        ]),
      ),
    ).toBe(false);

    // Completed bill + partial payment + matching adjustment -> NOT an unused advance
    expect(
      hasUnappliedAdvanceCredit(
        computeFinanceSummary([
          { transactionType: 'BILL', transactionAmountInr: '5000.00', status: 'COMPLETED' },
          { transactionType: 'PAYMENT', transactionAmountInr: '3000.00', status: 'COMPLETED' },
          { transactionType: 'ADJUSTMENT', transactionAmountInr: '2000.00', status: 'COMPLETED' },
        ]),
      ),
    ).toBe(false);

    // Unapplied advance -> TRUE unused advance
    expect(
      hasUnappliedAdvanceCredit(
        computeFinanceSummary([
          { transactionType: 'ADVANCE', transactionAmountInr: '1200.00', status: 'COMPLETED' },
        ]),
      ),
    ).toBe(true);

    // Advance fully refunded -> NOT an unused advance
    expect(
      hasUnappliedAdvanceCredit(
        computeFinanceSummary([
          { transactionType: 'ADVANCE', transactionAmountInr: '1200.00', status: 'COMPLETED' },
          { transactionType: 'REFUND', transactionAmountInr: '1200.00', status: 'COMPLETED' },
        ]),
      ),
    ).toBe(false);

    // Overpayment above bill -> TRUE unused advance
    expect(
      hasUnappliedAdvanceCredit(
        computeFinanceSummary([
          { transactionType: 'BILL', transactionAmountInr: '5000.00', status: 'COMPLETED' },
          { transactionType: 'ADVANCE', transactionAmountInr: '6200.00', status: 'COMPLETED' },
        ]),
      ),
    ).toBe(true);

    // Pending bill with overpayment -> TRUE unused advance
    expect(
      hasUnappliedAdvanceCredit(
        computeFinanceSummary([
          { transactionType: 'BILL', transactionAmountInr: '16000.00', status: 'PENDING' },
          { transactionType: 'PAYMENT', transactionAmountInr: '20000.00', status: 'COMPLETED' },
        ]),
        [
          { transactionType: 'BILL', status: 'PENDING' },
          { transactionType: 'PAYMENT', status: 'COMPLETED' },
        ],
      ),
    ).toBe(true);

    // Standalone PAYMENT with no BILL and no ADVANCE (e.g. settling an already-archived bill)
    expect(
      hasUnappliedAdvanceCredit(
        computeFinanceSummary([
          { transactionType: 'PAYMENT', transactionAmountInr: '5000.00', status: 'COMPLETED' },
        ]),
        [{ transactionType: 'PAYMENT', status: 'COMPLETED' }],
      ),
    ).toBe(false);

    // Non-BILL PENDING rows (ADVANCE, EXPENSE, ADJUSTMENT, REFUND) must NOT cancel out real advance credit (HIGH-F2)
    for (const nonBillType of ['ADVANCE', 'EXPENSE', 'ADJUSTMENT', 'REFUND'] as const) {
      const rows = [
        { transactionType: 'BILL' as const, transactionAmountInr: '10000.00', status: 'COMPLETED' as const },
        { transactionType: 'ADVANCE' as const, transactionAmountInr: '15000.00', status: 'COMPLETED' as const },
        { transactionType: nonBillType, transactionAmountInr: '5000.00', status: 'PENDING' as const },
      ];
      expect(hasUnappliedAdvanceCredit(computeFinanceSummary(rows), rows)).toBe(true);
    }
  });

  it('cleans discharged profiles whose PENDING BILL is fully offset by COMPLETED PAYMENT (balanceDueInr === 0) while skipping partial dues', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('e'.repeat(64));
    const uploadedKeys: string[] = [];
    const deletedNames: string[] = [];

    const offsetProfile = {
      id: 'prof-pending-offset',
      patientId: 'BSF-PAT-2026-0091',
      patientName: 'Pending Offset Patient',
      admissionStatus: 'Discharged',
      admissionDate: new Date('2026-05-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
      lastSettledCutoffAt: null,
      admissions: [],
      transactions: [
        {
          id: 'tx-off-1',
          transactionType: 'BILL',
          transactionAmountInr: '6000.00',
          status: 'PENDING',
        },
        {
          id: 'tx-off-2',
          transactionType: 'PAYMENT',
          transactionAmountInr: '6000.00',
          status: 'COMPLETED',
        },
      ],
      statements: [],
      emailDeliveries: [],
    };
    const partialDueProfile = {
      id: 'prof-partial-due',
      patientId: 'BSF-PAT-2026-0092',
      patientName: 'Partial Due Patient',
      admissionStatus: 'Discharged',
      admissionDate: new Date('2026-05-01T00:00:00.000Z'),
      dischargeDate: new Date('2026-08-10T00:00:00.000Z'),
      lastSettledCutoffAt: null,
      admissions: [],
      transactions: [
        {
          id: 'tx-pd-1',
          transactionType: 'BILL',
          transactionAmountInr: '6000.00',
          status: 'PENDING',
        },
        {
          id: 'tx-pd-2',
          transactionType: 'PAYMENT',
          transactionAmountInr: '4000.00',
          status: 'COMPLETED',
        },
      ],
      statements: [],
      emailDeliveries: [],
    };

    const prisma = {
      patientFinanceProfile: {
        findMany: vi.fn().mockResolvedValue([offsetProfile, partialDueProfile]),
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) =>
          where.id === offsetProfile.id ? offsetProfile : partialDueProfile,
        ),
      },
      emailDeliveryJob: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientStatement: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      patientFinancialTransaction: {
        deleteMany: vi.fn(async ({ where }: { where: { patientName: string } }) => {
          deletedNames.push(where.patientName);
          return { count: 2 };
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'aud-1' }) },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
    } as unknown as WorkerPrismaService;

    const summary = await runFinanceRetentionCleanup(
      prisma,
      {
        bucket: 'bsf-archive',
        encryptionKey: encKey,
        uploadAndVerifyArchive: async (target) => {
          uploadedKeys.push(target.key);
        },
      },
      {
        dryRun: false,
        environment: 'preprod',
        referenceDate: new Date('2026-12-15T00:00:00.000Z'),
      },
    );

    expect(summary.eligibleCount).toBe(1);
    expect(summary.cleanedCount).toBe(1);
    expect(summary.skippedUnsettledOrAdvanceCount).toBe(1);
    expect(uploadedKeys).toHaveLength(1);
    expect(deletedNames).toContain('Pending Offset Patient');
    expect(deletedNames).not.toContain('Partial Due Patient');
  });
});
