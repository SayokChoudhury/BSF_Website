import * as React from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import {
  Ban,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileSpreadsheet,
  IndianRupee,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import { PatientNameAutocomplete } from '@/components/admissions/PatientNameAutocomplete';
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
  exportPatientFinanceCsv,
  fetchAdminAdmissionByName,
  fetchAdminFinanceList,
  fetchPatientFinanceDashboard,
  updateFinanceTransaction,
} from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type {
  FinanceCategory,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
  FinanceTransactionView,
  PatientAdmissionDetailView,
  PatientFinanceDashboardResponse,
  PatientFinanceSummaryView,
} from '@/types/step42b';

const SELECT_CLASSES =
  'h-9 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TEXTAREA_CLASSES =
  'w-full rounded-md border border-[#D8E3E1] bg-white px-3 py-2 text-sm text-[#1A2423] placeholder:text-[#7A8C89] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const TRANSACTION_TYPES: readonly { value: FinanceTransactionType; label: string }[] = [
  { value: 'BILL', label: 'Bill / Charge' },
  { value: 'PAYMENT', label: 'Payment Received' },
  { value: 'ADVANCE', label: 'Admission Advance' },
  { value: 'EXPENSE', label: 'Internal Expense' },
  { value: 'ADJUSTMENT', label: 'Adjustment / Discount' },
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

function emptyDraft(patientName = ''): TransactionFormDraft {
  return {
    editingId: null,
    patientName,
    transactionType: 'BILL',
    category: 'TREATMENT_FEE',
    transactionDate: new Date().toISOString().slice(0, 10),
    transactionAmountInr: '',
    transactionReason: '',
    paymentMethod: 'N_A',
    referenceNo: '',
    status: 'PENDING',
    isSettled: false,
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
  const canViewAdmissions = hasPermission('admission:read');

  // Search / filter state
  const [autocompleteValue, setAutocompleteValue] = React.useState(
    activePatientName ?? '',
  );
  const [appliedSearch, setAppliedSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<
    FinanceTransactionStatus | ''
  >('');
  const [typeFilter, setTypeFilter] = React.useState<
    FinanceTransactionType | ''
  >('');
  const [methodFilter, setMethodFilter] = React.useState<
    FinancePaymentMethod | ''
  >('');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');

  const [dashboard, setDashboard] =
    React.useState<PatientFinanceDashboardResponse | null>(null);
  const [globalList, setGlobalList] = React.useState<FinanceTransactionView[]>([]);
  const [globalSummary, setGlobalSummary] =
    React.useState<PatientFinanceSummaryView | null>(null);
  const [selectedTx, setSelectedTx] =
    React.useState<FinanceTransactionView | null>(null);
  const [loading, setLoading] = React.useState(true);

  // Create / Edit 2-column form state
  const [editingTxId, setEditingTxId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<TransactionFormDraft>(() =>
    emptyDraft(activePatientName ?? queryPatient),
  );
  const [linkedPatientInfo, setLinkedPatientInfo] =
    React.useState<PatientAdmissionDetailView | null>(null);
  const [linkedPatientSummary, setLinkedPatientSummary] =
    React.useState<PatientFinanceSummaryView | null>(null);

  const [saving, setSaving] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const isFormView = isCreateRoute || editingTxId !== null;

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (activePatientName) {
        const res = await fetchPatientFinanceDashboard(activePatientName);
        setDashboard(res);
        setAutocompleteValue(res.patient.patientName);
        setSelectedTx((prev) =>
          prev
            ? res.transactions.find((t) => t.id === prev.id) ??
              res.transactions[0] ??
              null
            : res.transactions[0] ?? null,
        );
      } else {
        setDashboard(null);
        const res = await fetchAdminFinanceList({
          page: 1,
          limit: 50,
          search: appliedSearch,
          status: statusFilter,
          transactionType: typeFilter,
          paymentMethod: methodFilter,
          fromDate,
          toDate,
        });
        setGlobalList(res.data.items);
        setGlobalSummary(res.data.summary);
        setSelectedTx((prev) =>
          prev
            ? res.data.items.find((t) => t.id === prev.id) ??
              res.data.items[0] ??
              null
            : res.data.items[0] ?? null,
        );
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
    activePatientName,
    appliedSearch,
    statusFilter,
    typeFilter,
    methodFilter,
    fromDate,
    toDate,
  ]);

  React.useEffect(() => {
    if (!isCreateRoute) {
      void loadData();
    }
  }, [isCreateRoute, loadData]);

  const loadLinkedPatientContext = React.useCallback(async (patientName: string) => {
    const trimmed = patientName.trim();
    if (!trimmed) {
      setLinkedPatientInfo(null);
      setLinkedPatientSummary(null);
      return;
    }
    try {
      const fin = await fetchPatientFinanceDashboard(trimmed);
      setLinkedPatientSummary(fin.summary);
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
    }
  }, [canViewAdmissions]);

  React.useEffect(() => {
    if (isCreateRoute) {
      setEditingTxId(null);
      const initialName = queryPatient || '';
      setDraft(emptyDraft(initialName));
      setError(null);
      setLoading(false);
      if (initialName) {
        void loadLinkedPatientContext(initialName);
      } else {
        setLinkedPatientInfo(null);
        setLinkedPatientSummary(null);
      }
    }
  }, [isCreateRoute, queryPatient, loadLinkedPatientContext]);

  function handleSearchSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedSearch(autocompleteValue.trim());
  }

  function handleResetFilters() {
    setAutocompleteValue('');
    setAppliedSearch('');
    setStatusFilter('');
    setTypeFilter('');
    setMethodFilter('');
    setFromDate('');
    setToDate('');
  }

  function openEditForm(tx: FinanceTransactionView) {
    setEditingTxId(tx.id);
    setDraft({
      editingId: tx.id,
      patientName: tx.patientName,
      transactionType: tx.transactionType,
      category: tx.category,
      transactionDate: tx.transactionDate.slice(0, 10),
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

  async function handleSubmitTransaction(event: React.FormEvent<HTMLFormElement>) {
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

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        transactionType: draft.transactionType,
        category: draft.category,
        currency: 'INR',
        transactionDate: draft.transactionDate,
        transactionAmountInr: numericAmount,
        transactionReason: draft.transactionReason.trim(),
        paymentMethod: draft.paymentMethod,
        referenceNo: draft.referenceNo.trim() || null,
        status: draft.status,
        isSettled: draft.status === 'COMPLETED' ? true : draft.isSettled,
        statusNote: draft.statusNote.trim() || null,
      };

      if (draft.editingId) {
        await updateFinanceTransaction(draft.editingId, payload);
        setNotice('Updated financial transaction entry.');
        setEditingTxId(null);
        await loadData();
      } else {
        await createPatientFinanceTransaction(targetPatient, payload);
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

  async function handleToggleSettled(tx: FinanceTransactionView) {
    if (!canWrite) return;
    setError(null);
    try {
      const nextSettled = !tx.isSettled;
      await updateFinanceTransaction(tx.id, {
        isSettled: nextSettled,
        status: nextSettled ? 'COMPLETED' : 'PENDING',
      });
      setNotice(
        nextSettled
          ? `Checked "${tx.transactionReason}" as Completed / Settled.`
          : `Unchecked "${tx.transactionReason}" as Pending.`,
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to toggle transaction status.',
      );
    }
  }

  async function handleStatusTransition(
    tx: FinanceTransactionView,
    nextStatus: FinanceTransactionStatus,
  ) {
    if (!canWrite) return;
    setError(null);
    try {
      await updateFinanceTransaction(tx.id, {
        status: nextStatus,
        isSettled: nextStatus === 'COMPLETED',
      });
      setNotice(`Marked "${tx.transactionReason}" as ${nextStatus}.`);
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to update transaction status.',
      );
    }
  }

  async function handleExportExcelCsv(patientName: string) {
    if (!canExport) return;
    setExporting(true);
    setError(null);
    try {
      await exportPatientFinanceCsv(patientName);
      setNotice(`Exported Excel CSV financial history for "${patientName}".`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to export patient finance CSV.',
      );
    } finally {
      setExporting(false);
    }
  }

  const activeSummary = dashboard ? dashboard.summary : globalSummary;
  const displayedTransactions = React.useMemo(() => {
    if (!dashboard) return globalList;
    return dashboard.transactions.filter((tx) => {
      if (statusFilter && tx.status !== statusFilter) return false;
      if (typeFilter && tx.transactionType !== typeFilter) return false;
      if (methodFilter && tx.paymentMethod !== methodFilter) return false;
      const txDay = tx.transactionDate.slice(0, 10);
      if (fromDate && txDay < fromDate) return false;
      if (toDate && txDay > toDate) return false;
      return true;
    });
  }, [
    dashboard,
    globalList,
    statusFilter,
    typeFilter,
    methodFilter,
    fromDate,
    toDate,
  ]);

  const numericDraftAmount = Number(draft.transactionAmountInr) || 0;
  const projectedBalance = React.useMemo(() => {
    if (!linkedPatientSummary) return null;
    const base = linkedPatientSummary.balanceDueInr;
    if (draft.status !== 'COMPLETED' || numericDraftAmount <= 0 || editingTxId) {
      return base;
    }
    if (draft.transactionType === 'BILL') {
      return base + numericDraftAmount;
    }
    if (
      draft.transactionType === 'PAYMENT' ||
      draft.transactionType === 'ADVANCE' ||
      draft.transactionType === 'ADJUSTMENT'
    ) {
      return base - numericDraftAmount;
    }
    return base;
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
              ? 'Record INR (₹) bills, payments, advances, or expenses linked to PATIENT_NAME with pending/completed controls.'
              : 'Search patient accounts via autocomplete, toggle pending vs. completed transactions, and export Excel-ready CSV histories.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isFormView ? (
            <>
              <Button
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
              {canWrite ? (
                <Button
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
            </>
          ) : (
            <>
              {dashboard ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigate('/finance')}
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>All Ledgers</span>
                </Button>
              ) : null}
              {dashboard && canViewAdmissions ? (
                <Link
                  to={`/admissions/${encodeURIComponent(dashboard.patient.patientName)}`}
                  className="inline-flex h-9 items-center rounded-md border border-[#D8E3E1] bg-white px-3 text-xs font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
                >
                  Admission Dossier
                </Link>
              ) : null}
              {dashboard && canExport ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={exporting}
                  onClick={() =>
                    void handleExportExcelCsv(dashboard.patient.patientName)
                  }
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>{exporting ? 'Exporting...' : 'Export Excel CSV'}</span>
                </Button>
              ) : null}
              {canWrite ? (
                <Button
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
                  <span>+ New Transaction</span>
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>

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
                  <div className="grid gap-3 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3.5 text-xs sm:grid-cols-3">
                    <div>
                      <span className="text-[#4A5D5B]">Linked Patient ID</span>
                      <p className="mt-0.5 font-mono font-semibold text-[#1E5F5B] tabular-nums">
                        {linkedPatientInfo?.patientId || 'Linked'}
                      </p>
                    </div>
                    <div>
                      <span className="text-[#4A5D5B]">Guardian / Mobile</span>
                      <p className="mt-0.5 font-medium text-[#1A2423] tabular-nums">
                        {linkedPatientInfo?.fatherName || '—'}
                        {linkedPatientInfo?.mobileNumber
                          ? ` (${linkedPatientInfo.mobileNumber})`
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
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          transactionType: e.target
                            .value as FinanceTransactionType,
                        }))
                      }
                    >
                      {TRANSACTION_TYPES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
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

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="tx-status-select">Transaction Status</Label>
                    <select
                      id="tx-status-select"
                      className={SELECT_CLASSES}
                      value={draft.status}
                      onChange={(e) => {
                        const next = e.target.value as FinanceTransactionStatus;
                        setDraft((p) => ({
                          ...p,
                          status: next,
                          isSettled: next === 'COMPLETED',
                        }));
                      }}
                    >
                      <option value="PENDING">Pending (Not Yet Made)</option>
                      <option value="COMPLETED">Completed / Made</option>
                      <option value="CANCELLED">Cancelled</option>
                      <option value="REFUNDED">Refunded</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2.5 rounded-md border border-[#D8E3E1] bg-[#F8FAF9] px-3.5 py-2.5 sm:mt-6">
                    <input
                      id="tx-settled"
                      type="checkbox"
                      checked={draft.isSettled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setDraft((p) => ({
                          ...p,
                          isSettled: checked,
                          status: checked ? 'COMPLETED' : 'PENDING',
                        }));
                      }}
                      className="h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B]"
                    />
                    <Label htmlFor="tx-settled" className="cursor-pointer text-xs">
                      Mark transaction made / completed (uncheck for Pending)
                    </Label>
                  </div>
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

                  <div className="pt-2">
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
                  </div>
                </CardContent>
              </Card>
            </div>
          </aside>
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
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12">
                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                    <Label htmlFor="finance-dashboard-autocomplete">
                      Patient Name (Prefilled DB Suggestions)
                    </Label>
                    <PatientNameAutocomplete
                      id="finance-dashboard-autocomplete"
                      value={autocompleteValue}
                      onChange={setAutocompleteValue}
                      onSelect={(item) =>
                        navigate(
                          `/admissions/${encodeURIComponent(item.patientName)}/finance`,
                        )
                      }
                      placeholder="Search Patient Full Name or Patient ID..."
                    />
                  </div>

                  <div className="space-y-1.5 lg:col-span-2">
                    <Label htmlFor="fin-filter-status">Payment Status</Label>
                    <select
                      id="fin-filter-status"
                      className={SELECT_CLASSES}
                      value={statusFilter}
                      onChange={(e) =>
                        setStatusFilter(
                          e.target.value as FinanceTransactionStatus | '',
                        )
                      }
                    >
                      <option value="">All Statuses</option>
                      <option value="PENDING">Pending</option>
                      <option value="COMPLETED">Completed</option>
                      <option value="CANCELLED">Cancelled</option>
                      <option value="REFUNDED">Refunded</option>
                    </select>
                  </div>

                  <div className="space-y-1.5 lg:col-span-2">
                    <Label htmlFor="fin-filter-type">Transaction Type</Label>
                    <select
                      id="fin-filter-type"
                      className={SELECT_CLASSES}
                      value={typeFilter}
                      onChange={(e) =>
                        setTypeFilter(
                          e.target.value as FinanceTransactionType | '',
                        )
                      }
                    >
                      <option value="">All Types</option>
                      {TRANSACTION_TYPES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5 lg:col-span-2">
                    <Label htmlFor="fin-filter-method">Method</Label>
                    <select
                      id="fin-filter-method"
                      className={SELECT_CLASSES}
                      value={methodFilter}
                      onChange={(e) =>
                        setMethodFilter(
                          e.target.value as FinancePaymentMethod | '',
                        )
                      }
                    >
                      <option value="">All Methods</option>
                      {PAYMENT_METHODS.map((pm) => (
                        <option key={pm.value} value={pm.value}>
                          {pm.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5 lg:col-span-2">
                    <Label htmlFor="fin-filter-from">From / To Date</Label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Input
                        id="fin-filter-from"
                        type="date"
                        aria-label="From date"
                        value={fromDate}
                        onChange={(e) => setFromDate(e.target.value)}
                      />
                      <Input
                        id="fin-filter-to"
                        type="date"
                        aria-label="To date"
                        value={toDate}
                        onChange={(e) => setToDate(e.target.value)}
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
                  <span className="text-xs text-[#4A5D5B] tabular-nums">
                    Admitted {dashboard.patient.admissionDate}
                    {dashboard.patient.assignedRoomBedNo
                      ? ` · ${dashboard.patient.assignedRoomBedNo}`
                      : ''}
                  </span>
                </div>
                <span className="text-xs font-semibold text-[#1E5F5B] tabular-nums">
                  {dashboard.summary.totalTransactions} transactions
                </span>
              </CardContent>
            </Card>
          ) : null}

          {/* INR Summary Cards */}
          {activeSummary ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase text-[#4A5D5B]">
                    Completed Bills
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#1A2423] tabular-nums">
                    {formatInr(activeSummary.completedBilledInr)}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase text-[#4A5D5B]">
                    Payments &amp; Advances
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#065F46] tabular-nums">
                    {formatInr(activeSummary.completedPaidInr)}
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
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase text-[#4A5D5B]">
                    Internal Expenses
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#1A2423] tabular-nums">
                    {formatInr(activeSummary.completedExpensesInr)}
                  </p>
                </CardContent>
              </Card>
              <Card className="border-[#FDE68A]">
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase text-[#92400E]">
                    Pending ({activeSummary.pendingCount})
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#92400E] tabular-nums">
                    {formatInr(activeSummary.pendingTotalInr)}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase text-[#991B1B]">
                    Cancelled / Refunded
                  </p>
                  <p className="mt-1 text-lg font-bold text-[#991B1B] tabular-nums">
                    {formatInr(
                      activeSummary.cancelledTotalInr +
                        activeSummary.refundedTotalInr,
                    )}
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
              {(dashboard || selectedTx) && canExport ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={exporting}
                  onClick={() =>
                    void handleExportExcelCsv(
                      dashboard?.patient.patientName ??
                        selectedTx?.patientName ??
                        '',
                    )
                  }
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>{exporting ? 'Exporting...' : 'Export Excel CSV'}</span>
                </Button>
              ) : null}
            </CardHeader>
            <CardContent className="p-0">
              {loading ? (
                <div className="p-8 text-center text-sm text-[#4A5D5B]">
                  Loading INR transactions...
                </div>
              ) : displayedTransactions.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#4A5D5B]">
                  No financial transactions found. Click{' '}
                  <strong>+ New Transaction</strong> to record an INR entry.
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold uppercase tracking-wider text-[#4A5D5B]">
                          <th className="px-4 py-3">Made</th>
                          <th className="px-4 py-3">Receipt / Ref</th>
                          {!dashboard ? (
                            <th className="px-4 py-3">Patient Name &amp; ID</th>
                          ) : null}
                          <th className="px-4 py-3">Type &amp; Category</th>
                          <th className="px-4 py-3">Reason</th>
                          <th className="px-4 py-3 text-right">Amount (INR)</th>
                          <th className="px-4 py-3">Date</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F4]">
                        {displayedTransactions.map((tx) => {
                          const isCancelledOrRefunded =
                            tx.status === 'CANCELLED' ||
                            tx.status === 'REFUNDED';
                          const isRowSelected = selectedTx?.id === tx.id;
                          return (
                            <tr
                              key={tx.id}
                              onClick={() => setSelectedTx(tx)}
                              className={cn(
                                'cursor-pointer transition-colors',
                                isRowSelected
                                  ? 'bg-[#EEF4F3]/60'
                                  : 'hover:bg-[#F8FAF9]',
                              )}
                            >
                              <td
                                className="px-4 py-3"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {canWrite && !isCancelledOrRefunded ? (
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleSettled(tx)}
                                    aria-label={
                                      tx.isSettled
                                        ? 'Mark transaction as pending'
                                        : 'Mark transaction as completed'
                                    }
                                    title={
                                      tx.isSettled
                                        ? 'Checked (Completed) — click to mark Pending'
                                        : 'Unchecked (Pending) — click to mark Completed'
                                    }
                                    className="inline-flex cursor-pointer items-center text-[#1E5F5B]"
                                  >
                                    {tx.isSettled ? (
                                      <CheckSquare className="h-4 w-4" />
                                    ) : (
                                      <Square className="h-4 w-4 text-[#7A8C89]" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="text-xs text-[#7A8C89]">
                                    —
                                  </span>
                                )}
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
                                {tx.transactionDate.slice(0, 10)}
                              </td>
                              <td className="px-4 py-3">
                                <StatusBadge status={tx.status} />
                              </td>
                              <td
                                className="px-4 py-3 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {canWrite ? (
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
                                    {tx.status !== 'CANCELLED' ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() =>
                                          void handleStatusTransition(
                                            tx,
                                            'CANCELLED',
                                          )
                                        }
                                        title="Mark Cancelled"
                                      >
                                        <Ban className="h-3.5 w-3.5 text-[#991B1B]" />
                                      </Button>
                                    ) : null}
                                    {tx.status !== 'REFUNDED' ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() =>
                                          void handleStatusTransition(
                                            tx,
                                            'REFUNDED',
                                          )
                                        }
                                        title="Mark Refunded"
                                      >
                                        <RotateCcw className="h-3.5 w-3.5 text-[#4A5D5B]" />
                                      </Button>
                                    ) : null}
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
                      const isCancelledOrRefunded =
                        tx.status === 'CANCELLED' || tx.status === 'REFUNDED';
                      return (
                        <div
                          key={tx.id}
                          onClick={() => setSelectedTx(tx)}
                          className={cn(
                            'space-y-2 p-4',
                            selectedTx?.id === tx.id
                              ? 'bg-[#EEF4F3]/60'
                              : 'bg-white',
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-[#1A2423]">
                                {tx.patientName}
                              </p>
                              <p className="text-xs text-[#4A5D5B]">
                                {tx.transactionType} ·{' '}
                                {tx.category.replace(/_/g, ' ')}
                              </p>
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
                              {tx.transactionDate.slice(0, 10)}
                            </span>
                          </div>
                          {canWrite ? (
                            <div
                              className="flex flex-wrap items-center gap-2 pt-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {!isCancelledOrRefunded ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void handleToggleSettled(tx)}
                                >
                                  {tx.isSettled
                                    ? 'Mark Pending'
                                    : 'Mark Completed'}
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => openEditForm(tx)}
                              >
                                Edit
                              </Button>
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

          {/* Selected Transaction & Billing Breakdown Inspector Card */}
          {selectedTx ? (
            <Card>
              <CardContent className="space-y-4 p-5">
                <div className="flex flex-col gap-3 border-b border-[#F1F5F4] pb-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-bold text-[#1A2423]">
                        {selectedTx.patientName}
                      </h3>
                      <Badge variant="brand" className="font-mono tabular-nums">
                        {selectedTx.referenceNo ||
                          selectedTx.id.slice(0, 8).toUpperCase()}
                      </Badge>
                      <StatusBadge status={selectedTx.status} />
                    </div>
                    <p className="mt-1 text-xs text-[#4A5D5B] tabular-nums">
                      {selectedTx.patientId
                        ? `Patient ID: ${selectedTx.patientId} · `
                        : ''}
                      Transaction Date: {selectedTx.transactionDate.slice(0, 10)}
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
                            `/admissions/${encodeURIComponent(selectedTx.patientName)}/finance`,
                          )
                        }
                      >
                        Open Patient Ledger
                      </Button>
                    ) : null}
                    {canExport ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={exporting}
                        onClick={() =>
                          void handleExportExcelCsv(selectedTx.patientName)
                        }
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        <span>Export Excel CSV</span>
                      </Button>
                    ) : null}
                    {canWrite ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => openEditForm(selectedTx)}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Edit Entry</span>
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-4 space-y-2 text-xs">
                    <p className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                      Billing Breakdown
                    </p>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Entry Amount (INR):</span>
                      <span className="font-bold text-[#1A2423] tabular-nums">
                        {formatInr(selectedTx.transactionAmountInr)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Transaction Type:</span>
                      <span className="font-medium text-[#1A2423]">
                        {selectedTx.transactionType}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Category:</span>
                      <span className="font-medium text-[#1A2423]">
                        {selectedTx.category.replace(/_/g, ' ')}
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
                        {selectedTx.paymentMethod?.replace(/_/g, ' ') || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Reference / UTR:</span>
                      <span className="font-mono font-medium text-[#1A2423] tabular-nums">
                        {selectedTx.referenceNo || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#4A5D5B]">Settlement Flag:</span>
                      <span className="font-medium text-[#1A2423]">
                        {selectedTx.isSettled ? 'Checked (Made)' : 'Unchecked'}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-4 space-y-2 text-xs">
                    <p className="font-semibold uppercase tracking-wider text-[#4A5D5B]">
                      Reason &amp; Remarks
                    </p>
                    <p className="font-medium text-[#1A2423]">
                      {selectedTx.transactionReason}
                    </p>
                    <p className="leading-relaxed text-[#4A5D5B]">
                      {selectedTx.statusNote || 'No additional status remarks.'}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
