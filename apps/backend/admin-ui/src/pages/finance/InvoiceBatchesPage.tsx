import * as React from 'react';
import { CalendarClock, Eye, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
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
import { formatIstDate } from '@/lib/ist-date';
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
  const [selectedBatch, setSelectedBatch] =
    React.useState<InvoiceBatchDetailView | null>(null);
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
        page: 1,
        limit: 25,
        status: statusFilter,
      });
      setItems(res.data.items);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load invoice batches.',
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  React.useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  async function handleInspectBatch(batchId: string) {
    setError(null);
    try {
      const detail = await fetchInvoiceBatchDetail(batchId);
      setSelectedBatch(detail);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load invoice batch details.',
      );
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
        `Deleted pending batch ${batch.id.slice(0, 8)}… and removed ${String(res.removedJobsCount)} queued job(s).`,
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
        <CardHeader className="flex flex-row items-center justify-between border-b border-[#F1F5F4] pb-3">
          <CardTitle className="text-base">Statement Batches</CardTitle>
          <select
            aria-label="Filter batches by status"
            className={SELECT_CLASSES}
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as StatementBatchStatus | '')
            }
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
                        </div>
                        <div className="text-[11px] text-[#4A5D5B]">
                          {batch.batchType} · {formatIstDate(batch.periodStart)} →{' '}
                          {formatIstDate(batch.periodEnd)}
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
                            onClick={() => void handleInspectBatch(batch.id)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>View Batch</span>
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
                          {canGenerate && batch.status === 'PENDING' ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              className="border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEF2F2]"
                              onClick={() =>
                                setConfirmAction({
                                  label: `Delete pending batch ${batch.id.slice(0, 8)}… from queue`,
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
        </CardContent>
      </Card>

      {selectedBatch ? (
        <Card className="border-[#1E5F5B]/40">
          <CardHeader className="flex flex-row items-center justify-between border-b border-[#F1F5F4] pb-3">
            <CardTitle className="text-base">
              Batch Jobs — {selectedBatch.billingYearMonth || selectedBatch.batchType}{' '}
              ({selectedBatch.jobs.length})
            </CardTitle>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedBatch(null)}
            >
              Close
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    <th className="px-4 py-2.5">Statement #</th>
                    <th className="px-4 py-2.5">Patient</th>
                    <th className="px-4 py-2.5">Job Status</th>
                    <th className="px-4 py-2.5">Artifact</th>
                    <th className="px-4 py-2.5 text-right">Attempts</th>
                    <th className="px-4 py-2.5">Last Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F4]">
                  {selectedBatch.jobs.map((job) => (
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
                      <td className="px-4 py-2.5 text-[#991B1B]">
                        {job.lastError || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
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
