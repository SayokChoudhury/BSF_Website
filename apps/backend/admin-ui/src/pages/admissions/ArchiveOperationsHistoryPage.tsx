import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  History,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  ApiClientError,
  fetchArchiveOperationDetail,
  fetchArchiveOperations,
} from '@/lib/api-client';
import { formatIstDate, formatIstDateTime } from '@/lib/ist-date';
import type {
  ArchiveOperationDetailView,
  ArchiveOperationListItemView,
  ArchiveOperationStatus,
  ArchiveOperationType,
} from '@/types/step42b';

const OPERATION_TYPE_LABELS: Record<ArchiveOperationType, string> = {
  ARCHIVE: 'Archive',
  EXACT_RESTORE: 'Exact Restore',
  READMISSION_RESTORE: 'Readmission',
  B2_CLEANUP: 'B2 Cleanup',
  RECONCILE: 'Reconcile',
};

function statusBadgeVariant(status: ArchiveOperationStatus) {
  if (status === 'COMPLETED' || status === 'ARCHIVED' || status === 'RESTORED') {
    return 'success' as const;
  }
  if (status === 'FAILED') {
    return 'danger' as const;
  }
  if (
    status === 'CLEANUP_PENDING' ||
    status === 'RESTORE_PENDING' ||
    status === 'PROCESSING'
  ) {
    return 'warning' as const;
  }
  return 'neutral' as const;
}

export function ArchiveOperationsHistoryPage() {
  const [search, setSearch] = React.useState('');
  const [appliedSearch, setAppliedSearch] = React.useState('');
  const [operationType, setOperationType] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');
  const [page, setPage] = React.useState(1);

  const [items, setItems] = React.useState<ArchiveOperationListItemView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] =
    React.useState<ArchiveOperationDetailView | null>(null);
  const [loadingDetail, setLoadingDetail] = React.useState(false);

  const loadOperations = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchArchiveOperations({
        page,
        limit: 20,
        search: appliedSearch || undefined,
        operationType: operationType || undefined,
        status: status || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      });
      setItems(res.items);
      setMeta(res.meta);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load Archive & Restore Operation History.',
      );
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, operationType, status, fromDate, toDate]);

  React.useEffect(() => {
    void loadOperations();
  }, [loadOperations]);

  async function handleViewDetail(operationId: string) {
    setLoadingDetail(true);
    setError(null);
    try {
      const detail = await fetchArchiveOperationDetail(operationId);
      setSelectedDetail(detail);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load operation details.',
      );
    } finally {
      setLoadingDetail(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#1A2423]">
            <History className="h-6 w-6 text-[#1E5F5B]" />
            <span>Archive &amp; Restore Operation History</span>
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Audit log of every Archive, Exact Restore, Readmission, and Backblaze
            B2 cleanup operation. History persists even after encrypted B2
            archives are deleted upon verified restoration.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadOperations()}
          >
            <RefreshCw className="h-4 w-4" />
            <span>Refresh</span>
          </Button>
          <Link
            to="/admissions/archives"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#D8E3E1] bg-white px-3 text-xs font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Admission Archive</span>
          </Link>
        </div>
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}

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
                htmlFor="ops-search"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Patient Name or ID
              </label>
              <Input
                id="ops-search"
                placeholder="e.g. Rahul or BSF-PAT-..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="ops-type"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Operation Type
              </label>
              <select
                id="ops-type"
                value={operationType}
                onChange={(e) => {
                  setOperationType(e.target.value);
                  setPage(1);
                }}
                className="h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423]"
              >
                <option value="">All Types</option>
                <option value="ARCHIVE">Archive</option>
                <option value="EXACT_RESTORE">Exact Restore</option>
                <option value="READMISSION_RESTORE">Readmission</option>
                <option value="B2_CLEANUP">B2 Cleanup</option>
                <option value="RECONCILE">Reconcile</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="ops-status"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                Status
              </label>
              <select
                id="ops-status"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
                className="h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423]"
              >
                <option value="">All Statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="PROCESSING">PROCESSING</option>
                <option value="ARCHIVED">ARCHIVED</option>
                <option value="RESTORE_PENDING">RESTORE_PENDING</option>
                <option value="RESTORED">RESTORED</option>
                <option value="CLEANUP_PENDING">CLEANUP_PENDING</option>
                <option value="COMPLETED">COMPLETED</option>
                <option value="FAILED">FAILED</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="ops-from"
                className="mb-1 block text-xs font-medium text-[#4A5D5B]"
              >
                From Date
              </label>
              <Input
                id="ops-from"
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="ops-to"
                  className="mb-1 block text-xs font-medium text-[#4A5D5B]"
                >
                  To Date
                </label>
                <Input
                  id="ops-to"
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <Button type="submit" disabled={loading} className="shrink-0">
                <Search className="h-4 w-4" />
                <span className="sr-only">Search</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {selectedDetail ? (
        <Card className="border-[#1E5F5B] bg-white">
          <CardHeader className="flex flex-row items-center justify-between border-b border-[#D8E3E1] pb-3">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <span>
                  {OPERATION_TYPE_LABELS[selectedDetail.operationType]} —{' '}
                  {selectedDetail.patientName}
                </span>
                <Badge variant="brand">{selectedDetail.patientId}</Badge>
                {selectedDetail.episodeSequence ? (
                  <Badge variant="neutral">
                    Episode #{selectedDetail.episodeSequence}
                  </Badge>
                ) : null}
                <Badge variant={statusBadgeVariant(selectedDetail.status)}>
                  {selectedDetail.status}
                </Badge>
              </CardTitle>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                Operation ID: <code>{selectedDetail.id}</code> · Stage:{' '}
                <code>{selectedDetail.stage}</code>
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedDetail(null)}
            >
              <X className="h-4 w-4" />
              <span>Close</span>
            </Button>
          </CardHeader>
          <CardContent className="space-y-4 pt-4 text-xs">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  Initiated By
                </p>
                <p className="mt-0.5 text-[#1A2423]">
                  {selectedDetail.initiatedByEmail ?? 'System Worker'}
                </p>
              </div>
              <div className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  Initiated At
                </p>
                <p className="mt-0.5 text-[#1A2423]">
                  {formatIstDateTime(selectedDetail.initiatedAt)}
                </p>
              </div>
              <div className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  Last Attempt
                </p>
                <p className="mt-0.5 text-[#1A2423]">
                  {formatIstDateTime(selectedDetail.lastAttemptAt)}
                </p>
              </div>
              <div className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  Completed At
                </p>
                <p className="mt-0.5 text-[#1A2423]">
                  {formatIstDateTime(selectedDetail.completedAt)}
                </p>
              </div>
              <div className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  Retries
                </p>
                <p className="mt-0.5 font-mono text-[#1A2423]">
                  {selectedDetail.retryCount} / {selectedDetail.maxAttempts}
                </p>
              </div>
              <div className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  B2 Upload Status
                </p>
                <p className="mt-0.5 font-mono text-[#1A2423]">
                  {selectedDetail.b2UploadStatus ?? '—'}
                </p>
              </div>
              <div className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  B2 Delete Status
                </p>
                <p className="mt-0.5 font-mono text-[#1A2423]">
                  {selectedDetail.b2DeleteStatus ?? '—'}
                </p>
              </div>
              <div className="rounded border border-[#F1F5F4] bg-[#F8FAF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  Database Status
                </p>
                <p className="mt-0.5 font-mono text-[#1A2423]">
                  {selectedDetail.dbStatus ?? '—'}
                </p>
              </div>
            </div>

            {selectedDetail.readmissionDate ? (
              <div className="rounded border border-[#D8E3E1] bg-[#EEF4F3] p-2.5 text-[#1A2423]">
                <strong>Selected Readmission Date:</strong>{' '}
                <span className="font-mono">
                  {formatIstDate(selectedDetail.readmissionDate)}
                </span>
              </div>
            ) : null}

            {selectedDetail.failureReason ? (
              <Alert variant="destructive">
                <span>
                  <strong>Failure Reason:</strong> {selectedDetail.failureReason}
                </span>
              </Alert>
            ) : null}

            {selectedDetail.orphanedB2Keys.length > 0 ? (
              <div className="rounded border border-[#F59E0B] bg-[#FEF3C7] p-3 text-[#92400E]">
                <p className="font-semibold">Orphaned B2 Keys Tracked for Cleanup</p>
                <ul className="mt-1 list-inside list-disc font-mono text-[11px]">
                  {selectedDetail.orphanedB2Keys.map((key) => (
                    <li key={key}>{key}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {selectedDetail.metadataJson ? (
              <div className="rounded border border-[#D8E3E1] bg-[#F8FAF9] p-3">
                <p className="mb-1 text-[10px] font-semibold uppercase text-[#4A5D5B]">
                  Operation Metadata
                </p>
                <pre className="max-h-48 overflow-auto font-mono text-[11px] text-[#1A2423]">
                  {JSON.stringify(selectedDetail.metadataJson, null, 2)}
                </pre>
              </div>
            ) : null}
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
                  <th className="px-4 py-3">Operation</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Admin</th>
                  <th className="px-4 py-3">Retries</th>
                  <th className="px-4 py-3">B2 Up / Del</th>
                  <th className="px-4 py-3">Initiated</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F4]">
                {items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-4 py-8 text-center text-[#4A5D5B]"
                    >
                      {loading
                        ? 'Loading operation history...'
                        : 'No archive or restore operations matched the current filter.'}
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
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#1A2423]">
                          {OPERATION_TYPE_LABELS[row.operationType]}
                        </div>
                        {row.readmissionDate ? (
                          <div className="font-mono text-[11px] text-[#4A5D5B]">
                            Date: {formatIstDate(row.readmissionDate)}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={statusBadgeVariant(row.status)}>
                          {row.status}
                        </Badge>
                        {row.failureReason ? (
                          <div className="mt-1 max-w-[200px] truncate text-[11px] text-[#B91C1C]">
                            {row.failureReason}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-[#4A5D5B]">
                        {row.initiatedByEmail ?? 'System'}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#4A5D5B]">
                        {row.retryCount}/{row.maxAttempts}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#4A5D5B]">
                        <div>U: {row.b2UploadStatus ?? '—'}</div>
                        <div>D: {row.b2DeleteStatus ?? '—'}</div>
                      </td>
                      <td className="px-4 py-3 text-[11px] text-[#4A5D5B]">
                        <div>{formatIstDateTime(row.initiatedAt)}</div>
                        {row.completedAt ? (
                          <div className="text-[#1E5F5B]">
                            Done: {formatIstDateTime(row.completedAt)}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={loadingDetail}
                          onClick={() => void handleViewDetail(row.id)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Inspect</span>
                        </Button>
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
    </div>
  );
}
