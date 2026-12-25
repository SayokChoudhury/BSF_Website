import * as React from 'react';
import { Clock, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fetchArchiveLockStatus } from '@/lib/api-client';
import type { ActiveArchiveOperationView } from '@/types/step42b';

const OPERATION_LABELS: Record<ActiveArchiveOperationView['type'], string> = {
  ARCHIVE: 'Patient archival',
  RESTORE: 'Patient restoration',
  SNAPSHOT_REBUILD: 'Archived snapshot rebuild',
  B2_CLEANUP: 'Backblaze B2 cleanup',
  RECONCILE: 'Archive reconciliation',
  FINANCE_PURGE: 'Expired finance archive purge',
  PATIENT_PURGE: 'Permanent patient deletion',
  UNKNOWN: 'Archive lifecycle operation',
};

const STAGE_LABELS: Record<string, string> = {
  PREPARING: 'Preparing operation',
  DOWNLOADING_ARCHIVE: 'Downloading archive',
  VERIFYING_CHECKSUM: 'Verifying checksum',
  DECRYPTING: 'Decrypting archive',
  DECOMPRESSING: 'Decompressing archive',
  ENCRYPTING: 'Encrypting archive',
  UPLOADING_ARCHIVE: 'Uploading archive',
  RESTORING_DATABASE: 'Restoring database records',
  VERIFYING_RESTORATION: 'Verifying restoration',
  DELETING_RECORDS: 'Deleting database records',
  VERIFYING_DELETION: 'Verifying zero traces remain',
  CLEANUP: 'Cleaning up Backblaze B2 objects',
  UNKNOWN: 'Processing',
};

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export interface ArchiveOperationBusyModalProps {
  open: boolean;
  initialRetryAfterSeconds?: number;
  initialActiveOperation?: ActiveArchiveOperationView | null;
  onClose: () => void;
  /** Invoked ONLY when the administrator explicitly clicks Retry after lock clears. */
  onRetry: () => Promise<void> | void;
}

export function ArchiveOperationBusyModal({
  open,
  initialRetryAfterSeconds = 30,
  initialActiveOperation = null,
  onClose,
  onRetry,
}: ArchiveOperationBusyModalProps) {
  const [secondsLeft, setSecondsLeft] = React.useState(
    initialRetryAfterSeconds,
  );
  const [activeOp, setActiveOp] =
    React.useState<ActiveArchiveOperationView | null>(initialActiveOperation);
  const [lockFree, setLockFree] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setSecondsLeft(Math.max(1, initialRetryAfterSeconds));
    setActiveOp(initialActiveOperation);
    setLockFree(false);
    setChecking(false);
    setRetrying(false);
  }, [open, initialRetryAfterSeconds, initialActiveOperation]);

  const checkStatus = React.useCallback(async () => {
    setChecking(true);
    try {
      const status = await fetchArchiveLockStatus();
      if (!status.locked) {
        setLockFree(true);
        setActiveOp(null);
        setSecondsLeft(0);
      } else {
        setLockFree(false);
        setActiveOp(status.activeOperation);
        setSecondsLeft(
          status.retryAfterSeconds > 0 ? status.retryAfterSeconds : 30,
        );
      }
    } catch {
      // Keep safe locked state & restart countdown if status endpoint is unreachable.
      setLockFree(false);
      setSecondsLeft(30);
    } finally {
      setChecking(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open || lockFree || checking) return;
    if (secondsLeft <= 0) {
      void checkStatus();
      return;
    }
    const timer = window.setTimeout(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [open, lockFree, checking, secondsLeft, checkStatus]);

  if (!open) return null;

  const opLabel = activeOp ? OPERATION_LABELS[activeOp.type] : null;
  const stageLabel = activeOp
    ? (STAGE_LABELS[activeOp.stage] ?? STAGE_LABELS.UNKNOWN)
    : null;

  const handleExplicitRetry = () => {
    if (!lockFree || retrying) return;
    setRetrying(true);
    Promise.resolve(onRetry()).finally(() => {
      setRetrying(false);
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="archive-busy-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-md rounded-lg border border-[#D8E3E1] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="archive-busy-title"
              className="text-base font-bold tracking-wide text-[#92400E]"
            >
              {lockFree
                ? 'ARCHIVE SLOT AVAILABLE'
                : 'ARCHIVE OPERATION IN PROGRESS'}
            </h2>
            <p className="mt-1 text-sm text-[#4A5D5B]">
              {lockFree
                ? 'The active operation has finished. Click Retry below to explicitly submit your request.'
                : 'Another patient operation is currently running.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded p-1 text-[#6B7E7C] hover:bg-[#F3F6F5] hover:text-[#1A2423]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-2 rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-sm text-[#78350F]">
          {activeOp ? (
            <>
              <div>
                <span className="font-semibold">Current operation:</span>{' '}
                {opLabel}
              </div>
              <div>
                <span className="font-semibold">Current stage:</span>{' '}
                {stageLabel}
              </div>
              <div>
                <span className="font-semibold">Elapsed:</span>{' '}
                {activeOp.elapsedSeconds}s
              </div>
            </>
          ) : !lockFree ? (
            <div>Another archive lifecycle mutation holds the global lock.</div>
          ) : null}
          <p className="pt-1 text-xs font-medium text-[#92400E]">
            Your requested operation has NOT been submitted or queued.
          </p>
        </div>

        {!lockFree ? (
          <div className="mt-4 flex items-center justify-center gap-2 rounded-md border border-[#D8E3E1] bg-[#F8FAF9] py-3">
            <Clock className="h-4 w-4 text-[#1E5F5B]" />
            <span className="text-xs text-[#4A5D5B]">Check again in:</span>
            <span
              data-testid="archive-busy-countdown"
              className="font-mono text-lg font-bold text-[#1A2423]"
            >
              {checking ? 'Checking…' : formatCountdown(secondsLeft)}
            </span>
          </div>
        ) : null}

        <div className="mt-5 flex items-center justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          {!lockFree ? (
            <Button
              type="button"
              variant="outline"
              disabled={checking}
              onClick={() => void checkStatus()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`}
              />
              <span>Check Now</span>
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={!lockFree || retrying}
            onClick={handleExplicitRetry}
          >
            {retrying ? 'Submitting…' : 'Retry'}
          </Button>
        </div>
      </div>
    </div>
  );
}
