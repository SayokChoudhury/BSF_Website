import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronRight,
  IndianRupee,
  Mail,
  RefreshCw,
  Search,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { FinanceSubNav } from '@/components/finance/FinanceSubNav';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  emailSuperAdminFinanceOverview,
  fetchPatientFinanceOverview,
} from '@/lib/api-client';
import { formatIstDate } from '@/lib/ist-date';
import type {
  PatientFinanceOverviewResponse,
  PatientFinanceOverviewRow,
} from '@/types/step42b';

type ActiveBalanceFilter = 'OUTSTANDING' | 'ALL' | 'DUE' | 'ADVANCE' | 'SETTLED';

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function BalanceBadge({ row }: { row: PatientFinanceOverviewRow }) {
  if (row.balanceState === 'DUE') {
    return (
      <Badge variant="danger" className="tabular-nums">
        Due {formatInr(row.outstandingInr)}
      </Badge>
    );
  }
  if (row.balanceState === 'ADVANCE') {
    return (
      <Badge variant="success" className="tabular-nums">
        Advance {formatInr(row.advanceInr)}
      </Badge>
    );
  }
  return <Badge variant="neutral">Settled (₹0.00)</Badge>;
}

function AdmissionStatusPill({ status }: { status: string }) {
  const normalized = status.trim().toLowerCase();
  const variant =
    normalized === 'discharged'
      ? 'success'
      : normalized === 'active' || normalized === 'admitted'
        ? 'brand'
        : 'warning';
  return <Badge variant={variant}>{status}</Badge>;
}

export function PatientFinanceOverviewPage() {
  const { hasPermission } = useAuth();
  const canViewAdmissions = hasPermission('admission:read');

  const [data, setData] = React.useState<PatientFinanceOverviewResponse | null>(
    null,
  );
  const [loading, setLoading] = React.useState(true);
  const [sendingEmail, setSendingEmail] = React.useState(false);
  const [activeFilter, setActiveFilter] =
    React.useState<ActiveBalanceFilter>('OUTSTANDING');
  const [includeAllInEmail, setIncludeAllInEmail] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const loadOverview = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPatientFinanceOverview();
      setData(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load patient financial balances overview.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleEmailSuperAdmin() {
    setSendingEmail(true);
    setError(null);
    setNotice(null);
    try {
      const res = await emailSuperAdminFinanceOverview(!includeAllInEmail);
      setNotice(
        `Sent ${res.duesOnly ? 'Outstanding Dues (> ₹0)' : 'Full Balance'} report (${res.totalPatientsReported} patient(s)) to SUPER_ADMIN recipient(s): ${res.recipients.join(', ')}.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to email outstanding finance overview to SUPER_ADMIN.',
      );
    } finally {
      setSendingEmail(false);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredActive = React.useMemo(() => {
    if (!data) return [];
    const base =
      activeFilter === 'OUTSTANDING'
        ? data.outstandingPatients ?? [
            ...data.activePatients.filter((r) => r.balanceState === 'DUE'),
            ...data.dischargedOutstandingPatients,
          ]
        : data.activePatients.filter((row) =>
            activeFilter === 'ALL' ? true : row.balanceState === activeFilter,
          );
    return base.filter((row) => {
      if (!normalizedQuery) return true;
      return (
        row.patientName.toLowerCase().includes(normalizedQuery) ||
        row.patientId.toLowerCase().includes(normalizedQuery) ||
        (row.guardianName ?? '').toLowerCase().includes(normalizedQuery) ||
        (row.guardianPhoneNumber ?? '').toLowerCase().includes(normalizedQuery)
      );
    });
  }, [data, activeFilter, normalizedQuery]);

  const filteredDischarged = React.useMemo(() => {
    if (!data) return [];
    if (!normalizedQuery) return data.dischargedOutstandingPatients;
    return data.dischargedOutstandingPatients.filter(
      (row) =>
        row.patientName.toLowerCase().includes(normalizedQuery) ||
        row.patientId.toLowerCase().includes(normalizedQuery) ||
        (row.guardianName ?? '').toLowerCase().includes(normalizedQuery) ||
        (row.guardianPhoneNumber ?? '').toLowerCase().includes(normalizedQuery),
    );
  }, [data, normalizedQuery]);

  const filteredDischargedAdvance = React.useMemo(() => {
    const list = data?.dischargedAdvancePatients ?? [];
    if (!normalizedQuery) return list;
    return list.filter(
      (row) =>
        row.patientName.toLowerCase().includes(normalizedQuery) ||
        row.patientId.toLowerCase().includes(normalizedQuery) ||
        (row.guardianName ?? '').toLowerCase().includes(normalizedQuery) ||
        (row.guardianPhoneNumber ?? '').toLowerCase().includes(normalizedQuery),
    );
  }, [data, normalizedQuery]);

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
          Patient Finance
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-semibold text-[#1E5F5B]">Patient Balances</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#191C1C]">
            <Wallet className="h-6 w-6 text-[#1E5F5B]" aria-hidden="true" />
            <span>Outstanding Dues &amp; Patient Financial Balances</span>
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Consolidated report of active and discharged patients with
            outstanding dues (&gt; ₹0) or advance credit, plus active settled
            resident balances.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#4A5D5B]">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 rounded border-[#D8E3E1] text-[#1E5F5B]"
              checked={includeAllInEmail}
              onChange={(e) => setIncludeAllInEmail(e.target.checked)}
            />
            <span>Include Advance &amp; Settled in Email</span>
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={loading}
            onClick={() => void loadOverview()}
          >
            <RefreshCw className="h-4 w-4" />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </Button>
          <Button
            type="button"
            disabled={loading || sendingEmail || !data}
            onClick={() => void handleEmailSuperAdmin()}
          >
            <Mail className="h-4 w-4" />
            <span>
              {sendingEmail
                ? 'Sending Report...'
                : includeAllInEmail
                  ? 'Email Full Balance Report'
                  : 'Email Outstanding Dues'}
            </span>
          </Button>
        </div>
      </div>

      <FinanceSubNav />

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* Summary KPIs */}
      {data ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <Card className="border-[#BA1A1A]/40 bg-[#FEF2F2]/60">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#BA1A1A]">
                Total Outstanding (&gt; ₹0)
              </p>
              <p className="mt-1.5 text-2xl font-bold text-[#BA1A1A] tabular-nums">
                {formatInr(
                  data.summary.totalOutstandingInr ??
                    data.summary.activeDueTotalInr +
                      data.summary.dischargedOutstandingTotalInr,
                )}
              </p>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                {data.summary.totalOutstandingCount ??
                  data.summary.activeDueCount +
                    data.summary.dischargedOutstandingCount}{' '}
                patient(s) total
              </p>
            </CardContent>
          </Card>

          <Card className="border-[#D8E3E1]">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                Active Patients · Pending Dues
              </p>
              <p className="mt-1.5 text-2xl font-bold text-[#BA1A1A] tabular-nums">
                {formatInr(data.summary.activeDueTotalInr)}
              </p>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                {data.summary.activeDueCount} active patient(s) with dues
              </p>
            </CardContent>
          </Card>

          <Card className="border-[#D8E3E1]">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                Active Patients · Advance Credit
              </p>
              <p className="mt-1.5 text-2xl font-bold text-[#1E5F5B] tabular-nums">
                {formatInr(data.summary.activeAdvanceTotalInr)}
              </p>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                {data.summary.activeAdvanceCount} active patient(s) in advance
              </p>
            </CardContent>
          </Card>

          <Card className="border-[#D8E3E1]">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#4A5D5B]">
                Active Patients · Settled
              </p>
              <p className="mt-1.5 text-2xl font-bold text-[#191C1C] tabular-nums">
                {data.summary.activeSettledCount}
              </p>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                Out of {data.summary.activeCount} active resident(s)
              </p>
            </CardContent>
          </Card>

          <Card className="border-[#BA1A1A]/30 bg-[#FEF2F2]/40">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#BA1A1A]">
                Discharged w/ Pending Dues
              </p>
              <p className="mt-1.5 text-2xl font-bold text-[#BA1A1A] tabular-nums">
                {formatInr(data.summary.dischargedOutstandingTotalInr)}
              </p>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                {data.summary.dischargedOutstandingCount} discharged patient(s)
              </p>
            </CardContent>
          </Card>

          <Card className="border-[#059669]/30 bg-[#ECFDF5]/50">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#065F46]">
                Discharged w/ Advance Credit
              </p>
              <p className="mt-1.5 text-2xl font-bold text-[#065F46] tabular-nums">
                {formatInr(data.summary.dischargedAdvanceTotalInr ?? 0)}
              </p>
              <p className="mt-1 text-xs text-[#4A5D5B]">
                {data.summary.dischargedAdvanceCount ?? 0} discharged patient(s)
              </p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Filter & Search Toolbar */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  id: 'OUTSTANDING',
                  label: `All Outstanding Dues (> ₹0) (${data?.summary.totalOutstandingCount ?? (data?.summary.activeDueCount ?? 0) + (data?.summary.dischargedOutstandingCount ?? 0)})`,
                },
                { id: 'ALL', label: `All Active (${data?.summary.activeCount ?? 0})` },
                { id: 'DUE', label: `Active Dues (${data?.summary.activeDueCount ?? 0})` },
                { id: 'ADVANCE', label: `Advance (${data?.summary.activeAdvanceCount ?? 0})` },
                { id: 'SETTLED', label: `Settled (${data?.summary.activeSettledCount ?? 0})` },
              ] as const
            ).map((btn) => (
              <Button
                key={btn.id}
                type="button"
                size="sm"
                variant={activeFilter === btn.id ? 'default' : 'outline'}
                onClick={() => setActiveFilter(btn.id)}
              >
                {btn.label}
              </Button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A8C89]"
              aria-hidden="true"
            />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by patient, ID, guardian, phone..."
              className="pl-9"
              aria-label="Filter patient balances"
            />
          </div>
        </CardContent>
      </Card>

      {/* Active Patients Finances Table */}
      <Card>
        <CardHeader className="border-b border-[#F1F5F4] pb-3">
          <CardTitle className="flex items-center justify-between text-base text-[#191C1C]">
            <span>
              {activeFilter === 'OUTSTANDING'
                ? 'All Patients with Outstanding Dues (> ₹0)'
                : 'Active Patient Finances (Admitted, Active & Follow-Up)'}
            </span>
            <span className="text-xs font-normal text-[#4A5D5B] tabular-nums">
              {filteredActive.length} patient(s)
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-sm text-[#4A5D5B]">
              Loading patient balances...
            </div>
          ) : filteredActive.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#4A5D5B]">
              {activeFilter === 'OUTSTANDING'
                ? 'No active or discharged patients currently have outstanding dues (> ₹0).'
                : 'No active patients match this filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Admission Status</th>
                    <th className="px-4 py-3">Guardian &amp; Phone</th>
                    <th className="px-4 py-3">Balance Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F4]">
                  {filteredActive.map((row) => (
                    <tr key={row.patientName} className="hover:bg-[#F8FAF9]">
                      <td className="px-4 py-3">
                        <span className="block font-semibold text-[#1A2423]">
                          {row.patientName}
                        </span>
                        <span className="font-mono text-xs text-[#1E5F5B] tabular-nums">
                          {row.patientId} · Admitted {formatIstDate(row.admissionDate)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <AdmissionStatusPill status={row.admissionStatus} />
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                        <span className="block font-medium text-[#1A2423]">
                          {row.guardianName || '—'}
                        </span>
                        <span>{row.guardianPhoneNumber || '—'}</span>
                      </td>
                      <td className="px-4 py-3">
                        <BalanceBadge row={row} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/admissions/${encodeURIComponent(row.patientName)}/finance`}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#1E5F5B] bg-[#EEF4F3] px-2.5 text-xs font-semibold text-[#1E5F5B] hover:bg-[#DCE9E7]"
                          >
                            <IndianRupee className="h-3.5 w-3.5" />
                            <span>Ledger</span>
                          </Link>
                          {canViewAdmissions ? (
                            <Link
                              to={`/admissions/${encodeURIComponent(row.patientName)}`}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D8E3E1] bg-white px-2.5 text-xs font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>Dossier</span>
                            </Link>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Discharged Patients with Pending Outstanding Financial Settlements */}
      {!loading && data && data.dischargedOutstandingPatients.length > 0 ? (
        <Card>
          <CardHeader className="border-b border-[#F1F5F4] pb-3">
            <CardTitle className="flex items-center justify-between text-base text-[#191C1C]">
              <span>Discharged Patients with Outstanding Financial Settlements</span>
              <span className="text-xs font-normal text-[#4A5D5B] tabular-nums">
                {filteredDischarged.length} patient(s)
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {filteredDischarged.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#4A5D5B]">
                No discharged patients match your search query.
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Discharge Date</th>
                    <th className="px-4 py-3">Guardian &amp; Phone</th>
                    <th className="px-4 py-3">Outstanding Settlement</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F4]">
                  {filteredDischarged.map((row) => (
                    <tr key={row.patientName} className="hover:bg-[#F8FAF9]">
                      <td className="px-4 py-3">
                        <span className="block font-semibold text-[#1A2423]">
                          {row.patientName}
                        </span>
                        <span className="font-mono text-xs text-[#1E5F5B] tabular-nums">
                          {row.patientId}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                        {formatIstDate(row.dischargeDate)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                        <span className="block font-medium text-[#1A2423]">
                          {row.guardianName || '—'}
                        </span>
                        <span>{row.guardianPhoneNumber || '—'}</span>
                      </td>
                      <td className="px-4 py-3">
                        <BalanceBadge row={row} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/admissions/${encodeURIComponent(row.patientName)}/finance`}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#1E5F5B] bg-[#EEF4F3] px-2.5 text-xs font-semibold text-[#1E5F5B] hover:bg-[#DCE9E7]"
                          >
                            <IndianRupee className="h-3.5 w-3.5" />
                            <span>Settle Ledger</span>
                          </Link>
                          {canViewAdmissions ? (
                            <Link
                              to={`/admissions/${encodeURIComponent(row.patientName)}`}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D8E3E1] bg-white px-2.5 text-xs font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>Dossier</span>
                            </Link>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      ) : null}
      {/* Discharged Patients with Advance Credit */}
      {!loading && data && (data.dischargedAdvancePatients?.length ?? 0) > 0 ? (
        <Card>
          <CardHeader className="border-b border-[#F1F5F4] pb-3">
            <CardTitle className="flex items-center justify-between text-base text-[#191C1C]">
              <span>Discharged Patients with Advance Credit</span>
              <span className="text-xs font-normal text-[#4A5D5B] tabular-nums">
                {filteredDischargedAdvance.length} patient(s)
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {filteredDischargedAdvance.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#4A5D5B]">
                No discharged patients with advance credit match your search query.
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold uppercase tracking-wider text-[#4A5D5B]">
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Discharge Date</th>
                    <th className="px-4 py-3">Guardian &amp; Phone</th>
                    <th className="px-4 py-3">Advance Credit</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F4]">
                  {filteredDischargedAdvance.map((row) => (
                    <tr key={row.patientName} className="hover:bg-[#F8FAF9]">
                      <td className="px-4 py-3">
                        <span className="block font-semibold text-[#1A2423]">
                          {row.patientName}
                        </span>
                        <span className="font-mono text-xs text-[#1E5F5B] tabular-nums">
                          {row.patientId}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                        {formatIstDate(row.dischargeDate)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#4A5D5B] tabular-nums">
                        <span className="block font-medium text-[#1A2423]">
                          {row.guardianName || '—'}
                        </span>
                        <span>{row.guardianPhoneNumber || '—'}</span>
                      </td>
                      <td className="px-4 py-3">
                        <BalanceBadge row={row} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/admissions/${encodeURIComponent(row.patientName)}/finance`}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#1E5F5B] bg-[#EEF4F3] px-2.5 text-xs font-semibold text-[#1E5F5B] hover:bg-[#DCE9E7]"
                          >
                            <IndianRupee className="h-3.5 w-3.5" />
                            <span>Ledger</span>
                          </Link>
                          {canViewAdmissions ? (
                            <Link
                              to={`/admissions/${encodeURIComponent(row.patientName)}`}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D8E3E1] bg-white px-2.5 text-xs font-medium text-[#1A2423] hover:bg-[#F8FAF9]"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>Dossier</span>
                            </Link>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      ) : null}
    </div>
  );
}
