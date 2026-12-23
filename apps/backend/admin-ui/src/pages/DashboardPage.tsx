import * as React from 'react';
import {
  ArrowRight,
  Clock,
  FileCheck2,
  HeartHandshake,
  Inbox,
  RefreshCw,
  ScrollText,
  UserPlus,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useAuth } from '@/context/auth-context';
import { ApiClientError, fetchDashboardMetrics } from '@/lib/api-client';
import type {
  DashboardContentCounts,
  DashboardMetricsResponse,
  EnquiryCategory,
} from '@/types/dashboard';

const CATEGORY_LABELS: ReadonlyArray<{ key: EnquiryCategory; label: string }> = [
  { key: 'ADMISSION', label: 'Admission' },
  { key: 'COUNSELLING', label: 'Counselling' },
  { key: 'DONATION', label: 'Donation & Support' },
  { key: 'VOLUNTEER', label: 'Volunteer' },
  { key: 'GENERAL', label: 'General Information' },
];

const CONTENT_MODULES: ReadonlyArray<{
  key: keyof DashboardContentCounts;
  label: string;
  to: string;
  requiredPermission: string;
}> = [
  { key: 'pages', label: 'Pages', to: '/pages', requiredPermission: 'content:read_draft' },
  { key: 'services', label: 'Services', to: '/services', requiredPermission: 'content:read_draft' },
  { key: 'announcements', label: 'Announcements', to: '/announcements', requiredPermission: 'content:read_draft' },
  { key: 'blog', label: 'Blog Articles', to: '/blog', requiredPermission: 'content:read_draft' },
  { key: 'faqs', label: 'FAQs', to: '/faqs', requiredPermission: 'content:read_draft' },
  { key: 'staff', label: 'Staff & Team', to: '/staff', requiredPermission: 'staff:manage' },
  { key: 'gallery', label: 'Gallery', to: '/gallery', requiredPermission: 'content:read_draft' },
  { key: 'testimonials', label: 'Testimonials', to: '/testimonials', requiredPermission: 'content:read_draft' },
];

function formatDateTime(isoDate: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(isoDate));
  } catch {
    return isoDate;
  }
}

export function DashboardPage() {
  const { user, hasPermission } = useAuth();
  const [metrics, setMetrics] = React.useState<DashboardMetricsResponse | null>(
    null,
  );
  const [loading, setLoading] = React.useState<boolean>(true);
  const [refreshing, setRefreshing] = React.useState<boolean>(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadMetrics = React.useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const data = await fetchDashboardMetrics();
      setMetrics(data);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to load dashboard metrics from the server.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    void loadMetrics(false);
  }, [loadMetrics]);

  const canReadEnquiries = hasPermission('enquiry:read');
  const canReadContent = hasPermission('content:read_draft');
  const canReadAudit = hasPermission('audit:read');

  const enquiryMetrics = canReadEnquiries ? metrics?.enquiries : undefined;
  const contentCounts = canReadContent
    ? metrics?.publishedVsDraftCounts
    : undefined;
  const recentActions = canReadAudit ? metrics?.recentAdminActions : undefined;

  const totalPublishedItems = React.useMemo(() => {
    if (!contentCounts) return 0;
    return Object.values(contentCounts).reduce(
      (sum, item) => sum + item.published,
      0,
    );
  }, [contentCounts]);

  const totalDraftItems = React.useMemo(() => {
    if (!contentCounts) return 0;
    return Object.values(contentCounts).reduce(
      (sum, item) => sum + item.draft,
      0,
    );
  }, [contentCounts]);

  const quickActions = React.useMemo(() => {
    const items: Array<{ label: string; to: string; show: boolean }> = [
      { label: 'Review Enquiries Inbox', to: '/enquiries', show: canReadEnquiries },
      { label: 'Edit Website Pages', to: '/pages', show: canReadContent },
      { label: 'Manage Services', to: '/services', show: canReadContent },
      { label: 'Upload Media Asset', to: '/media', show: hasPermission('media:upload') },
      { label: 'Website Settings', to: '/settings', show: hasPermission('settings:manage') },
      { label: 'Manage Users & Roles', to: '/users', show: hasPermission('users:manage') },
    ];
    return items.filter((item) => item.show);
  }, [canReadEnquiries, canReadContent, hasPermission]);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-4 rounded-lg border border-[#D8E3E1] bg-white p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
            Operational Overview • Live PostgreSQL Metrics
          </p>
          <h1 className="mt-1 text-2xl font-bold text-[#1A2423]">
            Welcome, {user?.fullName}
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Counters and logs below are computed directly from database records
            and scoped to your assigned permissions.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadMetrics(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </Button>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive" className="justify-between items-center">
          <span>{error}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadMetrics(false)}
          >
            Retry
          </Button>
        </Alert>
      ) : null}

      {/* Top KPI Cards */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {[1, 2, 3, 4, 5].map((item) => (
            <div
              key={item}
              className="h-32 animate-pulse rounded-lg border border-[#D8E3E1] bg-white p-5"
            >
              <div className="h-3 w-24 rounded bg-[#EEF4F3]" />
              <div className="mt-4 h-8 w-16 rounded bg-[#EEF4F3]" />
              <div className="mt-3 h-3 w-28 rounded bg-[#EEF4F3]" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {enquiryMetrics ? (
            <>
              <Link to="/enquiries?status=NEW" className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B] rounded-lg">
                <Card className="h-full transition-colors group-hover:border-[#1E5F5B]">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-xs font-semibold uppercase tracking-wider">
                      New Enquiries
                    </CardDescription>
                    <Inbox className="h-4 w-4 text-[#0369A1]" aria-hidden="true" />
                  </CardHeader>
                  <CardContent>
                    <p className="tabular-nums text-3xl font-bold text-[#1A2423]">
                      {enquiryMetrics.newEnquiries}
                    </p>
                    <p className="mt-1 text-xs text-[#4A5D5B]">
                      of{' '}
                      <span className="tabular-nums font-semibold text-[#1A2423]">
                        {enquiryMetrics.totalEnquiries}
                      </span>{' '}
                      total enquiries
                    </p>
                  </CardContent>
                </Card>
              </Link>

              <Link to="/enquiries?status=PENDING" className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B] rounded-lg">
                <Card className="h-full transition-colors group-hover:border-[#1E5F5B]">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-xs font-semibold uppercase tracking-wider">
                      Pending Enquiries
                    </CardDescription>
                    <Clock className="h-4 w-4 text-[#92400E]" aria-hidden="true" />
                  </CardHeader>
                  <CardContent>
                    <p className="tabular-nums text-3xl font-bold text-[#1A2423]">
                      {enquiryMetrics.pendingEnquiries}
                    </p>
                    <p className="mt-1 text-xs text-[#4A5D5B]">
                      Active open follow-ups
                    </p>
                  </CardContent>
                </Card>
              </Link>

              <Link to="/enquiries?category=ADMISSION" className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B] rounded-lg">
                <Card className="h-full transition-colors group-hover:border-[#1E5F5B]">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-xs font-semibold uppercase tracking-wider">
                      Admission Enquiries
                    </CardDescription>
                    <UserPlus className="h-4 w-4 text-[#1E5F5B]" aria-hidden="true" />
                  </CardHeader>
                  <CardContent>
                    <p className="tabular-nums text-3xl font-bold text-[#1A2423]">
                      {enquiryMetrics.countsByCategory.ADMISSION}
                    </p>
                    <p className="mt-1 text-xs text-[#4A5D5B]">
                      Admission requests received
                    </p>
                  </CardContent>
                </Card>
              </Link>

              <Link to="/enquiries?category=DONATION" className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B] rounded-lg">
                <Card className="h-full transition-colors group-hover:border-[#1E5F5B]">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-xs font-semibold uppercase tracking-wider">
                      Donation Enquiries
                    </CardDescription>
                    <HeartHandshake
                      className="h-4 w-4 text-[#065F46]"
                      aria-hidden="true"
                    />
                  </CardHeader>
                  <CardContent>
                    <p className="tabular-nums text-3xl font-bold text-[#1A2423]">
                      {enquiryMetrics.countsByCategory.DONATION}
                    </p>
                    <p className="mt-1 text-xs text-[#4A5D5B]">
                      Support &amp; grant enquiries
                    </p>
                  </CardContent>
                </Card>
              </Link>
            </>
          ) : null}

          {contentCounts ? (
            <Link to="/pages" className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5F5B] rounded-lg">
              <Card className="h-full transition-colors group-hover:border-[#1E5F5B]">
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardDescription className="text-xs font-semibold uppercase tracking-wider">
                    Published Content
                  </CardDescription>
                  <FileCheck2
                    className="h-4 w-4 text-[#065F46]"
                    aria-hidden="true"
                  />
                </CardHeader>
                <CardContent>
                  <p className="tabular-nums text-3xl font-bold text-[#1A2423]">
                    {totalPublishedItems}
                  </p>
                  <p className="mt-1 text-xs text-[#4A5D5B]">
                    <span className="tabular-nums font-semibold text-[#1A2423]">
                      {totalDraftItems}
                    </span>{' '}
                    drafts pending publish
                  </p>
                </CardContent>
              </Card>
            </Link>
          ) : null}
        </div>
      )}

      {/* Middle Row: Enquiry Categories Breakdown + CMS Published vs Draft Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {enquiryMetrics ? (
          <Card className={contentCounts ? 'lg:col-span-5' : 'lg:col-span-12'}>
            <CardHeader className="flex flex-row items-center justify-between border-b border-[#F1F5F9] pb-4">
              <div>
                <CardTitle className="text-base">Enquiries by Category</CardTitle>
                <CardDescription>
                  Active non-deleted enquiries grouped by enquiry type
                </CardDescription>
              </div>
              <Link
                to="/enquiries"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E5F5B] hover:underline"
              >
                <span>Open Inbox</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </CardHeader>
            <CardContent className="pt-4 space-y-3">
              {CATEGORY_LABELS.map(({ key, label }) => {
                const count = enquiryMetrics.countsByCategory[key] ?? 0;
                const percent =
                  enquiryMetrics.totalEnquiries > 0
                    ? Math.round((count / enquiryMetrics.totalEnquiries) * 100)
                    : 0;
                return (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium text-[#1A2423]">{label}</span>
                      <span className="tabular-nums font-semibold text-[#1E5F5B]">
                        {count}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF4F3]">
                      <div
                        className="h-full rounded-full bg-[#1E5F5B] transition-all"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        ) : null}

        {contentCounts ? (
          <Card className={enquiryMetrics ? 'lg:col-span-7' : 'lg:col-span-12'}>
            <CardHeader className="flex flex-row items-center justify-between border-b border-[#F1F5F9] pb-4">
              <div>
                <CardTitle className="text-base">
                  CMS Content Status Overview
                </CardTitle>
                <CardDescription>
                  Published vs. draft counts across foundation modules
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#D8E3E1] text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                      <th className="py-2 pr-4">Module</th>
                      <th className="py-2 px-3 text-right">Published</th>
                      <th className="py-2 px-3 text-right">Draft</th>
                      <th className="py-2 px-3 text-right">Unpublished</th>
                      <th className="py-2 pl-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {CONTENT_MODULES.map((mod) => {
                      const stats = contentCounts[mod.key];
                      const allowed = hasPermission(mod.requiredPermission);
                      return (
                        <tr key={mod.key} className="hover:bg-[#F8FAF9]">
                          <td className="py-2.5 pr-4 font-medium text-[#1A2423]">
                            {mod.label}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            <Badge variant="success">{stats.published}</Badge>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            <Badge variant="neutral">{stats.draft}</Badge>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-[#4A5D5B]">
                            {stats.unpublished}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            {allowed ? (
                              <Link
                                to={mod.to}
                                className="text-xs font-semibold text-[#1E5F5B] hover:underline"
                              >
                                Manage
                              </Link>
                            ) : (
                              <span className="text-xs text-[#4A5D5B]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        ) : null}
      </div>

      {/* Quick Actions */}
      {quickActions.length > 0 ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Quick Actions</CardTitle>
            <CardDescription>
              Jump straight to permitted administrative workflows
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2.5">
            {quickActions.map((action) => (
              <Link key={action.to} to={action.to}>
                <Button variant="outline" size="sm">
                  <span>{action.label}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Link>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* Recent Admin Actions (audit:read / SUPER_ADMIN only) */}
      {recentActions ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between border-b border-[#F1F5F9] pb-4">
            <div className="flex items-center gap-2">
              <ScrollText className="h-4 w-4 text-[#1E5F5B]" aria-hidden="true" />
              <div>
                <CardTitle className="text-base">Recent Admin Actions</CardTitle>
                <CardDescription>
                  Latest 10 immutable entries from the security audit trail
                </CardDescription>
              </div>
            </div>
            <Link
              to="/audit-logs"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E5F5B] hover:underline"
            >
              <span>Full Audit Log</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </CardHeader>
          <CardContent className="pt-4">
            {recentActions.length === 0 ? (
              <p className="text-sm text-[#4A5D5B]">
                No administrative audit actions recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#D8E3E1] text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                      <th className="py-2 pr-4">Timestamp</th>
                      <th className="py-2 px-3">Actor</th>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Resource</th>
                      <th className="py-2 pl-3">Record ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {recentActions.map((entry) => (
                      <tr key={entry.id} className="hover:bg-[#F8FAF9]">
                        <td className="whitespace-nowrap py-2.5 pr-4 tabular-nums text-xs text-[#4A5D5B]">
                          {formatDateTime(entry.createdAt)}
                        </td>
                        <td className="whitespace-nowrap py-2.5 px-3 text-xs font-medium text-[#1A2423]">
                          {entry.actorEmail ?? 'System'}
                        </td>
                        <td className="whitespace-nowrap py-2.5 px-3">
                          <Badge variant="brand" className="font-mono text-[11px]">
                            {entry.action}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap py-2.5 px-3 text-xs text-[#4A5D5B]">
                          {entry.resourceType}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pl-3 font-mono text-xs text-[#4A5D5B]">
                          {entry.resourceId ? entry.resourceId.slice(0, 8) : '—'}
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
