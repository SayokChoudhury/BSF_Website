import * as React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Mail,
  MessageSquare,
  Phone,
  RotateCcw,
  Search,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ENQUIRY_CATEGORY_OPTIONS,
  ENQUIRY_STATUS_OPTIONS,
  EnquiryCategoryBadge,
  EnquiryStatusBadge,
  formatEnquiryDate,
} from '@/components/enquiries/enquiry-badges';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  exportEnquiriesXlsx,
  fetchAdminEnquiries,
  fetchEnquiryAssignees,
} from '@/lib/api-client';
import type { EnquiryCategory } from '@/types/dashboard';
import type {
  AdminEnquiryListItemView,
  EnquiryFilterParams,
  EnquiryStatusFilter,
  StaffActorRef,
} from '@/types/enquiries';

const INITIAL_FILTERS: EnquiryFilterParams = {
  page: 1,
  limit: 20,
  search: '',
  status: '',
  category: '',
  assignedTo: '',
  fromDate: '',
  toDate: '',
};

const VALID_STATUS_FILTERS = new Set<string>([
  'PENDING',
  'NEW',
  'CONTACTED',
  'FOLLOW_UP_REQUIRED',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
]);

const VALID_CATEGORY_FILTERS = new Set<string>([
  'ADMISSION',
  'COUNSELLING',
  'GENERAL',
  'DONATION',
  'VOLUNTEER',
]);

function filtersFromSearchParams(params: URLSearchParams): EnquiryFilterParams {
  const rawStatus = params.get('status')?.trim().toUpperCase() ?? '';
  const rawCategory = params.get('category')?.trim().toUpperCase() ?? '';
  return {
    page: 1,
    limit: 20,
    search: params.get('search')?.trim() ?? '',
    status: VALID_STATUS_FILTERS.has(rawStatus)
      ? (rawStatus as EnquiryStatusFilter)
      : '',
    category: VALID_CATEGORY_FILTERS.has(rawCategory)
      ? (rawCategory as EnquiryCategory)
      : '',
    assignedTo: params.get('assignedTo')?.trim() ?? '',
    fromDate: params.get('fromDate')?.trim() ?? '',
    toDate: params.get('toDate')?.trim() ?? '',
  };
}

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

export function EnquiriesListPage() {
  const { hasPermission } = useAuth();
  const canExport = hasPermission('enquiry:export');
  const [searchParams, setSearchParams] = useSearchParams();

  const [filters, setFilters] = React.useState<EnquiryFilterParams>(() =>
    filtersFromSearchParams(searchParams),
  );
  const [searchDraft, setSearchDraft] = React.useState(
    () => searchParams.get('search')?.trim() ?? '',
  );
  const [enquiries, setEnquiries] = React.useState<AdminEnquiryListItemView[]>(
    [],
  );
  const [assignees, setAssignees] = React.useState<StaffActorRef[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = React.useState(true);
  const [exporting, setExporting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    void fetchEnquiryAssignees()
      .then(setAssignees)
      .catch(() => setAssignees([]));
  }, []);

  const loadList = React.useCallback(async (activeFilters: EnquiryFilterParams) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetchAdminEnquiries(activeFilters);
      setEnquiries(response.data);
      if (response.meta) {
        setMeta(response.meta);
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to load enquiries list.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadList(filters);
  }, [filters, loadList]);

  React.useEffect(() => {
    const next = new URLSearchParams();
    if (filters.search?.trim()) next.set('search', filters.search.trim());
    if (filters.status) next.set('status', filters.status);
    if (filters.category) next.set('category', filters.category);
    if (filters.assignedTo) next.set('assignedTo', filters.assignedTo);
    if (filters.fromDate) next.set('fromDate', filters.fromDate);
    if (filters.toDate) next.set('toDate', filters.toDate);
    const nextStr = next.toString();
    if (nextStr !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [
    filters.search,
    filters.status,
    filters.category,
    filters.assignedTo,
    filters.fromDate,
    filters.toDate,
    searchParams,
    setSearchParams,
  ]);

  function handleSearchSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters((prev) => ({ ...prev, page: 1, search: searchDraft }));
  }

  function handleResetFilters() {
    setSearchDraft('');
    setFilters(INITIAL_FILTERS);
  }

  async function handleExport() {
    setExporting(true);
    setError(null);
    try {
      await exportEnquiriesXlsx({
        search: filters.search,
        status: filters.status,
        category: filters.category,
        assignedTo: filters.assignedTo,
        fromDate: filters.fromDate,
        toDate: filters.toDate,
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Failed to export enquiries Excel workbook.');
      }
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
            Confidential Enquiry Management
          </p>
          <h1 className="mt-1 text-2xl font-bold text-[#1A2423]">
            Enquiries Inbox
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Search, triage, assign, and record follow-ups for incoming public
            enquiries.
          </p>
        </div>

        {canExport ? (
          <Button
            variant="outline"
            onClick={() => void handleExport()}
            disabled={exporting}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{exporting ? 'Exporting...' : 'Export Excel (.xlsx)'}</span>
          </Button>
        ) : null}
      </div>

      {/* Filter Bar */}
      <Card>
        <CardContent className="pt-5 space-y-4">
          <form
            onSubmit={handleSearchSubmit}
            className="flex flex-col gap-3 sm:flex-row"
          >
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
                aria-hidden="true"
              />
              <Input
                aria-label="Search enquiries"
                placeholder="Search by enquirer name, phone, or reference code (BSF-...)"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                className="pl-9"
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit">Search</Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleResetFilters}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
            </div>
          </form>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1">
              <Label htmlFor="filter-status">Status</Label>
              <select
                id="filter-status"
                className={SELECT_CLASSES}
                value={filters.status ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    status: e.target.value as EnquiryStatusFilter,
                  }))
                }
              >
                <option value="">All Statuses</option>
                <option value="PENDING">Pending (Open Follow-Ups)</option>
                {ENQUIRY_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="filter-category">Category</Label>
              <select
                id="filter-category"
                className={SELECT_CLASSES}
                value={filters.category ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    category: e.target.value as EnquiryCategory | '',
                  }))
                }
              >
                <option value="">All Categories</option>
                {ENQUIRY_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="filter-assignee">Assigned Staff</Label>
              <select
                id="filter-assignee"
                className={SELECT_CLASSES}
                value={filters.assignedTo ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    assignedTo: e.target.value,
                  }))
                }
              >
                <option value="">Anyone</option>
                <option value="unassigned">Unassigned Only</option>
                {assignees.map((staff) => (
                  <option key={staff.id} value={staff.id}>
                    {staff.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="filter-from-date">From Date</Label>
              <Input
                id="filter-from-date"
                type="date"
                value={filters.fromDate ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    fromDate: e.target.value,
                  }))
                }
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="filter-to-date">To Date</Label>
              <Input
                id="filter-to-date"
                type="date"
                value={filters.toDate ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    toDate: e.target.value,
                  }))
                }
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {error ? (
        <Alert variant="destructive">
          <span>{error}</span>
        </Alert>
      ) : null}

      {/* Desktop Table */}
      <div className="hidden md:block rounded-lg border border-[#D8E3E1] bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                <th className="py-3 px-4">Ref Code</th>
                <th className="py-3 px-4">Enquirer</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Assigned Staff</th>
                <th className="py-3 px-4 text-center">Notes</th>
                <th className="py-3 px-4">Submitted</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {loading ? (
                <tr>
                  <td
                    colSpan={9}
                    className="py-8 text-center text-sm text-[#4A5D5B]"
                  >
                    Loading enquiries...
                  </td>
                </tr>
              ) : enquiries.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="py-8 text-center text-sm text-[#4A5D5B]"
                  >
                    No enquiries match the selected filters.
                  </td>
                </tr>
              ) : (
                enquiries.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F8FAF9]">
                    <td className="whitespace-nowrap py-3 px-4 font-mono text-xs font-semibold text-[#1E5F5B] tabular-nums">
                      <Link
                        to={`/enquiries/${item.id}`}
                        className="hover:underline"
                      >
                        {item.referenceCode}
                      </Link>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#1A2423]">
                        {item.enquirerName}
                      </div>
                      <div className="text-xs text-[#4A5D5B]">
                        Relation: {item.relationship}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="tabular-nums text-xs font-medium text-[#1A2423]">
                        {item.phone}
                      </div>
                      <div className="text-xs text-[#4A5D5B]">
                        Prefers {item.preferredContactMethod}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <EnquiryCategoryBadge category={item.category} />
                    </td>
                    <td className="py-3 px-4">
                      <EnquiryStatusBadge status={item.status} />
                    </td>
                    <td className="py-3 px-4 text-xs text-[#1A2423]">
                      {item.assignedTo ? (
                        item.assignedTo.fullName
                      ) : (
                        <span className="text-[#4A5D5B]">Unassigned</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center tabular-nums text-xs text-[#4A5D5B]">
                      {item.followUpCount}
                    </td>
                    <td className="whitespace-nowrap py-3 px-4 tabular-nums text-xs text-[#4A5D5B]">
                      {formatEnquiryDate(item.createdAt)}
                    </td>
                    <td className="whitespace-nowrap py-3 px-4 text-right">
                      <Link to={`/enquiries/${item.id}`}>
                        <Button variant="outline" size="sm">
                          <span>View</span>
                          <ExternalLink
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        </Button>
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Cards (< 768px) */}
      <div className="space-y-3 md:hidden">
        {loading ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-[#4A5D5B]">
              Loading enquiries...
            </CardContent>
          </Card>
        ) : enquiries.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-[#4A5D5B]">
              No enquiries match the selected filters.
            </CardContent>
          </Card>
        ) : (
          enquiries.map((item) => (
            <Card key={item.id}>
              <CardContent className="pt-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-bold text-[#1E5F5B] tabular-nums">
                      {item.referenceCode}
                    </span>
                    <h2 className="mt-0.5 text-base font-semibold text-[#1A2423]">
                      {item.enquirerName}
                    </h2>
                    <p className="text-xs text-[#4A5D5B]">
                      Relation: {item.relationship}
                    </p>
                  </div>
                  <EnquiryStatusBadge status={item.status} />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5D5B]">
                  <EnquiryCategoryBadge category={item.category} />
                  <span className="inline-flex items-center gap-1 tabular-nums text-[#1A2423]">
                    <Phone className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
                    {item.phone}
                  </span>
                  {item.email ? (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.email}
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center justify-between border-t border-[#F1F5F9] pt-2.5 text-xs text-[#4A5D5B]">
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    {item.followUpCount} follow-ups •{' '}
                    {item.assignedTo?.fullName ?? 'Unassigned'}
                  </span>
                  <Link
                    to={`/enquiries/${item.id}`}
                    className="font-semibold text-[#1E5F5B] hover:underline"
                  >
                    Open →
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      {/* Pagination Bar */}
      <div className="flex flex-col items-center justify-between gap-3 rounded-lg border border-[#D8E3E1] bg-white px-4 py-3 text-sm sm:flex-row">
        <p className="tabular-nums text-xs text-[#4A5D5B]">
          Showing page <span className="font-semibold text-[#1A2423]">{meta.page}</span> of{' '}
          <span className="font-semibold text-[#1A2423]">{meta.totalPages}</span> ({meta.total}{' '}
          total records)
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={meta.page <= 1 || loading}
            onClick={() =>
              setFilters((prev) => ({
                ...prev,
                page: Math.max(1, (prev.page ?? 1) - 1),
              }))
            }
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span>Previous</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={meta.page >= meta.totalPages || loading}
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
    </div>
  );
}
