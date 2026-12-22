import * as React from 'react';
import { CalendarClock, Eye, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { ExpensiveActionConfirmModal } from '@/components/finance/ExpensiveActionConfirmModal';
import { FinanceSubNav } from '@/components/finance/FinanceSubNav';
import { ResendQuotaBanner } from '@/components/finance/ResendQuotaBanner';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  deletePendingInvoiceBatch,
  fetchInvoiceBatchDetail,
  fetchInvoiceBatches,
  retryFailedInvoiceBatch,
  triggerMonthlyInvoiceBatch,
} from '@/lib/api-client';
import { formatIstDate, formatIstDateTime } from '@/lib/ist-date';
import type {
  InvoiceBatchDetailView,
  InvoiceBatchSummaryView,
  StatementBatchStatus,
} from '@/types/step42b';

const SELECT_CLASSES =
  'h-9 rounded-md border border-[#D8E3E1] bg-white px-3 text-xs text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none';

function batchStatusVariant(status: StatementBatchStatus) {
  if (status === 'COMPLETED') return 'success' as const;
  if (status === 'FAILED' || status === 'PARTIAL_FAILURE') return 'danger' as const;
  if (status === 'PROCESSING') return 'warning' as const;
  return 'neutral' as const;
}

export function InvoiceBatchesPage() {
  const { hasPermission } = useAuth();
  const canGenerate = hasPermission('finance:statements:generate');
  const canRetry = hasPermission('finance:jobs:retry');

  const [items, setItems] = React.useState<InvoiceBatchSummaryView[]>([]);
  const [statusFilter, setStatusFilter] = React.useState<StatementBatchStatus | ''>('');
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [selectedBatch, setSelectedBatch] =
    React.useState<InvoiceBatchDetailView | null>(null);
  const [inspectingBatchId, setInspectingBatchId] = React.useState<
    string | null
  >(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [quotaRefreshKey, setQuotaRefreshKey] = React.useState(0);
  const [confirmAction, setConfirmAction] = React.useState<{
    label: string;
    run: () => void;
  } | null>(null);

  const loadBatches = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchInvoiceBatches({
        page,
        limit: 5,
        status: statusFilter,
      });
      setItems(res.data.items);
      setTotalPages(Math.max(1, res.data.meta.totalPages || 1));
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load invoice batches.',
      );
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  React.useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  React.useEffect(() => {
    if (!selectedBatch || confirmAction !== null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedBatch(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedBatch, confirmAction]);

  async function handleInspectBatch(batchId: string) {
    setError(null);
    setInspectingBatchId(batchId);
    try {
      const detail = await fetchInvoiceBatchDetail(batchId);
      setSelectedBatch(detail);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load invoice batch details.',
      );
    } finally {
      setInspectingBatchId(null);
    }
  }

  async function handleRetryFailed(batchId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await retryFailedInvoiceBatch(batchId);
      setNotice(
        `Reset ${String(res.retriedCount)} failed job(s) back to PENDING. ${res.dispatch?.message ?? ''}`,
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadBatches();
      if (selectedBatch?.id === batchId) {
        await handleInspectBatch(batchId);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to retry failed batch jobs.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePendingBatch(batch: InvoiceBatchSummaryView) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await deletePendingInvoiceBatch(batch.id);
      if (selectedBatch?.id === batch.id) {
        setSelectedBatch(null);
      }
      setNotice(
        `Deleted batch ${batch.id.slice(0, 8)}… (${batch.status}) and removed ${String(res.removedJobsCount)} job(s).`,
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadBatches();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to delete pending invoice batch.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleTriggerMonthly() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await triggerMonthlyInvoiceBatch({ dispatchWorker: true });
      setNotice(
        `Batch ${res.billingYearMonth} (${res.batchId.slice(0, 8)}…): ${String(res.totalQueuedJobs)} verified-guardian jobs queued. ${res.dispatch?.message ?? ''}`,
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadBatches();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to trigger previous-month batch.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1A2423]">
            Invoice Generation Batches &amp; Queue
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Monitor PostgreSQL background job batches, lock recovery, and trigger
            off-VPS GitHub PDF workers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadBatches()}
            disabled={loading}
          >
            <RefreshCw className="h-4 w-4" />
            <span>Refresh</span>
          </Button>
          {canGenerate ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                setConfirmAction({
                  label: 'Run Previous Month Batch (verified guardians only)',
                  run: () => void handleTriggerMonthly(),
                })
              }
            >
              <CalendarClock className="h-4 w-4" />
              <span>Run Previous Month Batch</span>
            </Button>
          ) : null}
        </div>
      </div>

      <FinanceSubNav />
      <ResendQuotaBanner refreshKey={quotaRefreshKey} />

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      <Card>
        <CardHeader className="flex flex-col gap-2 border-b border-[#F1F5F4] pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Statement Batches</CardTitle>
            <p className="mt-0.5 text-xs text-[#4A5D5B]">
              Showing 5 entries per page (all non-completed batches plus up to 5
              latest completed batches, newest first)
            </p>
          </div>
          <select
            aria-label="Filter batches by status"
            className={SELECT_CLASSES}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as StatementBatchStatus | '');
              setPage(1);
            }}
          >
            <option value="">All Statuses</option>
            <option value="PENDING">PENDING</option>
            <option value="PROCESSING">PROCESSING</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="PARTIAL_FAILURE">PARTIAL_FAILURE</option>
            <option value="FAILED">FAILED</option>
          </select>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                  <th className="px-4 py-3">Batch</th>
                  <th className="px-4 py-3">Period / Type</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Completed</th>
                  <th className="px-4 py-3 text-right">Failed</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F4]">
                {items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-[#4A5D5B]"
                    >
                      {loading
                        ? 'Loading invoice batches...'
                        : 'No invoice batches recorded yet.'}
                    </td>
                  </tr>
                ) : (
                  items.map((batch) => (
                    <tr key={batch.id} className="hover:bg-[#F8FAF9]">
                      <td className="px-4 py-3 font-mono text-[11px] text-[#1A2423]">
                        <div>{batch.id.slice(0, 8)}…</div>
                        <div className="text-[#4A5D5B]">
                          {batch.triggerSource} · {formatIstDate(batch.createdAt)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#1A2423]">
                          {batch.billingYearMonth || 'Custom / Final'}
                          {batch.patientName ? ` · ${batch.patientName}` : ''}
                        </div>
                        <div className="text-[11px] text-[#4A5D5B]">
                          {batch.batchType} · {formatIstDate(batch.periodStart)} →{' '}
                          {formatIstDate(batch.periodEnd)}
                          {batch.statementNumber
                            ? ` · ${batch.statementNumber}`
                            : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={batchStatusVariant(batch.status)}>
                          {batch.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {batch.totalPatients}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[#065F46] tabular-nums">
                        {batch.completedCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[#991B1B] tabular-nums">
                        {batch.failedCount}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={inspectingBatchId === batch.id}
                            onClick={() => void handleInspectBatch(batch.id)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>
                              {inspectingBatchId === batch.id
                                ? 'Loading…'
                                : 'View Batch'}
                            </span>
                          </Button>
                          {canRetry && batch.failedCount > 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                setConfirmAction({
                                  label: `Retry failed jobs in batch ${batch.id.slice(0, 8)}…`,
                                  run: () => void handleRetryFailed(batch.id),
                                })
                              }
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Retry Failed</span>
                            </Button>
                          ) : null}
                          {canGenerate && batch.status !== 'COMPLETED' ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              className="border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEF2F2]"
                              onClick={() =>
                                setConfirmAction({
                                  label: `Delete ${batch.status} batch ${batch.id.slice(0, 8)}… from queue`,
                                  run: () => void handleDeletePendingBatch(batch),
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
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
          {totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-[#F1F5F4] px-4 py-3 text-xs">
              <span>
                Page {page} of {totalPages}
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {selectedBatch ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="batch-detail-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#1A2423]/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedBatch(null);
            }
          }}
        >
          <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#F1F5F4] px-5 py-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="batch-detail-modal-title"
                    className="text-base font-bold text-[#1A2423]"
                  >
                    Batch Details —{' '}
                    {selectedBatch.billingYearMonth || selectedBatch.batchType}
                  </h2>
                  <Badge variant={batchStatusVariant(selectedBatch.status)}>
                    {selectedBatch.status}
                  </Badge>
                </div>
                <p className="font-mono text-[11px] text-[#4A5D5B]">
                  ID: {selectedBatch.id} · {selectedBatch.batchType} ·{' '}
                  {selectedBatch.triggerSource}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Close batch details"
                onClick={() => setSelectedBatch(null)}
              >
                <X className="h-4 w-4" />
                <span>Close</span>
              </Button>
            </div>

            <div className="overflow-y-auto p-5 space-y-4">
              <div className="grid gap-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    Period (IST)
                  </div>
                  <div className="mt-1 font-medium text-[#1A2423]">
                    {formatIstDate(selectedBatch.periodStart)} →{' '}
                    {formatIstDate(selectedBatch.periodEnd)}
                  </div>
                </div>
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    Queue Progress
                  </div>
                  <div className="mt-1 font-mono text-[#1A2423] tabular-nums">
                    Total {selectedBatch.totalPatients} · Done{' '}
                    <span className="text-[#065F46]">
                      {selectedBatch.completedCount}
                    </span>{' '}
                    · Failed{' '}
                    <span className="text-[#991B1B]">
                      {selectedBatch.failedCount}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    Created (IST)
                  </div>
                  <div className="mt-1 text-[#1A2423]">
                    {formatIstDateTime(selectedBatch.createdAt)}
                  </div>
                </div>
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    Completed (IST)
                  </div>
                  <div className="mt-1 text-[#1A2423]">
                    {selectedBatch.completedAt
                      ? formatIstDateTime(selectedBatch.completedAt)
                      : 'Not completed yet'}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-[#D8E3E1]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                      <th className="px-4 py-2.5">Statement #</th>
                      <th className="px-4 py-2.5">Patient</th>
                      <th className="px-4 py-2.5">Job Status</th>
                      <th className="px-4 py-2.5">Artifact</th>
                      <th className="px-4 py-2.5 text-right">Attempts</th>
                      <th className="px-4 py-2.5">Worker / Next Run</th>
                      <th className="px-4 py-2.5">Last Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F4]">
                    {selectedBatch.jobs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-4 py-6 text-center text-[#4A5D5B]"
                        >
                          No invoice jobs are queued in this batch (for example,
                          no eligible verified-guardian patients matched this
                          period).
                        </td>
                      </tr>
                    ) : (
                      selectedBatch.jobs.map((job) => (
                        <tr key={job.id}>
                          <td className="px-4 py-2.5 font-mono font-semibold">
                            {job.statementNumber} (v{job.versionNumber})
                          </td>
                          <td className="px-4 py-2.5">{job.patientName}</td>
                          <td className="px-4 py-2.5">
                            <Badge
                              variant={
                                job.status === 'COMPLETED'
                                  ? 'success'
                                  : job.status === 'FAILED'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              {job.status}
                            </Badge>
                          </td>
                          <td className="px-4 py-2.5">{job.artifactStatus}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {job.attemptCount}/{job.maxAttempts}
                          </td>
                          <td className="px-4 py-2.5 text-[11px] text-[#4A5D5B]">
                            {job.status === 'COMPLETED' && job.completedAt ? (
                              <span>{formatIstDateTime(job.completedAt)}</span>
                            ) : job.workerId ? (
                              <div>
                                <div className="font-mono text-[#1A2423]">
                                  {job.workerId}
                                </div>
                                {job.lockExpiresAt ? (
                                  <div>
                                    Lock exp:{' '}
                                    {formatIstDateTime(job.lockExpiresAt)}
                                  </div>
                                ) : null}
                              </div>
                            ) : (
                              <span>
                                Next: {formatIstDateTime(job.nextRunAt)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-[#991B1B]">
                            {job.lastError || '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F1F5F4] px-5 py-3">
              {canRetry && selectedBatch.failedCount > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    setConfirmAction({
                      label: `Retry failed jobs in batch ${selectedBatch.id.slice(0, 8)}…`,
                      run: () => void handleRetryFailed(selectedBatch.id),
                    })
                  }
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Retry Failed</span>
                </Button>
              ) : null}
              {canGenerate && selectedBatch.status !== 'COMPLETED' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  className="border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEF2F2]"
                  onClick={() =>
                    setConfirmAction({
                      label: `Delete ${selectedBatch.status} batch ${selectedBatch.id.slice(0, 8)}… from queue`,
                      run: () => void handleDeletePendingBatch(selectedBatch),
                    })
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Batch</span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSelectedBatch(null)}
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      <ExpensiveActionConfirmModal
        open={confirmAction !== null}
        actionLabel={confirmAction?.label}
        onConfirm={() => confirmAction?.run()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
