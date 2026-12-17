import * as React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, MailWarning, ShieldAlert } from 'lucide-react';
import { FinanceSubNav } from '@/components/finance/FinanceSubNav';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiClientError, fetchAdminAdmissions } from '@/lib/api-client';
import type { PatientAdmissionListItemView } from '@/types/step42b';

export function StatementSettingsPage() {
  const [patients, setPatients] = React.useState<PatientAdmissionListItemView[]>(
    [],
  );
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminAdmissions({ page: 1, limit: 50 });
        setPatients(res.data.items);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load guardian email readiness list.',
        );
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const verifiedCount = patients.filter(
    (p) => p.guardianEmailVerified && !p.statementEmailExcluded,
  ).length;
  const unverifiedWithEmailCount = patients.filter(
    (p) => Boolean(p.guardianEmail) && !p.guardianEmailVerified,
  ).length;
  const excludedCount = patients.filter((p) => p.statementEmailExcluded).length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#1A2423]">
          Statement &amp; Email Automation Settings
        </h1>
        <p className="mt-1 text-sm text-[#4A5D5B]">
          Operational schedule parameters and fail-closed guardian email
          verification readiness overview.
        </p>
      </div>

      <FinanceSubNav />

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase text-[#4A5D5B]">
              Verified Eligible Guardians
            </p>
            <p className="mt-1 flex items-center gap-2 text-2xl font-bold text-[#065F46] tabular-nums">
              <CheckCircle2 className="h-5 w-5" />
              <span>{verifiedCount}</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase text-[#4A5D5B]">
              Awaiting Admin Verification
            </p>
            <p className="mt-1 flex items-center gap-2 text-2xl font-bold text-[#92400E] tabular-nums">
              <MailWarning className="h-5 w-5" />
              <span>{unverifiedWithEmailCount}</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase text-[#4A5D5B]">
              Opted Out / Excluded
            </p>
            <p className="mt-1 flex items-center gap-2 text-2xl font-bold text-[#4A5D5B] tabular-nums">
              <ShieldAlert className="h-5 w-5" />
              <span>{excludedCount}</span>
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="border-b border-[#F1F5F4] pb-3">
          <CardTitle className="text-base">
            Off-VPS Schedule &amp; Delivery Policies (Configured on Worker Host)
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 pt-4 text-xs sm:grid-cols-2">
          <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-3">
            <p className="font-semibold text-[#1A2423]">
              Financial Statement Monthly Scheduler (IST)
            </p>
            <p className="mt-1 text-[#4A5D5B]">
              Runs monthly on the <strong>1st day of every month</strong> at{' '}
              <strong>10:30 AM IST</strong> (05:00 UTC), creates idempotent
              previous calendar month batches for verified-guardian patients,
              and renders SF-REP-04 PDFs sequentially off-VPS (
              <code>CONCURRENCY=1</code>). Manual GitHub workflow runs can also
              issue newer statement versions for updated balances.
            </p>
          </div>
          <div className="rounded-lg border border-[#F1F5F4] bg-[#F8FAF9] p-3">
            <p className="font-semibold text-[#1A2423]">
              Financial Email Monthly Dispatcher (IST) &amp; Resend Quota
            </p>
            <p className="mt-1 text-[#4A5D5B]">
              Runs monthly on the <strong>1st day of every month</strong> at{' '}
              <strong>12:00 PM IST</strong> (06:30 UTC) using existing Resend
              HTTPS integration capped at <strong>90/day</strong> with automatic
              UTC rollover and direct latest-version PDF attachments.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-[#F1F5F4] pb-3">
          <CardTitle className="text-base">
            Guardian Email Readiness by Patient Admission
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] font-semibold uppercase tracking-wider text-[#4A5D5B]">
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Admission Status</th>
                  <th className="px-4 py-3">Guardian Email</th>
                  <th className="px-4 py-3">Verification / Opt-Out</th>
                  <th className="px-4 py-3 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F4]">
                {patients.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-6 text-center text-[#4A5D5B]"
                    >
                      {loading
                        ? 'Loading patient admissions...'
                        : 'No patient records found.'}
                    </td>
                  </tr>
                ) : (
                  patients.map((p) => (
                    <tr key={p.patientName} className="hover:bg-[#F8FAF9]">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#1A2423]">
                          {p.patientName}
                        </div>
                        <div className="font-mono text-[11px] text-[#4A5D5B]">
                          {p.patientId}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">{p.admissionStatus}</td>
                      <td className="px-4 py-2.5 text-[#4A5D5B]">
                        {p.guardianEmail || 'Not set'}
                      </td>
                      <td className="px-4 py-2.5">
                        {p.statementEmailExcluded ? (
                          <Badge variant="danger">Excluded</Badge>
                        ) : p.guardianEmailVerified ? (
                          <Badge variant="success">Verified</Badge>
                        ) : p.guardianEmail ? (
                          <Badge variant="warning">Unverified</Badge>
                        ) : (
                          <Badge variant="neutral">Missing Email</Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Link
                          to={`/admissions/${encodeURIComponent(p.patientName)}`}
                          className="font-semibold text-[#1E5F5B] hover:underline"
                        >
                          Open Dossier
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
