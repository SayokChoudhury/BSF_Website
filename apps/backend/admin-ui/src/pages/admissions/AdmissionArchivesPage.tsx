import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Eye,
  History,
  IndianRupee,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ArchiveOperationBusyModal } from '@/components/admissions/ArchiveOperationBusyModal';
import {
  PermanentDeletePatientModal,
  formatPermanentDeleteSummary,
  type PermanentDeletePatientTarget,
} from '@/components/admissions/PermanentDeletePatientModal';
import { PatientEpisodesPanel } from '@/components/admissions/PatientEpisodesPanel';
import { ExpensiveActionConfirmModal } from '@/components/finance/ExpensiveActionConfirmModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  fetchAdmissionArchiveDetail,
  fetchAdmissionArchives,
  fetchArchivedFinanceLedger,
  restoreAdmissionArchive,
} from '@/lib/api-client';
import {
  formatIstDate,
  formatIstDateTime,
  getTodayIstDateInput,
} from '@/lib/ist-date';
import type {
  ActiveArchiveOperationView,
  AdmissionArchiveDetailResponse,
  AdmissionArchiveListItemView,
  ArchivedFinanceLedgerResponse,
} from '@/types/step42b';

const DOSSIER_SOURCE_LABELS: Record<
  AdmissionArchiveDetailResponse['source'],
  string
> = {
  B2_ENCRYPTED_SIDECAR: 'B2 Encrypted Archive',
  RESTORED_ACTIVE_TABLE: 'Restored Live Record',
  RESTORED_EPISODE_SNAPSHOT: 'Preserved Episode Snapshot',
};

function archiveStatusBadgeVariant(status: AdmissionArchiveListItemView['archiveStatus']) {
  if (status === 'ARCHIVED') return 'brand' as const;
  if (status === 'RESTORED') return 'success' as const;
  if (status === 'FAILED') return 'danger' as const;
  if (status === 'ARCHIVING' || status === 'RESTORE_PENDING') {
    return 'warning' as const;
  }
  return 'neutral' as const;
}

export function AdmissionArchivesPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('admission:write');
  const canRestore = hasPermission('admission:archive:restore');
  const canViewFinance = hasPermission('finance:read');
  const canDeletePatient = hasPermission('admission:delete');
  const todayIst = React.useMemo(() => getTodayIstDateInput(), []);

  const [search, setSearch] = React.useState('');
  const [appliedSearch, setAppliedSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [items, setItems] = React.useState<AdmissionArchiveListItemView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [warning, setWarning] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [viewingDetail, setViewingDetail] =
    React.useState<AdmissionArchiveDetailResponse | null>(null);
  const [archivedFinance, setArchivedFinance] =
    React.useState<ArchivedFinanceLedgerResponse | null>(null);
  const [loadingArchivedFinance, setLoadingArchivedFinance] =
    React.useState(false);
  const [loadingDetail, setLoadingDetail] = React.useState(false);

  // Owner-approved §3.2 & §3.3: Neither restore mode is auto-selected; readmission date is manual.
  const [restoreTarget, setRestoreTarget] =
    React.useState<AdmissionArchiveListItemView | null>(null);
  const [restoreMode, setRestoreMode] = React.useState<
    'exact' | 'readmission' | null
  >(null);
  const [readmissionDate, setReadmissionDate] = React.useState('');
  const [restoreAllergiesText, setRestoreAllergiesText] = React.useState<
    string | null
  >(null);
  const [allergiesConfirmed, setAllergiesConfirmed] = React.useState(false);
  const [newRoomBedNo, setNewRoomBedNo] = React.useState('');
  const [newCounsellor, setNewCounsellor] = React.useState('');
  const [restoring, setRestoring] = React.useState(false);
  const [deleteTarget, setDeleteTarget] =
    React.useState<PermanentDeletePatientTarget | null>(null);
  const [busyState, setBusyState] = React.useState<{
    open: boolean;
    retryAfterSeconds: number;
    activeOperation: ActiveArchiveOperationView | null;
    pendingRestore: {
      target: AdmissionArchiveListItemView;
      mode: 'exact' | 'readmission';
      readmissionDate: string;
      allergiesConfirmed: boolean;
      newRoomBedNo: string;
      newCounsellor: string;
    } | null;
  }>({
    open: false,
    retryAfterSeconds: 30,
    activeOperation: null,
    pendingRestore: null,
  });

  const loadArchives = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdmissionArchives({
        page,
        limit: 20,
        search: appliedSearch || undefined,
        archiveStatus: statusFilter || undefined,
      });
      setItems(res.items);
      setMeta(res.meta);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load Admission Archive index.',
      );
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, statusFilter]);

  React.useEffect(() => {
    void loadArchives();
  }, [loadArchives]);

  async function handleInspect(archiveId: string) {
    setLoadingDetail(true);
    setArchivedFinance(null);
    setError(null);
    try {
      const detail = await fetchAdmissionArchiveDetail(archiveId);
      setViewingDetail(detail);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load patient dossier.',
      );
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleLoadArchivedFinance(archiveId: string) {
    setLoadingArchivedFinance(true);
    setError(null);
    try {
      const ledger = await fetchArchivedFinanceLedger(archiveId);
      setArchivedFinance(ledger);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to decrypt archived finance ledger.',
      );
    } finally {
      setLoadingArchivedFinance(false);
    }
  }

  const activeRestoreArchiveIdRef = React.useRef<string | null>(null);

  function openRestoreDialog(row: AdmissionArchiveListItemView) {
    activeRestoreArchiveIdRef.current = row.id;
    setRestoreTarget(row);
    setRestoreMode(null);
    setReadmissionDate('');
    setAllergiesConfirmed(false);
    setNewRoomBedNo('');
    setNewCounsellor('');
    setError(null);
    const matchesCurrentDetail =
      viewingDetail?.archive.id === row.id ? viewingDetail.patient : null;
    const knownAllergies =
      matchesCurrentDetail &&
      typeof matchesCurrentDetail.allergies === 'string' &&
      matchesCurrentDetail.allergies.trim().length > 0
        ? matchesCurrentDetail.allergies.trim()
        : null;
    setRestoreAllergiesText(knownAllergies);

    if (!matchesCurrentDetail) {
      void fetchAdmissionArchiveDetail(row.id)
        .then((detail) => {
          if (activeRestoreArchiveIdRef.current !== row.id) {
            return;
          }
          const text =
            typeof detail.patient.allergies === 'string' &&
            detail.patient.allergies.trim().length > 0
              ? detail.patient.allergies.trim()
              : null;
          setRestoreAllergiesText(text);
        })
        .catch(() => {
          // Restore API validates allergies server-side as authoritative check.
        });
    }
  }

  const nextDayAfterDischarge = React.useMemo(() => {
    if (!restoreTarget?.dischargeDate) return '';
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
      restoreTarget.dischargeDate.trim(),
    );
    if (!match) return restoreTarget.dischargeDate;
    const dt = new Date(
      Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1),
    );
    return dt.toISOString().slice(0, 10);
  }, [restoreTarget]);

  const readmissionDateValidationError = React.useMemo(() => {
    if (!restoreTarget || restoreMode !== 'readmission') return null;
    if (!readmissionDate) {
      return 'Select a Readmission Date.';
    }
    if (readmissionDate > todayIst) {
      return `Readmission Date cannot be in the future (today IST is ${formatIstDate(todayIst)}).`;
    }
    if (readmissionDate <= restoreTarget.dischargeDate) {
      return `Readmission Date must be after the previous Discharge Date (${formatIstDate(restoreTarget.dischargeDate)}) to avoid overlapping episodes.`;
    }
    return null;
  }, [restoreTarget, restoreMode, readmissionDate, todayIst]);

  const allergiesConfirmationRequired =
    restoreMode === 'readmission' && Boolean(restoreAllergiesText);

  const isRestoreConfirmDisabled =
    restoring ||
    !restoreMode ||
    Boolean(readmissionDateValidationError) ||
    (allergiesConfirmationRequired && !allergiesConfirmed);

  async function handleConfirmRestore(override?: {
    target: AdmissionArchiveListItemView;
    mode: 'exact' | 'readmission';
    readmissionDate: string;
    allergiesConfirmed: boolean;
    newRoomBedNo: string;
    newCounsellor: string;
  }) {
    const target = override?.target ?? restoreTarget;
    const mode = override?.mode ?? restoreMode;
    if (!target || !mode || (!override && isRestoreConfirmDisabled)) return;
    if (override && restoring) return;

    const effectiveReadmissionDate =
      override?.readmissionDate ?? readmissionDate;
    const effectiveAllergiesConfirmed =
      override?.allergiesConfirmed ??
      (allergiesConfirmationRequired ? allergiesConfirmed : true);
    const effectiveRoomBedNo = override?.newRoomBedNo ?? newRoomBedNo;
    const effectiveCounsellor = override?.newCounsellor ?? newCounsellor;

    setRestoring(true);
    setError(null);
    setWarning(null);
    setNotice(null);
    try {
      const res = await restoreAdmissionArchive(target.id, {
        mode,
        ...(mode === 'readmission'
          ? {
              readmissionDate: effectiveReadmissionDate,
              allergiesConfirmed: effectiveAllergiesConfirmed,
              ...(effectiveRoomBedNo.trim()
                ? { assignedRoomBedNo: effectiveRoomBedNo.trim() }
                : {}),
              ...(effectiveCounsellor.trim()
                ? { assignedCounsellor: effectiveCounsellor.trim() }
                : {}),
            }
          : {}),
      });
      activeRestoreArchiveIdRef.current = null;
      setRestoreTarget(null);
      setRestoreMode(null);
      if (viewingDetail?.archive.id === target.id) {
        setViewingDetail(null);
      }

      const fin = res.financeRestoreSummary;
      const financeNote =
        fin && (fin.archivesFound > 0 || fin.totalTransactionsAfterCount > 0)
          ? ` Finance reconciled: ${fin.totalTransactionsAfterCount} total tx (${fin.insertedCount} restored from ${fin.archivesFound} archive(s), ${fin.skippedDuplicateCount} duplicate(s) skipped) · Balance Due ₹${fin.balanceDueInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })} · Advance ₹${fin.advanceInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}.`
          : '';

      if (res.b2CleanupWarning) {
        setWarning(`${res.b2CleanupWarning}${financeNote}`);
      } else {
        setNotice(
          res.alreadyRestored
            ? `"${res.patientName}" (${res.patientId}) was already restored in active Admissions.${financeNote}`
            : res.mode === 'exact'
              ? `Exact Restore completed for "${res.patientName}" (${res.patientId}). Original admission & discharge snapshot restored and episode B2 archive deleted after verification.${financeNote}`
              : `Readmission Restore completed for "${res.patientName}" (${res.patientId}) as Admitted (${formatIstDate(res.admissionDate ?? effectiveReadmissionDate)}). New admission episode created, previous treatment details preserved in #06, prior current medications moved to history, and episode B2 archive deleted after verification.${financeNote}`,
        );
      }
      await loadArchives();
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
          pendingRestore: {
            target,
            mode,
            readmissionDate: effectiveReadmissionDate,
            allergiesConfirmed: effectiveAllergiesConfirmed,
            newRoomBedNo: effectiveRoomBedNo,
            newCounsellor: effectiveCounsellor,
          },
        });
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to restore archived admission.',
      );
      activeRestoreArchiveIdRef.current = null;
      setRestoreTarget(null);
      setRestoreMode(null);
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#1A2423]">
            <Archive className="h-6 w-6 text-[#1E5F5B]" />
            <span>Admission Archive</span>
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Read-only viewer for episode-level discharged dossiers stored
            encrypted (<code>.sql.zst.enc</code> + paired sidecar) in private
            Backblaze B2. Viewing never modifies database records; Restore
            cross-validates SQL &amp; sidecar snapshots and merges archived
            finance transactions with live PostgreSQL.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admissions/episodes"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#D8E3E1] bg-white px-3 text-xs font-medium text-[#1E5F5B] hover:bg-[#F8FAF9]"
          >
            <History className="h-4 w-4" />
            <span>Episodes</span>
          </Link>
          <Link
            to="/admissions/archive-history"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#D8E3E1] bg-white px-3 text-xs font-medium text-[#1E5F5B] hover:bg-[#F8FAF9]"
          >
            <History className="h-4 w-4" />
            <span>Operation History</span>
          </Link>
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
      {warning ? <Alert variant="warning">{warning}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      <Card>
        <CardContent className="pt-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setAppliedSearch(search.trim());
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="min-w-[220px] flex-1">
              <label
                htmlFor="arch-search"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Search Patient Name, Patient ID, or Guardian
              </label>
              <Input
                id="arch-search"
                placeholder="e.g. Rohan or BSF-PAT-..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="w-44">
              <label
                htmlFor="arch-status"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Archive Status
              </label>
              <select
                id="arch-status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423]"
              >
                <option value="">All Statuses</option>
                <option value="ARCHIVED">ARCHIVED</option>
                <option value="RESTORED">RESTORED</option>
                <option value="RESTORE_PENDING">RESTORE_PENDING</option>
                <option value="FAILED">FAILED</option>
                <option value="ARCHIVING">ARCHIVING</option>
              </select>
            </div>
            <Button type="submit" disabled={loading}>
              <Search className="h-4 w-4" />
              <span>Search</span>
            </Button>
          </form>
        </CardContent>
      </Card>

      {viewingDetail ? (
        <Card className="border-[#1E5F5B] bg-white">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D8E3E1] pb-3">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <span>
                  Read-Only Decrypted Dossier: {viewingDetail.archive.patientName}
                </span>
                <Badge variant="brand">{viewingDetail.archive.patientId}</Badge>
                {viewingDetail.archive.episodeSequence ? (
                  <Badge variant="neutral">
                    Episode #{viewingDetail.archive.episodeSequence}
                  </Badge>
                ) : null}
                <Badge variant="neutral">
                  {DOSSIER_SOURCE_LABELS[viewingDetail.source] ??
                    viewingDetail.source}
                </Badge>
              </CardTitle>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                Admitted {formatIstDate(viewingDetail.archive.admissionDate)} · Discharged{' '}
                {formatIstDate(viewingDetail.archive.dischargeDate)}
                {viewingDetail.archivedAtIso
                  ? ` · Archived ${formatIstDateTime(viewingDetail.archivedAtIso)}`
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canDeletePatient ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() =>
                    setDeleteTarget({
                      patientId: viewingDetail.archive.patientId,
                      patientName: viewingDetail.archive.patientName,
                      statusLabel: viewingDetail.archive.archiveStatus,
                      isArchived:
                        viewingDetail.archive.archiveStatus === 'ARCHIVED',
                    })
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Permanently</span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setViewingDetail(null);
                  setArchivedFinance(null);
                }}
              >
                <X className="h-4 w-4" />
                <span>Close Preview</span>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            {viewingDetail.source === 'RESTORED_ACTIVE_TABLE' ? (
              <Alert variant="info" className="text-xs">
                <span>
                  This archive has been restored and its encrypted Backblaze B2
                  copy has been permanently deleted. Showing the live record
                  from{' '}
                  <Link
                    to={`/admissions/${encodeURIComponent(viewingDetail.archive.patientName)}`}
                    className="font-semibold underline hover:text-[#1A2423]"
                  >
                    Active Admissions
                  </Link>
                  .
                </span>
              </Alert>
            ) : viewingDetail.source === 'RESTORED_EPISODE_SNAPSHOT' ? (
              <Alert variant="info" className="text-xs">
                <span>
                  This archive has been restored and its encrypted Backblaze B2
                  copy has been permanently deleted. Showing the preserved
                  read-only snapshot for{' '}
                  {viewingDetail.episode?.episodeSequence
                    ? `Episode #${viewingDetail.episode.episodeSequence}`
                    : 'this episode'}{' '}
                  from PostgreSQL. You can also view or manage stays in{' '}
                  <Link
                    to="/admissions/episodes"
                    className="font-semibold underline hover:text-[#1A2423]"
                  >
                    Admission Episodes
                  </Link>
                  .
                </span>
              </Alert>
            ) : null}
            {viewingDetail.financeSummary ? (
              <div className="space-y-2 rounded-lg border border-[#D8E3E1] bg-[#EEF4F3] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-[#1E5F5B]">
                      Linked Live Finance Profile Summary:
                    </span>{' '}
                    Pending Dues ₹
                    {viewingDetail.financeSummary.balanceDueInr.toLocaleString('en-IN', {
                      minimumFractionDigits: 2,
                    })}{' '}
                    · Advance ₹
                    {viewingDetail.financeSummary.advanceInr.toLocaleString('en-IN', {
                      minimumFractionDigits: 2,
                    })}{' '}
                    · Paid ₹
                    {viewingDetail.financeSummary.completedPaidInr.toLocaleString('en-IN', {
                      minimumFractionDigits: 2,
                    })}
                    {typeof viewingDetail.liveTransactionsCount === 'number'
                      ? ` (${viewingDetail.liveTransactionsCount} live DB row${viewingDetail.liveTransactionsCount === 1 ? '' : 's'})`
                      : ''}
                  </div>
                  {canViewFinance && viewingDetail.hasFinanceArchive ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={loadingArchivedFinance}
                      onClick={() =>
                        void handleLoadArchivedFinance(viewingDetail.archive.id)
                      }
                    >
                      <IndianRupee className="h-3.5 w-3.5" />
                      <span>
                        {loadingArchivedFinance
                          ? 'Decrypting...'
                          : archivedFinance
                            ? 'Refresh Archived Ledger'
                            : 'View Archived Finance Ledger (B2)'}
                      </span>
                    </Button>
                  ) : null}
                </div>
                {viewingDetail.hasFinanceArchive ? (
                  <p className="text-[11px] text-[#4A5D5B]">
                    Historical settled finance records are archived in encrypted
                    Backblaze B2 (<code>finance-ledger.json.enc</code>). On
                    restore, archived and live PostgreSQL transactions merge
                    automatically without duplicates.
                  </p>
                ) : null}
              </div>
            ) : null}

            {archivedFinance ? (
              <div className="space-y-2 rounded-lg border border-[#D8E3E1] bg-white p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#1A2423]">
                    Read-Only Archived Finance Ledger (B2)
                    {archivedFinance.mergedFromExistingArchive ? (
                      <Badge variant="neutral" className="ml-2">
                        Merged Archive
                      </Badge>
                    ) : null}
                  </div>
                  <span className="text-[11px] text-[#4A5D5B]">
                    Exported {formatIstDateTime(archivedFinance.exportedAtIso)} ·{' '}
                    {archivedFinance.transactions.length} tx ·{' '}
                    {archivedFinance.statementsCount} stmt(s) ·{' '}
                    {archivedFinance.emailDeliveriesCount} email(s)
                  </span>
                </div>
                <div className="text-[#4A5D5B]">
                  Archived Totals — Paid ₹
                  {archivedFinance.financeSummary.completedPaidInr.toLocaleString('en-IN', {
                    minimumFractionDigits: 2,
                  })}{' '}
                  · Advance ₹
                  {archivedFinance.financeSummary.advanceInr.toLocaleString('en-IN', {
                    minimumFractionDigits: 2,
                  })}{' '}
                  · Pending ₹
                  {archivedFinance.financeSummary.balanceDueInr.toLocaleString('en-IN', {
                    minimumFractionDigits: 2,
                  })}
                </div>
                {archivedFinance.transactions.length > 0 ? (
                  <div className="max-h-60 overflow-auto rounded border border-[#F1F5F4]">
                    <table className="w-full text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-[#4A5D5B]">
                          <th className="px-2.5 py-1.5">Date</th>
                          <th className="px-2.5 py-1.5">Type</th>
                          <th className="px-2.5 py-1.5">Reason</th>
                          <th className="px-2.5 py-1.5">Status</th>
                          <th className="px-2.5 py-1.5 text-right">Amount (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F4]">
                        {archivedFinance.transactions.map((tx, idx) => (
                          <tr key={String(tx.id ?? idx)}>
                            <td className="px-2.5 py-1.5 font-mono tabular-nums">
                              {formatIstDate(
                                typeof tx.transactionDate === 'string'
                                  ? tx.transactionDate
                                  : null,
                              )}
                            </td>
                            <td className="px-2.5 py-1.5">
                              {String(tx.transactionType ?? '—')}
                            </td>
                            <td className="px-2.5 py-1.5">
                              {String(tx.transactionReason ?? '—')}
                            </td>
                            <td className="px-2.5 py-1.5">
                              {String(tx.status ?? '—')}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">
                              {Number(tx.transactionAmountInr ?? 0).toLocaleString(
                                'en-IN',
                                { minimumFractionDigits: 2 },
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            ) : null}

            <PatientEpisodesPanel
              patientId={viewingDetail.archive.patientId}
              patientName={viewingDetail.archive.patientName}
              canWrite={canWrite}
              onEpisodesChanged={() => {
                void loadArchives();
                void fetchAdmissionArchiveDetail(viewingDetail.archive.id)
                  .then((detail) => setViewingDetail(detail))
                  .catch(() => {
                    // Keep current detail visible if refresh fails transiently.
                  });
              }}
            />

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(viewingDetail.patient)
                .filter(
                  ([k, v]) =>
                    v !== null &&
                    v !== undefined &&
                    String(v).trim() !== '' &&
                    !k.endsWith('Id') &&
                    k !== 'patientPhotoKey' &&
                    k !== 'patientPhotoUrl',
                )
                .map(([key, value]) => (
                  <div
                    key={key}
                    className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5 text-xs"
                  >
                    <p className="font-mono text-[10px] uppercase tracking-wide text-[#4A5D5B]">
                      {key.replace(/([A-Z])/g, ' $1').trim()}
                    </p>
                    <p className="mt-0.5 break-words text-[#1A2423]">
                      {key === 'previousTreatmentPeriods' && Array.isArray(value)
                        ? value.length === 0
                          ? '—'
                          : value
                              .map((entry, idx) => {
                                if (
                                  entry &&
                                  typeof entry === 'object' &&
                                  'admissionDate' in entry &&
                                  'dischargeDate' in entry
                                ) {
                                  const period = entry as {
                                    admissionDate?: unknown;
                                    dischargeDate?: unknown;
                                    totalTreatmentDays?: unknown;
                                    reasonForDischarge?: unknown;
                                  };
                                  const days =
                                    period.totalTreatmentDays !== null &&
                                    period.totalTreatmentDays !== undefined &&
                                    String(period.totalTreatmentDays).trim() !== ''
                                      ? ` (${String(period.totalTreatmentDays)} days)`
                                      : '';
                                  const reason =
                                    period.reasonForDischarge &&
                                    String(period.reasonForDischarge).trim() !== ''
                                      ? ` · ${String(period.reasonForDischarge)}`
                                      : '';
                                  return `#${idx + 1}: ${formatIstDate(String(period.admissionDate ?? ''))} → ${formatIstDate(String(period.dischargeDate ?? ''))}${days}${reason}`;
                                }
                                return String(entry);
                              })
                              .join('\n')
                        : /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim())
                          ? formatIstDate(String(value).trim())
                          : String(value)}
                    </p>
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Episode</th>
                  <th className="px-4 py-3">Guardian</th>
                  <th className="px-4 py-3">Admission → Discharge</th>
                  <th className="px-4 py-3">Status</th>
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
                        ? 'Loading archive index...'
                        : 'No archived patient dossiers matched the current filter.'}
                    </td>
                  </tr>
                ) : (
                  items.map((row) => (
                    <tr key={row.id} className="hover:bg-[#F8FAF9]">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#1A2423]">
                          {row.patientName}
                        </div>
                        <div className="font-mono text-[11px] text-[#4A5D5B]">
                          {row.patientId}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#4A5D5B]">
                        {row.episodeSequence ? `#${row.episodeSequence}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-[#4A5D5B]">
                        <div>{row.guardianName ?? '—'}</div>
                        <div className="font-mono text-[11px]">
                          {row.guardianPhoneNumber ?? '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#4A5D5B] tabular-nums">
                        {formatIstDate(row.admissionDate)} →{' '}
                        {formatIstDate(row.dischargeDate)}
                        {row.archivedAt ? (
                          <div className="font-sans text-[11px] text-[#6B7E7C]">
                            Archived {formatIstDateTime(row.archivedAt)}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={archiveStatusBadgeVariant(row.archiveStatus)}
                          >
                            Status: {row.archiveStatus}
                          </Badge>
                          {row.b2CleanupPending ? (
                            <Badge variant="warning">
                              Archive cleanup: PENDING
                            </Badge>
                          ) : row.b2CleanupFailed ? (
                            <Badge variant="danger">
                              Archive cleanup: FAILED
                            </Badge>
                          ) : row.archiveStatus === 'RESTORED' ? (
                            <Badge variant="success">
                              Archive cleanup: COMPLETED
                            </Badge>
                          ) : null}
                        </div>
                        {row.archiveStatus === 'RESTORED' &&
                        row.b2CleanupPending ? (
                          <div className="mt-1 max-w-[240px] text-[11px] text-[#92400E]">
                            Patient records have been successfully restored. The
                            original encrypted archive is awaiting automatic
                            cleanup in Backblaze B2.
                          </div>
                        ) : null}
                        {row.archiveStatus === 'RESTORED' &&
                        row.b2CleanupFailed ? (
                          <div className="mt-1 max-w-[240px] text-[11px] text-[#B91C1C]">
                            Patient records were successfully restored.
                            Automatic deletion of the original encrypted archive
                            could not be completed; administrative attention is
                            required.
                          </div>
                        ) : null}
                        {row.archiveStatus === 'RESTORED' &&
                        !row.b2CleanupPending &&
                        !row.b2CleanupFailed ? (
                          <div className="mt-1 text-[11px] text-[#4A5D5B]">
                            Original B2 archive permanently deleted after
                            verification
                          </div>
                        ) : null}
                        {row.archiveStatus === 'RESTORE_PENDING' ? (
                          <div className="mt-1 text-[11px] text-[#4A5D5B]">
                            Automatic retry scheduled
                          </div>
                        ) : null}
                        {row.archiveStatus === 'FAILED' && row.errorMessage ? (
                          <div className="mt-1 max-w-[200px] truncate text-[11px] text-[#B91C1C]">
                            {row.errorMessage}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={loadingDetail}
                            title={
                              row.archiveStatus === 'RESTORED'
                                ? 'B2 archive deleted after restore — opens the live record or preserved episode snapshot'
                                : 'Decrypt and inspect the read-only Backblaze B2 archive'
                            }
                            onClick={() => void handleInspect(row.id)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>
                              {row.archiveStatus === 'RESTORED'
                                ? 'View Restored'
                                : 'View Dossier'}
                            </span>
                          </Button>
                          {canViewFinance ? (
                            <Link
                              to={`/admissions/${encodeURIComponent(row.patientName)}/finance`}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D8E3E1] bg-white px-2.5 text-xs font-medium text-[#1E5F5B] hover:bg-[#F8FAF9]"
                            >
                              <IndianRupee className="h-3.5 w-3.5" />
                              <span>Finance</span>
                            </Link>
                          ) : null}
                          {canRestore && row.archiveStatus === 'ARCHIVED' ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={restoring}
                              onClick={() => openRestoreDialog(row)}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Restore</span>
                            </Button>
                          ) : null}
                          {canDeletePatient &&
                          row.archiveStatus !== 'ARCHIVING' &&
                          row.archiveStatus !== 'RESTORE_PENDING' ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              disabled={restoring}
                              title="Permanently delete this entire patient record, archives, financial ledger, PDFs, and photos"
                              onClick={() =>
                                setDeleteTarget({
                                  patientId: row.patientId,
                                  patientName: row.patientName,
                                  statusLabel: row.archiveStatus,
                                  isArchived: row.archiveStatus === 'ARCHIVED',
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete Permanently</span>
                            </Button>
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

      <ExpensiveActionConfirmModal
        open={Boolean(restoreTarget)}
        title="Confirm Patient Archive Restoration"
        description="Verify the patient identity and episode details below, then explicitly choose a restore method. Neither option is pre-selected."
        confirmLabel={
          restoring
            ? 'Restoring...'
            : restoreMode === 'exact'
              ? 'Confirm Exact Restore'
              : restoreMode === 'readmission'
                ? 'Confirm Readmission Restore'
                : 'Select Restore Method'
        }
        confirmDisabled={isRestoreConfirmDisabled}
        onCancel={() => {
          activeRestoreArchiveIdRef.current = null;
          setRestoreTarget(null);
          setRestoreMode(null);
        }}
        onConfirm={() => void handleConfirmRestore()}
      >
        {restoreTarget ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3">
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                <div>
                  <dt className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                    Patient Name
                  </dt>
                  <dd className="font-semibold text-[#1A2423]">
                    {restoreTarget.patientName}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                    Patient ID
                  </dt>
                  <dd className="font-mono text-[#1A2423]">
                    {restoreTarget.patientId}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                    Admission Episode
                  </dt>
                  <dd className="font-mono text-[#1A2423]">
                    {restoreTarget.episodeSequence
                      ? `Episode #${restoreTarget.episodeSequence}`
                      : 'Episode (legacy)'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                    Original Admission Date
                  </dt>
                  <dd className="font-mono text-[#1A2423]">
                    {formatIstDate(restoreTarget.admissionDate)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                    Previous Discharge Date
                  </dt>
                  <dd className="font-mono text-[#1A2423]">
                    {formatIstDate(restoreTarget.dischargeDate)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                    Archive Date
                  </dt>
                  <dd className="text-[#1A2423]">
                    {formatIstDateTime(restoreTarget.archivedAt)}
                  </dd>
                </div>
                <div className="col-span-2 border-t border-[#D8E3E1] pt-1.5">
                  <dt className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                    Selected Restore Type
                  </dt>
                  <dd className="font-semibold text-[#1E5F5B]">
                    {restoreMode === 'exact'
                      ? 'EXACT RESTORE (Verbatim Snapshot)'
                      : restoreMode === 'readmission'
                        ? 'RESTORE AS READMISSION (New Admission Episode)'
                        : 'Not yet selected — choose A or B below'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="restore-mode-exact"
                className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 ${
                  restoreMode === 'exact'
                    ? 'border-[#1E5F5B] bg-[#EEF4F3]'
                    : 'border-[#D8E3E1] bg-white'
                }`}
              >
                <input
                  id="restore-mode-exact"
                  type="radio"
                  name="restore-mode"
                  value="exact"
                  checked={restoreMode === 'exact'}
                  onChange={() => setRestoreMode('exact')}
                  className="mt-0.5 h-4 w-4 accent-[#1E5F5B]"
                />
                <span>
                  <strong className="block font-semibold text-[#1A2423]">
                    A. Exact Restore
                  </strong>
                  <span className="text-[#4A5D5B]">
                    Restores original admission date, discharge date, clinical
                    notes, and merges archived finance history. Use for
                    accidental archive reversal.
                  </span>
                </span>
              </label>

              <label
                htmlFor="restore-mode-readmission"
                className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 ${
                  restoreMode === 'readmission'
                    ? 'border-[#1E5F5B] bg-[#EEF4F3]'
                    : 'border-[#D8E3E1] bg-white'
                }`}
              >
                <input
                  id="restore-mode-readmission"
                  type="radio"
                  name="restore-mode"
                  value="readmission"
                  checked={restoreMode === 'readmission'}
                  onChange={() => setRestoreMode('readmission')}
                  className="mt-0.5 h-4 w-4 accent-[#1E5F5B]"
                />
                <span>
                  <strong className="block font-semibold text-[#1A2423]">
                    B. Restore as Readmission
                  </strong>
                  <span className="text-[#4A5D5B]">
                    Creates a new independent admission episode, resets #06
                    discharge fields, moves previous current medications into
                    history, preserves full financial history, and requires a
                    manually selected readmission date.
                  </span>
                </span>
              </label>
            </div>

            {restoreMode === 'readmission' ? (
              <div className="space-y-2.5 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3">
                <div>
                  <label
                    htmlFor="readmission-date-input"
                    className="mb-1 block font-semibold text-[#1A2423]"
                  >
                    Readmission Date (IST) *
                  </label>
                  <Input
                    id="readmission-date-input"
                    type="date"
                    min={nextDayAfterDischarge || restoreTarget.dischargeDate}
                    max={todayIst}
                    value={readmissionDate}
                    onChange={(e) => setReadmissionDate(e.target.value)}
                  />
                  {readmissionDateValidationError ? (
                    <p className="mt-1 text-[11px] font-medium text-[#B91C1C]">
                      {readmissionDateValidationError}
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-[#4A5D5B]">
                      Historical dates after{' '}
                      {formatIstDate(restoreTarget.dischargeDate)} (from{' '}
                      {formatIstDate(
                        nextDayAfterDischarge || restoreTarget.dischargeDate,
                      )}
                      ) are permitted. Future dates are rejected.
                    </p>
                  )}
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="readmission-room-bed"
                      className="mb-1 block font-medium text-[#4A5D5B]"
                    >
                      New Room / Bed Allocation
                    </label>
                    <Input
                      id="readmission-room-bed"
                      placeholder="Optional (leave blank to assign later)"
                      value={newRoomBedNo}
                      onChange={(e) => setNewRoomBedNo(e.target.value)}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="readmission-counsellor"
                      className="mb-1 block font-medium text-[#4A5D5B]"
                    >
                      Counsellor Assignment
                    </label>
                    <Input
                      id="readmission-counsellor"
                      placeholder="Optional override / confirmation"
                      value={newCounsellor}
                      onChange={(e) => setNewCounsellor(e.target.value)}
                    />
                  </div>
                </div>

                {allergiesConfirmationRequired ? (
                  <label
                    htmlFor="readmission-allergies-confirm"
                    className="flex cursor-pointer items-start gap-2 rounded-md border border-[#F59E0B] bg-[#FEF3C7] p-2.5 text-[#92400E]"
                  >
                    <input
                      id="readmission-allergies-confirm"
                      type="checkbox"
                      checked={allergiesConfirmed}
                      onChange={(e) => setAllergiesConfirmed(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#92400E]"
                    />
                    <span>
                      <strong className="block font-semibold">
                        Confirm Recorded Allergies *
                      </strong>
                      <span>
                        Patient has recorded allergies:{' '}
                        <em>{restoreAllergiesText}</em>. Tick to confirm review
                        for readmission.
                      </span>
                    </span>
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </ExpensiveActionConfirmModal>

      <PermanentDeletePatientModal
        open={Boolean(deleteTarget)}
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={(result, target) => {
          setDeleteTarget(null);
          if (viewingDetail?.archive.patientId === target.patientId) {
            setViewingDetail(null);
            setArchivedFinance(null);
          }
          setWarning(null);
          setError(null);
          setNotice(
            formatPermanentDeleteSummary(
              result,
              target.patientName,
              target.patientId,
            ),
          );
          void loadArchives();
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
            pendingRestore: null,
          })
        }
        onRetry={async () => {
          const snapshot = busyState.pendingRestore;
          setBusyState({
            open: false,
            retryAfterSeconds: 30,
            activeOperation: null,
            pendingRestore: null,
          });
          if (snapshot) {
            await handleConfirmRestore(snapshot);
          }
        }}
      />
    </div>
  );
}
