import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';

import { EmailCampaignProcessor } from './email-campaign.processor.js';
import { EmailDeliveryProcessor } from './email-delivery.processor.js';
import { InvoiceBatchProcessor } from './invoice-batch.processor.js';
import { sanitizeWorkerError } from './queue-backoff.util.js';
import { ReconciliationProcessor } from './reconciliation.processor.js';
import { StatementJobProcessor } from './statement-job.processor.js';
import { loadWorkerEnv } from './worker-env.js';
import { WorkerPrismaService } from './worker-prisma.service.js';
import { WorkerModule } from './worker.module.js';

type WorkerCommand =
  | 'monthly-reconcile'
  | 'statement-worker'
  | 'email-reconcile'
  | 'email-worker'
  | 'reconcile';

interface ParsedWorkerArgs {
  command: WorkerCommand;
  processAfterEnsure: boolean;
  reissueExisting: boolean;
  workerId: string;
  maxJobs?: number;
  billingYearMonth?: string;
}

function parseWorkerArgs(argv: string[]): ParsedWorkerArgs {
  const rawCmd = argv[2];
  if (
    rawCmd !== 'monthly-reconcile' &&
    rawCmd !== 'statement-worker' &&
    rawCmd !== 'email-reconcile' &&
    rawCmd !== 'email-worker' &&
    rawCmd !== 'reconcile'
  ) {
    throw new Error(
      'Usage: worker-main.ts <monthly-reconcile|statement-worker|email-reconcile|email-worker|reconcile> [--process] [--reissue-existing] [--worker-id=<id>] [--max-jobs=<n>] [--billing-month=YYYY-MM]',
    );
  }

  let processAfterEnsure = false;
  let reissueExisting = false;
  let workerId = `gha-${process.env.GITHUB_RUN_ID ?? 'local'}-${randomUUID().slice(0, 8)}`;
  let maxJobs: number | undefined;
  let billingYearMonth: string | undefined;

  for (const arg of argv.slice(3)) {
    if (arg === '--process') {
      processAfterEnsure = true;
    } else if (arg === '--reissue-existing') {
      reissueExisting = true;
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
    }
  }

  return {
    command: rawCmd,
    processAfterEnsure,
    reissueExisting,
    workerId,
    maxJobs,
    billingYearMonth,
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
      const ensuredCampaigns =
        await campaignProcessor.ensureCampaignsForReadyMonthlyBatches({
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
      const locks = await reconciliation.recoverExpiredLocks();
      const ensuredCampaigns =
        await campaignProcessor.ensureCampaignsForReadyMonthlyBatches({
          billingYearMonth: args.billingYearMonth,
        });
      const emailWorker = await emailProcessor.runEmailLoop({
        workerId: args.workerId,
        maxJobs,
        lockTtlMinutes: env.lockTtlMinutes,
      });
      const reconciled = await reconciliation.reconcileAllActiveBatches();

      console.log(
        JSON.stringify({
          command: args.command,
          locks,
          ensuredCampaigns,
          emailWorker,
          reconciled,
        }),
      );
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
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(`[Worker Fatal] ${sanitizeWorkerError(error)}`);
  process.exitCode = 1;
});
