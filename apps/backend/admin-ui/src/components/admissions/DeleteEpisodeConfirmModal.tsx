import * as React from 'react';
import { ExpensiveActionConfirmModal } from '@/components/finance/ExpensiveActionConfirmModal';
import { formatIstDate } from '@/lib/ist-date';
import type { AdmissionEpisodeView } from '@/types/step42b';

const INR_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatEpisodeDeleteInr(amount: number): string {
  return INR_FORMATTER.format(Number.isFinite(amount) ? amount : 0);
}

interface DeleteEpisodeConfirmModalProps {
  episode: AdmissionEpisodeView | null;
  patientName?: string;
  patientId?: string;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteEpisodeConfirmModal({
  episode,
  patientName,
  patientId,
  deleting,
  onCancel,
  onConfirm,
}: DeleteEpisodeConfirmModalProps) {
  const [acknowledged, setAcknowledged] = React.useState(false);

  React.useEffect(() => {
    setAcknowledged(false);
  }, [episode?.id]);

  const txCount = episode?.linkedTransactionsCount ?? 0;
  const txTotalInr = episode?.linkedTransactionsTotalInr ?? 0;
  const stmtCount = episode?.linkedStatementsCount ?? 0;
  const overlappingStmts = episode?.overlappingStatementsCount ?? 0;
  const sharedLegacyStmts = Math.max(0, overlappingStmts - stmtCount);
  const displayPatientName = patientName ?? episode?.patientName ?? '';
  const displayPatientId = patientId ?? episode?.patientId ?? '';

  return (
    <ExpensiveActionConfirmModal
      open={Boolean(episode)}
      title="Delete Admission Episode"
      description="This permanently deletes the selected treatment episode along with all linked financial transactions, episode-specific statements/invoice PDFs, and rewrites/prunes any matching Backblaze B2 admission & finance archives. The patient photo and immutable audit logs remain intact."
      confirmLabel={deleting ? 'Deleting...' : 'Confirm Delete'}
      confirmDisabled={deleting || !acknowledged}
      closeOnConfirm={false}
      onCancel={() => {
        if (!deleting) onCancel();
      }}
      onConfirm={onConfirm}
    >
      {episode ? (
        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-[#F3D0D0] bg-[#FEF2F2] p-3 text-[#7F1D1D]">
            <p className="font-semibold">
              {displayPatientName} ({displayPatientId})
            </p>
            <p className="mt-1 font-mono tabular-nums">
              Episode #{episode.episodeSequence}:{' '}
              {formatIstDate(episode.admissionDate)} →{' '}
              {episode.dischargeDate
                ? formatIstDate(episode.dischargeDate)
                : 'Ongoing'}
            </p>
            {episode.reasonForDischarge ? (
              <p className="mt-1">
                <strong>Discharge Reason:</strong> {episode.reasonForDischarge}
              </p>
            ) : null}
            <p className="mt-2 font-semibold tabular-nums">
              {txCount > 0
                ? `Linked Financial Transactions to Delete: ${txCount} (${formatEpisodeDeleteInr(txTotalInr)})`
                : 'Linked Financial Transactions to Delete: None (0)'}
            </p>
            <p className="mt-1 font-semibold tabular-nums">
              {stmtCount > 0
                ? `Episode Statements / Invoice PDFs to Delete: ${stmtCount}`
                : 'Episode Statements / Invoice PDFs to Delete: None (0)'}
            </p>
          </div>

          {sharedLegacyStmts > 0 ? (
            <div className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] p-3 text-[#92400E]">
              <p className="font-semibold tabular-nums">
                Legacy Multi-Episode Statement Notice: {sharedLegacyStmts}{' '}
                {sharedLegacyStmts === 1
                  ? 'older statement spans'
                  : 'older statements span'}{' '}
                beyond this episode and will remain untouched.
              </p>
            </div>
          ) : null}

          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3 text-[#1A2423]">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={deleting}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[#BA1A1A]"
            />
            <span>
              I understand that deleting Episode #{episode.episodeSequence} will
              permanently remove this episode
              {txCount > 0
                ? `, ${txCount} linked financial transaction(s) (${formatEpisodeDeleteInr(txTotalInr)})`
                : ''}
              {stmtCount > 0
                ? `, and ${stmtCount} linked statement(s)/PDF(s)`
                : ''}
              , and update any matching B2 archives. This cannot be undone.
            </span>
          </label>
        </div>
      ) : null}
    </ExpensiveActionConfirmModal>
  );
}
