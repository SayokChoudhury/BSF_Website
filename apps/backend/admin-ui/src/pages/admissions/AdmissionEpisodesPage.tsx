import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  History,
  RefreshCw,
  Search,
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
import { EpisodeEditorModal } from '@/components/admissions/EpisodeEditorModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/context/auth-context';
import { formatIstDate } from '@/lib/ist-date';
import {
  ApiClientError,
  deleteAdmissionEpisode,
  fetchAdmissionEpisodes,
  syncAllAdmissionEpisodes,
} from '@/lib/api-client';
import type {
  ActiveArchiveOperationView,
  AdmissionEpisodeView,
} from '@/types/step42b';

function canDeleteEpisode(ep: AdmissionEpisodeView): boolean {
  if (
    ep.archiveStatus === 'ARCHIVING' ||
    ep.archiveStatus === 'RESTORE_PENDING'
  ) {
    return false;
  }
  if (ep.totalPatientEpisodes <= 1) {
    return true;
  }
  if (ep.isPatientArchived) {
    return true;
  }
  return !(ep.hasArchiveRecord && ep.archiveStatus === 'ARCHIVED');
}

export function AdmissionEpisodesPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('admission:write');
  const canPermanentDelete = hasPermission('admission:delete');
  const canArchiveRead = hasPermission('admission:archive:read');

  const [search, setSearch] = React.useState('');
  const [appliedSearch, setAppliedSearch] = React.useState('');
  const [cohort, setCohort] = React.useState<
    'all' | 'current' | 'archived' | 'multi_episode'
  >('all');
  const [isHistorical, setIsHistorical] = React.useState<
    'all' | 'true' | 'false'
  >('all');
  const [statusFilter, setStatusFilter] = React.useState('');
  const [page, setPage] = React.useState(1);

  const [items, setItems] = React.useState<AdmissionEpisodeView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const [summary, setSummary] = React.useState({
    totalEpisodes: 0,
    historicalEpisodes: 0,
    activeEpisodes: 0,
    archivedPatientEpisodes: 0,
    multiEpisodePatients: 0,
  });

  const [loading, setLoading] = React.useState(true);
  const [syncingAll, setSyncingAll] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [selectedEpisode, setSelectedEpisode] =
    React.useState<AdmissionEpisodeView | null>(null);
  const [modalOpen, setModalOpen] = React.useState(false);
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
      const res = await fetchAdmissionEpisodes({
        page,
        limit: 20,
        search: appliedSearch || undefined,
        admissionStatus: statusFilter || undefined,
        cohort,
        isHistorical,
      });
      setItems(res.items);
      setMeta(res.meta);
      setSummary(res.summary);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load admission episodes.',
      );
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, statusFilter, cohort, isHistorical]);

  React.useEffect(() => {
    void loadEpisodes();
  }, [loadEpisodes]);

  async function handleSyncAll() {
    setSyncingAll(true);
    setError(null);
    setNotice(null);
    try {
      const res = await syncAllAdmissionEpisodes();
      setNotice(
        `Sync complete: scanned ${res.patientsScanned} patient profile(s) (${res.activePatientsScanned} active, ${res.archivesScanned} B2 archive sidecar(s)). Created ${res.episodesCreated} episode(s), updated ${res.episodesUpdated}, resequenced ${res.patientsResequenced} patient timeline(s).${res.warnings.length > 0 ? ` Warnings: ${res.warnings.slice(0, 2).join(' | ')}` : ''}`,
      );
      await loadEpisodes();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to sync all patient admission episodes.',
      );
    } finally {
      setSyncingAll(false);
    }
  }

  async function executeDelete(target: AdmissionEpisodeView) {
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await deleteAdmissionEpisode(target.id);
      setDeleteTarget(null);
      const txCount = res.deletedTransactionsCount ?? 0;
      const stmtCount = res.deletedStatementsCount ?? 0;
      const pendingNote = res.cleanupPending
        ? ` Cleanup pending retry: ${(res.cleanupWarnings ?? []).join(' ')}`
        : '';
      setNotice(
        res.cleanupPending
          ? `Deleted Episode #${res.deletedEpisodeSequence} for "${res.patientName}" (${txCount} transaction(s), ${stmtCount} statement(s)/PDF(s) removed from database).${pendingNote}`
          : `Deleted Episode #${res.deletedEpisodeSequence} for "${res.patientName}" (${txCount} transaction(s), ${stmtCount} statement(s)/PDF(s) removed) and synchronized all related admission history.`,
      );
      await loadEpisodes();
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
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#1A2423]">
            <History className="h-6 w-6 text-[#1E5F5B]" />
            <span>Admission Episodes &amp; Prior History</span>
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Current and readmitted patient episodes are shown by default. Use
            search or the cohort filter to look up archived patients.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite ? (
            <Button
              type="button"
              size="sm"
              disabled={syncingAll || loading}
              onClick={() => void handleSyncAll()}
            >
              <RefreshCw
                className={syncingAll ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}
              />
              <span>
                {syncingAll
                  ? 'Syncing History...'
                  : 'Sync All History & Archives'}
              </span>
            </Button>
          ) : null}
          <Link
            to="/admissions"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#D8E3E1] bg-white px-3 text-xs font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Active Admissions</span>
          </Link>
        </div>
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="h-full border-[#D8E3E1]">
          <CardContent className="flex h-full flex-col items-center justify-between p-4 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#4A5D5B]">
              Total Episodes
            </p>
            <p className="mt-2 text-2xl font-bold text-[#1E5F5B] tabular-nums">
              {summary.totalEpisodes}
            </p>
          </CardContent>
        </Card>
        <Card className="h-full border-[#D8E3E1]">
          <CardContent className="flex h-full flex-col items-center justify-between p-4 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#4A5D5B]">
              Current Active
            </p>
            <p className="mt-2 text-2xl font-bold text-[#1E5F5B] tabular-nums">
              {summary.activeEpisodes}
            </p>
          </CardContent>
        </Card>
        <Card className="h-full border-[#D8E3E1]">
          <CardContent className="flex h-full flex-col items-center justify-between p-4 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#4A5D5B]">
              Readmitted / Multi-Episode Patients
            </p>
            <p className="mt-2 text-2xl font-bold text-[#1E5F5B] tabular-nums">
              {summary.multiEpisodePatients}
            </p>
          </CardContent>
        </Card>
        <Card className="h-full border-[#D8E3E1]">
          <CardContent className="flex h-full flex-col items-center justify-between p-4 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#4A5D5B]">
              Archived Patient Episodes
            </p>
            <p className="mt-2 text-2xl font-bold text-[#191C1C] tabular-nums">
              {summary.archivedPatientEpisodes}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="pt-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setAppliedSearch(search.trim());
            }}
            className="grid gap-3 md:grid-cols-6"
          >
            <div className="md:col-span-2">
              <label
                htmlFor="ep-list-search"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Patient Name, ID, Counsellor, or Reason
              </label>
              <Input
                id="ep-list-search"
                placeholder="e.g. Rahul or BSF-PAT-..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="ep-list-cohort"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Patient Cohort
              </label>
              <select
                id="ep-list-cohort"
                value={cohort}
                onChange={(e) => {
                  setCohort(
                    e.target.value as
                      | 'all'
                      | 'current'
                      | 'archived'
                      | 'multi_episode',
                  );
                  setPage(1);
                }}
                className="h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423]"
              >
                <option value="all">Current &amp; Readmitted (Search includes Archived)</option>
                <option value="multi_episode">
                  Readmitted / Multi-Episode
                </option>
                <option value="current">Current Patients</option>
                <option value="archived">Archived Patients</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="ep-list-type"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Episode Type
              </label>
              <select
                id="ep-list-type"
                value={isHistorical}
                onChange={(e) => {
                  setIsHistorical(e.target.value as 'all' | 'true' | 'false');
                  setPage(1);
                }}
                className="h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423]"
              >
                <option value="all">All Episodes</option>
                <option value="true">Previous / Historical</option>
                <option value="false">Current / Latest</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="ep-list-status"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Status
              </label>
              <select
                id="ep-list-status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423]"
              >
                <option value="">All Statuses</option>
                <option value="Admitted">Admitted</option>
                <option value="Active">Active</option>
                <option value="Follow-Up">Follow-Up</option>
                <option value="Discharged">Discharged</option>
              </select>
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={loading} className="w-full">
                <Search className="h-4 w-4" />
                <span>Filter</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Episode</th>
                  <th className="px-4 py-3">Dates &amp; Duration</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Reason / Counsellor</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F4]">
                {items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-[#4A5D5B]"
                    >
                      {loading
                        ? 'Loading admission episodes...'
                        : 'No episodes matched the current filter.'}
                    </td>
                  </tr>
                ) : (
                  items.map((ep) => (
                    <tr key={ep.id} className="hover:bg-[#F8FAF9]">
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {!ep.isPatientArchived ? (
                            <Link
                              to={`/admissions/${encodeURIComponent(ep.patientName)}`}
                              className="font-semibold text-[#1E5F5B] hover:underline"
                            >
                              {ep.patientName}
                            </Link>
                          ) : canArchiveRead ? (
                            <Link
                              to="/admissions/archives"
                              className="font-semibold text-[#1E5F5B] hover:underline"
                            >
                              {ep.patientName}
                            </Link>
                          ) : (
                            <span className="font-semibold text-[#1A2423]">
                              {ep.patientName}
                            </span>
                          )}
                          {ep.isPatientArchived ? (
                            <Badge variant="brand">Archived</Badge>
                          ) : null}
                        </div>
                        <div className="font-mono text-[11px] text-[#4A5D5B]">
                          {ep.patientId}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#1A2423] tabular-nums">
                        <div className="font-semibold">
                          #{ep.episodeSequence}
                        </div>
                        <div className="font-sans text-[11px] text-[#6B7E7C]">
                          of {ep.totalPatientEpisodes}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#4A5D5B] tabular-nums">
                        <div>
                          {formatIstDate(ep.admissionDate)} →{' '}
                          {ep.dischargeDate
                            ? formatIstDate(ep.dischargeDate)
                            : 'Ongoing'}
                        </div>
                        {ep.totalTreatmentDays !== null ? (
                          <div className="font-sans text-[11px] text-[#6B7E7C]">
                            {ep.totalTreatmentDays} days
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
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
                              ? 'Historical'
                              : ep.admissionStatus}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-[#4A5D5B]">
                        <div className="max-w-[240px] truncate">
                          {ep.reasonForAdmission || ep.reasonForDischarge || '—'}
                        </div>
                        <div className="text-[11px] text-[#6B7E7C]">
                          {ep.assignedCounsellor || 'No counsellor'}
                          {ep.assignedRoomBedNo
                            ? ` · ${ep.assignedRoomBedNo}`
                            : ''}
                        </div>
                        {ep.episodeSequence === ep.totalPatientEpisodes ? (
                          <div className="mt-1">
                            {(ep.patientBalanceDueInr ?? 0) > 0 ? (
                              <Badge variant="danger" className="tabular-nums">
                                Due:{' '}
                                {formatEpisodeDeleteInr(
                                  ep.patientBalanceDueInr ?? 0,
                                )}
                              </Badge>
                            ) : (ep.patientAdvanceInr ?? 0) > 0 ? (
                              <Badge variant="success" className="tabular-nums">
                                Advance:{' '}
                                {formatEpisodeDeleteInr(
                                  ep.patientAdvanceInr ?? 0,
                                )}
                              </Badge>
                            ) : (
                              <Badge variant="neutral">Settled</Badge>
                            )}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSelectedEpisode(ep);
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
                          canDeleteEpisode(ep) ? (
                            ep.totalPatientEpisodes <= 1 ? (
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
                                aria-label={`Delete Episode #${ep.episodeSequence} for ${ep.patientName}`}
                                className="border-[#F3D0D0] text-[#BA1A1A] hover:bg-[#FEF2F2] hover:text-[#991B1B] disabled:opacity-50"
                                onClick={() => {
                                  if (!canPermanentDelete) return;
                                  setPermanentDeleteTarget({
                                    patientId: ep.patientId,
                                    patientName: ep.patientName,
                                    statusLabel: ep.isPatientArchived
                                      ? 'Archived'
                                      : ep.admissionStatus,
                                    isArchived: ep.isPatientArchived,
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
                                aria-label={`Delete Episode #${ep.episodeSequence} for ${ep.patientName}`}
                                className="border-[#F3D0D0] text-[#BA1A1A] hover:bg-[#FEF2F2] hover:text-[#991B1B]"
                                onClick={() => setDeleteTarget(ep)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Delete</span>
                              </Button>
                            ) : null
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {meta.totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-[#D8E3E1] px-4 py-3 text-xs text-[#4A5D5B]">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.total} total)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Previous</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= meta.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {selectedEpisode ? (
        <EpisodeEditorModal
          open={modalOpen}
          mode={canWrite ? 'edit' : 'view'}
          patientId={selectedEpisode.patientId}
          patientName={selectedEpisode.patientName}
          episode={selectedEpisode}
          canWrite={canWrite}
          onClose={() => setModalOpen(false)}
          onSaved={(_saved, message) => {
            setModalOpen(false);
            setNotice(message);
            void loadEpisodes();
          }}
        />
      ) : null}

      <DeleteEpisodeConfirmModal
        episode={deleteTarget}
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
          void loadEpisodes();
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
    </div>
  );
}
