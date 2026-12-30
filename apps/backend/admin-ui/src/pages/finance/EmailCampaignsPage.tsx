import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Eye,
  MailPlus,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Send,
  Trash2,
} from 'lucide-react';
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
  createEmailCampaign,
  deleteQueuedEmailCampaign,
  fetchEmailCampaigns,
  fetchInvoiceBatches,
  previewBatchEmailRecipients,
  retryFailedEmailCampaign,
  sendEmailCampaign,
} from '@/lib/api-client';
import { formatIstDate, formatIstDateTime } from '@/lib/ist-date';
import type {
  BatchRecipientPreviewResponse,
  EmailCampaignStatus,
  EmailCampaignSummaryView,
  InvoiceBatchSummaryView,
} from '@/types/step42b';

const SELECT_CLASSES =
  'h-10 w-full max-w-full min-w-0 truncate rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none';

function campaignBadgeVariant(status: EmailCampaignStatus) {
  if (status === 'COMPLETED') return 'success' as const;
  if (status === 'FAILED' || status === 'PARTIAL_FAILURE') return 'danger' as const;
  if (status === 'PROCESSING') return 'warning' as const;
  return 'neutral' as const;
}

function formatBatchScopeLabel(input: {
  batchType?: string | null;
  billingYearMonth?: string | null;
  periodType?: string | null;
  triggerSource: 'CRON' | 'MANUAL' | 'DISCHARGE';
}): string {
  const ym = input.billingYearMonth ? ` (${input.billingYearMonth})` : '';
  if (input.batchType === 'MONTHLY_SCHEDULED') {
    return `Auto Monthly${ym}`;
  }
  if (input.batchType === 'MONTHLY_MANUAL') {
    return `Manual Monthly${ym}`;
  }
  if (
    input.batchType === 'DISCHARGE_SETTLEMENT' ||
    input.periodType === 'DISCHARGE_FINAL' ||
    input.triggerSource === 'DISCHARGE'
  ) {
    return 'Discharge Final';
  }
  const periodLabel =
    input.periodType === 'CUSTOM'
      ? 'Custom Range'
      : input.periodType === 'OVERALL'
        ? 'Overall'
        : input.periodType === 'MONTHLY'
          ? 'Monthly'
          : input.periodType || 'Custom';
  return `Individual (${periodLabel})${ym}`;
}

function formatBatchOptionLabel(
  batch: InvoiceBatchSummaryView,
  index: number,
): string {
  const latestPrefix = index === 0 ? '[Latest] ' : '';
  const createdLabel = formatIstDateTime(batch.createdAt);
  const scope = formatBatchScopeLabel({
    batchType: batch.batchType,
    billingYearMonth: batch.billingYearMonth,
    periodType: batch.periodType,
    triggerSource: batch.triggerSource,
  });

  const dateRange = `${formatIstDate(batch.periodStart)} → ${formatIstDate(batch.periodEnd)}`;
  const targetParts = [
    batch.patientName
      ? batch.patientId
        ? `${batch.patientName} (${batch.patientId})`
        : batch.patientName
      : `${String(batch.totalPatients)} patient(s)`,
    batch.statementNumber ?? null,
  ].filter(Boolean);

  return `${latestPrefix}${createdLabel} · ${scope} · ${targetParts.join(' · ')} · ${dateRange} · ${batch.status} (${String(batch.completedCount)}/${String(batch.totalPatients)} ready) · #${batch.id.slice(0, 8)}`;
}

function formatCampaignTitle(camp: EmailCampaignSummaryView): string {
  const scope = formatBatchScopeLabel({
    batchType: camp.batchType,
    billingYearMonth: camp.billingYearMonth,
    periodType: camp.periodType,
    triggerSource: camp.triggerSource,
  });
  if (camp.patientName) {
    return `${scope} — ${camp.patientName}`;
  }
  return `${scope} — ${String(camp.totalRecipients)} Recipient(s)`;
}

export function EmailCampaignsPage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canSend = hasPermission('finance:email:send');
  const canRetry = hasPermission('finance:jobs:retry');

  const [campaigns, setCampaigns] = React.useState<EmailCampaignSummaryView[]>(
    [],
  );
  const [batches, setBatches] = React.useState<InvoiceBatchSummaryView[]>([]);
  const [selectedBatchId, setSelectedBatchId] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [preview, setPreview] =
    React.useState<BatchRecipientPreviewResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [quotaRefreshKey, setQuotaRefreshKey] = React.useState(0);
  const [confirmAction, setConfirmAction] = React.useState<{
    label: string;
    run: () => void;
  } | null>(null);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [campRes, batchRes] = await Promise.all([
        fetchEmailCampaigns({ page, limit: 5 }),
        fetchInvoiceBatches({ page: 1, limit: 25 }),
      ]);
      setCampaigns(campRes.data.items);
      setTotalPages(Math.max(1, campRes.data.meta.totalPages || 1));
      setBatches(batchRes.data.items);
      const firstBatchId = batchRes.data.items[0]?.id ?? '';
      if (firstBatchId) {
        setSelectedBatchId((prev) => prev || firstBatchId);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load guardian email campaigns.',
      );
    } finally {
      setLoading(false);
    }
  }, [page]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handlePreviewRecipients() {
    if (!selectedBatchId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await previewBatchEmailRecipients(selectedBatchId);
      setPreview(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to preview eligible batch recipients.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateCampaign() {
    if (!selectedBatchId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await createEmailCampaign(selectedBatchId);
      setNotice(
        `${res.created ? 'Created' : 'Existing'} campaign (${String(res.verifiedRecipients)} verified eligible, ${String(res.excludedRecipients)} excluded).`,
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to create email campaign.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSendCampaign(campaignId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await sendEmailCampaign(campaignId);
      setNotice(
        `Queued count: ${String(res.pendingCount)}. ${res.dispatch?.message ?? ''}`,
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to dispatch email campaign.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryFailed(campaignId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await retryFailedEmailCampaign(campaignId);
      const skippedNote =
        res.skippedSupersededCount && res.skippedSupersededCount > 0
          ? ` Skipped ${String(res.skippedSupersededCount)} superseded/purged job(s) — resend from Delivery Logs to send the latest READY version.`
          : '';
      setNotice(
        `Re-queued ${String(res.retriedCount)} failed email delivery job(s).${skippedNote} ${res.dispatch?.message ?? ''}`.trim(),
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to retry failed email deliveries.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveQueuedCampaign(camp: EmailCampaignSummaryView) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await deleteQueuedEmailCampaign(camp.id);
      setNotice(
        `Removed queued campaign (${camp.billingYearMonth || 'Custom'}) and cancelled ${String(res.removedDeliveriesCount)} pending email job(s).`,
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to remove queued email campaign.',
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
            Guardian Email Campaigns
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Strictly delivers attached PDF statements only to Admin-verified,
            non-excluded guardian addresses within Resend daily quotas.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void loadData()}
          disabled={loading}
        >
          <RefreshCw className="h-4 w-4" />
          <span>Refresh</span>
        </Button>
      </div>

      <FinanceSubNav />
      <ResendQuotaBanner refreshKey={quotaRefreshKey} />

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* Create / Preview Campaign Panel */}
      <Card>
        <CardHeader className="border-b border-[#F1F5F4] pb-3">
          <CardTitle className="text-base">
            Preview Recipients &amp; Create Batch Campaign
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3 pt-4">
          <div className="w-full min-w-0 flex-1 sm:min-w-[320px]">
            <select
              aria-label="Select invoice batch"
              className={SELECT_CLASSES}
              value={selectedBatchId}
              onChange={(e) => {
                setSelectedBatchId(e.target.value);
                setPreview(null);
              }}
            >
              {batches.length === 0 ? (
                <option value="">No invoice batches available</option>
              ) : (
                batches.map((b, idx) => (
                  <option key={b.id} value={b.id}>
                    {formatBatchOptionLabel(b, idx)}
                  </option>
                ))
              )}
            </select>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={!selectedBatchId || busy}
            onClick={() => void handlePreviewRecipients()}
          >
            <Eye className="h-4 w-4" />
            <span>Preview Recipient List</span>
          </Button>
          {canSend ? (
            <Button
              type="button"
              disabled={!selectedBatchId || busy}
              onClick={() =>
                setConfirmAction({
                  label: 'Create guardian email campaign from selected batch',
                  run: () => void handleCreateCampaign(),
                })
              }
            >
              <MailPlus className="h-4 w-4" />
              <span>Create Campaign</span>
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {preview ? (
        <Card className="border-[#1E5F5B]/40 bg-[#F8FAF9]">
          <CardHeader className="flex flex-row items-center justify-between border-b border-[#D8E3E1] pb-3">
            <CardTitle className="text-base">
              Recipient Eligibility Preview — Verified: {preview.verifiedRecipients} /{' '}
              Excluded: {preview.excludedRecipients}
            </CardTitle>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setPreview(null)}
            >
              Close
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D8E3E1] bg-white font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    <th className="px-4 py-2.5">Statement #</th>
                    <th className="px-4 py-2.5">Patient</th>
                    <th className="px-4 py-2.5">Guardian Email</th>
                    <th className="px-4 py-2.5">Eligibility</th>
                    <th className="px-4 py-2.5">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8E3E1]/50 bg-white">
                  {preview.items.map((item) => (
                    <tr key={item.statementId}>
                      <td className="px-4 py-2.5 font-mono">
                        {item.statementNumber}
                      </td>
                      <td className="px-4 py-2.5 font-medium">
                        {item.patientName}
                      </td>
                      <td className="px-4 py-2.5 text-[#4A5D5B]">
                        {item.guardianEmail || '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant={item.eligible ? 'success' : 'warning'}>
                          {item.eligible ? 'ELIGIBLE' : item.exclusionCode}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-[#4A5D5B]">
                        {item.eligible
                          ? 'Verified & READY PDF'
                          : item.exclusionReason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Campaigns Table */}
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F4] pb-3">
          <CardTitle className="text-base">Statement Email Campaigns</CardTitle>
          <span className="text-xs text-[#4A5D5B]">
            Showing 5 campaigns per page · completed campaigns older than 6
            months are automatically pruned
          </span>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                  <th className="px-4 py-3">Period / Source</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Verified / Excluded</th>
                  <th className="px-4 py-3 text-right">Pending</th>
                  <th className="px-4 py-3 text-right">Accepted / Delivered</th>
                  <th className="px-4 py-3 text-right">Failed / Bounced</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F4]">
                {campaigns.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-[#4A5D5B]"
                    >
                      {loading
                        ? 'Loading campaigns...'
                        : 'No email campaigns created yet.'}
                    </td>
                  </tr>
                ) : (
                  campaigns.map((camp, idx) => (
                    <tr key={camp.id} className="hover:bg-[#F8FAF9]">
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#1A2423]">
                          <span>{formatCampaignTitle(camp)}</span>
                          {page === 1 && idx === 0 ? (
                            <Badge variant="brand">Latest</Badge>
                          ) : null}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#4A5D5B]">
                          Created {formatIstDateTime(camp.createdAt)} ·{' '}
                          {camp.triggerSource}
                          {camp.periodStart && camp.periodEnd
                            ? ` · ${formatIstDate(camp.periodStart)} → ${formatIstDate(camp.periodEnd)}`
                            : ''}
                          {camp.statementNumber
                            ? ` · ${camp.statementNumber}`
                            : ''}
                          {' · '}
                          <span className="font-mono">
                            #{camp.id.slice(0, 8)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={campaignBadgeVariant(camp.status)}>
                          {camp.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {camp.verifiedRecipients} / {camp.excludedRecipients}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {camp.pendingCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[#065F46] tabular-nums">
                        {camp.acceptedCount} / {camp.deliveredCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[#991B1B] tabular-nums">
                        {camp.failedCount} / {camp.bouncedCount}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {canSend &&
                          (camp.pendingCount > 0 || camp.verifiedRecipients > 0) ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                setConfirmAction({
                                  label:
                                    camp.pendingCount > 0
                                      ? `Send campaign (${camp.billingYearMonth || 'Custom'}) to ${String(camp.pendingCount)} guardian(s)`
                                      : `Re-dispatch campaign (${camp.billingYearMonth || 'Custom'}) emails freshly to verified guardian(s)`,
                                  run: () => void handleSendCampaign(camp.id),
                                })
                              }
                            >
                              <Send className="h-3.5 w-3.5" />
                              <span>
                                {camp.pendingCount > 0
                                  ? 'Send Campaign'
                                  : 'Send Again'}
                              </span>
                            </Button>
                          ) : null}
                          {canRetry && camp.failedCount > 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() =>
                                setConfirmAction({
                                  label: `Retry failed deliveries (${String(camp.failedCount)})`,
                                  run: () => void handleRetryFailed(camp.id),
                                })
                              }
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Retry Failed</span>
                            </Button>
                          ) : null}
                          {canSend &&
                          camp.status !== 'COMPLETED' &&
                          camp.status !== 'PARTIAL_FAILURE' &&
                          camp.status !== 'PROCESSING' &&
                          !camp.hasProviderAccepted &&
                          camp.acceptedCount === 0 &&
                          camp.deliveredCount === 0 &&
                          camp.bouncedCount === 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              className="border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEF2F2]"
                              onClick={() =>
                                setConfirmAction({
                                  label: `Remove queued email campaign (${camp.billingYearMonth || 'Custom'}) and cancel its unsent deliveries`,
                                  run: () => void handleRemoveQueuedCampaign(camp),
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Remove</span>
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              navigate(
                                `/finance/delivery-logs?campaignId=${encodeURIComponent(camp.id)}`,
                              )
                            }
                          >
                            <ScrollText className="h-3.5 w-3.5" />
                            <span>View Logs</span>
                          </Button>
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
      <ExpensiveActionConfirmModal
        open={confirmAction !== null}
        actionLabel={confirmAction?.label}
        onConfirm={() => confirmAction?.run()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
