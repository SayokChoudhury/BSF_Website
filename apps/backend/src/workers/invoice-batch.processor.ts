import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  StatementBatchStatus,
  TriggerSource,
} from '../generated/prisma/client.js';
import type { StatementPeriodPreset } from '../modules/finance/statement-period.util.js';
import {
  createSinglePatientStatementJobInDb,
  ensureMonthlyBatchInDb,
  type MonthlyBatchEnsureResult,
  type SingleStatementQueueResult,
} from '../modules/finance/statement-queue.util.js';
import { WorkerPrismaService } from './worker-prisma.service.js';

export type {
  MonthlyBatchEnsureResult,
  SingleStatementQueueResult,
  StatementBatchStatus,
};

/**
 * Worker DI wrapper around shared statement queueing logic using WorkerPrismaService.
 */
@Injectable()
export class InvoiceBatchProcessor {
  private readonly logger = new Logger(InvoiceBatchProcessor.name);

  constructor(
    @Inject(WorkerPrismaService)
    private readonly prisma: WorkerPrismaService,
  ) {}

  async ensureMonthlyBatchForPreviousMonth(input?: {
    referenceDate?: Date;
    billingYearMonth?: string;
    reissueExisting?: boolean;
    triggerSource?: TriggerSource;
    triggeredById?: string | null;
  }): Promise<MonthlyBatchEnsureResult> {
    const result = await ensureMonthlyBatchInDb(this.prisma, input);
    const diag = result.diagnostics;
    this.logger.log(
      `Monthly batch ensured batchId=${result.batchId} month=${result.billingYearMonth} created=${String(result.created)} newlyQueued=${String(result.newlyQueuedJobs)} reissued=${String(result.reissuedExistingStatements ?? 0)} batchTotal=${String(result.totalQueuedJobs)} verifiedInDb=${String(diag?.verifiedPatientsInDb ?? 0)} postPeriodSkipped=${String(diag?.skippedPostPeriodAdmission ?? 0)} noTxSkipped=${String(diag?.skippedNoTransactions ?? 0)} alreadyBilledSkipped=${String(diag?.skippedAlreadyStatemented ?? 0)}`,
    );
    return result;
  }

  async createSinglePatientStatementJob(input: {
    patientName: string;
    preset: StatementPeriodPreset;
    fromDate?: string;
    toDate?: string;
    isFinalSettlement?: boolean;
    triggerSource?: TriggerSource;
    triggeredById?: string | null;
    now?: Date;
  }): Promise<SingleStatementQueueResult> {
    return createSinglePatientStatementJobInDb(this.prisma, input);
  }
}
