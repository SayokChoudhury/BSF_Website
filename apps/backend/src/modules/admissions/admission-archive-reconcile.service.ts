import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { getBackendEnv } from '../../config/env.schema.js';
import { ARCHIVE_RECONCILE_INTERVAL_MS } from './admission-archive-retry.util.js';
import { AdmissionArchiveService } from './admission-archive.service.js';

/**
 * In-process background retry scheduler for admission archive recovery:
 * - Automatically retries or recovers stale `RESTORE_PENDING` records.
 * - Automatically retries pending Backblaze B2 object deletions after successful restore.
 * - Marks stale `ARCHIVING` records `FAILED` after the lock timeout.
 *
 * Disabled under `NODE_ENV=test` to avoid dangling timers during test suites.
 */
@Injectable()
export class AdmissionArchiveReconcileService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AdmissionArchiveReconcileService.name);
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly admissionArchiveService: AdmissionArchiveService,
  ) {}

  onModuleInit(): void {
    const env = getBackendEnv();
    if (env.NODE_ENV === 'test') {
      return;
    }

    this.timer = setInterval(() => {
      void this.runTick();
    }, ARCHIVE_RECONCILE_INTERVAL_MS);
    this.timer.unref();

    this.logger.log(
      `Automatic admission archive retry timer active every ${Math.round(ARCHIVE_RECONCILE_INTERVAL_MS / 60_000)} minute(s).`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runTick(): Promise<void> {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    try {
      const summary = await this.admissionArchiveService.reconcilePendingArchives({
        dryRun: false,
      });
      const hadWork =
        summary.staleArchivingFound > 0 ||
        summary.staleRestorePendingFound > 0 ||
        summary.b2CleanupPendingFound > 0;
      if (hadWork) {
        this.logger.log(
          `Archive reconcile tick: staleArchiving=${summary.staleArchivingFound} resetFailed=${summary.resetArchivingToFailedCount} staleRestorePending=${summary.staleRestorePendingFound} finalized=${summary.finalizedRestoredCount} retriedRestore=${summary.retriedRestoreCount} revertedArchived=${summary.revertedRestoreToArchivedCount} b2Pending=${summary.b2CleanupPendingFound} b2Completed=${summary.b2CleanupCompletedCount} b2Retried=${summary.b2CleanupRetriedCount} b2Exhausted=${summary.b2CleanupExhaustedCount} deferredBusy=${summary.deferredLockBusyCount}`,
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Archive reconcile tick failed: ${msg}`);
    } finally {
      this.isRunning = false;
    }
  }
}
