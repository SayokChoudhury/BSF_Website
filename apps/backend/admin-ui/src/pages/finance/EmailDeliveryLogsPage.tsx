import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw, Repeat, Search } from 'lucide-react';
import { ExpensiveActionConfirmModal } from '@/components/finance/ExpensiveActionConfirmModal';
import { FinanceSubNav } from '@/components/finance/FinanceSubNav';
import { ResendQuotaBanner } from '@/components/finance/ResendQuotaBanner';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  authorizeManualEmailResend,
  drainQueuedEmailDeliveries,
  fetchEmailDeliveryLogs,
  fetchQueuedEmailDeliverySummary,
  type QueuedEmailDeliverySummaryResponse,
} from '@/lib/api-client';
import { formatIstDateTime } from '@/lib/ist-date';
import type {
  EmailDeliveryLogItemView,
  EmailDeliveryStatus,
} from '@/types/step42b';

const SELECT_CLASSES =
  'h-9 rounded-md border border-[#D8E3E1] bg-white px-3 text-xs text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none';

function deliveryStatusVariant(status: EmailDeliveryStatus) {
  if (status === 'DELIVERED') return 'success' as const;
  if (status === 'ACCEPTED' || status === 'SENT') return 'brand' as const;
  if (status === 'FAILED' || status === 'BOUNCED') return 'danger' as const;
  if (status === 'CANCELLED') return 'neutral' as const;
  return 'warning' as const;
}

export function EmailDeliveryLogsPage() {
  const [searchParams] = useSearchParams();
  const initialCampaignId = searchParams.get('campaignId') ?? '';

  const { hasPermission } = useAuth();
  const canResend = hasPermission('finance:email:resend');
  const canSend = hasPermission('finance:email:send');

  const [items, setItems] = React.useState<EmailDeliveryLogItemView[]>([]);
  const [queuedSummary, setQueuedSummary] =
    React.useState<QueuedEmailDeliverySummaryResponse | null>(null);
  const [campaignId, setCampaignId] = React.useState(initialCampaignId);
  const [statusFilter, setStatusFilter] = React.useState<EmailDeliveryStatus | ''>('');
  const [patientFilter, setPatientFilter] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);

  const [resendTarget, setResendTarget] =
    React.useState<EmailDeliveryLogItemView | null>(null);
  const [resendReason, setResendReason] = React.useState('');

  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [quotaRefreshKey, setQuotaRefreshKey] = React.useState(0);
  const [confirmAction, setConfirmAction] = React.useState<{
    label: string;
    run: () => void;
  } | null>(null);

  const loadLogs = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, queueRes] = await Promise.all([
        fetchEmailDeliveryLogs({
          page,
          limit: 5,
          campaignId,
          deliveryStatus: statusFilter,
          patientName: patientFilter,
        }),
        fetchQueuedEmailDeliverySummary().catch(() => null),
      ]);
      setItems(res.data.items);
      setTotalPages(Math.max(1, res.data.meta.totalPages || 1));
      if (queueRes) {
        setQueuedSummary(queueRes);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load guardian email delivery logs.',
      );
    } finally {
      setLoading(false);
    }
  }, [page, campaignId, statusFilter, patientFilter]);

  React.useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  function handleConfirmResend(e: React.FormEvent) {
    e.preventDefault();
    if (!resendTarget) return;
    const target = resendTarget;
    const reason = resendReason.trim();
    setConfirmAction({
      label: `Send ONLY 1 email: ${target.statementNumber} to ${target.recipientEmailSnapshot}`,
      run: () => void executeResend(target, reason),
    });
  }

  function handleConfirmDrainQueued() {
    if (!queuedSummary || queuedSummary.dueNowCount <= 0) return;
    setConfirmAction({
      label: `Send all ${String(queuedSummary.dueNowCount)} currently due queued email(s) across ${String(queuedSummary.distinctCampaignCount)} campaign(s)`,
      run: () => void executeDrainQueued(),
    });
  }

  async function executeDrainQueued() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await drainQueuedEmailDeliveries();
      setNotice(
        `Queued global drain for ${String(res.dueNowCount)} due email(s). ${res.dispatch?.message ?? ''}`.trim(),
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadLogs();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to dispatch queued email drain.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function executeResend(
    target: EmailDeliveryLogItemView,
    reason: string,
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authorizeManualEmailResend(target.id, reason);
      const dispatchNote = res.dispatch?.dispatched
        ? ' Email delivery worker dispatched.'
        : res.dispatch?.message
          ? ` ${res.dispatch.message}`
          : '';
      const upgradeNote = res.upgradedToLatestVersion
        ? ` Attached latest READY version${
            res.versionNumber ? ` v${String(res.versionNumber)}` : ''
          } because the original PDF was superseded or purged.`
        : '';
      setNotice(
        `Authorized audited resend sequence #${String(res.resendSequence)} for ${target.statementNumber}.${upgradeNote}${dispatchNote}`,
      );
      setResendTarget(null);
      setResendReason('');
      setQuotaRefreshKey((k) => k + 1);
      await loadLogs();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to authorize manual email resend.',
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
            Guardian Email Delivery Logs
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Immutable recipient delivery snapshots distinguishing Resend API
            acceptance (ACCEPTED) from webhook-confirmed delivery (DELIVERED).
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void loadLogs()}
          disabled={loading}
        >
          <RefreshCw className="h-4 w-4" />
          <span>Refresh</span>
        </Button>
      </div>

      <FinanceSubNav />
      <ResendQuotaBanner refreshKey={quotaRefreshKey} />

      {queuedSummary && queuedSummary.pendingOrRetryCount > 0 ? (
        <Alert variant="warning">
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <span className="text-xs">
              <strong>
                {String(queuedSummary.pendingOrRetryCount)} email
                {queuedSummary.pendingOrRetryCount === 1 ? '' : 's'}
              </strong>{' '}
              currently queued across{' '}
              <strong>
                {String(queuedSummary.distinctCampaignCount)} campaign
                {queuedSummary.distinctCampaignCount === 1 ? '' : 's'}
              </strong>{' '}
              ({String(queuedSummary.dueNowCount)} due now)
              {queuedSummary.oldestQueuedAt
                ? ` · Oldest queued: ${formatIstDateTime(queuedSummary.oldestQueuedAt)}`
                : ''}
              . Manual Resend only sends the single selected patient; use
              &ldquo;Send All Queued&rdquo; to drain leftovers immediately.
            </span>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setStatusFilter('PENDING');
                  setCampaignId('');
                  setPage(1);
                }}
              >
                Filter Pending
              </Button>
              {canSend && queuedSummary.dueNowCount > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={handleConfirmDrainQueued}
                >
                  Send All Queued
                </Button>
              ) : null}
            </div>
          </div>
        </Alert>
      ) : null}

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {resendTarget ? (
        <Card className="border-[#1E5F5B] bg-[#EEF4F3]/40">
          <CardContent className="pt-4">
            <form
              onSubmit={handleConfirmResend}
              className="space-y-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-[#1A2423]">
                    Authorize Audited Resend for {resendTarget.statementNumber} →{' '}
                    {resendTarget.recipientEmailSnapshot}
                  </p>
                  <p className="text-[11px] text-[#4A5D5B]">
                    Dispatches only this single email job — unrelated queued
                    emails in other campaigns will not be triggered.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setResendTarget(null);
                    setResendReason('');
                  }}
                >
                  Cancel
                </Button>
              </div>
              {resendTarget.isSuperseded ||
              (resendTarget.artifactStatus &&
                resendTarget.artifactStatus !== 'READY') ? (
                <Alert variant="warning">
                  Original PDF version
                  {resendTarget.versionNumber
                    ? ` v${String(resendTarget.versionNumber)}`
                    : ''}{' '}
                  is{' '}
                  {resendTarget.artifactStatus === 'PURGED'
                    ? 'purged'
                    : 'superseded'}
                  . Resending will automatically attach the latest READY version
                  (or fail safely if none exists).
                </Alert>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor="resend-reason">
                  Mandatory Audit Reason (Original Log Remains Immutable)
                </Label>
                <Input
                  id="resend-reason"
                  required
                  minLength={5}
                  maxLength={300}
                  placeholder="e.g. Guardian requested copy after correcting spam filter"
                  value={resendReason}
                  onChange={(e) => setResendReason(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm" disabled={busy}>
                <Repeat className="h-4 w-4" />
                <span>Create Audited Resend Job</span>
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1F5F4] pb-3">
          <CardTitle className="text-base">Delivery Records</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Filter by patient name"
              placeholder="Exact patient name..."
              className="h-9 w-48 text-xs"
              value={patientFilter}
              onChange={(e) => {
                setPatientFilter(e.target.value);
                setPage(1);
              }}
            />
            <Input
              aria-label="Filter by campaign UUID"
              placeholder="Campaign UUID..."
              className="h-9 w-44 text-xs"
              value={campaignId}
              onChange={(e) => {
                setCampaignId(e.target.value);
                setPage(1);
              }}
            />
            <select
              aria-label="Filter delivery status"
              className={SELECT_CLASSES}
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as EmailDeliveryStatus | '');
                setPage(1);
              }}
            >
              <option value="">All Statuses</option>
              <option value="PENDING">PENDING</option>
              <option value="PROCESSING">PROCESSING</option>
              <option value="ACCEPTED">ACCEPTED</option>
              <option value="SENT">SENT</option>
              <option value="DELIVERED">DELIVERED</option>
              <option value="BOUNCED">BOUNCED</option>
              <option value="FAILED">FAILED</option>
              <option value="CANCELLED">CANCELLED</option>
            </select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9"
              onClick={() => {
                setPage(1);
                void loadLogs();
              }}
            >
              <Search className="h-3.5 w-3.5" />
              <span>Filter</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                  <th className="px-4 py-3">Statement #</th>
                  <th className="px-4 py-3">Recipient Snapshot</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Provider / Message ID</th>
                  <th className="px-4 py-3">Timestamps / Reason</th>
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
                        ? 'Loading delivery logs...'
                        : 'No delivery logs match current filters.'}
                    </td>
                  </tr>
                ) : (
                  items.map((log) => {
                    const canAuthorizeResend =
                      canResend &&
                      log.deliveryStatus !== 'PENDING' &&
                      log.deliveryStatus !== 'PROCESSING';
                    return (
                      <tr key={log.id} className="hover:bg-[#F8FAF9]">
                        <td className="px-4 py-3 font-mono text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#1A2423]">
                            <span>{log.statementNumber}</span>
                            {log.versionNumber ? (
                              <Badge variant="neutral">
                                v{String(log.versionNumber)}
                              </Badge>
                            ) : null}
                            {log.isSuperseded ? (
                              <Badge variant="warning">Superseded</Badge>
                            ) : log.artifactStatus &&
                              log.artifactStatus !== 'READY' ? (
                              <Badge variant="neutral">
                                {log.artifactStatus}
                              </Badge>
                            ) : null}
                          </div>
                          <div>
                            {log.isResend
                              ? `Resend #${String(log.resendSequence)}`
                              : 'Initial'}{' '}
                            · {log.triggerSource}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#1A2423]">
                            {log.recipientNameSnapshot} ({log.patientName})
                          </div>
                          <div className="text-[#4A5D5B]">
                            {log.recipientEmailSnapshot}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            variant={deliveryStatusVariant(log.deliveryStatus)}
                          >
                            {log.deliveryStatus}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-[#4A5D5B]">
                          <div>{log.provider}</div>
                          <div>{log.providerMessageId || '—'}</div>
                        </td>
                        <td className="px-4 py-3 text-[11px] text-[#4A5D5B]">
                          {log.deliveredAt ? (
                            <div className="text-[#065F46]">
                              Delivered: {formatIstDateTime(log.deliveredAt)}
                            </div>
                          ) : log.acceptedAt ? (
                            <div>Accepted: {formatIstDateTime(log.acceptedAt)}</div>
                          ) : null}
                          {log.failureReason ? (
                            <div className="text-[#991B1B]">
                              {log.failureReason}
                            </div>
                          ) : log.resendReason ? (
                            <div>Resend note: {log.resendReason}</div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canAuthorizeResend ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setResendTarget(log)}
                            >
                              <Repeat className="h-3.5 w-3.5" />
                              <span>Resend</span>
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })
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
