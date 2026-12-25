import * as React from 'react';
import { AlertTriangle, ShieldAlert, Trash2, X } from 'lucide-react';
import { ArchiveOperationBusyModal } from '@/components/admissions/ArchiveOperationBusyModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiClientError, permanentlyDeletePatient } from '@/lib/api-client';
import type {
  ActiveArchiveOperationView,
  PermanentDeletePatientResponse,
} from '@/types/step42b';

export interface PermanentDeletePatientTarget {
  patientId: string;
  patientName: string;
  statusLabel: string;
  isArchived: boolean;
}

export interface PermanentDeletePatientModalProps {
  open: boolean;
  target: PermanentDeletePatientTarget | null;
  onClose: () => void;
  onDeleted: (
    result: PermanentDeletePatientResponse,
    target: PermanentDeletePatientTarget,
  ) => void;
}

export function formatPermanentDeleteSummary(
  result: PermanentDeletePatientResponse,
  patientName: string,
  patientId: string,
): string {
  const db = result.deletedCounts;
  const st = result.storageDeletedCounts;
  const dbTotal =
    db.admissions +
    db.financeProfiles +
    db.episodes +
    db.archiveIndexes +
    db.archiveOperations +
    db.financialTransactions +
    db.statements +
    db.statementVersions +
    db.invoiceJobs +
    db.emailDeliveries +
    db.webhookEvents;
  const storageTotal =
    st.b2ArchiveObjects + st.invoicePdfObjects + st.photoObjects;
  const batchNote =
    result.batchesDeleted > 0 || result.batchesUpdated > 0
      ? ` · batches deleted: ${result.batchesDeleted}, updated: ${result.batchesUpdated}`
      : '';
  const campaignNote =
    result.campaignsDeleted > 0 || result.campaignsUpdated > 0
      ? ` · campaigns deleted: ${result.campaignsDeleted}, updated: ${result.campaignsUpdated}`
      : '';
  return `Verified permanent deletion complete for ${patientName} (${patientId}): ${dbTotal} database row(s) and ${storageTotal} storage object(s) removed with zero remaining traces${batchNote}${campaignNote}.`;
}

export function PermanentDeletePatientModal({
  open,
  target,
  onClose,
  onDeleted,
}: PermanentDeletePatientModalProps) {
  const [confirmName, setConfirmName] = React.useState('');
  const [acknowledged, setAcknowledged] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busyState, setBusyState] = React.useState<{
    open: boolean;
    retryAfterSeconds: number;
    activeOperation: ActiveArchiveOperationView | null;
  }>({ open: false, retryAfterSeconds: 30, activeOperation: null });

  React.useEffect(() => {
    if (!open) return;
    setConfirmName('');
    setAcknowledged(false);
    setSubmitting(false);
    setError(null);
    setBusyState({
      open: false,
      retryAfterSeconds: 30,
      activeOperation: null,
    });
  }, [open, target?.patientId, target?.patientName]);

  React.useEffect(() => {
    if (!open || busyState.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busyState.open, submitting, onClose]);

  if (!open || !target) return null;

  const trimmedConfirm = confirmName.trim();
  const nameMatchesExact = trimmedConfirm === target.patientName;
  const canSubmit = nameMatchesExact && acknowledged && !submitting;

  async function handleConfirmDelete() {
    if (!target || !canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await permanentlyDeletePatient(target.patientId, {
        confirmPatientName: trimmedConfirm,
        acknowledged: true,
      });
      onDeleted(result, target);
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        err.status === 409 &&
        err.code === 'ARCHIVE_OPERATION_BUSY'
      ) {
        setBusyState({
          open: true,
          retryAfterSeconds: err.retryAfterSeconds ?? 30,
          activeOperation: err.activeOperation ?? null,
        });
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Permanent patient deletion failed. No unverified deletion was marked complete.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {!busyState.open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="permanent-delete-patient-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/70 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-xl border-2 border-[#DC2626] bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#FEE2E2] text-[#B91C1C]">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h2
                    id="permanent-delete-patient-title"
                    className="text-base font-bold text-[#991B1B]"
                  >
                    Permanently Delete Entire Patient Record
                  </h2>
                  <p className="mt-0.5 text-xs text-[#4A5D5B]">
                    Irreversible SUPER_ADMIN action with storage-first &amp;
                    zero-trace verification
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={submitting}
                aria-label="Close modal"
                onClick={onClose}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="mt-4 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-bold text-[#1A2423]">
                  {target.patientName}
                </span>
                <Badge variant="neutral">{target.patientId}</Badge>
                <Badge variant={target.isArchived ? 'brand' : 'warning'}>
                  {target.statusLabel}
                </Badge>
              </div>
              <p className="mt-2 text-xs text-[#7F1D1D]">
                <AlertTriangle className="mr-1 inline h-3.5 w-3.5 align-text-bottom" />
                Storage objects are permanently deleted and verified{' '}
                <strong>before</strong> database removal. If any storage check
                fails, deletion aborts and database records stay intact.
              </p>
            </div>

            <div className="mt-4 space-y-2 text-xs text-[#1A2423]">
              <p className="font-semibold text-[#991B1B]">
                The following records will be permanently erased with no trace
                left:
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[#4A5D5B]">
                <li>
                  Patient admission details, finance profile, and all previous
                  treatment episodes
                </li>
                <li>
                  Encrypted Backblaze B2 archive dossiers, finance-retention
                  archives, archive index rows, and operation history
                </li>
                <li>
                  All financial transactions, statements, statement versions,
                  invoice jobs, email delivery jobs, and matching webhook events
                </li>
                <li>
                  All private invoice/statement PDFs and patient photographs
                </li>
                <li>
                  Empty parent invoice batches / email campaigns are removed;
                  shared batches / campaigns recalculate counts automatically
                </li>
              </ul>
              <p className="rounded-md border border-[#D8E3E1] bg-[#F8FAF9] px-3 py-2 text-[11px] text-[#4A5D5B]">
                Only a zero-PII audit event containing deleted counts and
                verification booleans is appended to the immutable audit log.
                Encrypted full-database DR backups and external email provider
                logs age out naturally by retention policy.
              </p>
            </div>

            {error ? (
              <Alert variant="destructive" className="mt-4 text-xs">
                {error}
              </Alert>
            ) : null}

            <div className="mt-4 space-y-3">
              <div className="space-y-1.5">
                <Label
                  htmlFor="confirm-patient-full-name"
                  className="text-xs normal-case tracking-normal text-[#1A2423]"
                >
                  Type the exact Patient Full Name (case-sensitive) to confirm:{' '}
                  <span className="font-mono font-bold normal-case text-[#991B1B]">
                    {target.patientName}
                  </span>
                </Label>
                <Input
                  id="confirm-patient-full-name"
                  value={confirmName}
                  disabled={submitting}
                  autoComplete="off"
                  placeholder={target.patientName}
                  onChange={(e) => setConfirmName(e.target.value)}
                />
                {confirmName.length > 0 && !nameMatchesExact ? (
                  <p className="text-[11px] text-[#B91C1C]">
                    Name does not exactly match &ldquo;{target.patientName}
                    &rdquo; (case-sensitive).
                  </p>
                ) : null}
              </div>

              <label
                htmlFor="confirm-permanent-delete-ack"
                className="flex cursor-pointer items-start gap-2 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] p-2.5 text-xs text-[#7F1D1D]"
              >
                <input
                  id="confirm-permanent-delete-ack"
                  type="checkbox"
                  checked={acknowledged}
                  disabled={submitting}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#B91C1C]"
                />
                <span>
                  I understand this will permanently and irreversibly destroy
                  all clinical, episode, archive, financial, PDF, and photo
                  records for this patient and cannot be undone.
                </span>
              </label>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={submitting}
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!canSubmit}
                onClick={() => void handleConfirmDelete()}
                className="bg-[#B91C1C] text-white hover:bg-[#991B1B] active:bg-[#7F1D1D]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>
                  {submitting
                    ? 'Deleting & Verifying...'
                    : 'Permanently Delete Everything'}
                </span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <ArchiveOperationBusyModal
        open={busyState.open}
        initialRetryAfterSeconds={busyState.retryAfterSeconds}
        initialActiveOperation={busyState.activeOperation}
        onClose={() => {
          setBusyState({
            open: false,
            retryAfterSeconds: 30,
            activeOperation: null,
          });
          onClose();
        }}
        onRetry={() => {
          setBusyState({
            open: false,
            retryAfterSeconds: 30,
            activeOperation: null,
          });
        }}
      />
    </>
  );
}
