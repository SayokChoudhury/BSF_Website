import * as React from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  fetchAdminUsers,
  fetchAuditLogs,
} from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type {
  AdminUserSummaryView,
  AuditLogEntryView,
  AuditLogFilterParams,
} from '@/types/governance';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const RESOURCE_TYPE_OPTIONS: readonly string[] = [
  'WEBSITE_SETTING',
  'ADMIN_USER',
  'AUTH_SESSION',
  'ENQUIRY',
  'PATIENT_ADMISSION',
  'PATIENT_ADMISSION_ARCHIVE',
  'PATIENT_FINANCE_PROFILE',
  'PATIENT_FINANCE_TRANSACTION',
  'PATIENT_STATEMENT',
  'EMAIL_CAMPAIGN',
  'WEBSITE_PAGE',
  'SERVICE',
  'STAFF_MEMBER',
  'GALLERY_ITEM',
  'TESTIMONIAL',
  'ANNOUNCEMENT',
  'BLOG_ARTICLE',
  'FAQ',
  'FAQ_CATEGORY',
  'MEDIA_ASSET',
];

const INITIAL_FILTERS: AuditLogFilterParams = {
  page: 1,
  limit: 20,
  actorId: '',
  action: '',
  resourceType: '',
  from: '',
  to: '',
};

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AuditLogsPage() {
  const { hasPermission } = useAuth();
  const canListUsers = hasPermission('users:manage');

  const [filters, setFilters] =
    React.useState<AuditLogFilterParams>(INITIAL_FILTERS);
  const [actionDraft, setActionDraft] = React.useState('');
  const [logs, setLogs] = React.useState<AuditLogEntryView[]>([]);
  const [actors, setActors] = React.useState<AdminUserSummaryView[]>([]);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!canListUsers) return;
    void fetchAdminUsers({ page: 1, limit: 100 })
      .then((res) => setActors(res.data))
      .catch(() => setActors([]));
  }, [canListUsers]);

  const loadLogs = React.useCallback(
    async (activeFilters: AuditLogFilterParams) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAuditLogs(activeFilters);
        setLogs(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        if (err instanceof ApiClientError) {
          setError(err.message);
        } else {
          setError('Unable to load security audit logs.');
        }
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadLogs(filters);
  }, [filters, loadLogs]);

  function handleFilterSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (filters.from && filters.to && filters.from > filters.to) {
      setError('`From` date must not be later than `To` date.');
      return;
    }
    setFilters((prev) => ({
      ...prev,
      page: 1,
      action: actionDraft.trim(),
    }));
  }

  function handleReset() {
    setActionDraft('');
    setExpandedId(null);
    setFilters(INITIAL_FILTERS);
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
            Immutable Security Trail
          </p>
          <h1 className="mt-1 text-2xl font-bold text-[#1A2423]">
            Audit Logs
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Read-only record of administrative sign-ins, content publications,
            enquiry updates, website settings changes, and RBAC updates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="brand" className="gap-1.5 py-1">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Append-Only</span>
          </Badge>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadLogs(filters)}
            disabled={loading}
          >
            <RefreshCw
              className={cn('h-4 w-4', loading && 'animate-spin')}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {/* Filters */}
      <Card>
        <CardContent className="pt-5">
          <form
            onSubmit={handleFilterSubmit}
            className="grid gap-3 md:grid-cols-12"
          >
            <div className="space-y-1 md:col-span-3">
              <Label htmlFor="audit-actor">Actor</Label>
              {actors.length > 0 ? (
                <select
                  id="audit-actor"
                  className={SELECT_CLASSES}
                  value={filters.actorId ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      page: 1,
                      actorId: e.target.value,
                    }))
                  }
                >
                  <option value="">All Actors</option>
                  {actors.map((actor) => (
                    <option key={actor.id} value={actor.id}>
                      {actor.fullName} ({actor.email})
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  id="audit-actor"
                  placeholder="Actor UUID..."
                  value={filters.actorId ?? ''}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      page: 1,
                      actorId: e.target.value,
                    }))
                  }
                />
              )}
            </div>

            <div className="space-y-1 md:col-span-3">
              <Label htmlFor="audit-action">Action</Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7A8C89]"
                  aria-hidden="true"
                />
                <Input
                  id="audit-action"
                  className="pl-9"
                  placeholder="e.g. WEBSITE_SETTING_UPDATED"
                  value={actionDraft}
                  onChange={(e) => setActionDraft(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="audit-resource">Resource Type</Label>
              <select
                id="audit-resource"
                className={SELECT_CLASSES}
                value={filters.resourceType ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    resourceType: e.target.value,
                  }))
                }
              >
                <option value="">All Resources</option>
                {RESOURCE_TYPE_OPTIONS.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="audit-from">From Date</Label>
              <Input
                id="audit-from"
                type="date"
                value={filters.from ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    from: e.target.value,
                  }))
                }
              />
            </div>

            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="audit-to">To Date</Label>
              <Input
                id="audit-to"
                type="date"
                value={filters.to ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    to: e.target.value,
                  }))
                }
              />
            </div>

            <div className="flex items-center justify-end gap-2 md:col-span-12">
              <Button type="button" variant="outline" size="sm" onClick={handleReset}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset Filters</span>
              </Button>
              <Button type="submit" size="sm">
                Apply Filters
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Audit Log Table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-2 p-6">
              <div className="h-10 animate-pulse rounded bg-[#EEF4F3]" />
              <div className="h-10 animate-pulse rounded bg-[#EEF4F3]" />
              <div className="h-10 animate-pulse rounded bg-[#EEF4F3]" />
            </div>
          ) : logs.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-[#4A5D5B]">
              <ScrollText className="h-8 w-8 text-[#7A8C89]" aria-hidden="true" />
              <p>No audit log entries match the selected filters.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Resource</th>
                    <th className="px-4 py-3">IP Address</th>
                    <th className="px-4 py-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {logs.map((entry) => {
                    const isExpanded = expandedId === entry.id;
                    const hasMetadata =
                      entry.metadataJson !== null &&
                      entry.metadataJson !== undefined;

                    return (
                      <React.Fragment key={entry.id}>
                        <tr className="hover:bg-[#F8FAF9]">
                          <td className="whitespace-nowrap px-4 py-3 tabular-nums text-xs text-[#4A5D5B]">
                            {formatDateTime(entry.createdAt)}
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-xs font-medium text-[#1A2423]">
                              {entry.actorEmail ?? 'System'}
                            </p>
                            {entry.actorId ? (
                              <p className="font-mono text-[11px] text-[#7A8C89]">
                                {entry.actorId.slice(0, 8)}
                              </p>
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <Badge
                              variant="brand"
                              className="font-mono text-[11px]"
                            >
                              {entry.action}
                            </Badge>
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-xs font-medium text-[#1A2423]">
                              {entry.resourceType}
                            </p>
                            <p className="font-mono text-[11px] text-[#7A8C89]">
                              {entry.resourceId
                                ? entry.resourceId.slice(0, 12)
                                : '—'}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-[#4A5D5B]">
                            {entry.ipAddress ?? '—'}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setExpandedId(isExpanded ? null : entry.id)
                              }
                            >
                              <span>{isExpanded ? 'Hide' : 'Inspect'}</span>
                              {isExpanded ? (
                                <ChevronUp
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              ) : (
                                <ChevronDown
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              )}
                            </Button>
                          </td>
                        </tr>

                        {isExpanded ? (
                          <tr className="bg-[#F8FAF9]">
                            <td colSpan={6} className="px-4 py-3">
                              <div className="space-y-2 rounded-md border border-[#D8E3E1] bg-white p-3 text-xs">
                                <div className="grid gap-2 sm:grid-cols-3">
                                  <div>
                                    <span className="font-semibold text-[#4A5D5B]">
                                      Entry ID:{' '}
                                    </span>
                                    <span className="font-mono text-[#1A2423]">
                                      {entry.id}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="font-semibold text-[#4A5D5B]">
                                      Actor ID:{' '}
                                    </span>
                                    <span className="font-mono text-[#1A2423]">
                                      {entry.actorId ?? '—'}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="font-semibold text-[#4A5D5B]">
                                      Resource ID:{' '}
                                    </span>
                                    <span className="font-mono text-[#1A2423]">
                                      {entry.resourceId ?? '—'}
                                    </span>
                                  </div>
                                </div>
                                {entry.userAgent ? (
                                  <p className="text-[#4A5D5B]">
                                    <span className="font-semibold">
                                      User-Agent:{' '}
                                    </span>
                                    <span className="font-mono">
                                      {entry.userAgent}
                                    </span>
                                  </p>
                                ) : null}
                                {hasMetadata ? (
                                  <div>
                                    <p className="mb-1 font-semibold text-[#4A5D5B]">
                                      Sanitized Metadata:
                                    </p>
                                    <pre className="overflow-x-auto rounded border border-[#E2E8F0] bg-[#F8FAF9] p-2.5 font-mono text-[11px] text-[#1A2423]">
                                      {JSON.stringify(
                                        entry.metadataJson,
                                        null,
                                        2,
                                      )}
                                    </pre>
                                  </div>
                                ) : (
                                  <p className="text-[#7A8C89]">
                                    No additional metadata recorded for this
                                    event.
                                  </p>
                                )}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {meta.totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-[#D8E3E1] px-4 py-3 text-xs text-[#4A5D5B]">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.total} entries)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={meta.page <= 1}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      page: (prev.page ?? 1) - 1,
                    }))
                  }
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Prev</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={meta.page >= meta.totalPages}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      page: (prev.page ?? 1) + 1,
                    }))
                  }
                >
                  <span>Next</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
