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
import { runFinanceRetentionCleanup } from '../../src/workers/finance-retention-cleanup.util.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

describe('Phase J — B2-Backed 3-Month Post-Discharge Finance Retention Cleanup', () => {
  it('enforces DRY_RUN=true default, skips patients with dues/advance/active-PDFs/emails, exports encrypted ledger to B2 first, and preserves audit_logs', async () => {
    const encKey = parseAdmissionArchiveEncryptionKey('f'.repeat(64));
    const uploadedArchives: Array<{ key: string; buffer: Buffer; sha: string }> = [];
    const deletedDeliveryNames: string[] = [];
    const deletedStatementNames: string[] = [];
    const deletedTransactionNames: string[] = [];

    const profiles = [
      // 1. Eligible: Discharged 4+ months ago, zero balance, zero advance, all PDFs PURGED, emails SENT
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
            versions: [{ id: 'v-1', artifactStatus: StatementArtifactStatus.PURGED }],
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
      // 2. Skip: Has unused Advance > 0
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
      // 3. Skip: Still has READY PDF not yet purged by Phase E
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
            versions: [{ id: 'v-2', artifactStatus: StatementArtifactStatus.READY }],
            invoiceJobs: [{ id: 'ij-2', status: JobQueueStatus.COMPLETED }],
          },
        ],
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

    // 1. Dry-run first
    const dry = await runFinanceRetentionCleanup(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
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
    expect(dry.eligibleCount).toBe(1);
    expect(dry.cleanedCount).toBe(0);
    expect(dry.skippedUnsettledOrAdvanceCount).toBe(1);
    expect(dry.skippedActiveQueueOrPdfCount).toBe(1);
    expect(uploadedArchives).toHaveLength(0);
    expect(deletedTransactionNames).toHaveLength(0);

    // 2. B2 upload failure MUST abort DB deletion (#6 export-first invariant)
    const failedRun = await runFinanceRetentionCleanup(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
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
    expect(failedRun.failedCount).toBe(1);
    expect(failedRun.cleanedCount).toBe(0);
    expect(deletedTransactionNames).toHaveLength(0);

    // 3. Execute succeeds -> B2 upload verified FIRST, encrypted payload decrypts cleanly, then DB cleaned
    const execRun = await runFinanceRetentionCleanup(
      prisma,
      {
        bucket: 'bsf-patient-admission-archive-preprod',
        encryptionKey: encKey,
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

    expect(execRun.cleanedCount).toBe(1);
    expect(execRun.failedCount).toBe(0);
    expect(uploadedArchives).toHaveLength(1);
    expect(uploadedArchives[0]?.key).toBe(
      'finance-archives/preprod/2026/08/Eligible_Patient_BSF-PAT-2026-0001/finance-ledger.json.enc',
    );
    const decrypted = JSON.parse(
      decryptArchiveBuffer(
        uploadedArchives[0]!.buffer,
        encKey,
        uploadedArchives[0]!.sha,
      ).toString('utf8'),
    ) as { profile: { patientId: string }; transactions: unknown[] };
    expect(decrypted.profile.patientId).toBe('BSF-PAT-2026-0001');
    expect(decrypted.transactions).toHaveLength(2);
    expect(deletedDeliveryNames).toEqual(['Eligible Patient']);
    expect(deletedStatementNames).toEqual(['Eligible Patient']);
    expect(deletedTransactionNames).toEqual(['Eligible Patient']);
  });
});
