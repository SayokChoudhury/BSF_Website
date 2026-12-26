import * as React from 'react';
import {
  Edit3,
  Eye,
  History,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { ArchiveOperationBusyModal } from '@/components/admissions/ArchiveOperationBusyModal';
import {
  DeleteEpisodeConfirmModal,
  formatEpisodeDeleteInr,
} from '@/components/admissions/DeleteEpisodeConfirmModal';
import {
  PermanentDeletePatientModal,
  formatPermanentDeleteSummary,
  type PermanentDeletePatientTarget,
} from '@/components/admissions/PermanentDeletePatientModal';
import { useAuth } from '@/context/auth-context';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ApiClientError,
  deleteAdmissionEpisode,
  fetchPatientEpisodes,
  syncPatientEpisodes,
} from '@/lib/api-client';
import { formatIstDate } from '@/lib/ist-date';
import type {
  ActiveArchiveOperationView,
  AdmissionEpisodeView,
} from '@/types/step42b';
import { EpisodeEditorModal } from './EpisodeEditorModal';

function canDeleteEpisode(
  ep: AdmissionEpisodeView,
  totalEpisodes: number,
  isPatientArchived: boolean,
): boolean {
  if (
    ep.archiveStatus === 'ARCHIVING' ||
    ep.archiveStatus === 'RESTORE_PENDING'
  ) {
    return false;
  }
  if (totalEpisodes <= 1) {
    return true;
  }
  if (isPatientArchived) {
    return true;
  }
  return !(ep.hasArchiveRecord && ep.archiveStatus === 'ARCHIVED');
}

interface PatientEpisodesPanelProps {
  patientId: string;
  patientName: string;
  canWrite: boolean;
  onEpisodesChanged?: () => void;
  refreshToken?: string | number;
}

export function PatientEpisodesPanel({
  patientId,
  patientName,
  canWrite,
  onEpisodesChanged,
  refreshToken,
}: PatientEpisodesPanelProps) {
  const { hasPermission } = useAuth();
  const canPermanentDelete = hasPermission('admission:delete');
  const [episodes, setEpisodes] = React.useState<AdmissionEpisodeView[]>([]);
  const [isPatientArchived, setIsPatientArchived] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [syncing, setSyncing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [modalMode, setModalMode] = React.useState<'create' | 'edit' | 'view'>(
    'edit',
  );
  const [selectedEpisode, setSelectedEpisode] =
    React.useState<AdmissionEpisodeView | null>(null);
  const [deleteTarget, setDeleteTarget] =
    React.useState<AdmissionEpisodeView | null>(null);
  const [permanentDeleteTarget, setPermanentDeleteTarget] =
    React.useState<PermanentDeletePatientTarget | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [busyState, setBusyState] = React.useState<{
    open: boolean;
    retryAfterSeconds: number;
    activeOperation: ActiveArchiveOperationView | null;
    retryTarget: AdmissionEpisodeView | null;
  }>({
    open: false,
    retryAfterSeconds: 30,
    activeOperation: null,
    retryTarget: null,
  });

  const loadEpisodes = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPatientEpisodes(patientId);
      setEpisodes(res.episodes);
      setIsPatientArchived(res.patient.isArchived);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load admission episodes for this patient.',
      );
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  React.useEffect(() => {
    void loadEpisodes();
  }, [loadEpisodes, refreshToken]);

  async function handleSync() {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const summary = await syncPatientEpisodes(patientId);
      await loadEpisodes();
      onEpisodesChanged?.();
      setNotice(
        `Synced episodes: ${summary.episodesCreated} created, ${summary.episodesUpdated} updated${summary.archivesScanned > 0 ? ` (${summary.archivesScanned} archive sidecar(s) checked)` : ''}.${summary.warnings.length > 0 ? ` Note: ${summary.warnings[0]}` : ''}`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to sync previous admission history into episodes.',
      );
    } finally {
      setSyncing(false);
    }
  }

  async function executeDelete(target: AdmissionEpisodeView) {
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await deleteAdmissionEpisode(target.id);
      setDeleteTarget(null);
      await loadEpisodes();
      onEpisodesChanged?.();
      const txCount = res.deletedTransactionsCount ?? 0;
      const stmtCount = res.deletedStatementsCount ?? 0;
      const pendingNote = res.cleanupPending
        ? ` Cleanup pending retry: ${(res.cleanupWarnings ?? []).join(' ')}`
        : '';
      setNotice(
        res.cleanupPending
          ? `Deleted Episode #${res.deletedEpisodeSequence} for "${patientName}" (${txCount} transaction(s), ${stmtCount} statement(s)/PDF(s) removed from database).${pendingNote}`
          : `Deleted Episode #${res.deletedEpisodeSequence} for "${patientName}" (${txCount} transaction(s), ${stmtCount} statement(s)/PDF(s) removed) and synchronized all related admission history.`,
      );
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
          retryTarget: target,
        });
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to delete admission episode.',
      );
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    await executeDelete(deleteTarget);
  }

  return (
    <Card className="border-[#D8E3E1]">
      <CardHeader className="flex flex-col gap-3 border-b border-[#F1F5F4] pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex flex-wrap items-center gap-2 text-base text-[#1E5F5B]">
            <History className="h-4 w-4" />
            <span>Admission Episodes &amp; Prior History</span>
            <Badge variant="neutral" className="tabular-nums">
              {episodes.length} {episodes.length === 1 ? 'Episode' : 'Episodes'}
            </Badge>
            {isPatientArchived ? (
              <Badge variant="brand">Archived Patient</Badge>
            ) : null}
          </CardTitle>
          <p className="mt-1 text-xs text-[#4A5D5B]">
            Every previous and current admission stay is tracked as an
            independent episode you can view and edit.
          </p>
        </div>

        {canWrite ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={syncing || loading}
              onClick={() => void handleSync()}
            >
              <RefreshCw
                className={syncing ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
              />
              <span>{syncing ? 'Syncing...' : 'Sync History'}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setSelectedEpisode(null);
                setModalMode('create');
                setModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Previous Episode</span>
            </Button>
          </div>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-3 pt-4">
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        {notice ? <Alert variant="success">{notice}</Alert> : null}

        {loading ? (
          <p className="py-4 text-center text-xs text-[#4A5D5B]">
            Loading admission episodes...
          </p>
        ) : episodes.length === 0 ? (
          <p className="py-4 text-center text-xs text-[#4A5D5B]">
            No episodes recorded yet. Click <strong>Sync History</strong> or{' '}
            <strong>Add Previous Episode</strong> to populate prior admissions.
          </p>
        ) : (
          <div className="space-y-2.5">
            {episodes.map((ep) => (
              <div
                key={ep.id}
                className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#1E5F5B] tabular-nums">
                      Episode #{ep.episodeSequence}
                    </span>
                    <span className="font-semibold text-[#1A2423] tabular-nums">
                      {formatIstDate(ep.admissionDate)} →{' '}
                      {ep.dischargeDate
                        ? formatIstDate(ep.dischargeDate)
                        : 'Ongoing'}
                    </span>
                    {ep.totalTreatmentDays !== null ? (
                      <span className="text-[#4A5D5B] tabular-nums">
                        ({ep.totalTreatmentDays} days)
                      </span>
                    ) : null}
                    <Badge
                      variant={
                        ep.isCurrentActive
                          ? 'success'
                          : ep.isHistorical
                            ? 'neutral'
                            : 'brand'
                      }
                    >
                      {ep.isCurrentActive
                        ? 'Current Active'
                        : ep.isHistorical
                          ? 'Previous / Historical'
                          : ep.admissionStatus}
                    </Badge>
                    {ep.hasArchiveRecord ? (
                      <Badge variant="brand">
                        Archive: {ep.archiveStatus}
                      </Badge>
                    ) : null}
                    {ep.episodeSequence === ep.totalPatientEpisodes ? (
                      (ep.patientBalanceDueInr ?? 0) > 0 ? (
                        <Badge variant="danger" className="tabular-nums">
                          Due: {formatEpisodeDeleteInr(ep.patientBalanceDueInr ?? 0)}
                        </Badge>
                      ) : (ep.patientAdvanceInr ?? 0) > 0 ? (
                        <Badge variant="success" className="tabular-nums">
                          Advance: {formatEpisodeDeleteInr(ep.patientAdvanceInr ?? 0)}
                        </Badge>
                      ) : (
                        <Badge variant="neutral">Settled</Badge>
                      )
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[#4A5D5B]">
                    {ep.reasonForDischarge ? (
                      <span>
                        <strong className="text-[#1A2423]">Discharge:</strong>{' '}
                        {ep.reasonForDischarge}
                      </span>
                    ) : null}
                    {ep.assignedCounsellor ? (
                      <span>
                        <strong className="text-[#1A2423]">Counsellor:</strong>{' '}
                        {ep.assignedCounsellor}
                      </span>
                    ) : null}
                    {ep.assignedRoomBedNo ? (
                      <span>
                        <strong className="text-[#1A2423]">Room/Bed:</strong>{' '}
                        {ep.assignedRoomBedNo}
                      </span>
                    ) : null}
                    {ep.clinicalSnapshotJson ? (
                      <span className="font-medium text-[#1E5F5B]">
                        Full clinical snapshot stored
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSelectedEpisode(ep);
                      setModalMode(canWrite ? 'edit' : 'view');
                      setModalOpen(true);
                    }}
                  >
                    {canWrite ? (
                      <>
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>View / Edit</span>
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" />
                        <span>View</span>
                      </>
                    )}
                  </Button>
                  {(canWrite || canPermanentDelete) &&
                  canDeleteEpisode(ep, episodes.length, isPatientArchived) ? (
                    episodes.length <= 1 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canPermanentDelete}
                        title={
                          canPermanentDelete
                            ? 'Deleting the only remaining episode permanently deletes the entire patient record.'
                            : 'Only SUPER_ADMIN can delete the last remaining episode (permanently deletes the entire patient record).'
                        }
                        aria-label={`Delete Episode #${ep.episodeSequence}`}
                        className="border-[#F3D0D0] text-[#BA1A1A] hover:bg-[#FEF2F2] hover:text-[#991B1B] disabled:opacity-50"
                        onClick={() => {
                          if (!canPermanentDelete) return;
                          setPermanentDeleteTarget({
                            patientId,
                            patientName,
                            statusLabel: isPatientArchived
                              ? 'Archived'
                              : ep.admissionStatus,
                            isArchived: isPatientArchived,
                          });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </Button>
                    ) : canWrite ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Delete Episode #${ep.episodeSequence}`}
                        className="border-[#F3D0D0] text-[#BA1A1A] hover:bg-[#FEF2F2] hover:text-[#991B1B]"
                        onClick={() => setDeleteTarget(ep)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </Button>
                    ) : null
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <EpisodeEditorModal
        open={modalOpen}
        mode={modalMode}
        patientId={patientId}
        patientName={patientName}
        episode={selectedEpisode}
        existingEpisodes={episodes}
        canWrite={canWrite}
        onClose={() => setModalOpen(false)}
        onSaved={(_saved, message) => {
          setModalOpen(false);
          setNotice(message);
          void loadEpisodes();
          onEpisodesChanged?.();
        }}
      />

      <DeleteEpisodeConfirmModal
        episode={deleteTarget}
        patientName={patientName}
        patientId={patientId}
        deleting={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />

      <PermanentDeletePatientModal
        open={Boolean(permanentDeleteTarget)}
        target={permanentDeleteTarget}
        onClose={() => setPermanentDeleteTarget(null)}
        onDeleted={(result, target) => {
          setPermanentDeleteTarget(null);
          setNotice(
            formatPermanentDeleteSummary(
              result,
              target.patientName,
              target.patientId,
            ),
          );
          setEpisodes([]);
          onEpisodesChanged?.();
        }}
      />

      <ArchiveOperationBusyModal
        open={busyState.open}
        initialRetryAfterSeconds={busyState.retryAfterSeconds}
        initialActiveOperation={busyState.activeOperation}
        onClose={() =>
          setBusyState({
            open: false,
            retryAfterSeconds: 30,
            activeOperation: null,
            retryTarget: null,
          })
        }
        onRetry={async () => {
          const retryEp = busyState.retryTarget;
          setBusyState((prev) => ({ ...prev, open: false }));
          if (retryEp) {
            await executeDelete(retryEp);
          }
        }}
      />
    </Card>
  );
}
