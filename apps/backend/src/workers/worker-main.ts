import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { NestFactory } from '@nestjs/core';
import nodemailer from 'nodemailer';
import {
  parseAdmissionArchiveEncryptionKey,
  parseAdmissionArchiveKeyring,
} from '../infrastructure/backup/admission-archive-crypto.util.js';
import {
  AdmissionArchiveStorageService,
  assertAdmissionArchiveObjectSize,
  assertPrivateArchiveBucket,
  getMaxFinanceArchiveObjectBytes,
  hasProductionBucketToken,
  verifyUploadedS3ObjectIntegrity,
} from '../infrastructure/backup/admission-archive-storage.service.js';
import type { PrismaService } from '../infrastructure/prisma/prisma.service.js';
import { AdmissionArchiveLockService } from '../modules/admissions/admission-archive-lock.service.js';
import { AdmissionArchiveService } from '../modules/admissions/admission-archive.service.js';
import type { AuditLogsService } from '../modules/audit-logs/audit-logs.service.js';
import {
  isS3NotFoundError,
  listPrivateObjects,
  readS3StreamToBuffer,
} from '../infrastructure/storage/invoice-s3.util.js';

import { EmailCampaignProcessor } from './email-campaign.processor.js';
import {
  EmailDeliveryProcessor,
  runEmailWorkerStep,
} from './email-delivery.processor.js';
import {
  purgeExpiredFinanceB2Archives,
  resolveFinanceB2ArchiveRetentionMonths,
  runFinanceRetentionCleanup,
} from './finance-retention-cleanup.util.js';
import { InvoiceBatchProcessor } from './invoice-batch.processor.js';
import { runInvoiceRetentionPurge } from './invoice-retention-purge.util.js';
import { sanitizeWorkerError } from './queue-backoff.util.js';
import { ReconciliationProcessor } from './reconciliation.processor.js';
import { STATEMENT_ARTIFACT_STORAGE } from './statement-artifact-storage.interface.js';
import { StatementJobProcessor } from './statement-job.processor.js';
import {
  runStorageUsageMonitor,
  sendAlertViaResend,
} from './storage-usage-monitor.util.js';
import { loadWorkerEnv } from './worker-env.js';
import { WorkerPrismaService } from './worker-prisma.service.js';
import { WorkerModule } from './worker.module.js';

type WorkerCommand =
  | 'monthly-reconcile'
  | 'statement-worker'
  | 'email-reconcile'
  | 'email-worker'
  | 'reconcile'
  | 'invoice-retention-purge'
  | 'storage-usage-monitor'
  | 'admission-archive-reconcile'
  | 'finance-retention-cleanup';

const WORKER_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ParsedWorkerArgs {
  command: WorkerCommand;
  processAfterEnsure: boolean;
  reissueExisting: boolean;
  skipCampaignEnsure: boolean;
  dryRun: boolean;
  confirmEnv?: 'preprod' | 'production';
  workerId: string;
  maxJobs?: number;
  billingYearMonth?: string;
  campaignId?: string;
  deliveryJobId?: string;
}

function parseWorkerArgs(argv: string[]): ParsedWorkerArgs {
  const rawCmd = argv[2];
  if (
    rawCmd !== 'monthly-reconcile' &&
    rawCmd !== 'statement-worker' &&
    rawCmd !== 'email-reconcile' &&
    rawCmd !== 'email-worker' &&
    rawCmd !== 'reconcile' &&
    rawCmd !== 'invoice-retention-purge' &&
    rawCmd !== 'storage-usage-monitor' &&
    rawCmd !== 'admission-archive-reconcile' &&
    rawCmd !== 'finance-retention-cleanup'
  ) {
    throw new Error(
      'Usage: worker-main.ts <monthly-reconcile|statement-worker|email-reconcile|email-worker|reconcile|invoice-retention-purge|storage-usage-monitor|admission-archive-reconcile|finance-retention-cleanup> [--process] [--reissue-existing] [--skip-campaign-ensure] [--dry-run|--execute] [--confirm-env=preprod|production] [--worker-id=<id>] [--max-jobs=<n>] [--billing-month=YYYY-MM] [--campaign-id=<uuid>] [--delivery-job-id=<uuid>]',
    );
  }

  let processAfterEnsure = false;
  let reissueExisting = false;
  let skipCampaignEnsure = false;
  let dryRun = (process.env.DRY_RUN ?? 'true').toLowerCase() !== 'false';
  let confirmEnv: 'preprod' | 'production' | undefined;
  let workerId = `gha-${process.env.GITHUB_RUN_ID ?? 'local'}-${randomUUID().slice(0, 8)}`;
  let maxJobs: number | undefined;
  let billingYearMonth: string | undefined;
  let campaignId: string | undefined;
  let deliveryJobId: string | undefined;

  for (const arg of argv.slice(3)) {
    if (arg === '--process') {
      processAfterEnsure = true;
    } else if (arg === '--reissue-existing') {
      reissueExisting = true;
    } else if (arg === '--skip-campaign-ensure') {
      skipCampaignEnsure = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--execute') {
      dryRun = false;
    } else if (arg.startsWith('--confirm-env=')) {
      const val = arg.slice('--confirm-env='.length).trim();
      if (val === 'preprod' || val === 'production') {
        confirmEnv = val;
      } else {
        throw new Error(`Invalid --confirm-env value "${val}".`);
      }
    } else if (arg.startsWith('--worker-id=')) {
      const value = arg.slice('--worker-id='.length).trim();
      if (value.length > 0) {
        workerId = value.slice(0, 120);
      }
    } else if (arg.startsWith('--max-jobs=')) {
      const parsed = Number.parseInt(arg.slice('--max-jobs='.length), 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 2000) {
        maxJobs = parsed;
      }
    } else if (arg.startsWith('--billing-month=')) {
      const value = arg.slice('--billing-month='.length).trim();
      if (value.length > 0) {
        billingYearMonth = value;
      }
    } else if (arg.startsWith('--campaign-id=')) {
      const value = arg.slice('--campaign-id='.length).trim();
      if (value.length > 0) {
        if (!WORKER_UUID_REGEX.test(value)) {
          throw new Error(`Invalid --campaign-id UUID "${value}".`);
        }
        campaignId = value;
      }
    } else if (arg.startsWith('--delivery-job-id=')) {
      const value = arg.slice('--delivery-job-id='.length).trim();
      if (value.length > 0) {
        if (!WORKER_UUID_REGEX.test(value)) {
          throw new Error(`Invalid --delivery-job-id UUID "${value}".`);
        }
        deliveryJobId = value;
      }
    }
  }

  return {
    command: rawCmd,
    processAfterEnsure,
    reissueExisting,
    skipCampaignEnsure,
    dryRun,
    confirmEnv,
    workerId,
    maxJobs,
    billingYearMonth,
    campaignId,
    deliveryJobId,
  };
}

async function main(): Promise<void> {
  const args = parseWorkerArgs(process.argv);
  const env = loadWorkerEnv();
  const maxJobs = args.maxJobs ?? env.maxJobsPerRun;

  // Boot an isolated NestJS DI context with zero HTTP listeners or Express/Fastify ports.
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: ['log', 'warn', 'error'],
  });

  // Graceful shutdown: abort claiming any new jobs on SIGINT/SIGTERM so the
  // currently running job finishes cleanly before `finally { await app.close(); }`.
  // Do NOT force-clear active locks that may have an in-flight provider API call.
  const shutdownController = new AbortController();
  let forceExitTimer: NodeJS.Timeout | null = null;
  const handleSignal = (signal: NodeJS.Signals) => {
    if (shutdownController.signal.aborted) return;
    console.warn(
      `[Worker Shutdown] Received ${signal}; stopping new job claims and draining active job.`,
    );
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    shutdownController.abort();
    forceExitTimer = setTimeout(() => {
      console.error(
        `[Worker Shutdown] Forced exit after graceful drain timeout (${signal}).`,
      );
      process.exit(process.exitCode ?? 1);
    }, 30_000);
    forceExitTimer.unref();
  };
  process.once('SIGINT', handleSignal);
  process.once('SIGTERM', handleSignal);

  try {
    const batchProcessor = app.get(InvoiceBatchProcessor);
    const campaignProcessor = app.get(EmailCampaignProcessor);
    const emailProcessor = app.get(EmailDeliveryProcessor);
    const reconciliation = app.get(ReconciliationProcessor);
    const statementProcessor = app.get(StatementJobProcessor);
    const prisma = app.get(WorkerPrismaService);

    if (args.command === 'monthly-reconcile') {
      const locks = await reconciliation.recoverExpiredLocks();
      const batch = await batchProcessor.ensureMonthlyBatchForPreviousMonth({
        billingYearMonth: args.billingYearMonth,
        reissueExisting: args.reissueExisting,
      });
      const worker = args.processAfterEnsure
        ? await statementProcessor.runBatchLoop({
            workerId: args.workerId,
            maxJobs,
            lockTtlMinutes: env.lockTtlMinutes,
            abortSignal: shutdownController.signal,
          })
        : null;
      const reconciled = await reconciliation.reconcileAllActiveBatches();
      const pendingInvoiceJobs = await prisma.invoiceJob.count({
        where: {
          status: { in: ['PENDING', 'RETRY'] },
          nextRunAt: { lte: new Date() },
        },
      });

      // Strict Zero-PII output: log only opaque IDs, billing month, and counts.
      console.log(
        JSON.stringify({
          command: args.command,
          locks,
          batch,
          worker,
          reconciled,
          pendingInvoiceJobs,
        }),
      );
      return;
    }

    if (args.command === 'statement-worker') {
      const locks = await reconciliation.recoverExpiredLocks();
      const worker = await statementProcessor.runBatchLoop({
        workerId: args.workerId,
        maxJobs,
        lockTtlMinutes: env.lockTtlMinutes,
        abortSignal: shutdownController.signal,
      });
      const reconciled = await reconciliation.reconcileAllActiveBatches();

      console.log(
        JSON.stringify({
          command: args.command,
          locks,
          worker,
          reconciled,
        }),
      );
      return;
    }

    if (args.command === 'email-reconcile') {
      const locks = await reconciliation.recoverExpiredLocks();
      const ensuredCampaigns = args.skipCampaignEnsure
        ? []
        : await campaignProcessor.ensureCampaignsForReadyMonthlyBatches({
            billingYearMonth: args.billingYearMonth,
          });
      const reconciled = await reconciliation.reconcileAllActiveBatches();
      const pendingDueEmailJobs = await prisma.emailDeliveryJob.count({
        where: {
          queueStatus: { in: ['PENDING', 'RETRY'] },
          deliveryStatus: 'PENDING',
          nextRunAt: { lte: new Date() },
        },
      });

      console.log(
        JSON.stringify({
          command: args.command,
          locks,
          ensuredCampaigns,
          reconciled,
          pendingDueEmailJobs,
        }),
      );
      return;
    }

    if (args.command === 'email-worker') {
      const result = await runEmailWorkerStep({
        reconciliation,
        campaignProcessor,
        emailProcessor,
        skipCampaignEnsure: args.skipCampaignEnsure,
        billingYearMonth: args.billingYearMonth,
        campaignId: args.campaignId,
        deliveryJobId: args.deliveryJobId,
        workerId: args.workerId,
        maxJobs,
        lockTtlMinutes: env.lockTtlMinutes,
        abortSignal: shutdownController.signal,
      });

      console.log(
        JSON.stringify({
          command: args.command,
          ...result,
        }),
      );
      return;
    }

    if (args.command === 'invoice-retention-purge') {
      const storage = app.get(STATEMENT_ARTIFACT_STORAGE);
      const bucket = storage.defaultInvoiceBucket;
      const runtimeEnv: 'preprod' | 'production' =
        args.confirmEnv ??
        (bucket.includes('-prod-') ? 'production' : 'preprod');

      if (
        args.confirmEnv === 'production' &&
        bucket.includes('preprod')
      ) {
        throw new Error(
          `[Environment Guard Abort] confirmEnv=production cannot target bucket="${bucket}".`,
        );
      }
      if (
        args.confirmEnv === 'preprod' &&
        bucket.includes('prod') &&
        !bucket.includes('preprod')
      ) {
        throw new Error(
          `[Environment Guard Abort] confirmEnv=preprod cannot target bucket="${bucket}".`,
        );
      }

      const invoicePurgeLock = new AdmissionArchiveLockService();
      const purgeSummary = await runInvoiceRetentionPurge(prisma, storage, {
        dryRun: args.dryRun,
        environment: runtimeEnv,
        withArchiveLock: (fn) =>
          invoicePurgeLock.withLockOrThrow('FINANCE_PURGE', () => fn(), 'CLEANUP'),
      });

      console.log(
        JSON.stringify({
          command: args.command,
          summary: {
            dryRun: purgeSummary.dryRun,
            environment: purgeSummary.environment,
            cutoffIso: purgeSummary.cutoffIso,
            scannedExpiredCount: purgeSummary.scannedExpiredCount,
            eligibleCount: purgeSummary.eligibleCount,
            purgedCount: purgeSummary.purgedCount,
            skippedActiveDependenciesCount:
              purgeSummary.skippedActiveDependenciesCount,
            dbOnlySupersededKeysCount: purgeSummary.dbOnlySupersededKeysCount,
            orphansRequiringReviewCount:
              purgeSummary.orphansRequiringReviewCount,
            failedCount: purgeSummary.failedCount,
          },
        }),
      );
      if (purgeSummary.failedCount > 0) {
        process.exitCode = 1;
      }
      return;
    }

    if (args.command === 'storage-usage-monitor') {
      if (
        !env.s3Endpoint ||
        !env.s3Region ||
        !env.s3AccessKeyId ||
        !env.s3SecretAccessKey
      ) {
        throw new Error(
          '[Storage Monitor Blocked] Missing S3 credentials (BSF_SUPABASE_S3_* / STORAGE_*).',
        );
      }

      const runtimeEnv: 'preprod' | 'production' =
        args.confirmEnv ??
        (env.invoiceBucket?.includes('-prod-') ||
        env.mediaBucket?.includes('-prod-')
          ? 'production'
          : 'preprod');

      if (
        args.confirmEnv === 'production' &&
        (env.invoiceBucket?.includes('preprod') ||
          env.mediaBucket?.includes('preprod'))
      ) {
        throw new Error(
          '[Environment Guard Abort] confirmEnv=production cannot target preprod buckets.',
        );
      }

      const s3 = new S3Client({
        region: env.s3Region,
        endpoint: env.s3Endpoint,
        forcePathStyle: true,
        credentials: {
          accessKeyId: env.s3AccessKeyId,
          secretAccessKey: env.s3SecretAccessKey,
        },
      });

      const databaseLimitMb =
        Number.parseInt(process.env.DATABASE_STORAGE_LIMIT_MB ?? '500', 10) ||
        500;
      const objectStorageLimitMb =
        Number.parseInt(process.env.OBJECT_STORAGE_LIMIT_MB ?? '1000', 10) ||
        1000;
      const cooldownHours =
        Number.parseInt(
          process.env.STORAGE_MONITOR_COOLDOWN_HOURS ?? '24',
          10,
        ) || 24;
      const fromAddress =
        env.mailFrom ?? 'Bolpur Shanti Foundation <onboarding@resend.dev>';

      const monitorResult = await runStorageUsageMonitor(
        prisma,
        {
          mediaBucket: env.mediaBucket,
          invoiceBucket: env.invoiceBucket,
        },
        {
          environment: runtimeEnv,
          databaseLimitMb,
          objectStorageLimitMb,
          cooldownHours,
          mailFrom: fromAddress,
          resendApiKey: env.resendApiKey,
        },
        {
          listBucketObjects: async (bucket) => {
            const items = await listPrivateObjects(s3, bucket, '');
            return items.map((item) => ({
              bucket,
              key: item.key,
              sizeBytes: item.sizeBytes ?? 0,
            }));
          },
          sendEmail: async ({ to, subject, text, html }) => {
            if (env.resendApiKey && env.mailProvider !== 'smtp') {
              await sendAlertViaResend({
                apiKey: env.resendApiKey,
                from: fromAddress,
                to,
                subject,
                text,
                html,
              });
              return;
            }
            if (env.smtpHost) {
              const transport = nodemailer.createTransport({
                host: env.smtpHost,
                port: env.smtpPort ?? 1025,
                secure: (env.smtpPort ?? 1025) === 465,
                ...(env.smtpUser && env.smtpPass
                  ? { auth: { user: env.smtpUser, pass: env.smtpPass } }
                  : {}),
              });
              for (const email of to) {
                await transport.sendMail({
                  from: fromAddress,
                  to: email,
                  subject,
                  text,
                  html,
                });
              }
              return;
            }
            throw new Error(
              'No alert email transport configured (set BSF_RESEND_API_KEY or SMTP_HOST).',
            );
          },
        },
      );

      console.log(
        JSON.stringify({
          command: args.command,
          monitorResult,
        }),
      );
      return;
    }

    if (args.command === 'admission-archive-reconcile') {
      const workerAuditRecorder = {
        record: async (entry: {
          actorId?: string | null;
          actorEmail?: string | null;
          action: string;
          resourceType: string;
          resourceId?: string | null;
          metadata?: Record<string, unknown>;
          ipAddress?: string | null;
          userAgent?: string | null;
        }) => {
          await prisma.auditLog
            .create({
              data: {
                actorId: entry.actorId ?? null,
                actorEmail: entry.actorEmail ?? 'system-archive-retry@bsf.local',
                action: entry.action,
                resourceType: entry.resourceType,
                resourceId: entry.resourceId ?? null,
                metadataJson: (entry.metadata ?? {}) as Record<string, never>,
                ipAddress: entry.ipAddress ?? null,
                userAgent: entry.userAgent ?? 'worker:admission-archive-reconcile',
              },
            })
            .catch(() => undefined);
        },
      } as unknown as AuditLogsService;

      const archiveService = new AdmissionArchiveService(
        prisma as unknown as PrismaService,
        new AdmissionArchiveStorageService(),
        workerAuditRecorder,
        new AdmissionArchiveLockService(),
      );
      const summary = await archiveService.reconcilePendingArchives({
        dryRun: args.dryRun,
        ignoreCooldown: true,
      });

      console.log(
        JSON.stringify({
          command: args.command,
          environment: args.confirmEnv ?? env.nodeEnv,
          ...summary,
          // Keep legacy summary field names for existing monitoring queries
          staleArchivingFound: summary.staleArchivingFound,
          resetToFailedCount:
            summary.resetArchivingToFailedCount + summary.failedRestoreCount,
        }),
      );
      return;
    }

    if (args.command === 'finance-retention-cleanup') {
      const runtimeEnv: 'preprod' | 'production' =
        args.confirmEnv ??
        (process.env.BSF_ACTIVE_TARGET_ENVIRONMENT === 'production' ||
        hasProductionBucketToken(process.env.ADMISSION_ARCHIVE_S3_BUCKET ?? '')
          ? 'production'
          : 'preprod');

      const rawBucket = (
        process.env.ADMISSION_ARCHIVE_S3_BUCKET ||
        (runtimeEnv === 'production'
          ? ''
          : 'bsf-patient-admission-archive-preprod')
      ).trim();
      if (runtimeEnv === 'production' && !rawBucket) {
        throw new Error(
          '[Finance Retention Cleanup Blocked] Production requires dedicated ADMISSION_ARCHIVE_S3_BUCKET (no default/fallback allowed).',
        );
      }
      const bucket = assertPrivateArchiveBucket(
        rawBucket,
        env.mediaBucket,
        env.invoiceBucket,
        process.env.BACKUP_S3_BUCKET,
        runtimeEnv,
      );

      // Production finance retention MUST use dedicated ADMISSION_ARCHIVE_* credentials
      // — never silently fall back to BACKUP_* or media/invoice storage credentials.
      const b2Endpoint = (
        runtimeEnv === 'production'
          ? process.env.ADMISSION_ARCHIVE_S3_ENDPOINT || ''
          : process.env.ADMISSION_ARCHIVE_S3_ENDPOINT ||
            process.env.BACKUP_S3_ENDPOINT ||
            env.s3Endpoint ||
            ''
      ).trim();
      const b2Region = (
        runtimeEnv === 'production'
          ? process.env.ADMISSION_ARCHIVE_S3_REGION || ''
          : process.env.ADMISSION_ARCHIVE_S3_REGION ||
            process.env.BACKUP_S3_REGION ||
            env.s3Region ||
            'us-east-1'
      ).trim();
      const b2AccessKey = (
        runtimeEnv === 'production'
          ? process.env.ADMISSION_ARCHIVE_S3_ACCESS_KEY || ''
          : process.env.ADMISSION_ARCHIVE_S3_ACCESS_KEY ||
            process.env.BACKUP_S3_ACCESS_KEY ||
            env.s3AccessKeyId ||
            ''
      ).trim();
      const b2SecretKey = (
        runtimeEnv === 'production'
          ? process.env.ADMISSION_ARCHIVE_S3_SECRET_KEY || ''
          : process.env.ADMISSION_ARCHIVE_S3_SECRET_KEY ||
            process.env.BACKUP_S3_SECRET_KEY ||
            env.s3SecretAccessKey ||
            ''
      ).trim();
      const rawEncKey = (
        runtimeEnv === 'production'
          ? process.env.ADMISSION_ARCHIVE_ENCRYPTION_KEY || ''
          : process.env.ADMISSION_ARCHIVE_ENCRYPTION_KEY ||
            process.env.BACKUP_ENCRYPTION_KEY ||
            ''
      ).trim();

      if (!b2Endpoint || !b2Region || !b2AccessKey || !b2SecretKey || !rawEncKey) {
        throw new Error(
          runtimeEnv === 'production'
            ? '[Finance Retention Cleanup Blocked] Production requires dedicated ADMISSION_ARCHIVE_ENCRYPTION_KEY and ADMISSION_ARCHIVE_S3_* credentials (no fallback to BACKUP_* or STORAGE_*).'
            : '[Finance Retention Cleanup Blocked] Missing private B2 archive S3 credentials or ADMISSION_ARCHIVE_ENCRYPTION_KEY.',
        );
      }

      const b2Client = new S3Client({
        region: b2Region,
        endpoint: b2Endpoint,
        forcePathStyle: true,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        credentials: {
          accessKeyId: b2AccessKey,
          secretAccessKey: b2SecretKey,
        },
      });

      const archiveLock = new AdmissionArchiveLockService();
      const statementStorage = app.get(STATEMENT_ARTIFACT_STORAGE);
      const encryptionKeyring = parseAdmissionArchiveKeyring(
        rawEncKey,
        process.env.ADMISSION_ARCHIVE_PREVIOUS_ENCRYPTION_KEYS,
      );
      const cleanupSummary = await runFinanceRetentionCleanup(
        prisma,
        {
          bucket,
          encryptionKey: parseAdmissionArchiveEncryptionKey(rawEncKey),
          encryptionKeyring,
          defaultInvoiceBucket: statementStorage.defaultInvoiceBucket,
          deleteStatementObject:
            typeof statementStorage.deleteStatementObject === 'function'
              ? (pdfBucket, pdfKey) =>
                  statementStorage.deleteStatementObject!(pdfBucket, pdfKey)
              : undefined,
          headStatementObject:
            typeof statementStorage.headStatementObject === 'function'
              ? (pdfBucket, pdfKey) =>
                  statementStorage.headStatementObject(pdfBucket, pdfKey)
              : undefined,
          downloadExistingArchive: async (archiveBucket, archiveKey) => {
            const maxFinanceBytes = getMaxFinanceArchiveObjectBytes();
            try {
              const existing = await b2Client.send(
                new GetObjectCommand({
                  Bucket: archiveBucket,
                  Key: archiveKey,
                }),
              );
              if (typeof existing.ContentLength === 'number') {
                assertAdmissionArchiveObjectSize(
                  existing.ContentLength,
                  'Existing finance retention archive',
                  maxFinanceBytes,
                );
              }
              return await readS3StreamToBuffer(existing.Body, maxFinanceBytes);
            } catch (err) {
              if (isS3NotFoundError(err)) {
                return null;
              }
              throw err;
            }
          },
          uploadAndVerifyArchive: async (target) => {
            const maxFinanceBytes = getMaxFinanceArchiveObjectBytes();
            assertAdmissionArchiveObjectSize(
              target.encryptedBuffer.byteLength,
              'Encrypted finance retention archive',
              maxFinanceBytes,
            );
            await b2Client.send(
              new PutObjectCommand({
                Bucket: target.bucket,
                Key: target.key,
                Body: target.encryptedBuffer,
                ContentLength: target.encryptedBuffer.byteLength,
                ContentType: 'application/octet-stream',
                CacheControl: 'private, no-store',
                Metadata: { sha256: target.encryptedSha256 },
              }),
            );
            await verifyUploadedS3ObjectIntegrity(b2Client, {
              bucket: target.bucket,
              key: target.key,
              expectedSizeBytes: target.encryptedBuffer.byteLength,
              expectedSha256: target.encryptedSha256,
              maxBytes: maxFinanceBytes,
            });
          },
        },
        {
          dryRun: args.dryRun,
          environment: runtimeEnv,
          withArchiveLock: (fn) =>
            archiveLock.withLockOrThrow('FINANCE_PURGE', () => fn(), 'CLEANUP'),
        },
      );

      const retentionMonths = resolveFinanceB2ArchiveRetentionMonths(
        process.env.FINANCE_B2_ARCHIVE_RETENTION_MONTHS,
      );
      const archiveStorage = new AdmissionArchiveStorageService();
      const b2ArchiveCfg = {
        environment: runtimeEnv,
        bucket,
        endpoint: b2Endpoint,
        region: b2Region,
        accessKeyId: b2AccessKey,
        secretAccessKey: b2SecretKey,
        encryptionKey: parseAdmissionArchiveEncryptionKey(rawEncKey),
      };
      const b2ArchivePurge = await purgeExpiredFinanceB2Archives(
        prisma,
        {
          bucket,
          listArchiveKeys: async (prefix) => {
            const listed = await listPrivateObjects(b2Client, bucket, prefix);
            return listed.map((item) => item.key);
          },
          deleteArchiveObject: async (_b, key) => {
            const res = await archiveStorage.deleteArchivePair(b2ArchiveCfg, {
              archiveKey: key,
            });
            return {
              deletedVersionsCount: res.deletedVersionsCount,
              failedError: res.failedKeys[0]?.error,
            };
          },
        },
        {
          dryRun: args.dryRun,
          environment: runtimeEnv,
          retentionMonths,
          withArchiveLock: (fn) =>
            archiveLock.withLockOrThrow('FINANCE_PURGE', () => fn(), 'CLEANUP'),
        },
      );

      console.log(
        JSON.stringify({
          command: args.command,
          summary: {
            dryRun: cleanupSummary.dryRun,
            environment: cleanupSummary.environment,
            cutoffIso: cleanupSummary.cutoffIso,
            scannedProfilesCount: cleanupSummary.scannedProfilesCount,
            eligibleCount: cleanupSummary.eligibleCount,
            cleanedCount: cleanupSummary.cleanedCount,
            cleanupPendingCount: cleanupSummary.cleanupPendingCount,
            clearedPdfObjectsCount: cleanupSummary.clearedPdfObjectsCount,
            retriedPendingPdfsCleanedCount:
              cleanupSummary.retriedPendingPdfsCleanedCount,
            retriedPendingPdfsFailedCount:
              cleanupSummary.retriedPendingPdfsFailedCount,
            pdfCleanupFailedCount: cleanupSummary.pdfCleanupFailedCount,
            skippedActiveOrRecentCount:
              cleanupSummary.skippedActiveOrRecentCount,
            skippedUnsettledOrAdvanceCount:
              cleanupSummary.skippedUnsettledOrAdvanceCount,
            skippedActiveQueueOrPdfCount:
              cleanupSummary.skippedActiveQueueOrPdfCount,
            failedCount: cleanupSummary.failedCount,
          },
          b2ArchivePurge,
        }),
      );
      if (
        cleanupSummary.failedCount > 0 ||
        cleanupSummary.cleanupPendingCount > 0 ||
        cleanupSummary.retriedPendingPdfsFailedCount > 0 ||
        b2ArchivePurge.failedCount > 0
      ) {
        process.exitCode = 1;
      }
      return;
    }

    const reconciled = await reconciliation.reconcileAllActiveBatches();
    console.log(
      JSON.stringify({
        command: args.command,
        reconciled,
      }),
    );
  } finally {
    if (forceExitTimer) {
      clearTimeout(forceExitTimer);
    }
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(`[Worker Fatal] ${sanitizeWorkerError(error)}`);
  process.exitCode = 1;
});
