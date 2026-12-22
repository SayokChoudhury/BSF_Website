import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Eye,
  IndianRupee,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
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
import type {
  AdmissionArchiveDetailResponse,
  AdmissionArchiveListItemView,
  ArchivedFinanceLedgerResponse,
} from '@/types/step42b';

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
  const canRestore = hasPermission('admission:archive:restore');
  const canViewFinance = hasPermission('finance:read');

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
  const [restoreTarget, setRestoreTarget] =
    React.useState<AdmissionArchiveListItemView | null>(null);
  const [restoreAsReadmission, setRestoreAsReadmission] = React.useState(true);
  const [restoring, setRestoring] = React.useState(false);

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
          : 'Failed to decrypt archived patient dossier.',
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

  async function handleConfirmRestore() {
    if (!restoreTarget) return;
    setRestoring(true);
    setError(null);
    setWarning(null);
    setNotice(null);
    const mode = restoreAsReadmission ? 'readmission' : 'exact';
    try {
      const res = await restoreAdmissionArchive(restoreTarget.id, { mode });
      setRestoreTarget(null);
      if (viewingDetail?.archive.id === restoreTarget.id) {
        setViewingDetail(null);
      }
      if (res.b2CleanupWarning) {
        setWarning(res.b2CleanupWarning);
      } else {
        setNotice(
          res.alreadyRestored
            ? `"${res.patientName}" (${res.patientId}) was already restored in active Admissions.`
            : res.mode === 'exact'
              ? `Restored "${res.patientName}" (${res.patientId}) exact archived snapshot into active Admissions and permanently deleted the B2 archive after verification.`
              : `Restored "${res.patientName}" (${res.patientId}) as Admitted (${res.admissionDate ?? 'today'}) with previous treatment details appended to #06 Discharge Information, prior discharge fields cleared, and the B2 archive permanently deleted.`,
        );
      }
      await loadArchives();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to restore archived admission.',
      );
      setRestoreTarget(null);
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
            Read-only viewer for discharged dossiers stored encrypted (
            <code>.sql.zst.enc</code> + paired sidecar) in private Backblaze B2.
            Viewing never modifies active database tables; Restore verifies
            checksums before re-inserting into PostgreSQL.
          </p>
        </div>
        <Link
          to="/admissions"
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#D8E3E1] bg-white px-3 text-xs font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
        >
          <ChevronLeft className="h-4 w-4" />
          <span>Active Admissions</span>
        </Link>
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
          <CardHeader className="flex flex-row items-center justify-between border-b border-[#D8E3E1] pb-3">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <span>
                  Read-Only Decrypted Dossier: {viewingDetail.archive.patientName}
                </span>
                <Badge variant="brand">{viewingDetail.archive.patientId}</Badge>
                <Badge variant="neutral">{viewingDetail.source}</Badge>
              </CardTitle>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                Admitted {viewingDetail.archive.admissionDate} · Discharged{' '}
                {viewingDetail.archive.dischargeDate}
                {viewingDetail.archivedAtIso
                  ? ` · Archived ${new Date(viewingDetail.archivedAtIso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`
                  : ''}
              </p>
            </div>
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
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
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
                    Backblaze B2 (<code>finance-ledger.json.enc</code>).
                    {viewingDetail.liveTransactionsCount === 0
                      ? ' Live PostgreSQL totals above show ₹0 because prior ledger rows were cleaned after B2 verification.'
                      : ''}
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
                    Exported{' '}
                    {new Date(archivedFinance.exportedAtIso).toLocaleString(
                      'en-IN',
                      { timeZone: 'Asia/Kolkata' },
                    )}{' '}
                    · {archivedFinance.transactions.length} tx ·{' '}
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
                              {String(tx.transactionDate ?? '').slice(0, 10) ||
                                '—'}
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
                                  return `#${idx + 1}: ${String(period.admissionDate ?? '')} → ${String(period.dischargeDate ?? '')}${days}${reason}`;
                                }
                                return String(entry);
                              })
                              .join('\n')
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
                      colSpan={5}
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
                      <td className="px-4 py-3 text-[#4A5D5B]">
                        <div>{row.guardianName ?? '—'}</div>
                        <div className="font-mono text-[11px]">
                          {row.guardianPhoneNumber ?? '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#4A5D5B] tabular-nums">
                        {row.admissionDate} → {row.dischargeDate}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={archiveStatusBadgeVariant(row.archiveStatus)}
                        >
                          {row.archiveStatus}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={loadingDetail}
                            onClick={() => void handleInspect(row.id)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>View Dossier</span>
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
                              onClick={() => {
                                setRestoreAsReadmission(true);
                                setRestoreTarget(row);
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Restore</span>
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
        actionLabel={
          restoreTarget
            ? restoreAsReadmission
              ? `Re-admit & restore "${restoreTarget.patientName}" (${restoreTarget.patientId}) as Admitted with today's date, append previous treatment details to #06 Discharge Information, clear prior discharge fields, and delete the B2 archive after verification`
              : `Restore exact archived snapshot for "${restoreTarget.patientName}" (${restoreTarget.patientId}) into active PostgreSQL Admissions and delete the B2 archive after verification`
            : undefined
        }
        onCancel={() => setRestoreTarget(null)}
        onConfirm={() => void handleConfirmRestore()}
      >
        <label
          htmlFor="restore-as-readmission"
          className="flex cursor-pointer items-start gap-2 rounded-md border border-[#D8E3E1] bg-[#F8FAF9] p-2.5 text-xs text-[#1A2423]"
        >
          <input
            id="restore-as-readmission"
            type="checkbox"
            checked={restoreAsReadmission}
            onChange={(e) => setRestoreAsReadmission(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[#1E5F5B]"
          />
          <span>
            <strong className="block font-semibold">
              Readmission (reset #06 &amp; set Admitted)
            </strong>
            <span className="text-[#4A5D5B]">
              Uncheck only to restore the exact archived snapshot (e.g., after an accidental archive).
            </span>
          </span>
        </label>
      </ExpensiveActionConfirmModal>
    </div>
  );
}
