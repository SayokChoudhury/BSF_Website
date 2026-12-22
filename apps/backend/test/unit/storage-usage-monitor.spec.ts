import { describe, expect, it, vi } from 'vitest';
import {
  categorizeStorageObjects,
  classifyDatabaseSeverity,
  classifyObjectStorageSeverity,
  runStorageUsageMonitor,
} from '../../src/workers/storage-usage-monitor.util.js';
import type { WorkerPrismaService } from '../../src/workers/worker-prisma.service.js';

describe('Phase F — Daily Supabase Database & Storage Quota Monitor', () => {
  it('classifies DB (70/80/90%) and Object Storage (60/70/80%) thresholds accurately', () => {
    expect(classifyDatabaseSeverity(69.9)).toBe('OK');
    expect(classifyDatabaseSeverity(70)).toBe('WARNING');
    expect(classifyDatabaseSeverity(80)).toBe('HIGH');
    expect(classifyDatabaseSeverity(90)).toBe('CRITICAL');

    expect(classifyObjectStorageSeverity(59.9)).toBe('OK');
    expect(classifyObjectStorageSeverity(60)).toBe('WARNING');
    expect(classifyObjectStorageSeverity(70)).toBe('HIGH');
    expect(classifyObjectStorageSeverity(80)).toBe('CRITICAL');
  });

  it('categorizes and deduplicates bucket objects cleanly across Public Media, Patient Photos, Invoices & Other', () => {
    const breakdown = categorizeStorageObjects(
      [
        { bucket: 'bsf-preprod-media', key: 'media/gallery/a.webp', sizeBytes: 1000 },
        // Duplicate object key in same bucket must not double-count
        { bucket: 'bsf-preprod-media', key: '/media/gallery/a.webp', sizeBytes: 1000 },
        { bucket: 'bsf-preprod-media', key: 'admissions/patients/2026/legacy.webp', sizeBytes: 500 },
        { bucket: 'bsf-preprod-invoices', key: 'patient-photos/2026/p1.webp', sizeBytes: 700 },
        { bucket: 'bsf-preprod-invoices', key: 'invoices/preprod/2026/12/P_1/monthly-statement.pdf', sizeBytes: 2500 },
        { bucket: 'bsf-preprod-invoices', key: 'misc/readme.txt', sizeBytes: 300 },
      ],
      'bsf-preprod-media',
      'bsf-preprod-invoices',
    );

    expect(breakdown.publicMediaBytes).toBe(1000);
    expect(breakdown.patientPhotosBytes).toBe(1200);
    expect(breakdown.invoicesBytes).toBe(2500);
    expect(breakdown.otherBytes).toBe(300);
    expect(breakdown.totalBytes).toBe(5000);
  });

  it('respects 24h alert cooldown, escalates immediately on worsening severity, and sends recovery email when returning to OK', async () => {
    const sendEmail = vi.fn().mockResolvedValue(undefined);
    const upsertedStates: Array<{ lastSeverity: string }> = [];

    const prisma = {
      $queryRaw: vi
        .fn()
        // Run 1: DB 75% (WARNING), Storage 20% (OK)
        .mockResolvedValueOnce([{ size_bytes: BigInt(375 * 1024 * 1024) }])
        // Run 2 (2h later): DB still 76% (WARNING) -> skipped by 24h cooldown
        .mockResolvedValueOnce([{ size_bytes: BigInt(380 * 1024 * 1024) }])
        // Run 3: DB 85% (HIGH) -> escalated immediately!
        .mockResolvedValueOnce([{ size_bytes: BigInt(425 * 1024 * 1024) }])
        // Run 4: DB dropped to 40% (OK) -> recovery notification!
        .mockResolvedValueOnce([{ size_bytes: BigInt(200 * 1024 * 1024) }]),
      systemStorageAlertState: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            environment: 'preprod',
            lastSeverity: 'WARNING',
            lastAlertSentAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
          })
          .mockResolvedValueOnce({
            environment: 'preprod',
            lastSeverity: 'WARNING',
            lastAlertSentAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
          })
          .mockResolvedValueOnce({
            environment: 'preprod',
            lastSeverity: 'HIGH',
            lastAlertSentAt: new Date(Date.now() - 4 * 60 * 60 * 1000),
          }),
        upsert: vi.fn(
          async ({ create }: { create: { lastSeverity: string } }) => {
            upsertedStates.push({ lastSeverity: create.lastSeverity });
            return {};
          },
        ),
      },
      adminUser: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ email: 'superadmin@bsf.local' }]),
      },
    } as unknown as WorkerPrismaService;

    const listBucketObjects = vi.fn().mockResolvedValue([
      {
        bucket: 'bsf-preprod-invoices',
        key: 'invoices/preprod/2026/12/P_1/monthly-statement.pdf',
        sizeBytes: 200 * 1024 * 1024,
      },
    ]);

    const commonConfig = {
      environment: 'preprod',
      databaseLimitMb: 500,
      objectStorageLimitMb: 1000,
      cooldownHours: 24,
    };

    const run1 = await runStorageUsageMonitor(
      prisma,
      { mediaBucket: 'bsf-preprod-media', invoiceBucket: 'bsf-preprod-invoices' },
      commonConfig,
      { listBucketObjects, sendEmail },
    );
    expect(run1.overallSeverity).toBe('WARNING');
    expect(run1.notificationAction).toBe('ALERT_SENT');

    const run2 = await runStorageUsageMonitor(
      prisma,
      { mediaBucket: 'bsf-preprod-media', invoiceBucket: 'bsf-preprod-invoices' },
      commonConfig,
      { listBucketObjects, sendEmail },
    );
    expect(run2.overallSeverity).toBe('WARNING');
    expect(run2.notificationAction).toBe('COOLDOWN_SKIPPED');

    const run3 = await runStorageUsageMonitor(
      prisma,
      { mediaBucket: 'bsf-preprod-media', invoiceBucket: 'bsf-preprod-invoices' },
      commonConfig,
      { listBucketObjects, sendEmail },
    );
    expect(run3.overallSeverity).toBe('HIGH');
    expect(run3.notificationAction).toBe('ALERT_SENT');

    const run4 = await runStorageUsageMonitor(
      prisma,
      { mediaBucket: 'bsf-preprod-media', invoiceBucket: 'bsf-preprod-invoices' },
      commonConfig,
      { listBucketObjects, sendEmail },
    );
    expect(run4.overallSeverity).toBe('OK');
    expect(run4.notificationAction).toBe('RECOVERY_SENT');
    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(sendEmail.mock.calls[2]?.[0].subject).toContain('RESOLVED');
    expect(upsertedStates.map((s) => s.lastSeverity)).toEqual([
      'WARNING',
      'WARNING',
      'HIGH',
      'OK',
    ]);
  });

  it('throws cleanly on S3 bucket listing outage rather than emitting a false OK status', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ size_bytes: BigInt(1000) }]),
    } as unknown as WorkerPrismaService;

    await expect(
      runStorageUsageMonitor(
        prisma,
        { mediaBucket: 'bsf-preprod-media', invoiceBucket: 'bsf-preprod-invoices' },
        {
          environment: 'preprod',
          databaseLimitMb: 500,
          objectStorageLimitMb: 1000,
          cooldownHours: 24,
        },
        {
          listBucketObjects: vi
            .fn()
            .mockRejectedValue(new Error('Supabase S3 503 Unavailable')),
          sendEmail: vi.fn(),
        },
      ),
    ).rejects.toThrow(/Supabase S3 503 Unavailable/);
  });
});
