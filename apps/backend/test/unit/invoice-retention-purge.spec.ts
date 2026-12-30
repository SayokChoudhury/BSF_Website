import { rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  JobQueueStatus,
  StatementArtifactStatus,
} from '../../src/generated/prisma/client.js';
import { calculatePatientStatementSnapshot } from '../../src/modules/finance/financial-statement-calculator.util.js';
import type { PlaywrightPdfRendererService } from '../../src/modules/finance/playwright-pdf-renderer.service.js';
import { resolveStatementPeriod } from '../../src/modules/finance/statement-period.util.js';
import {
  runInvoiceRetentionPurge,
  subtractThreeCalendarMonthsIst,
} from '../../src/workers/invoice-retention-purge.util.js';
import type { ReconciliationProcessor } from '../../src/workers/reconciliation.processor.js';
import type { StatementArtifactStorage } from '../../src/workers/statement-artifact-storage.interface.js';
import { StatementJobProcessor } from '../../src/workers/statement-job.processor.js';
import { serializeStatementSnapshotJson } from '../../src/workers/statement-snapshot-json.util.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

describe('Phase E — Invoice 3-Calendar-Month Retention & Version Pruning', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('calculates exact 3-calendar-month IST cutoffs including leap-year Feb month-end clamping', () => {
    // 2027-05-31 12:00 IST -> 2027-02-28 12:00 IST
    const nonLeap = subtractThreeCalendarMonthsIst(
      new Date('2027-05-31T06:30:00.000Z'),
    );
    expect(nonLeap.toISOString()).toBe('2027-02-28T06:30:00.000Z');

    // 2028-05-31 12:00 IST -> 2028-02-29 12:00 IST (leap year)
    const leap = subtractThreeCalendarMonthsIst(
      new Date('2028-05-31T06:30:00.000Z'),
    );
    expect(leap.toISOString()).toBe('2028-02-29T06:30:00.000Z');

    // 2027-02-15 00:10 IST (2027-02-14T18:40Z) -> 2026-11-15 00:10 IST (2026-11-14T18:40Z)
    const midnightBoundary = subtractThreeCalendarMonthsIst(
      new Date('2027-02-14T18:40:00.000Z'),
    );
    expect(midnightBoundary.toISOString()).toBe('2026-11-14T18:40:00.000Z');
  });

  it('enforces DRY_RUN=true non-destructive scans, skips busy email retries & production keys from preprod, and purges only verified eligible objects on execute', async () => {
    const expiredReady = [
      {
        id: 'ver-eligible-old',
        statementId: 'stmt-1',
        versionNumber: 1,
        storageBucket: 'bsf-preprod-invoices',
        storageKey: 'invoices/preprod/2026/08/stmt-1/v1.pdf',
        generatedAt: new Date('2026-08-15T10:00:00.000Z'),
        statement: {
          statementNumber: 'BSF-STMT-202608-0001',
          latestReadyVersionId: 'ver-eligible-old',
        },
      },
      {
        id: 'ver-busy-email',
        statementId: 'stmt-2',
        versionNumber: 1,
        storageBucket: 'bsf-preprod-invoices',
        storageKey: 'invoices/preprod/2026/08/stmt-2/v1.pdf',
        generatedAt: new Date('2026-08-15T10:00:00.000Z'),
        statement: {
          statementNumber: 'BSF-STMT-202608-0002',
          latestReadyVersionId: 'ver-busy-email',
        },
      },
      {
        id: 'ver-wrong-env',
        statementId: 'stmt-3',
        versionNumber: 1,
        storageBucket: 'bsf-prod-invoices',
        storageKey: 'invoices/production/2026/08/stmt-3/v1.pdf',
        generatedAt: new Date('2026-08-15T10:00:00.000Z'),
        statement: {
          statementNumber: 'BSF-STMT-202608-0003',
          latestReadyVersionId: 'ver-wrong-env',
        },
      },
    ];

    const updatedVersions: string[] = [];
    const clearedLatestStatements: string[] = [];
    const deletedKeys: string[] = [];
    const deletedSet = new Set<string>();

    const prisma = {
      patientStatementVersion: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce(expiredReady)
          .mockResolvedValueOnce([]) // active sibling versions
          .mockResolvedValueOnce([]) // shared keys
          .mockResolvedValueOnce([
            { storageKey: 'invoices/preprod/2026/08/stmt-2/v1.pdf' },
          ]), // mapped in orphan scan
        update: vi.fn(async ({ where }: { where: { id: string } }) => {
          updatedVersions.push(where.id);
          return {};
        }),
      },
      patientStatement: {
        update: vi.fn(async ({ where }: { where: { id: string } }) => {
          clearedLatestStatements.push(where.id);
          return {};
        }),
      },
      invoiceJob: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      emailDeliveryJob: {
        findMany: vi.fn().mockResolvedValue([
          { statementId: 'stmt-2', statementVersionId: 'ver-busy-email' },
        ]),
      },
      auditLog: {
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<void>) =>
        cb(prisma),
      ),
    } as unknown as WorkerPrismaService;

    const storage: StatementArtifactStorage = {
      defaultInvoiceBucket: 'bsf-preprod-invoices',
      buildStatementObjectKey: () => 'unused',
      headStatementObject: vi.fn(async (_bucket, key) => ({
        exists: !deletedSet.has(key),
      })),
      uploadStatementPdfFile: vi.fn(),
      deleteStatementObject: vi.fn(async (_bucket, key) => {
        deletedKeys.push(key);
        deletedSet.add(key);
      }),
      listStatementObjects: vi.fn(async () => [
        { key: 'invoices/preprod/2026/08/stmt-2/v1.pdf' },
        { key: 'invoices/preprod/2026/08/orphan/unmapped.pdf' },
      ]),
    };

    // 1. Dry-run first
    const drySummary = await runInvoiceRetentionPurge(prisma, storage, {
      dryRun: true,
      environment: 'preprod',
      referenceDate: new Date('2026-12-22T06:00:00.000Z'),
    });
    expect(drySummary.eligibleCount).toBe(1);
    expect(drySummary.purgedCount).toBe(0);
    expect(drySummary.skippedActiveDependenciesCount).toBe(2);
    expect(drySummary.orphansRequiringReviewCount).toBe(1);
    expect(deletedKeys).toHaveLength(0);
    expect(updatedVersions).toHaveLength(0);

    // 2. Execute run
    const prismaMock = prisma as unknown as {
      patientStatementVersion: { findMany: ReturnType<typeof vi.fn> };
    };
    prismaMock.patientStatementVersion.findMany
      .mockResolvedValueOnce(expiredReady)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { storageKey: 'invoices/preprod/2026/08/stmt-2/v1.pdf' },
      ]);

    const execSummary = await runInvoiceRetentionPurge(prisma, storage, {
      dryRun: false,
      environment: 'preprod',
      referenceDate: new Date('2026-12-22T06:00:00.000Z'),
    });

    expect(execSummary.eligibleCount).toBe(1);
    expect(execSummary.purgedCount).toBe(1);
    expect(execSummary.failedCount).toBe(0);
    expect(deletedKeys).toEqual(['invoices/preprod/2026/08/stmt-1/v1.pdf']);
    expect(updatedVersions).toEqual(['ver-eligible-old']);
    expect(clearedLatestStatements).toEqual(['stmt-1']);
  });

  it('marks superseded legacy-key versions PURGED and deletes obsolete physical S3 object only after HeadObject upload verification', async () => {
    vi.stubEnv(
      'BSF_DATABASE_URL',
      'postgresql://bsf:test@127.0.0.1:5432/bsf_test_db',
    );
    const tmpPdf = join(tmpdir(), `bsf-phase-e-prune-${String(Date.now())}.pdf`);
    const bytes = Buffer.from('%PDF-1.4\n%NewVersion\n%%EOF\n');
    const sha = createHash('sha256').update(bytes).digest('hex');
    await writeFile(tmpPdf, bytes);

    const markedPurgedIds: string[] = [];
    const deletedKeys: string[] = [];

    const period = resolveStatementPeriod({
      preset: 'previous_month',
      admissionDate: new Date('2026-11-01T00:00:00.000Z'),
      referenceDate: new Date('2026-12-01T02:30:00.000Z'),
    });
    const validSnapshotJson = serializeStatementSnapshotJson(
      calculatePatientStatementSnapshot({
        statementNumber: 'BSF-STMT-202611-0001',
        versionNumber: 2,
        generatedAt: new Date('2026-12-01T03:00:00.000Z'),
        isFinalSettlement: false,
        patient: {
          patientId: 'BSF-PAT-2026-0001',
          patientName: 'Rohan Sen',
          admissionDate: new Date('2026-11-01T00:00:00.000Z'),
          admissionStatus: 'Admitted',
          assignedRoomBedNo: null,
          dischargeDate: null,
        },
        period,
        transactions: [],
      }),
    );

    const prisma = {
      patientStatementVersion: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'ver-new-2',
          statementId: 'stmt-monthly',
          versionNumber: 2,
          artifactStatus: StatementArtifactStatus.PENDING,
          storageBucket: null,
          storageKey: null,
          originalFilename: null,
          sha256Checksum: null,
          fileSizeBytes: null,
          snapshotPayloadJson: validSnapshotJson,
          statement: {
            statementNumber: 'BSF-STMT-202611-0001',
            billingYearMonth: '2026-11',
            periodEnd: new Date('2026-11-30T18:29:59.999Z'),
            isFinalSettlement: false,
            patient: {
              patientName: 'Rohan Sen',
              patientId: 'BSF-PAT-2026-0001',
              patientPhotoKey: null,
              patientPhotoUrl: null,
            },
          },
        }),
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ver-old-legacy',
            statementId: 'stmt-monthly',
            storageBucket: 'bsf-preprod-invoices',
            storageKey: 'invoices/preprod/2026/11/stmt-monthly/v1.pdf',
          },
          {
            id: 'ver-same-key',
            statementId: 'stmt-monthly',
            storageBucket: 'bsf-preprod-invoices',
            storageKey:
              'invoices/preprod/2026/11/Rohan_Sen_BSF-PAT-2026-0001/monthly-statement.pdf',
          },
        ]),
        updateMany: vi.fn(
          async ({
            where,
          }: {
            where: { id: { in: string[] } };
          }) => {
            markedPurgedIds.push(...where.id.in);
            return { count: where.id.in.length };
          },
        ),
      },
      patientStatement: {
        update: vi.fn().mockResolvedValue({}),
      },
      invoiceJob: {
        update: vi.fn().mockResolvedValue({}),
      },
      emailDeliveryJob: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      websiteSetting: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      $transaction: vi.fn(async (arg: unknown) => {
        if (typeof arg === 'function') {
          return (arg as (tx: unknown) => Promise<unknown>)(prisma);
        }
        return Promise.all(arg as Promise<unknown>[]);
      }),
    } as unknown as WorkerPrismaService;

    const renderer = {
      renderStatementPdfToTempFile: vi.fn().mockResolvedValue({
        pdfPath: tmpPdf,
        sha256Checksum: sha,
        fileSizeBytes: bytes.length,
        cleanup: async () => undefined,
      }),
    } as unknown as PlaywrightPdfRendererService;

    const storage: StatementArtifactStorage = {
      defaultInvoiceBucket: 'bsf-preprod-invoices',
      buildStatementObjectKey: () =>
        'invoices/preprod/2026/11/Rohan_Sen_BSF-PAT-2026-0001/monthly-statement.pdf',
      headStatementObject: vi.fn().mockResolvedValue({ exists: true }),
      uploadStatementPdfFile: vi.fn().mockResolvedValue(undefined),
      deleteStatementObject: vi.fn(async (_bucket, key) => {
        deletedKeys.push(key);
      }),
    };

    const processor = new StatementJobProcessor(
      prisma,
      renderer,
      {
        recoverExpiredLocks: vi.fn(),
        reconcileInvoiceBatch: vi.fn(),
      } as unknown as ReconciliationProcessor,
      storage,
    );

    const outcome = await processor.processClaimedJob({
      id: 'job-2',
      jobType: 'STATEMENT_PDF',
      batchId: 'batch-1',
      statementId: 'stmt-monthly',
      statementVersionId: 'ver-new-2',
      attemptCount: 1,
      maxAttempts: 3,
    });

    expect(outcome.status).toBe('COMPLETED');
    expect(markedPurgedIds).toEqual(['ver-old-legacy', 'ver-same-key']);
    // Only the legacy key was physically deleted; same-key overwrite preserves the newly uploaded file!
    expect(deletedKeys).toEqual([
      'invoices/preprod/2026/11/stmt-monthly/v1.pdf',
    ]);
    expect(JobQueueStatus.COMPLETED).toBe('COMPLETED');
    expect(StatementArtifactStatus.PURGED).toBe('PURGED');
  });

  it('prunes _v1.pdf after _v2.pdf becomes READY (max 1 READY invoice/month), unless an active email job still holds v1 (HIGH-F1)', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://bsf:test@127.0.0.1:5432/bsf_test');
    const tmpPdf = join(tmpdir(), `bsf-v2-prune-${String(Date.now())}.pdf`);
    const bytes = Buffer.from('%PDF-1.4\n%V2\n%%EOF\n');
    const sha = createHash('sha256').update(bytes).digest('hex');
    await writeFile(tmpPdf, bytes);
    const period = resolveStatementPeriod({
      preset: 'previous_month',
      admissionDate: new Date('2026-11-01T00:00:00.000Z'),
      referenceDate: new Date('2026-12-01T02:30:00.000Z'),
    });
    const validSnapshotJson = serializeStatementSnapshotJson(
      calculatePatientStatementSnapshot({
        statementNumber: 'BSF-STMT-202611-002',
        versionNumber: 2,
        generatedAt: new Date('2026-12-01T03:00:00.000Z'),
        isFinalSettlement: false,
        patient: {
          patientId: 'BSF-PAT-2026-0001',
          patientName: 'Rohan Sen',
          admissionDate: new Date('2026-11-01T00:00:00.000Z'),
          admissionStatus: 'Admitted',
          assignedRoomBedNo: null,
          dischargeDate: null,
        },
        period,
        transactions: [],
      }),
    );

    try {
      const runCase = async (activeEmailVersionIds: string[]) => {
        const markedPurgedIds: string[] = [];
        const deletedKeys: string[] = [];
        const prisma = {
          patientStatementVersion: {
            findUniqueOrThrow: vi.fn().mockResolvedValue({
              id: 'ver-2',
              statementId: 'stmt-m',
              versionNumber: 2,
              artifactStatus: StatementArtifactStatus.PENDING,
              storageBucket: null,
              storageKey: null,
              sha256Checksum: null,
              fileSizeBytes: null,
              originalFilename: null,
              snapshotPayloadJson: validSnapshotJson,
              statement: {
                statementNumber: 'BSF-STMT-202611-002',
                billingYearMonth: '2026-11',
                periodStart: new Date('2026-11-01T00:00:00Z'),
                periodEnd: new Date('2026-11-30T23:59:59Z'),
                periodType: 'MONTHLY',
                isFinalSettlement: false,
                episodeId: 'ep-1',
                episode: { id: 'ep-1', episodeSequence: 1 },
                patient: {
                  patientName: 'Rohan Sen',
                  patientId: 'BSF-PAT-2026-0001',
                  patientPhotoKey: null,
                  patientPhotoUrl: null,
                },
              },
            }),
            update: vi.fn().mockResolvedValue({}),
            findMany: vi.fn().mockResolvedValue([
              {
                id: 'ver-1',
                statementId: 'stmt-m',
                storageBucket: 'bsf-preprod-invoices',
                storageKey:
                  'invoices/preprod/2026/11/Rohan_Sen_BSF-PAT-2026-0001/ep1/monthly-statement_v1.pdf',
              },
            ]),
            updateMany: vi.fn(
              async ({ where }: { where: { id: { in: string[] } } }) => {
                markedPurgedIds.push(...where.id.in);
                return { count: where.id.in.length };
              },
            ),
          },
          patientStatement: { update: vi.fn().mockResolvedValue({}) },
          invoiceJob: { update: vi.fn().mockResolvedValue({}) },
          emailDeliveryJob: {
            findMany: vi.fn().mockResolvedValue(
              activeEmailVersionIds.map((statementVersionId) => ({
                statementVersionId,
              })),
            ),
          },
          websiteSetting: { findMany: vi.fn().mockResolvedValue([]) },
          $transaction: vi.fn(async (arg: unknown) => {
            if (typeof arg === 'function') {
              return (arg as (tx: unknown) => Promise<unknown>)(prisma);
            }
            return Promise.all(arg as Promise<unknown>[]);
          }),
        } as unknown as WorkerPrismaService;

        const renderer = {
          renderStatementPdfToTempFile: vi.fn().mockResolvedValue({
            pdfPath: tmpPdf,
            sha256Checksum: sha,
            fileSizeBytes: bytes.length,
            cleanup: async () => undefined,
          }),
        } as unknown as PlaywrightPdfRendererService;

        const storage: StatementArtifactStorage = {
          defaultInvoiceBucket: 'bsf-preprod-invoices',
          buildStatementObjectKey: () =>
            'invoices/preprod/2026/11/Rohan_Sen_BSF-PAT-2026-0001/ep1/monthly-statement_v2.pdf',
          headStatementObject: vi.fn().mockResolvedValue({ exists: true }),
          uploadStatementPdfFile: vi.fn().mockResolvedValue(undefined),
          deleteAndVerifyStatementObject: vi.fn(async (_bucket, key) => {
            deletedKeys.push(key);
          }),
        };

        const processor = new StatementJobProcessor(
          prisma,
          renderer,
          {
            recoverExpiredLocks: vi.fn(),
            reconcileInvoiceBatch: vi.fn(),
          } as unknown as ReconciliationProcessor,
          storage,
        );

        await processor.processClaimedJob({
          id: 'job-v2',
          jobType: 'STATEMENT_PDF',
          batchId: 'batch-1',
          statementId: 'stmt-m',
          statementVersionId: 'ver-2',
          attemptCount: 1,
          maxAttempts: 3,
        });

        return { markedPurgedIds, deletedKeys };
      };

      const idle = await runCase([]);
      expect(idle.markedPurgedIds).toEqual(['ver-1']);
      expect(idle.deletedKeys).toEqual([
        'invoices/preprod/2026/11/Rohan_Sen_BSF-PAT-2026-0001/ep1/monthly-statement_v1.pdf',
      ]);

      const busy = await runCase(['ver-1']);
      expect(busy.markedPurgedIds).toEqual([]);
      expect(busy.deletedKeys).toEqual([]);
    } finally {
      await rm(tmpPdf, { force: true });
    }
  });
});
