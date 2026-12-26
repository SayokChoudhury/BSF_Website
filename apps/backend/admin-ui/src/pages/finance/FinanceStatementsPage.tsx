import * as React from 'react';
import {
  CalendarClock,
  Download,
  Eye,
  FilePlus2,
  History,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { PatientNameAutocomplete } from '@/components/admissions/PatientNameAutocomplete';
import { ExpensiveActionConfirmModal } from '@/components/finance/ExpensiveActionConfirmModal';
import { FinanceSubNav } from '@/components/finance/FinanceSubNav';
import { ResendQuotaBanner } from '@/components/finance/ResendQuotaBanner';
import { StatementHtmlPreviewModal } from '@/components/finance/StatementHtmlPreviewModal';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  deleteFinanceStatement,
  fetchAdminAdmissionByName,
  fetchFinanceStatements,
  fetchStoredStatementPreview,
  generateArchivedStatement,
  mintStatementDownloadUrl,
  previewAdHocStatement,
  regenerateStatement,
  triggerMonthlyInvoiceBatch,
} from '@/lib/api-client';
import { formatIstDate } from '@/lib/ist-date';
import type {
  AdHocPreviewItem,
  AdmissionSuggestionView,
  PatientStatementListItemView,
  StatementArtifactStatus,
  StatementPeriodPreset,
} from '@/types/step42b';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

function artifactBadgeVariant(status: StatementArtifactStatus | undefined) {
  if (status === 'READY') return 'success' as const;
  if (status === 'FAILED') return 'danger' as const;
  if (status === 'GENERATING' || status === 'UPLOADING') return 'warning' as const;
  if (status === 'PURGED') return 'neutral' as const;
  return 'neutral' as const;
}

export function FinanceStatementsPage() {
  const { hasPermission } = useAuth();
  const canGenerate = hasPermission('finance:statements:generate');
  const canDownload = hasPermission('finance:statements:download');
  const canRegenerate = hasPermission('finance:statements:regenerate');

  const [items, setItems] = React.useState<PatientStatementListItemView[]>([]);
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(0);
  const [filterPatient, setFilterPatient] = React.useState('');
  const [filterMonth, setFilterMonth] = React.useState('');
  const [loading, setLoading] = React.useState(true);

  const [genPatientName, setGenPatientName] = React.useState('');
  const [selectedGenPatient, setSelectedGenPatient] =
    React.useState<AdmissionSuggestionView | null>(null);
  const [genPreset, setGenPreset] =
    React.useState<StatementPeriodPreset>('previous_month');
  const [genFromDate, setGenFromDate] = React.useState('');
  const [genToDate, setGenToDate] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  const [expandedHistoryId, setExpandedHistoryId] = React.useState<string | null>(
    null,
  );
  const [regenTarget, setRegenTarget] =
    React.useState<PatientStatementListItemView | null>(null);
  const [regenReason, setRegenReason] = React.useState('');

  const [previewModal, setPreviewModal] = React.useState<{
    title: string;
    subtitle?: string;
    html: string;
    previews?: AdHocPreviewItem[];
  } | null>(null);

  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [infoNotice, setInfoNotice] = React.useState<string | null>(null);
  const [quotaRefreshKey, setQuotaRefreshKey] = React.useState(0);
  const [confirmAction, setConfirmAction] = React.useState<{
    label: string;
    run: () => void;
  } | null>(null);

  const loadStatements = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchFinanceStatements({
        page,
        limit: 5,
        patientName: filterPatient,
        billingYearMonth: filterMonth,
      });
      setItems(res.data.items);
      setTotalPages(res.data.meta.totalPages);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load financial statements.',
      );
    } finally {
      setLoading(false);
    }
  }, [page, filterPatient, filterMonth]);

  React.useEffect(() => {
    void loadStatements();
  }, [loadStatements]);

  async function handleMonthlyTrigger() {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    setInfoNotice(null);
    try {
      const res = await triggerMonthlyInvoiceBatch({ dispatchWorker: true });
      const dispatchNote = res.dispatch?.dispatched
        ? `GitHub worker (${res.dispatch.targetEnvironment}) dispatched.`
        : (res.dispatch?.message ?? '');
      setNotice(
        `${res.created ? 'Created' : 'Found existing'} monthly batch ${res.billingYearMonth} (${String(res.totalQueuedJobs)} verified-guardian statements). ${dispatchNote}`,
      );
      setQuotaRefreshKey((k) => k + 1);
      await loadStatements();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to trigger previous-month batch.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdHocPreview() {
    const trimmedName = genPatientName.trim();
    if (!trimmedName) {
      setError('Select or enter a patient name first.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setInfoNotice(null);
    try {
      if (genPreset === 'discharge_final') {
        const admission = await fetchAdminAdmissionByName(trimmedName);
        if (admission.admissionStatus !== 'Discharged') {
          setInfoNotice(
            `${admission.patientName} is not yet discharged (current status: ${admission.admissionStatus}). Final Discharge Cut-Off statements are only available after the patient is marked as Discharged.`,
          );
          return;
        }
      }
      const preview = await previewAdHocStatement({
        patientName: trimmedName,
        preset: genPreset,
        ...(genPreset === 'custom'
          ? { fromDate: genFromDate, toDate: genToDate }
          : {}),
      });
      setPreviewModal({
        title: `Instant Statement Preview — ${preview.statementNumber}`,
        subtitle: preview.periodLabel,
        html: preview.html,
        previews: preview.previews,
      });
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to render instant statement preview.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function requestGenerateArchived() {
    const trimmedName = genPatientName.trim();
    if (!trimmedName) {
      setError('Select or enter a patient name first.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    setInfoNotice(null);
    try {
      const admission = await fetchAdminAdmissionByName(trimmedName);
      if (
        genPreset === 'discharge_final' &&
        admission.admissionStatus !== 'Discharged'
      ) {
        setInfoNotice(
          `${admission.patientName} is not yet discharged (current status: ${admission.admissionStatus}). Final Discharge Cut-Off statements are only available after the patient is marked as Discharged.`,
        );
        return;
      }
      setConfirmAction({
        label: `Queue archived PDF batch for ${admission.patientName}`,
        run: () => void executeGenerateArchived(admission.patientName),
      });
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to check patient admission status.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function executeGenerateArchived(patientName: string) {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    setInfoNotice(null);
    try {
      const res = await generateArchivedStatement({
        patientName,
        preset: genPreset,
        ...(genPreset === 'custom'
          ? { fromDate: genFromDate, toDate: genToDate }
          : {}),
        dispatchWorker: true,
      });
      if (res.alreadyPending) {
        setInfoNotice(
          res.message ??
            'A pending batch job already exists for this patient and period. Duplicate request was ignored.',
        );
      } else {
        const splitCount = res.splitCount ?? res.statements?.length ?? 1;
        setNotice(
          splitCount > 1
            ? `Queued ${String(splitCount)} separate per-episode statements (${(res.statements ?? []).map((s) => `${s.episodeSequence ? `Ep #${s.episodeSequence}: ` : ''}${s.statementNumber}`).join(', ')}).${res.dispatch?.dispatched ? ` GitHub worker (${res.dispatch.targetEnvironment}) triggered.` : ''}`
            : `Queued statement ${res.statementNumber} (Batch ${res.batchId.slice(0, 8)}…).${res.dispatch?.dispatched ? ` GitHub worker (${res.dispatch.targetEnvironment}) triggered.` : ''}`,
        );
        if (res.dispatch && !res.dispatch.configured) {
          setInfoNotice(res.dispatch.message);
        }
      }
      setQuotaRefreshKey((k) => k + 1);
      await loadStatements();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to queue archived PDF statement.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePreviewStored(stmt: PatientStatementListItemView) {
    setError(null);
    try {
      const res = await fetchStoredStatementPreview(stmt.id);
      setPreviewModal({
        title: `Statement ${res.statementNumber} (v${String(res.versionNumber)})`,
        subtitle: `${stmt.patientName} · Artifact Status: ${res.artifactStatus}`,
        html: res.html,
      });
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load statement preview.',
      );
    }
  }

  async function handleDownloadPresigned(stmt: PatientStatementListItemView) {
    setError(null);
    try {
      const res = await mintStatementDownloadUrl(stmt.id);
      window.open(res.url, '_blank', 'noopener,noreferrer');
      setNotice(
        `Minted private download URL for ${res.filename} (expires in ${String(res.expiresInSeconds)}s).`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to mint presigned PDF download URL.',
      );
    }
  }

  function handleRequestRegenerateClick(stmt: PatientStatementListItemView) {
    setError(null);
    setNotice(null);
    setInfoNotice(null);
    const hasPendingSamePeriod = items.some(
      (candidate) =>
        candidate.patientName === stmt.patientName &&
        candidate.periodStart === stmt.periodStart &&
        candidate.periodEnd === stmt.periodEnd &&
        candidate.versions.some(
          (v) =>
            v.artifactStatus === 'PENDING' ||
            v.artifactStatus === 'GENERATING' ||
            v.artifactStatus === 'UPLOADING',
        ),
    );
    if (hasPendingSamePeriod) {
      setInfoNotice(
        `A pending statement for ${stmt.patientName} covering this time period is already queued. No duplicate record or new invoice was created.`,
      );
      return;
    }
    setRegenTarget(stmt);
  }

  function handleConfirmRegenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!regenTarget) return;
    const target = regenTarget;
    const trimmedReason = regenReason.trim();
    setConfirmAction({
      label: `Regenerate ${target.statementNumber} (v${String(target.currentVersion + 1)})`,
      run: () => void executeRegenerate(target, trimmedReason),
    });
  }

  async function executeRegenerate(
    target: PatientStatementListItemView,
    reason: string,
  ) {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    setInfoNotice(null);
    try {
      const res = await regenerateStatement(target.id, {
        reason,
        dispatchWorker: true,
      });
      if (res.ignored || res.alreadyPending) {
        setInfoNotice(
          res.message ??
            'A pending statement for this patient and period is already queued. Request ignored cleanly.',
        );
      } else {
        setNotice(
          `Created immutable version v${String(res.versionNumber ?? target.currentVersion + 1)} for ${target.statementNumber}. ${res.dispatch?.message ?? ''}`,
        );
      }
      setRegenTarget(null);
      setRegenReason('');
      setQuotaRefreshKey((k) => k + 1);
      await loadStatements();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to regenerate statement version.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function executeDeleteStatement(stmt: PatientStatementListItemView) {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    setInfoNotice(null);
    try {
      const res = await deleteFinanceStatement(stmt.id);
      if (expandedHistoryId === stmt.id) {
        setExpandedHistoryId(null);
      }
      if (res.cleanupPending) {
        setInfoNotice(
          `Removed statement ledger entry ${res.statementNumber} (${stmt.patientName}) from database. ${res.cleanupWarning ?? 'PDF cleanup is pending retry.'}`,
        );
      } else {
        setNotice(
          `Removed statement ledger entry ${res.statementNumber} (${stmt.patientName}).`,
        );
      }
      setQuotaRefreshKey((k) => k + 1);
      if (items.length === 1 && page > 1) {
        setPage((p) => p - 1);
      } else {
        await loadStatements();
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to remove statement ledger entry.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1A2423]">
            Monthly &amp; Patient Statements
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Generate previous-month batches, preview SF-REP-04 HTML statements
            without storage, download archived S3 PDFs via short-lived links, or
            issue versioned regenerations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadStatements()}
            disabled={loading}
          >
            <RefreshCw className="h-4 w-4" />
            <span>Refresh</span>
          </Button>
          {canGenerate ? (
            <Button
              type="button"
              disabled={submitting}
              onClick={() =>
                setConfirmAction({
                  label: 'Run Previous Month Batch (verified guardians only)',
                  run: () => void handleMonthlyTrigger(),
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
      {infoNotice ? <Alert variant="info">{infoNotice}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* Single-Patient Statement Generator / Ad-Hoc Print Bar */}
      <Card>
        <CardHeader className="border-b border-[#F1F5F4] pb-3">
          <CardTitle className="text-base">
            Single-Patient Statement Preview &amp; Generation
          </CardTitle>
        </CardHeader>
        <CardContent className="grid items-start gap-4 pt-4 sm:grid-cols-2 lg:grid-cols-12">
          <div
            className={`space-y-1.5 sm:col-span-2 ${
              genPreset === 'custom' ? 'lg:col-span-4' : 'lg:col-span-6'
            }`}
          >
            <div className="flex flex-wrap items-baseline gap-2">
              <Label htmlFor="stmt-gen-patient">Patient Full Name</Label>
              <span className="text-[11px] font-normal text-[#4A5D5B]">
                (Active patients only — excludes archived)
              </span>
            </div>
            <PatientNameAutocomplete
              id="stmt-gen-patient"
              value={genPatientName}
              onChange={(val) => {
                setGenPatientName(val);
                if (selectedGenPatient && selectedGenPatient.patientName !== val) {
                  setSelectedGenPatient(null);
                }
              }}
              onSelect={(item) => {
                setGenPatientName(item.patientName);
                setSelectedGenPatient(item);
              }}
              placeholder="Search active patient..."
            />
            {selectedGenPatient ? (
              <div className="pt-1">
                {selectedGenPatient.statementEmailExcluded ? (
                  <Badge variant="danger">
                    Guardian Emails Excluded (cannot email)
                  </Badge>
                ) : selectedGenPatient.guardianEmail?.trim() &&
                  selectedGenPatient.guardianEmailVerified ? (
                  <Badge variant="success">Guardian Email Verified</Badge>
                ) : (
                  <Badge variant="warning">
                    Guardian Email Unverified — verify in Admission Dossier before queueing PDF/email
                  </Badge>
                )}
              </div>
            ) : null}
          </div>
          <div
            className={`space-y-1.5 ${
              genPreset === 'custom' ? 'lg:col-span-4' : 'sm:col-span-2 lg:col-span-6'
            }`}
          >
            <Label htmlFor="stmt-gen-preset">Billing Period Preset</Label>
            <select
              id="stmt-gen-preset"
              className={SELECT_CLASSES}
              value={genPreset}
              onChange={(e) =>
                setGenPreset(e.target.value as StatementPeriodPreset)
              }
            >
              <option value="previous_month">Previous Calendar Month</option>
              <option value="current_month">Current Calendar Month</option>
              <option value="overall">Overall Admission History (Current Episode)</option>
              <option value="custom">Custom Date Range</option>
              <option value="discharge_final">Final Discharge Cut-Off</option>
            </select>
          </div>
          {genPreset === 'custom' ? (
            <>
              <div className="space-y-1.5 lg:col-span-2">
                <Label htmlFor="stmt-gen-from">From</Label>
                <Input
                  id="stmt-gen-from"
                  type="date"
                  value={genFromDate}
                  onChange={(e) => setGenFromDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5 lg:col-span-2">
                <Label htmlFor="stmt-gen-to">To</Label>
                <Input
                  id="stmt-gen-to"
                  type="date"
                  value={genToDate}
                  onChange={(e) => setGenToDate(e.target.value)}
                />
              </div>
            </>
          ) : null}
          <div className="flex flex-wrap items-center gap-3 pt-1 sm:col-span-2 lg:col-span-12">
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => void handleAdHocPreview()}
            >
              <Eye className="h-4 w-4" />
              <span>Instant Preview (Print PDF)</span>
            </Button>
            {canGenerate ? (
              <Button
                type="button"
                disabled={submitting}
                onClick={() => void requestGenerateArchived()}
              >
                <FilePlus2 className="h-4 w-4" />
                <span>Queue Archived PDF</span>
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Regeneration Audit Modal / Panel */}
      {regenTarget ? (
        <Card className="border-[#1E5F5B] bg-[#EEF4F3]/40">
          <CardContent className="pt-4">
            <form
              onSubmit={handleConfirmRegenerate}
              className="space-y-3"
            >
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-[#1A2423]">
                  Regenerate New Version for {regenTarget.statementNumber} (
                  {regenTarget.patientName})
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setRegenTarget(null);
                    setRegenReason('');
                  }}
                >
                  Cancel
                </Button>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="regen-reason">
                  Audited Correction / Regeneration Reason
                </Label>
                <Input
                  id="regen-reason"
                  required
                  minLength={5}
                  maxLength={300}
                  placeholder="e.g. Recorded late pharmacy bill adjustment prior to guardian delivery"
                  value={regenReason}
                  onChange={(e) => setRegenReason(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm" disabled={submitting}>
                Create Immutable Version v{regenTarget.currentVersion + 1}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Filters & Statement Table */}
      <Card>
        <CardHeader className="border-b border-[#F1F5F4] pb-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <CardTitle className="text-base">Issued Statement Ledger</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-56">
                <Input
                  aria-label="Filter by exact patient name"
                  placeholder="Exact patient name..."
                  value={filterPatient}
                  onChange={(e) => {
                    setPage(1);
                    setFilterPatient(e.target.value);
                  }}
                />
              </div>
              <div className="w-36">
                <Input
                  aria-label="Filter by billing month"
                  placeholder="YYYY-MM"
                  value={filterMonth}
                  onChange={(e) => {
                    setPage(1);
                    setFilterMonth(e.target.value);
                  }}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadStatements()}
              >
                <Search className="h-4 w-4" />
                <span>Filter</span>
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                  <th className="px-4 py-3">Statement #</th>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Period</th>
                  <th className="px-4 py-3">Latest Version</th>
                  <th className="px-4 py-3 text-right">Outstanding</th>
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
                        ? 'Loading statements...'
                        : 'No statements found matching the current filters.'}
                    </td>
                  </tr>
                ) : (
                  items.map((stmt) => {
                    const latest = stmt.versions[0];
                    const showHist = expandedHistoryId === stmt.id;
                    return (
                      <React.Fragment key={stmt.id}>
                        <tr className="hover:bg-[#F8FAF9]">
                          <td className="px-4 py-3 font-mono font-semibold text-[#1A2423] tabular-nums">
                            {stmt.statementNumber}
                            {stmt.episodeSequence ? (
                              <Badge variant="neutral" className="ml-2">
                                Ep #{stmt.episodeSequence}
                              </Badge>
                            ) : null}
                            {stmt.isFinalSettlement ? (
                              <Badge variant="brand" className="ml-2">
                                Final Settlement
                              </Badge>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#1A2423]">
                              {stmt.patientName}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#4A5D5B]">
                              <span>{stmt.patientId}</span>
                              {stmt.statementEmailExcluded ? (
                                <Badge variant="danger">Excluded</Badge>
                              ) : stmt.guardianEmailVerified === false ||
                                !stmt.guardianEmail?.trim() ? (
                                <Badge variant="warning">
                                  Guardian Email Unverified
                                </Badge>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-[#4A5D5B] tabular-nums">
                            <div>{stmt.billingYearMonth || stmt.periodType}</div>
                            <div className="text-[11px]">
                              {formatIstDate(stmt.periodStart)} →{' '}
                              {formatIstDate(stmt.periodEnd)}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold">
                                v{stmt.currentVersion}
                              </span>
                              <Badge
                                variant={artifactBadgeVariant(
                                  latest?.artifactStatus,
                                )}
                              >
                                {latest?.artifactStatus ?? 'PENDING'}
                              </Badge>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-[#1A2423] tabular-nums">
                            ₹
                            {Number(
                              latest?.outstandingAmountInr ?? '0',
                            ).toLocaleString('en-IN', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void handlePreviewStored(stmt)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>Preview</span>
                              </Button>
                              {canDownload && stmt.hasReadyPdf ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() =>
                                    void handleDownloadPresigned(stmt)
                                  }
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  <span>PDF</span>
                                </Button>
                              ) : latest?.artifactStatus === 'PURGED' ? (
                                <span
                                  className="inline-flex items-center rounded border border-[#D8E3E1] bg-[#F8FAF9] px-2 py-1 text-[11px] font-medium text-[#4A5D5B]"
                                  title="Physical PDF was purged by retention policy; financial snapshot remains preserved."
                                >
                                  PDF Purged (Snapshot Kept)
                                </span>
                              ) : null}
                              {canRegenerate ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleRequestRegenerateClick(stmt)}
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  <span>Regenerate</span>
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setExpandedHistoryId(showHist ? null : stmt.id)
                                }
                              >
                                <History className="h-3.5 w-3.5" />
                                <span>History ({stmt.versions.length})</span>
                              </Button>
                              {canGenerate ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={submitting}
                                  className="border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEF2F2]"
                                  onClick={() =>
                                    setConfirmAction({
                                      label: `Remove statement ledger entry ${stmt.statementNumber} (${stmt.patientName})`,
                                      run: () => void executeDeleteStatement(stmt),
                                    })
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Remove</span>
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                        {showHist ? (
                          <tr className="bg-[#F8FAF9]">
                            <td colSpan={6} className="px-6 py-3">
                              <p className="mb-2 text-[11px] font-semibold uppercase text-[#4A5D5B]">
                                Immutable Version History —{' '}
                                {stmt.statementNumber}
                              </p>
                              <div className="space-y-1.5">
                                {stmt.versions.map((v) => (
                                  <div
                                    key={v.id}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#D8E3E1] bg-white px-3 py-2 text-xs"
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono font-bold">
                                        v{v.versionNumber}
                                      </span>
                                      <Badge
                                        variant={artifactBadgeVariant(
                                          v.artifactStatus,
                                        )}
                                      >
                                        {v.artifactStatus}
                                      </Badge>
                                      <span className="text-[#4A5D5B]">
                                        Source: {v.triggerSource}
                                      </span>
                                      {v.regenerationReason ? (
                                        <span className="text-[#1A2423]">
                                          Reason: {v.regenerationReason}
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="font-mono text-[11px] text-[#4A5D5B] tabular-nums">
                                      Charges: ₹{v.totalChargesInr} · Paid: ₹
                                      {v.totalPaymentsInr} · Outstanding: ₹
                                      {v.outstandingAmountInr}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </React.Fragment>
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

      <StatementHtmlPreviewModal
        title={previewModal?.title ?? ''}
        subtitle={previewModal?.subtitle}
        html={previewModal?.html ?? null}
        previews={previewModal?.previews}
        onClose={() => setPreviewModal(null)}
      />

      <ExpensiveActionConfirmModal
        open={confirmAction !== null}
        actionLabel={confirmAction?.label}
        onConfirm={() => confirmAction?.run()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
