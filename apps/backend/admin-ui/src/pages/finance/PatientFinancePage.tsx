import * as React from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { PatientNameAutocomplete } from '@/components/admissions/PatientNameAutocomplete';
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
  createPatientFinanceTransaction,
  deleteFinanceTransaction,
  exportPatientFinanceExcel,
  fetchAdminAdmissionByName,
  fetchAdminFinanceList,
  fetchPatientFinanceDashboard,
  previewAdHocStatement,
  updateFinanceTransaction,
} from '@/lib/api-client';
import {
  formatIstDate,
  formatIstDateInput,
  getTodayIstDateInput,
} from '@/lib/ist-date';
import { cn } from '@/lib/utils';
import type {
  AdHocPreviewResponse,
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
  FinanceTransactionView,
  PatientAdmissionDetailView,
  PatientEpisodeRangeView,
  PatientFinanceDashboardResponse,
  PatientFinanceSummaryView,
  StatementPeriodPreset,
} from '@/types/step42b';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TRANSACTION_TYPES: readonly { value: FinanceTransactionType; label: string }[] = [
  { value: 'BILL', label: 'Bill / Charge' },
  { value: 'PAYMENT', label: 'Payment Received' },
  { value: 'ADVANCE', label: 'Advance Deposit' },
  { value: 'ADJUSTMENT', label: 'Credit Adjustment' },
  { value: 'REFUND', label: 'Payment Refunded' },
];

const TRANSACTION_CATEGORIES: readonly { value: FinanceCategory; label: string }[] = [
  { value: 'TREATMENT_FEE', label: 'Treatment Fee' },
  { value: 'MEDICINE', label: 'Medicines' },
  { value: 'DOCTOR_VISIT', label: 'Doctor Visit' },
  { value: 'ROOM_BOARD', label: 'Room / Board' },
  { value: 'DIAGNOSTICS', label: 'Diagnostics' },
  { value: 'ADMISSION_ADVANCE', label: 'Admission Advance' },
  { value: 'OTHER', label: 'Other' },
];

const PAYMENT_METHODS: readonly { value: FinancePaymentMethod; label: string }[] = [
  { value: 'UPI', label: 'UPI' },
  { value: 'BANK_TRANSFER', label: 'NEFT / Bank' },
  { value: 'CASH', label: 'Cash' },
  { value: 'CARD', label: 'Card' },
  { value: 'CHEQUE', label: 'Cheque' },
  { value: 'N_A', label: 'N/A' },
];

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function StatusBadge({ status }: { status: FinanceTransactionStatus }) {
  const variant =
    status === 'COMPLETED'
      ? 'success'
      : status === 'PENDING'
        ? 'warning'
        : status === 'REFUNDED'
          ? 'neutral'
          : 'danger';
  return <Badge variant={variant}>{status}</Badge>;
}

interface TransactionFormDraft {
  editingId: string | null;
  patientName: string;
  transactionType: FinanceTransactionType;
  category: FinanceCategory;
  transactionDate: string;
  transactionAmountInr: string;
  transactionReason: string;
  paymentMethod: FinancePaymentMethod;
  referenceNo: string;
  status: FinanceTransactionStatus;
  isSettled: boolean;
  statusNote: string;
}

function defaultStatusForTransactionType(
  type: FinanceTransactionType,
): { status: FinanceTransactionStatus; isSettled: boolean } {
  switch (type) {
    case 'BILL':
      return { status: 'PENDING', isSettled: false };
    case 'PAYMENT':
    case 'ADVANCE':
    case 'ADJUSTMENT':
      return { status: 'COMPLETED', isSettled: true };
    case 'REFUND':
      return { status: 'REFUNDED', isSettled: false };
    default:
      return { status: 'PENDING', isSettled: false };
  }
}

function emptyDraft(patientName = ''): TransactionFormDraft {
  const initialStatus = defaultStatusForTransactionType('BILL');
  return {
    editingId: null,
    patientName,
    transactionType: 'BILL',
    category: 'TREATMENT_FEE',
    transactionDate: getTodayIstDateInput(),
    transactionAmountInr: '',
    transactionReason: '',
    paymentMethod: 'N_A',
    referenceNo: '',
    status: initialStatus.status,
    isSettled: initialStatus.isSettled,
    statusNote: '',
  };
}

export function PatientFinancePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const params = useParams<{ patientName?: string }>();

  const isCreateRoute = location.pathname.endsWith('/finance/new');
  const queryPatient = searchParams.get('patient')?.trim() || '';
  const activePatientName =
    !isCreateRoute && params.patientName && params.patientName !== 'search'
      ? decodeURIComponent(params.patientName)
      : null;

  const { hasPermission } = useAuth();
  const canWrite = hasPermission('finance:write');
  const canExport = hasPermission('finance:export');
  const canPreviewStatements = hasPermission('finance:statements:read');
  const canViewAdmissions = hasPermission('admission:read');

  // Search / filter state
  const [autocompleteValue, setAutocompleteValue] = React.useState(
    activePatientName ?? '',
  );
  const [appliedSearch, setAppliedSearch] = React.useState('');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');

  const [hasSearched, setHasSearched] = React.useState(() =>
    Boolean(activePatientName),
  );
  const [patientLedgerSearchActive, setPatientLedgerSearchActive] =
    React.useState(() => Boolean(activePatientName));
  const [dashboard, setDashboard] =
    React.useState<PatientFinanceDashboardResponse | null>(null);
  const [globalList, setGlobalList] = React.useState<FinanceTransactionView[]>([]);
  const [globalSummary, setGlobalSummary] =
    React.useState<PatientFinanceSummaryView | null>(null);
  const [selectedTxId, setSelectedTxId] = React.useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null,
  );
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  // Create / Edit 2-column form state
  const [editingTxId, setEditingTxId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<TransactionFormDraft>(() =>
    emptyDraft(activePatientName ?? queryPatient),
  );
  const [linkedPatientInfo, setLinkedPatientInfo] =
    React.useState<PatientAdmissionDetailView | null>(null);
  const [linkedPatientSummary, setLinkedPatientSummary] =
    React.useState<PatientFinanceSummaryView | null>(null);
  const [linkedPatientTransactions, setLinkedPatientTransactions] =
    React.useState<FinanceTransactionView[]>([]);
  const [linkedPatientEpisodes, setLinkedPatientEpisodes] =
    React.useState<PatientEpisodeRangeView[]>([]);
  const [linkedTodayIst, setLinkedTodayIst] = React.useState<string>(() =>
    getTodayIstDateInput(),
  );

  const matchedDraftEpisode = React.useMemo(() => {
    const txDay = draft.transactionDate.trim();
    if (!txDay || linkedPatientEpisodes.length === 0) return null;
    const today = linkedTodayIst || getTodayIstDateInput();
    const matches = linkedPatientEpisodes
      .filter((ep) => {
        if (txDay < ep.admissionDate) return false;
        return ep.dischargeDate !== null
          ? txDay <= ep.dischargeDate
          : txDay <= today;
      })
      .sort(
        (a, b) =>
          b.episodeSequence - a.episodeSequence ||
          b.admissionDate.localeCompare(a.admissionDate),
      );
    return matches[0] ?? null;
  }, [draft.transactionDate, linkedPatientEpisodes, linkedTodayIst]);

  const [saving, setSaving] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [exportMenuOpen, setExportMenuOpen] = React.useState(false);
  const exportMenuRef = React.useRef<HTMLDivElement | null>(null);
  const [showAdHocStatementBar, setShowAdHocStatementBar] =
    React.useState(false);
  const [adHocPreset, setAdHocPreset] =
    React.useState<StatementPeriodPreset>('previous_month');
  const [adHocFromDate, setAdHocFromDate] = React.useState('');
  const [adHocToDate, setAdHocToDate] = React.useState('');
  const [loadingAdHocPreview, setLoadingAdHocPreview] = React.useState(false);
  const [adHocPreview, setAdHocPreview] =
    React.useState<AdHocPreviewResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const preserveNoticeOnNextRouteRef = React.useRef(false);

  const isFormView = isCreateRoute || editingTxId !== null;
  const isArchivedPatient = Boolean(dashboard?.patient?.isArchived);
  const canMutateActive = canWrite && !isArchivedPatient;

  const clearFinanceResults = React.useCallback(() => {
    setHasSearched(false);
    setPatientLedgerSearchActive(false);
    setAppliedSearch('');
    setDashboard(null);
    setGlobalList([]);
    setGlobalSummary(null);
    setSelectedTxId(null);
    setConfirmDeleteId(null);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 10000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  React.useEffect(() => {
    if (preserveNoticeOnNextRouteRef.current) {
      preserveNoticeOnNextRouteRef.current = false;
      return;
    }
    setNotice(null);
    setError(null);
  }, [location.pathname]);

  const prevRoutePatientRef = React.useRef<string | null>(activePatientName);
  React.useEffect(() => {
    if (isCreateRoute) return;
    if (prevRoutePatientRef.current !== activePatientName) {
      prevRoutePatientRef.current = activePatientName;
      if (activePatientName) {
        setAutocompleteValue(activePatientName);
        setAppliedSearch('');
        setPatientLedgerSearchActive(true);
        setHasSearched(true);
      } else {
        setAutocompleteValue('');
        clearFinanceResults();
      }
    }
  }, [isCreateRoute, activePatientName, clearFinanceResults]);

  const loadData = React.useCallback(async () => {
    if (!hasSearched) {
      setDashboard(null);
      setGlobalList([]);
      setGlobalSummary(null);
      setSelectedTxId(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (activePatientName && patientLedgerSearchActive) {
        const res = await fetchPatientFinanceDashboard(activePatientName);
        setDashboard(res);
        setAutocompleteValue(res.patient.patientName);
        const validIds = new Set(res.transactions.map((t) => t.id));
        setSelectedTxId((prev) => (prev && validIds.has(prev) ? prev : null));
      } else {
        setDashboard(null);
        const res = await fetchAdminFinanceList({
          page: 1,
          limit: 50,
          search: appliedSearch,
          fromDate,
          toDate,
        });
        setGlobalList(res.data.items);
        setGlobalSummary(res.data.summary);
        const validIds = new Set(res.data.items.map((t) => t.id));
        setSelectedTxId((prev) => (prev && validIds.has(prev) ? prev : null));
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load financial records.',
      );
    } finally {
      setLoading(false);
    }
  }, [
    hasSearched,
    activePatientName,
    patientLedgerSearchActive,
    appliedSearch,
    fromDate,
    toDate,
  ]);

  React.useEffect(() => {
    if (!isCreateRoute && hasSearched) {
      void loadData();
    }
  }, [isCreateRoute, hasSearched, loadData]);

  const loadLinkedPatientContext = React.useCallback(async (patientName: string) => {
    const trimmed = patientName.trim();
    if (!trimmed) {
      setLinkedPatientInfo(null);
      setLinkedPatientSummary(null);
      setLinkedPatientTransactions([]);
      setLinkedPatientEpisodes([]);
      setLinkedTodayIst(getTodayIstDateInput());
      return;
    }
    try {
      const fin = await fetchPatientFinanceDashboard(trimmed);
      setLinkedPatientSummary(fin.summary);
      setLinkedPatientTransactions(fin.transactions);
      setLinkedPatientEpisodes(fin.episodes ?? []);
      setLinkedTodayIst(fin.todayIst ?? getTodayIstDateInput());
      if (canViewAdmissions) {
        try {
          const adm = await fetchAdminAdmissionByName(trimmed);
          setLinkedPatientInfo(adm);
        } catch {
          setLinkedPatientInfo(null);
        }
      }
    } catch {
      setLinkedPatientInfo(null);
      setLinkedPatientSummary(null);
      setLinkedPatientTransactions([]);
      setLinkedPatientEpisodes([]);
      setLinkedTodayIst(getTodayIstDateInput());
    }
  }, [canViewAdmissions]);

  React.useEffect(() => {
    if (isCreateRoute) {
      setEditingTxId(null);
      setConfirmDeleteId(null);
      const initialName = queryPatient || '';
      setDraft(emptyDraft(initialName));
      setError(null);
      setLoading(false);
      if (initialName) {
        void loadLinkedPatientContext(initialName);
      } else {
        setLinkedPatientInfo(null);
        setLinkedPatientSummary(null);
        setLinkedPatientTransactions([]);
        setLinkedPatientEpisodes([]);
        setLinkedTodayIst(getTodayIstDateInput());
      }
    }
  }, [isCreateRoute, queryPatient, loadLinkedPatientContext]);

  function handleSearchQueryChange(nextVal: string) {
    setNotice(null);
    setError(null);
    setAutocompleteValue(nextVal);
    if (nextVal.trim() === '') {
      clearFinanceResults();
    }
  }

  function handleSearchSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    const trimmed = autocompleteValue.trim();
    if (activePatientName && trimmed === activePatientName) {
      setPatientLedgerSearchActive(true);
      setHasSearched(true);
    } else {
      setPatientLedgerSearchActive(false);
      setAppliedSearch(trimmed);
      setHasSearched(true);
    }
  }

  function handleResetFilters() {
    setNotice(null);
    setError(null);
    setAutocompleteValue('');
    setFromDate('');
    setToDate('');
    clearFinanceResults();
    if (activePatientName) {
      navigate('/finance', { replace: true });
    }
  }

  function openEditForm(tx: FinanceTransactionView) {
    setEditingTxId(tx.id);
    setDraft({
      editingId: tx.id,
      patientName: tx.patientName,
      transactionType: tx.transactionType,
      category: tx.category,
      transactionDate: formatIstDateInput(tx.transactionDate, ''),
      transactionAmountInr: String(tx.transactionAmountInr),
      transactionReason: tx.transactionReason,
      paymentMethod: tx.paymentMethod ?? 'N_A',
      referenceNo: tx.referenceNo ?? '',
      status: tx.status,
      isSettled: tx.isSettled,
      statusNote: tx.statusNote ?? '',
    });
    void loadLinkedPatientContext(tx.patientName);
    setError(null);
    setNotice(null);
  }

  async function handleSubmitTransaction(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite) return;

    const targetPatient = draft.patientName.trim();
    if (!targetPatient) {
      setError('Select an existing patient account from Patient Name suggestions.');
      return;
    }

    const numericAmount = Number(draft.transactionAmountInr);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Enter a valid positive INR amount.');
      return;
    }

    if (linkedPatientEpisodes.length > 0 && !matchedDraftEpisode) {
      const today = linkedTodayIst || getTodayIstDateInput();
      const rangesText = linkedPatientEpisodes
        .map(
          (ep) =>
            `Ep #${ep.episodeSequence}: ${formatIstDate(ep.admissionDate)} to ${ep.dischargeDate ? formatIstDate(ep.dischargeDate) : `ongoing (up to ${formatIstDate(today)})`}`,
        )
        .join('; ');
      setError(
        `Transaction Date (${formatIstDate(draft.transactionDate)}) is outside all valid episode date ranges. Valid range(s): ${rangesText}.`,
      );
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const resolvedDraftStatus = draft.editingId
        ? {
            status: draft.status,
            isSettled: draft.status === 'COMPLETED' ? true : draft.isSettled,
          }
        : defaultStatusForTransactionType(draft.transactionType);

      const payload = {
        transactionType: draft.transactionType,
        category: draft.category,
        currency: 'INR',
        transactionDate: draft.transactionDate,
        transactionAmountInr: numericAmount,
        transactionReason: draft.transactionReason.trim(),
        paymentMethod: draft.paymentMethod,
        referenceNo: draft.referenceNo.trim() || null,
        status: resolvedDraftStatus.status,
        isSettled: resolvedDraftStatus.isSettled,
        statusNote: draft.statusNote.trim() || null,
      };

      if (draft.editingId) {
        await updateFinanceTransaction(draft.editingId, payload);
        setNotice('Updated financial transaction entry.');
        setEditingTxId(null);
        await loadData();
      } else {
        await createPatientFinanceTransaction(targetPatient, payload);
        preserveNoticeOnNextRouteRef.current = true;
        setNotice(`Recorded INR transaction for "${targetPatient}".`);
        navigate(`/admissions/${encodeURIComponent(targetPatient)}/finance`);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to save financial transaction.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTransaction(tx: {
    id: string;
    patientName: string;
    transactionReason: string;
  }) {
    if (!canWrite) return;
    setDeletingId(tx.id);
    setError(null);
    setNotice(null);
    try {
      await deleteFinanceTransaction(tx.id);
      setConfirmDeleteId(null);
      setSelectedTxId((prev) => (prev === tx.id ? null : prev));
      if (editingTxId === tx.id) {
        setEditingTxId(null);
      }
      setNotice(`Deleted transaction "${tx.transactionReason}".`);
      if (isFormView) {
        const refreshName = draft.patientName.trim() || tx.patientName;
        if (refreshName) {
          await loadLinkedPatientContext(refreshName);
        }
      }
      if (!isCreateRoute && hasSearched) {
        await loadData();
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to delete transaction.',
      );
    } finally {
      setDeletingId(null);
    }
  }

  function toggleSelectTx(id: string) {
    setNotice(null);
    setSelectedTxId((prev) => (prev === id ? null : id));
  }

  React.useEffect(() => {
    if (!exportMenuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target as Node)
      ) {
        setExportMenuOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setExportMenuOpen(false);
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [exportMenuOpen]);

  const currentEpisode = React.useMemo(() => {
    const eps = dashboard?.episodes ?? [];
    if (eps.length === 0) return null;
    return (
      eps.find((ep) => ep.isCurrentActive) ??
      [...eps].sort(
        (a, b) =>
          b.episodeSequence - a.episodeSequence ||
          b.admissionDate.localeCompare(a.admissionDate),
      )[0]
    );
  }, [dashboard?.episodes]);

  const hasMultipleEpisodes = (dashboard?.episodes?.length ?? 0) >= 2;

  async function handleExportExcel(
    patientName: string,
    scope: 'all' | 'current_episode' = 'all',
  ) {
    if (!canExport) return;
    setExportMenuOpen(false);
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      await exportPatientFinanceExcel(patientName, {
        scope,
        ...(scope === 'current_episode' && currentEpisode
          ? { episodeSequence: currentEpisode.episodeSequence }
          : {}),
      });
      setNotice(
        scope === 'current_episode' && currentEpisode
          ? `Exported Episode #${currentEpisode.episodeSequence} Excel (.xlsx) statement for "${patientName}" (with carry-over summary).`
          : `Exported Excel (.xlsx) financial history for "${patientName}".`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to export patient finance Excel workbook.',
      );
    } finally {
      setExporting(false);
    }
  }

  const activeSummary = hasSearched
    ? dashboard
      ? dashboard.summary
      : globalSummary
    : null;
  const displayedTransactions = React.useMemo(() => {
    if (!hasSearched) return [];
    if (!dashboard) return globalList;
    return dashboard.transactions.filter((tx) => {
      const txDay = formatIstDateInput(tx.transactionDate, '');
      if (fromDate && txDay < fromDate) return false;
      if (toDate && txDay > toDate) return false;
      return true;
    });
  }, [hasSearched, dashboard, globalList, fromDate, toDate]);

  const selectedTx = React.useMemo(
    () =>
      selectedTxId
        ? displayedTransactions.find((tx) => tx.id === selectedTxId) ?? null
        : null,
    [displayedTransactions, selectedTxId],
  );

  const numericDraftAmount = Number(draft.transactionAmountInr) || 0;
  const projectedBalance = React.useMemo(() => {
    if (!linkedPatientSummary) return null;
    const baseNet =
      linkedPatientSummary.balanceDueInr - linkedPatientSummary.advanceInr;
    if (numericDraftAmount <= 0 || editingTxId) {
      return Math.max(0, baseNet);
    }
    if (
      draft.status === 'REFUNDED' ||
      (draft.transactionType === 'REFUND' && draft.status === 'COMPLETED') ||
      (draft.status === 'PENDING' &&
        (draft.transactionType === 'BILL' || draft.transactionType === 'PAYMENT'))
    ) {
      return Math.max(0, baseNet + numericDraftAmount);
    }
    if (draft.status !== 'COMPLETED') {
      return Math.max(0, baseNet);
    }
    if (
      draft.transactionType === 'PAYMENT' ||
      draft.transactionType === 'ADVANCE' ||
      draft.transactionType === 'ADJUSTMENT'
    ) {
      return Math.max(0, baseNet - numericDraftAmount);
    }
    return Math.max(0, baseNet);
  }, [
    linkedPatientSummary,
    draft.status,
    draft.transactionType,
    numericDraftAmount,
    editingTxId,
  ]);

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-1.5 text-xs text-[#4A5D5B]"
      >
        <Link to="/dashboard" className="hover:text-[#1E5F5B] hover:underline">
          Admin Portal
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <Link to="/finance" className="hover:text-[#1E5F5B] hover:underline">
          Finance
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-semibold text-[#1A2423]">
          {isCreateRoute
            ? 'New Transaction'
            : editingTxId
              ? 'Edit Transaction'
              : dashboard
                ? dashboard.patient.patientName
                : 'Search Transactions'}
        </span>
      </nav>

      {/* Page Header */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#191C1C]">
            {isFormView
              ? 'Patient Finance & Transaction Entry'
              : dashboard
                ? `Patient Ledger: ${dashboard.patient.patientName}`
                : 'Patient Finance & Transaction Search'}
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            {isFormView
              ? 'Record INR (₹) bills, payments, advances, or adjustments linked to PATIENT_NAME with pending/completed controls.'
              : 'Search patient accounts via autocomplete, toggle pending vs. completed transactions, and export formatted Excel (.xlsx) histories.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isFormView ? (
            <React.Fragment key="fin-form-actions">
              <Button
                key="fin-btn-cancel"
                type="button"
                variant="outline"
                onClick={() => {
                  if (isCreateRoute) {
                    navigate(
                      queryPatient
                        ? `/admissions/${encodeURIComponent(queryPatient)}/finance`
                        : '/finance',
                    );
                  } else {
                    setEditingTxId(null);
                  }
                }}
              >
                <X className="h-4 w-4" />
                <span>Cancel</span>
              </Button>
              {canWrite && editingTxId ? (
                confirmDeleteId === editingTxId ? (
                  <React.Fragment key="fin-form-confirm-del">
                    <Button
                      key="fin-btn-confirm-del"
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={deletingId === editingTxId}
                      onClick={() =>
                        void handleDeleteTransaction({
                          id: editingTxId,
                          patientName: draft.patientName,
                          transactionReason: draft.transactionReason || 'entry',
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>
                        {deletingId === editingTxId
                          ? 'Deleting...'
                          : 'Confirm Delete'}
                      </span>
                    </Button>
                    <Button
                      key="fin-btn-cancel-del"
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel Delete
                    </Button>
                  </React.Fragment>
                ) : (
                  <Button
                    key="fin-btn-del"
                    type="button"
                    variant="destructive"
                    onClick={() => setConfirmDeleteId(editingTxId)}
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>Delete Entry</span>
                  </Button>
                )
              ) : null}
              {canWrite ? (
                <Button
                  key="fin-btn-save"
                  type="submit"
                  form="finance-entry-form"
                  disabled={saving}
                >
                  <Save className="h-4 w-4" />
                  <span>
                    {saving
                      ? 'Saving...'
                      : editingTxId
                        ? 'Save Updated Entry'
                        : 'Record Transaction'}
                  </span>
                </Button>
              ) : null}
            </React.Fragment>
          ) : (
            <React.Fragment key="fin-list-actions">
              {dashboard ? (
                <Button
                  key="fin-btn-back"
                  type="button"
                  variant="outline"
                  onClick={() => navigate('/finance')}
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>All Ledgers</span>
                </Button>
              ) : null}
              {!dashboard ? (
                <Button
                  key="fin-btn-overview"
                  type="button"
                  variant="outline"
                  onClick={() => navigate('/finance/overview')}
                >
                  <Wallet className="h-4 w-4" />
                  <span>All Patient Balances</span>
                </Button>
              ) : null}
              {dashboard && canViewAdmissions ? (
                <Button
                  key="fin-link-dossier"
                  type="button"
                  variant="outline"
                  onClick={() =>
                    navigate(
                      `/admissions/${encodeURIComponent(dashboard.patient.patientName)}`,
                    )
                  }
                >
                  <span>Admission Dossier</span>
                </Button>
              ) : null}
              {dashboard && canPreviewStatements ? (
                <Button
                  key="fin-btn-adhoc-stmt"
                  type="button"
                  variant="outline"
                  onClick={() => setShowAdHocStatementBar((prev) => !prev)}
                >
                  <FileText className="h-4 w-4" />
                  <span>Statement PDF</span>
                </Button>
              ) : null}
              {dashboard && canExport ? (
                hasMultipleEpisodes && currentEpisode ? (
                  <div
                    key="fin-btn-export-menu"
                    ref={exportMenuRef}
                    className="relative"
                  >
                    <Button
                      type="button"
                      variant="outline"
                      disabled={exporting}
                      aria-haspopup="menu"
                      aria-expanded={exportMenuOpen}
                      onClick={() => setExportMenuOpen((prev) => !prev)}
                    >
                      <FileSpreadsheet className="h-4 w-4" />
                      <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    {exportMenuOpen ? (
                      <div
                        role="menu"
                        aria-label="Export Excel options"
                        className="absolute right-0 z-30 mt-1.5 w-72 rounded-md border border-[#D8E3E1] bg-white py-1 shadow-lg"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="flex w-full cursor-pointer flex-col items-start gap-0.5 px-3.5 py-2.5 text-left transition-colors hover:bg-[#EEF4F3]"
                          onClick={() =>
                            void handleExportExcel(
                              dashboard.patient.patientName,
                              'current_episode',
                            )
                          }
                        >
                          <span className="text-sm font-semibold text-[#1A2423]">
                            Current Episode (Ep #{currentEpisode.episodeSequence})
                          </span>
                          <span className="text-[11px] text-[#4A5D5B] tabular-nums">
                            {formatIstDate(currentEpisode.admissionDate)} →{' '}
                            {currentEpisode.dischargeDate
                              ? formatIstDate(currentEpisode.dischargeDate)
                              : 'Ongoing'}{' '}
                            · Includes carry-over balance
                          </span>
                        </button>
                        <div className="my-1 border-t border-[#F1F5F4]" />
                        <button
                          type="button"
                          role="menuitem"
                          className="flex w-full cursor-pointer flex-col items-start gap-0.5 px-3.5 py-2.5 text-left transition-colors hover:bg-[#EEF4F3]"
                          onClick={() =>
                            void handleExportExcel(
                              dashboard.patient.patientName,
                              'all',
                            )
                          }
                        >
                          <span className="text-sm font-semibold text-[#1A2423]">
                            Full History (All Episodes)
                          </span>
                          <span className="text-[11px] text-[#4A5D5B] tabular-nums">
                            All {dashboard.episodes?.length ?? 0} episodes combined
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <Button
                    key="fin-btn-export"
                    type="button"
                    variant="outline"
                    disabled={exporting}
                    onClick={() =>
                      void handleExportExcel(dashboard.patient.patientName, 'all')
                    }
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
                  </Button>
                )
              ) : null}
              {canMutateActive ? (
                <Button
                  key="fin-btn-new"
                  type="button"
                  onClick={() =>
                    navigate(
                      dashboard
                        ? `/finance/new?patient=${encodeURIComponent(dashboard.patient.patientName)}`
                        : '/finance/new',
                    )
                  }
                >
                  <Plus className="h-4 w-4" />
                  <span>New Transaction</span>
                </Button>
              ) : null}
            </React.Fragment>
          )}
        </div>
      </div>

      {!isFormView ? (
        <>
          <FinanceSubNav />
          <ResendQuotaBanner />
        </>
      ) : null}

      {dashboard && showAdHocStatementBar ? (
        <Card className="border-[#1E5F5B]/30 bg-[#F8FAF9]">
          <CardContent className="flex flex-wrap items-end gap-3 p-4">
            <div className="space-y-1">
              <Label htmlFor="adhoc-preset">Instant Unstored Statement Period</Label>
              <select
                id="adhoc-preset"
                className={SELECT_CLASSES}
                value={adHocPreset}
                onChange={(e) =>
                  setAdHocPreset(e.target.value as StatementPeriodPreset)
                }
              >
                <option value="previous_month">Previous Calendar Month</option>
                <option value="current_month">Current Calendar Month</option>
                <option value="overall">Overall Admission Ledger (Current Episode)</option>
                <option value="custom">Custom Date Range</option>
              </select>
            </div>
            {adHocPreset === 'custom' ? (
              <>
                <div className="space-y-1">
                  <Label htmlFor="adhoc-from">From Date</Label>
                  <Input
                    id="adhoc-from"
                    type="date"
                    value={adHocFromDate}
                    onChange={(e) => setAdHocFromDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="adhoc-to">To Date</Label>
                  <Input
                    id="adhoc-to"
                    type="date"
                    value={adHocToDate}
                    onChange={(e) => setAdHocToDate(e.target.value)}
                  />
                </div>
              </>
            ) : null}
            <Button
              type="button"
              disabled={loadingAdHocPreview}
              onClick={() => {
                void (async () => {
                  setLoadingAdHocPreview(true);
                  setError(null);
                  try {
                    const preview = await previewAdHocStatement({
                      patientName: dashboard.patient.patientName,
                      preset: adHocPreset,
                      ...(adHocPreset === 'custom'
                        ? { fromDate: adHocFromDate, toDate: adHocToDate }
                        : {}),
                    });
                    setAdHocPreview(preview);
                  } catch (err) {
                    setError(
                      err instanceof ApiClientError
                        ? err.message
                        : 'Unable to render statement preview.',
                    );
                  } finally {
                    setLoadingAdHocPreview(false);
                  }
                })();
              }}
            >
              <FileText className="h-4 w-4" />
              <span>
                {loadingAdHocPreview
                  ? 'Rendering SF-REP-04...'
                  : 'Preview & Save as PDF'}
              </span>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <StatementHtmlPreviewModal
        title={`Patient Financial Statement — ${adHocPreview?.statementNumber ?? ''}`}
        subtitle={adHocPreview?.periodLabel}
        html={adHocPreview?.html ?? null}
        previews={adHocPreview?.previews}
        onClose={() => setAdHocPreview(null)}
      />

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* ================================================================= */}
      {/* VIEW 1: 2-COLUMN FINANCE ENTRY / EDIT FORM (/finance/new)         */}
      {/* ================================================================= */}
      {isFormView ? (
        <form
          id="finance-entry-form"
          onSubmit={(e) => void handleSubmitTransaction(e)}
          className="grid grid-cols-1 gap-6 lg:grid-cols-12"
        >
          <div className="space-y-5 lg:col-span-8">
            {/* Step 01: Patient & Admission Link */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-[#F1F5F4] pb-3.5">
                <CardTitle className="flex items-center gap-2 text-base">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#EEF4F3] font-mono text-xs font-bold text-[#1E5F5B] tabular-nums">
                    01
                  </span>
                  <span>Patient &amp; Admission Link</span>
                </CardTitle>
                <Badge variant={linkedPatientSummary ? 'success' : 'neutral'}>
                  {linkedPatientSummary ? 'Verified Record' : 'Link Required'}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                <div className="space-y-1.5">
                  <Label htmlFor="finance-entry-patient-autocomplete">
                    Patient Name / Patient ID (Prefilled DB Suggestions){' '}
                    <span className="text-[#BA1A1A]">*</span>
                  </Label>
                  <PatientNameAutocomplete
                    id="finance-entry-patient-autocomplete"
                    value={draft.patientName}
                    disabled={Boolean(editingTxId)}
                    includeArchived
                    onChange={(val) =>
                      setDraft((prev) => ({ ...prev, patientName: val }))
                    }
                    onSelect={(item) => {
                      setDraft((prev) => ({
                        ...prev,
                        patientName: item.patientName,
                      }));
                      void loadLinkedPatientContext(item.patientName);
                    }}
                    placeholder="Type Patient Full Name or Patient ID..."
                  />
                </div>

                {linkedPatientInfo || linkedPatientSummary ? (
                  <div className="space-y-3">
                    <div className="grid gap-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 text-xs sm:grid-cols-3">
                      <div>
                        <span className="text-[#4A5D5B]">Linked Patient ID</span>
                        <p className="mt-0.5 font-mono font-semibold text-[#1E5F5B] tabular-nums">
                          {linkedPatientInfo?.patientId || 'Linked'}
                        </p>
                      </div>
                      <div>
                        <span className="text-[#4A5D5B]">Guardian / Phone</span>
                        <p className="mt-0.5 font-medium text-[#1A2423] tabular-nums">
                          {linkedPatientInfo?.guardianName ||
                            linkedPatientInfo?.fatherName ||
                            '—'}
                          {linkedPatientInfo?.guardianPhoneNumber
                            ? ` (${linkedPatientInfo.guardianPhoneNumber})`
                            : linkedPatientInfo?.patientMobileNumber
                              ? ` (${linkedPatientInfo.patientMobileNumber})`
                              : ''}
                        </p>
                      </div>
                      <div>
                        <span className="text-[#4A5D5B]">Current Balance Due</span>
                        <p className="mt-0.5 font-bold text-[#1E5F5B] tabular-nums">
                          {linkedPatientSummary
                            ? formatInr(linkedPatientSummary.balanceDueInr)
                            : '—'}
                        </p>
                      </div>
                    </div>
                    {linkedPatientInfo ? (
                      linkedPatientInfo.statementEmailExcluded ? (
                        <Alert variant="warning">
                          <span>
                            Guardian statement email delivery is{' '}
                            <strong>excluded</strong> for this patient. Update
                            guardian preferences in the Admission Dossier before
                            emailing statements.
                          </span>
                        </Alert>
                      ) : !linkedPatientInfo.guardianEmail?.trim() ||
                        !linkedPatientInfo.guardianEmailVerified ? (
                        <Alert variant="warning">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              <strong>Guardian Email Unverified:</strong>{' '}
                              {linkedPatientInfo.guardianEmail?.trim()
                                ? 'The guardian email address is not verified yet.'
                                : 'No guardian email address is recorded.'}{' '}
                              Archived monthly/individual PDFs and email
                              campaigns cannot be queued or sent until verified
                              in the Admission Dossier.
                            </span>
                            {canViewAdmissions ? (
                              <Link
                                to={`/admissions/${encodeURIComponent(linkedPatientInfo.patientName)}`}
                                className="font-semibold underline"
                              >
                                Open Admission Dossier
                              </Link>
                            ) : null}
                          </div>
                        </Alert>
                      ) : null
                    ) : canViewAdmissions && linkedPatientSummary ? (
                      <Alert variant="info">
                        <span>
                          <strong>Clinical Dossier Archived:</strong> This
                          patient is not in active Admissions. Transaction
                          updates here are saved in PostgreSQL only; the
                          Backblaze B2 finance archive (
                          <code>finance-ledger.json.enc</code>) updates and
                          merges automatically when settled retention cleanup
                          runs.
                        </span>
                      </Alert>
                    ) : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>

            {/* Step 02: Fee & INR Breakdown */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-[#F1F5F4] pb-3.5">
                <CardTitle className="flex items-center gap-2 text-base">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#EEF4F3] font-mono text-xs font-bold text-[#1E5F5B] tabular-nums">
                    02
                  </span>
                  <span>Transaction Type &amp; INR Amount</span>
                </CardTitle>
                <span className="text-xs font-semibold text-[#4A5D5B]">
                  Currency: INR (₹)
                </span>
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="tx-type">
                      Transaction Type <span className="text-[#BA1A1A]">*</span>
                    </Label>
                    <select
                      id="tx-type"
                      className={SELECT_CLASSES}
                      value={draft.transactionType}
                      onChange={(e) => {
                        const nextType = e.target.value as FinanceTransactionType;
                        const mapped = defaultStatusForTransactionType(nextType);
                        setDraft((p) => ({
                          ...p,
                          transactionType: nextType,
                          status: mapped.status,
                          isSettled: mapped.isSettled,
                        }));
                      }}
                    >
                      {TRANSACTION_TYPES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                      {draft.editingId &&
                      !TRANSACTION_TYPES.some(
                        (opt) => opt.value === draft.transactionType,
                      ) ? (
                        <option value={draft.transactionType}>
                          {draft.transactionType}
                        </option>
                      ) : null}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="tx-category">
                      Billing / Expense Category{' '}
                      <span className="text-[#BA1A1A]">*</span>
                    </Label>
                    <select
                      id="tx-category"
                      className={SELECT_CLASSES}
                      value={draft.category}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          category: e.target.value as FinanceCategory,
                        }))
                      }
                    >
                      {TRANSACTION_CATEGORIES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="tx-amount">
                      Transaction Amount (INR ₹){' '}
                      <span className="text-[#BA1A1A]">*</span>
                    </Label>
                    <Input
                      id="tx-amount"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      placeholder="0.00"
                      className="font-mono tabular-nums"
                      value={draft.transactionAmountInr}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          transactionAmountInr: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="tx-reason">
                      Transaction Reason / Description{' '}
                      <span className="text-[#BA1A1A]">*</span>
                    </Label>
                    <Input
                      id="tx-reason"
                      required
                      maxLength={500}
                      placeholder="e.g. Monthly rehabilitation fee, Doctor visit, Pharmacy..."
                      value={draft.transactionReason}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          transactionReason: e.target.value,
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-lg bg-[#F2F4F3] px-4 py-3">
                  <span className="text-sm font-semibold text-[#1A2423]">
                    Transaction Entry Value
                  </span>
                  <span className="text-xl font-bold text-[#004743] tabular-nums">
                    {formatInr(numericDraftAmount)}
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* Step 03: Payment Method, Status & Remarks */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-[#F1F5F4] pb-3.5">
                <CardTitle className="flex items-center gap-2 text-base">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#EEF4F3] font-mono text-xs font-bold text-[#1E5F5B] tabular-nums">
                    03
                  </span>
                  <span>Payment, Status &amp; Remarks</span>
                </CardTitle>
                <span className="text-xs font-medium text-[#4A5D5B]">
                  Audit-Logged
                </span>
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="tx-date">
                      Transaction Date <span className="text-[#BA1A1A]">*</span>
                    </Label>
                    <Input
                      id="tx-date"
                      type="date"
                      required
                      className="tabular-nums"
                      value={draft.transactionDate}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          transactionDate: e.target.value,
                        }))
                      }
                    />
                    {linkedPatientEpisodes.length > 0 ? (
                      matchedDraftEpisode ? (
                        <p className="text-[11px] font-medium text-[#1E5F5B] tabular-nums">
                          Auto-linked to Episode #{matchedDraftEpisode.episodeSequence} (
                          {formatIstDate(matchedDraftEpisode.admissionDate)} →{' '}
                          {matchedDraftEpisode.dischargeDate
                            ? formatIstDate(matchedDraftEpisode.dischargeDate)
                            : 'Ongoing'}
                          )
                        </p>
                      ) : (
                        <p className="text-[11px] font-medium text-[#BA1A1A] tabular-nums">
                          Outside valid episode date range(s):{' '}
                          {linkedPatientEpisodes
                            .map(
                              (ep) =>
                                `Ep #${ep.episodeSequence} (${formatIstDate(ep.admissionDate)} → ${ep.dischargeDate ? formatIstDate(ep.dischargeDate) : `Ongoing, max ${formatIstDate(linkedTodayIst)}`})`,
                            )
                            .join(', ')}
                        </p>
                      )
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="tx-ref">UTR / Reference / Receipt No.</Label>
                    <Input
                      id="tx-ref"
                      maxLength={100}
                      placeholder="e.g. UPI-609618442910"
                      value={draft.referenceNo}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, referenceNo: e.target.value }))
                      }
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Payment Method</Label>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                    {PAYMENT_METHODS.map((pm) => {
                      const active = draft.paymentMethod === pm.value;
                      return (
                        <button
                          key={pm.value}
                          type="button"
                          onClick={() =>
                            setDraft((p) => ({ ...p, paymentMethod: pm.value }))
                          }
                          className={cn(
                            'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors',
                            active
                              ? 'border-[#1E5F5B] bg-[#EEF4F3] text-[#1E5F5B]'
                              : 'border-[#D8E3E1] bg-white text-[#4A5D5B] hover:bg-[#F8FAF9]',
                          )}
                        >
                          <span
                            className={cn(
                              'h-3 w-3 rounded-full border',
                              active
                                ? 'border-4 border-[#1E5F5B] bg-white'
                                : 'border-[#6F7978]',
                            )}
                          />
                          <span>{pm.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="tx-status-select">Transaction Status</Label>
                  <select
                    id="tx-status-select"
                    disabled
                    aria-readonly="true"
                    className={cn(
                      SELECT_CLASSES,
                      'cursor-not-allowed bg-[#F1F5F4] text-[#4A5D5B]',
                    )}
                    value={draft.status}
                  >
                    <option value="PENDING">Pending (Not Yet Made)</option>
                    <option value="COMPLETED">Completed / Made</option>
                    <option value="REFUNDED">Refunded</option>
                    {draft.editingId && draft.status === 'CANCELLED' ? (
                      <option value="CANCELLED">Cancelled</option>
                    ) : null}
                  </select>
                  <p className="text-[11px] text-[#4A5D5B]">
                    Status is automatically set based on Transaction Type and
                    cannot be changed manually.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="tx-note">Remarks / Status Note</Label>
                  <textarea
                    id="tx-note"
                    rows={3}
                    maxLength={300}
                    placeholder="Optional remark on installment, cancellation reason, or refund note..."
                    value={draft.statusNote}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, statusNote: e.target.value }))
                    }
                    className={TEXTAREA_CLASSES}
                  />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Sticky Right Sidebar Rail */}
          <aside className="space-y-5 lg:col-span-4">
            <div className="space-y-5 lg:sticky lg:top-6">
              <Card className="border-[#B9E9E4] bg-[#EEF4F3]/75">
                <CardContent className="space-y-2 p-5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1E5F5B]">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>Billing &amp; Audit Notice</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#3F4947]">
                    All financial entries are stored in INR (<code>₹</code>),
                    linked by Foreign Key to the resident&apos;s{' '}
                    <code>PATIENT_NAME</code>, and permanently recorded in the
                    administrative audit log.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between border-b border-[#F1F5F4] pb-3">
                  <CardTitle className="text-base">Transaction Summary</CardTitle>
                  <StatusBadge status={draft.status} />
                </CardHeader>
                <CardContent className="space-y-3 pt-4 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-[#4A5D5B]">Patient Account</span>
                    <span className="font-semibold text-[#1A2423]">
                      {draft.patientName || 'Not selected'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#4A5D5B]">Type</span>
                    <span className="font-medium text-[#1A2423]">
                      {draft.transactionType} · {draft.category.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#4A5D5B]">Entry Amount</span>
                    <span className="font-bold text-[#1E5F5B] tabular-nums">
                      {formatInr(numericDraftAmount)}
                    </span>
                  </div>
                  {projectedBalance !== null ? (
                    <div className="flex justify-between gap-2 border-t border-[#F1F5F4] pt-2.5 text-sm">
                      <span className="font-semibold text-[#1A2423]">
                        {editingTxId ? 'Current Balance Due' : 'Projected Balance'}
                      </span>
                      <span className="font-bold text-[#004743] tabular-nums">
                        {formatInr(projectedBalance)}
                      </span>
                    </div>
                  ) : null}

                  <div className="space-y-2 pt-2">
                    <Button
                      type="submit"
                      className="w-full"
                      disabled={saving}
                    >
                      <Save className="h-4 w-4" />
                      <span>
                        {saving
                          ? 'Recording...'
                          : editingTxId
                            ? 'Save Transaction Changes'
                            : 'Complete & Record Transaction'}
                      </span>
                    </Button>
                    {canWrite && editingTxId ? (
                      confirmDeleteId === editingTxId ? (
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={deletingId === editingTxId}
                            onClick={() =>
                              void handleDeleteTransaction({
                                id: editingTxId,
                                patientName: draft.patientName,
                                transactionReason:
                                  draft.transactionReason || 'entry',
                              })
                            }
                          >
                            {deletingId === editingTxId
                              ? 'Deleting...'
                              : 'Confirm Delete'}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="w-full"
                          onClick={() => setConfirmDeleteId(editingTxId)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete Transaction</span>
                        </Button>
                      )
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            </div>
          </aside>

          {/* Linked Patient Existing Entries (manage / delete mistaken entries directly from Transaction Entry) */}
          {draft.patientName.trim() && linkedPatientTransactions.length > 0 ? (
            <Card className="lg:col-span-12">
              <CardHeader className="flex flex-row items-center justify-between border-b border-[#F1F5F4] pb-3.5">
                <CardTitle className="text-base">
                  Recorded Entries for {draft.patientName.trim()} (
                  {linkedPatientTransactions.length})
                </CardTitle>
                <span className="text-xs text-[#4A5D5B]">
                  Edit or delete mistaken entries directly
                </span>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                        <th className="px-4 py-2.5">Date</th>
                        <th className="px-4 py-2.5">Episode</th>
                        <th className="px-4 py-2.5">Type</th>
                        <th className="px-4 py-2.5">Reason</th>
                        <th className="px-4 py-2.5 text-right">Amount (INR)</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F4]">
                      {linkedPatientTransactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-[#F8FAF9]">
                          <td className="px-4 py-2.5 text-[#4A5D5B] tabular-nums">
                            {formatIstDate(tx.transactionDate)}
                          </td>
                          <td className="px-4 py-2.5 tabular-nums">
                            {tx.episodeSequence ? (
                              <Badge
                                variant="neutral"
                                title={
                                  tx.episodeAdmissionDate
                                    ? `${formatIstDate(tx.episodeAdmissionDate)} → ${tx.episodeDischargeDate ? formatIstDate(tx.episodeDischargeDate) : 'Ongoing'}`
                                    : undefined
                                }
                              >
                                Ep #{tx.episodeSequence}
                              </Badge>
                            ) : (
                              <span className="text-[#7A8C89]">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-[#1A2423]">
                            {tx.transactionType}
                          </td>
                          <td className="px-4 py-2.5 text-[#1A2423]">
                            {tx.transactionReason}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#1A2423] tabular-nums">
                            {formatInr(tx.transactionAmountInr)}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusBadge status={tx.status} />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => openEditForm(tx)}
                                title="Edit entry"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              {confirmDeleteId === tx.id ? (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    disabled={deletingId === tx.id}
                                    onClick={() =>
                                      void handleDeleteTransaction(tx)
                                    }
                                  >
                                    {deletingId === tx.id
                                      ? 'Deleting...'
                                      : 'Confirm'}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    Cancel
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Delete transaction ${tx.transactionReason}`}
                                  title="Delete transaction"
                                  onClick={() => setConfirmDeleteId(tx.id)}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-[#991B1B]" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </form>
      ) : (
        /* =============================================================== */
        /* VIEW 2: FINANCE SEARCH, LEDGER & INSPECTOR (/finance)           */
        /* =============================================================== */
        <div className="space-y-5">
          {/* Search & Filters Card */}
          <Card>
            <CardContent className="pt-5">
              <form onSubmit={handleSearchSubmit} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-6">
                    <Label
                      htmlFor="finance-dashboard-autocomplete"
                      className="leading-tight"
                    >
                      Patient Name (Prefilled DB Suggestions)
                    </Label>
                    <PatientNameAutocomplete
                      id="finance-dashboard-autocomplete"
                      value={autocompleteValue}
                      includeArchived
                      onChange={handleSearchQueryChange}
                      onSelect={(item) => {
                        setNotice(null);
                        setError(null);
                        setAppliedSearch('');
                        setPatientLedgerSearchActive(true);
                        setHasSearched(true);
                        navigate(
                          `/admissions/${encodeURIComponent(item.patientName)}/finance`,
                        );
                      }}
                      placeholder="Search Patient Full Name or Patient ID..."
                    />
                  </div>

                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-6">
                    <Label htmlFor="fin-filter-from">From / To Date</Label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Input
                        id="fin-filter-from"
                        type="date"
                        aria-label="From date"
                        className="min-w-[160px]"
                        value={fromDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNotice(null);
                          setFromDate(val);
                          if (val || autocompleteValue.trim() || toDate) {
                            setHasSearched(true);
                          } else {
                            clearFinanceResults();
                          }
                        }}
                      />
                      <Input
                        id="fin-filter-to"
                        type="date"
                        aria-label="To date"
                        className="min-w-[160px]"
                        value={toDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNotice(null);
                          setToDate(val);
                          if (val || autocompleteValue.trim() || fromDate) {
                            setHasSearched(true);
                          } else {
                            clearFinanceResults();
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F4] pt-3">
                  <p className="text-xs text-[#4A5D5B]">
                    All financial entries link to{' '}
                    <code>patient_admissions.patient_name</code> in{' '}
                    <strong>INR (₹)</strong>.
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleResetFilters}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reset</span>
                    </Button>
                    <Button type="submit" size="sm">
                      <Search className="h-3.5 w-3.5" />
                      <span>Search Database</span>
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Selected Patient Header Banner */}
          {dashboard ? (
            <div className="space-y-3">
              {isArchivedPatient ? (
                <Alert variant="warning">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>Read-only (Archived Patient):</strong> Financial
                      transactions cannot be added, edited, or deleted while
                      this patient is archived. Restore the patient from
                      Admission Archive first, make your changes, and
                      re-archive.
                    </span>
                    <Link
                      to="/admissions/archives"
                      className="font-semibold text-[#1E5F5B] underline underline-offset-2 hover:text-[#004743]"
                    >
                      Open Admission Archive
                    </Link>
                  </div>
                </Alert>
              ) : null}
              <Card className="border-[#B9E9E4] bg-[#EEF4F3]/50">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <IndianRupee className="h-4 w-4 text-[#1E5F5B]" />
                    <span className="text-base font-bold text-[#1A2423]">
                      {dashboard.patient.patientName}
                    </span>
                    <Badge variant="brand" className="font-mono tabular-nums">
                      {dashboard.patient.patientId}
                    </Badge>
                    {dashboard.patient.statementEmailExcluded ? (
                      <Badge variant="danger">
                        Guardian Emails Excluded
                      </Badge>
                    ) : dashboard.patient.guardianEmail?.trim() &&
                      dashboard.patient.guardianEmailVerified ? (
                      <Badge variant="success">Guardian Email Verified</Badge>
                    ) : (
                      <Badge variant="warning">Guardian Email Unverified</Badge>
                    )}
                    <span className="text-xs text-[#4A5D5B] tabular-nums">
                      Admitted {formatIstDate(dashboard.patient.admissionDate)}
                      {dashboard.patient.dischargeDate
                        ? ` · Discharged ${formatIstDate(dashboard.patient.dischargeDate)}`
                        : ''}
                      {dashboard.patient.assignedRoomBedNo
                        ? ` · ${dashboard.patient.assignedRoomBedNo}`
                        : ''}
                    </span>
                    {dashboard.episodes && dashboard.episodes.length > 0 ? (
                      <div className="flex w-full flex-wrap items-center gap-1.5 pt-1">
                        {dashboard.episodes.map((ep) => (
                          <Badge
                            key={ep.id}
                            variant="neutral"
                            className="font-mono text-[10px] tabular-nums"
                          >
                            Ep #{ep.episodeSequence}:{' '}
                            {formatIstDate(ep.admissionDate)} →{' '}
                            {ep.dischargeDate
                              ? formatIstDate(ep.dischargeDate)
                              : 'Ongoing'}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <span className="text-xs font-semibold text-[#1E5F5B] tabular-nums">
                    {dashboard.summary.totalTransactions} transactions
                  </span>
                </CardContent>
              </Card>
              {dashboard.patient.statementEmailExcluded ? (
                <Alert variant="warning">
                  <span>
                    Guardian email delivery is <strong>excluded</strong> for{' '}
                    {dashboard.patient.patientName}. Statement emails will not
                    be dispatched unless re-enabled in the Admission Dossier.
                  </span>
                </Alert>
              ) : !dashboard.patient.guardianEmail?.trim() ||
                !dashboard.patient.guardianEmailVerified ? (
                <Alert variant="warning">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>Guardian Email Unverified:</strong>{' '}
                      {dashboard.patient.guardianEmail?.trim()
                        ? 'The guardian email address on file has not been verified by an Administrator.'
                        : 'No guardian email address is recorded in the database.'}{' '}
                      Archived PDF statements and automated/manual email
                      campaigns cannot be queued or sent until verified.
                    </span>
                    {canViewAdmissions ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          navigate(
                            `/admissions/${encodeURIComponent(dashboard.patient.patientName)}`,
                          )
                        }
                      >
                        Verify in Admission Dossier
                      </Button>
                    ) : null}
                  </div>
                </Alert>
              ) : null}
            </div>
          ) : null}

          {/* Simplified INR Summary Tiles */}
          {activeSummary ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase text-[#4A5D5B]">
                    Advance
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#065F46] tabular-nums">
                    {formatInr(activeSummary.advanceInr)}
                  </p>
                  <p className="mt-1 text-[11px] text-[#4A5D5B] tabular-nums">
                    {activeSummary.advanceInr > 0
                      ? activeSummary.refundedTotalInr > 0
                        ? `Credit after refunds (Paid: ${formatInr(activeSummary.completedPaidInr)})`
                        : `Credit above pending dues (Paid: ${formatInr(activeSummary.completedPaidInr)})`
                      : `Payments received: ${formatInr(activeSummary.completedPaidInr)}`}
                  </p>
                </CardContent>
              </Card>
              <Card className="border-[#B9E9E4]">
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase text-[#1E5F5B]">
                    Net Balance Due
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#1E5F5B] tabular-nums">
                    {formatInr(activeSummary.balanceDueInr)}
                  </p>
                  <p className="mt-1 text-[11px] text-[#4A5D5B] tabular-nums">
                    {activeSummary.refundedTotalInr > 0
                      ? 'Pending dues + refunds less completed payments'
                      : activeSummary.pendingTotalInr > 0
                        ? `Pending dues (${formatInr(activeSummary.pendingTotalInr)}) less completed payments`
                        : 'Pending dues less completed payments'}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase text-[#991B1B]">
                    Refunded
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#991B1B] tabular-nums">
                    {formatInr(activeSummary.refundedTotalInr)}
                  </p>
                  <p className="mt-1 text-[11px] text-[#4A5D5B] tabular-nums">
                    {activeSummary.refundedCount} refunded{' '}
                    {activeSummary.refundedCount === 1 ? 'entry' : 'entries'}
                  </p>
                </CardContent>
              </Card>
            </div>
          ) : null}

          {/* Transactions Table Card */}
          <Card>
            <CardHeader className="flex flex-col gap-3 border-b border-[#F1F5F4] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base tabular-nums">
                Showing {displayedTransactions.length} matching transactions
                {dashboard ? ` for ${dashboard.patient.patientName}` : ''}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {loading ? (
                <div className="p-8 text-center text-sm text-[#4A5D5B]">
                  Loading INR transactions...
                </div>
              ) : displayedTransactions.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#4A5D5B]">
                  {hasSearched ? (
                    <>
                      No financial transactions found. Click{' '}
                      <strong>New Transaction</strong> to record an INR entry.
                    </>
                  ) : (
                    <>
                      Enter a Patient Name, choose filters, or click{' '}
                      <strong>Search Database</strong> to display financial
                      transactions.
                    </>
                  )}
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold uppercase tracking-wider text-[#4A5D5B]">
                          <th className="px-3 py-3 text-center">Select</th>
                          <th className="px-4 py-3">Receipt / Ref</th>
                          {!dashboard ? (
                            <th className="px-4 py-3">Patient Name &amp; ID</th>
                          ) : null}
                          <th className="px-4 py-3">Type &amp; Category</th>
                          <th className="px-4 py-3">Reason</th>
                          <th className="px-4 py-3 text-right">Amount (INR)</th>
                          <th className="px-4 py-3">Date</th>
                          <th className="px-4 py-3">Episode</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F4]">
                        {displayedTransactions.map((tx) => {
                          const isRowSelected = selectedTxId === tx.id;
                          return (
                            <tr
                              key={tx.id}
                              onClick={() => toggleSelectTx(tx.id)}
                              className={cn(
                                'cursor-pointer transition-colors',
                                isRowSelected
                                  ? 'bg-[#EEF4F3]/75'
                                  : 'hover:bg-[#F8FAF9]',
                              )}
                            >
                              <td
                                className="px-3 py-3 text-center"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="radio"
                                  name="selected-ledger-tx"
                                  checked={isRowSelected}
                                  onChange={() => setSelectedTxId(tx.id)}
                                  onClick={() => {
                                    if (isRowSelected) {
                                      setSelectedTxId(null);
                                    }
                                  }}
                                  aria-label={`Select transaction ${tx.transactionReason}`}
                                  title="Select to inspect transaction details below"
                                  className="h-4 w-4 cursor-pointer accent-[#1E5F5B]"
                                />
                              </td>
                              <td className="px-4 py-3 font-mono text-xs text-[#1E5F5B] tabular-nums">
                                {tx.referenceNo || tx.id.slice(0, 8).toUpperCase()}
                              </td>
                              {!dashboard ? (
                                <td
                                  className="px-4 py-3"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigate(
                                        `/admissions/${encodeURIComponent(tx.patientName)}/finance`,
                                      )
                                    }
                                    className="cursor-pointer font-semibold text-[#1E5F5B] hover:underline"
                                  >
                                    {tx.patientName}
                                  </button>
                                  {tx.patientId ? (
                                    <span className="block font-mono text-[11px] text-[#4A5D5B] tabular-nums">
                                      {tx.patientId}
                                    </span>
                                  ) : null}
                                </td>
                              ) : null}
                              <td className="px-4 py-3 text-xs">
                                <span className="font-semibold text-[#1A2423]">
                                  {tx.transactionType}
                                </span>
                                <span className="block text-[#4A5D5B]">
                                  {tx.category.replace(/_/g, ' ')}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-xs text-[#1A2423]">
                                <p className="font-medium">
                                  {tx.transactionReason}
                                </p>
                                {tx.paymentMethod ? (
                                  <span className="text-[11px] text-[#4A5D5B]">
                                    {tx.paymentMethod.replace(/_/g, ' ')}
                                  </span>
                                ) : null}
                              </td>
                              <td className="px-4 py-3 text-right font-mono text-sm font-semibold text-[#1A2423] tabular-nums">
                                {formatInr(tx.transactionAmountInr)}
                              </td>
                              <td className="px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                                {formatIstDate(tx.transactionDate)}
                              </td>
                              <td className="px-4 py-3 text-xs tabular-nums">
                                {tx.episodeSequence ? (
                                  <Badge
                                    variant="neutral"
                                    title={
                                      tx.episodeAdmissionDate
                                        ? `${formatIstDate(tx.episodeAdmissionDate)} → ${tx.episodeDischargeDate ? formatIstDate(tx.episodeDischargeDate) : 'Ongoing'}`
                                        : undefined
                                    }
                                  >
                                    Ep #{tx.episodeSequence}
                                  </Badge>
                                ) : (
                                  <span className="text-[#7A8C89]">—</span>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <StatusBadge status={tx.status} />
                              </td>
                              <td
                                className="px-4 py-3 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {canMutateActive ? (
                                  <div className="inline-flex items-center gap-1">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => openEditForm(tx)}
                                      title="Edit entry"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                    </Button>
                                    {confirmDeleteId === tx.id ? (
                                        <>
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="destructive"
                                            disabled={deletingId === tx.id}
                                            onClick={() =>
                                              void handleDeleteTransaction(tx)
                                            }
                                          >
                                            {deletingId === tx.id
                                              ? 'Deleting...'
                                              : 'Confirm'}
                                          </Button>
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            onClick={() =>
                                              setConfirmDeleteId(null)
                                            }
                                          >
                                            Cancel
                                          </Button>
                                        </>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="ghost"
                                          aria-label={`Delete transaction ${tx.transactionReason}`}
                                          title="Delete transaction"
                                          onClick={() =>
                                            setConfirmDeleteId(tx.id)
                                          }
                                        >
                                          <Trash2 className="h-3.5 w-3.5 text-[#991B1B]" />
                                        </Button>
                                      )}
                                    </div>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Card Stack (< 768px) */}
                    <div className="divide-y divide-[#F1F5F4] md:hidden">
                      {displayedTransactions.map((tx) => {
                        const isRowSelected = selectedTxId === tx.id;
                        return (
                          <div
                            key={tx.id}
                            onClick={() => toggleSelectTx(tx.id)}
                            className={cn(
                              'space-y-2 p-4',
                              isRowSelected
                                ? 'bg-[#EEF4F3]/75'
                                : 'bg-white',
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5">
                                <input
                                  type="radio"
                                  name="selected-ledger-tx-mobile"
                                  checked={isRowSelected}
                                  onChange={() => setSelectedTxId(tx.id)}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (isRowSelected) {
                                      setSelectedTxId(null);
                                    }
                                  }}
                                  aria-label={`Select transaction ${tx.transactionReason}`}
                                  className="mt-0.5 h-4 w-4 cursor-pointer accent-[#1E5F5B]"
                                />
                                <div>
                                  <p className="font-semibold text-[#1A2423]">
                                    {tx.patientName}
                                  </p>
                                  <p className="text-xs text-[#4A5D5B]">
                                    {tx.transactionType} ·{' '}
                                    {tx.category.replace(/_/g, ' ')}
                                    {tx.episodeSequence
                                      ? ` · Ep #${tx.episodeSequence}`
                                      : ''}
                                  </p>
                                </div>
                              </div>
                              <StatusBadge status={tx.status} />
                            </div>
                            <p className="text-xs text-[#1A2423]">
                              {tx.transactionReason}
                            </p>
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <span className="font-mono text-sm font-bold text-[#1E5F5B]">
                                {formatInr(tx.transactionAmountInr)}
                              </span>
                              <span className="text-[#4A5D5B]">
                                {formatIstDate(tx.transactionDate)}
                              </span>
                            </div>
                            {canMutateActive ? (
                              <div
                                className="flex flex-wrap items-center gap-2 pt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openEditForm(tx)}
                                >
                                  Edit
                                </Button>
                                {confirmDeleteId === tx.id ? (
                                  <>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="destructive"
                                      disabled={deletingId === tx.id}
                                      onClick={() =>
                                        void handleDeleteTransaction(tx)
                                      }
                                    >
                                      {deletingId === tx.id
                                        ? 'Deleting...'
                                        : 'Confirm'}
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setConfirmDeleteId(null)}
                                    >
                                      Cancel
                                    </Button>
                                  </>
                                ) : (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    onClick={() => setConfirmDeleteId(tx.id)}
                                  >
                                    Delete
                                  </Button>
                                )}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            {/* Dynamically Rendered Selected Transaction Inspector Section */}
            {selectedTx ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    Selected Transaction Details
                  </h2>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedTxId(null)}
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Clear Selection</span>
                  </Button>
                </div>

                {[selectedTx].map((tx) => (
                  <Card key={tx.id}>
                    <CardContent className="space-y-4 p-5">
                      <div className="flex flex-col gap-3 border-b border-[#F1F5F4] pb-4 lg:flex-row lg:items-center lg:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-bold text-[#1A2423]">
                              {tx.patientName}
                            </h3>
                            <Badge variant="brand" className="font-mono tabular-nums">
                              {tx.referenceNo || tx.id.slice(0, 8).toUpperCase()}
                            </Badge>
                            <StatusBadge status={tx.status} />
                          </div>
                          <p className="mt-1 text-xs text-[#4A5D5B] tabular-nums">
                            {tx.patientId ? `Patient ID: ${tx.patientId} · ` : ''}
                            Transaction Date: {formatIstDate(tx.transactionDate)}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {!dashboard ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                navigate(
                                  `/admissions/${encodeURIComponent(tx.patientName)}/finance`,
                                )
                              }
                            >
                              Open Patient Ledger
                            </Button>
                          ) : null}
                          {!dashboard && canExport ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={exporting}
                              onClick={() =>
                                void handleExportExcel(tx.patientName, 'all')
                              }
                            >
                              <FileSpreadsheet className="h-3.5 w-3.5" />
                              <span>Export Excel</span>
                            </Button>
                          ) : null}
                          {canMutateActive ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => openEditForm(tx)}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>Edit Entry</span>
                              </Button>
                              {confirmDeleteId === tx.id ? (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    disabled={deletingId === tx.id}
                                    onClick={() =>
                                      void handleDeleteTransaction(tx)
                                    }
                                  >
                                    {deletingId === tx.id
                                      ? 'Deleting...'
                                      : 'Confirm Delete'}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    Cancel
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  onClick={() => setConfirmDeleteId(tx.id)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Delete</span>
                                </Button>
                              )}
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="grid gap-4 md:grid-cols-3">
                        <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-4 space-y-2 text-xs">
                          <p className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                            Billing Breakdown
                          </p>
                          <div className="flex justify-between gap-2">
                            <span className="text-[#4A5D5B]">
                              Entry Amount (INR):
                            </span>
                            <span className="font-bold text-[#1A2423] tabular-nums">
                              {formatInr(tx.transactionAmountInr)}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-[#4A5D5B]">
                              Transaction Type:
                            </span>
                            <span className="font-medium text-[#1A2423]">
                              {tx.transactionType}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-[#4A5D5B]">Category:</span>
                            <span className="font-medium text-[#1A2423]">
                              {tx.category.replace(/_/g, ' ')}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-4 space-y-2 text-xs">
                          <p className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                            Payment &amp; UTR Details
                          </p>
                          <div className="flex justify-between gap-2">
                            <span className="text-[#4A5D5B]">Method:</span>
                            <span className="font-medium text-[#1A2423]">
                              {tx.paymentMethod?.replace(/_/g, ' ') || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-[#4A5D5B]">
                              Reference / UTR:
                            </span>
                            <span className="font-mono font-medium text-[#1A2423] tabular-nums">
                              {tx.referenceNo || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-[#4A5D5B]">
                              Settlement Flag:
                            </span>
                            <span className="font-medium text-[#1A2423]">
                              {tx.isSettled ? 'Checked (Made)' : 'Unchecked'}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-4 space-y-2 text-xs">
                          <p className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                            Reason &amp; Remarks
                          </p>
                          <p className="font-medium text-[#1A2423]">
                            {tx.transactionReason}
                          </p>
                          <p className="leading-relaxed text-[#4A5D5B]">
                            {tx.statusNote || 'No additional status remarks.'}
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : null}
        </div>
      )}
    </div>
  );
}
