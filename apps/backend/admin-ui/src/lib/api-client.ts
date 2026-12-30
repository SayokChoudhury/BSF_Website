import type {
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
  AuthenticatedUserView,
  ValidationIssueDetail,
} from '@/types/auth';
import type { DashboardMetricsResponse } from '@/types/dashboard';
import type {
  AdminEnquiryDetailView,
  AdminEnquiryListItemView,
  EnquiryFilterParams,
  EnquiryFollowUpView,
  EnquiryStatus,
  StaffActorRef,
} from '@/types/enquiries';
import type {
  AdminFaqCategoryView,
  AdminFaqView,
  AdminStaffMemberView,
  AdminTestimonialView,
  AnnouncementFilterParams,
  AnnouncementType,
  AnnouncementView,
  BlogArticleView,
  BlogFilterParams,
  FaqFilterParams,
  GalleryCategory,
  GalleryFilterParams,
  GalleryItemView,
  GalleryMediaType,
  PreviewEntityType,
  PreviewTokenResponse,
  ServiceFilterParams,
  ServiceView,
  StaffFilterParams,
  TestimonialFilterParams,
  WebsitePageView,
} from '@/types/cms';
import type { MediaAssetView, MediaFilterParams } from '@/types/media';
import type {
  AdminUserSummaryView,
  AdminWebsiteSettingView,
  AuditLogEntryView,
  AuditLogFilterParams,
  CreateAdminUserPayload,
  PublicSettingsPayload,
  RoleWithPermissionsView,
  UpdateAdminUserPayload,
  UsersFilterParams,
  WebsiteSettingKey,
} from '@/types/governance';
import type {
  ActiveArchiveOperationView,
  AdHocPreviewResponse,
  ArchiveLockStatusResponse,
  AdmissionSuggestionView,
  BatchRecipientPreviewResponse,
  EmailCampaignSummaryView,
  EmailDeliveryLogItemView,
  EmailDeliveryStatus,
  EmailQuotaStatusView,
  FinancePaymentMethod,
  FinanceTransactionStatus,
  FinanceTransactionType,
  FinanceTransactionView,
  GithubDispatchFeedback,
  InvoiceBatchDetailView,
  InvoiceBatchSummaryView,
  PatientAdmissionDetailView,
  PatientAdmissionListItemView,
  PatientAdmissionStatsView,
  PatientFinanceDashboardResponse,
  PatientFinanceOverviewResponse,
  PatientFinanceSummaryView,
  PatientStatementListItemView,
  StatementBatchStatus,
  StatementDownloadUrlResponse,
  StatementPeriodPreset,
  StoredStatementPreviewResponse,
  SuperAdminFinanceEmailResponse,
} from '@/types/step42b';

export const CSRF_COOKIE_NAME = 'bsf_csrf';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: ValidationIssueDetail[];
  readonly retryAfterSeconds?: number;
  readonly activeOperation?: ActiveArchiveOperationView | null;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: ValidationIssueDetail[],
    extra?: {
      retryAfterSeconds?: number;
      activeOperation?: ActiveArchiveOperationView | null;
    },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = extra?.retryAfterSeconds;
    this.activeOperation = extra?.activeOperation;
  }
}

export function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }
  const cookies = document.cookie.split(';');
  for (const part of cookies) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex);
    if (key === name) {
      return decodeURIComponent(trimmed.slice(eqIndex + 1));
    }
  }
  return null;
}

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipRefresh?: boolean;
}

let inFlightRefresh: Promise<boolean> | null = null;

async function attemptSessionRefresh(): Promise<boolean> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = (async () => {
    try {
      const csrfToken = readCookieValue(CSRF_COOKIE_NAME);
      const response = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include',
        headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : undefined,
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

function buildRequestHeaders(
  method: string,
  extraHeaders?: HeadersInit,
  isFormData?: boolean,
): Headers {
  const headers = new Headers(extraHeaders);
  if (!isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (MUTATING_METHODS.has(method)) {
    const csrf = readCookieValue(CSRF_COOKIE_NAME);
    if (csrf && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', csrf);
    }
  }
  return headers;
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  try {
    const json = (await response.json()) as Partial<ApiErrorEnvelope> & {
      code?: string;
      message?: string;
      retryAfterSeconds?: number;
      activeOperation?: ActiveArchiveOperationView | null;
    };
    if (json && json.success === false && json.code === 'ARCHIVE_OPERATION_BUSY') {
      const headerRetry = Number.parseInt(
        response.headers.get('Retry-After') ?? '',
        10,
      );
      const retryAfterSeconds =
        typeof json.retryAfterSeconds === 'number' &&
        Number.isFinite(json.retryAfterSeconds)
          ? json.retryAfterSeconds
          : Number.isFinite(headerRetry) && headerRetry > 0
            ? headerRetry
            : 30;
      return new ApiClientError(
        response.status,
        'ARCHIVE_OPERATION_BUSY',
        json.message ||
          'Another archive or restoration operation is currently running.',
        undefined,
        {
          retryAfterSeconds,
          activeOperation: json.activeOperation ?? null,
        },
      );
    }
    if (json && json.success === false && json.error) {
      return new ApiClientError(
        response.status,
        json.error.code || 'API_ERROR',
        json.error.message || response.statusText || 'Request failed.',
        json.error.details,
      );
    }
  } catch {
    // Non-JSON response fallback
  }

  return new ApiClientError(
    response.status,
    'HTTP_ERROR',
    response.statusText || 'Unable to complete request.',
  );
}

/**
 * Typed fetch client configured for cookie-based admin session & CSRF tokens.
 */
export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<ApiSuccessEnvelope<T>> {
  const method = (options.method ?? 'GET').toUpperCase();
  const isFormData =
    typeof FormData !== 'undefined' && options.body instanceof FormData;

  const response = await fetch(path, {
    ...options,
    method,
    cache: 'no-store',
    credentials: 'include',
    headers: buildRequestHeaders(method, options.headers, isFormData),
    body:
      options.body === undefined
        ? undefined
        : isFormData
          ? (options.body as FormData)
          : JSON.stringify(options.body),
  });

  if (
    response.status === 401 &&
    !options.skipRefresh &&
    !path.startsWith('/api/v1/auth/')
  ) {
    const refreshed = await attemptSessionRefresh();
    if (refreshed) {
      return apiFetch<T>(path, { ...options, skipRefresh: true });
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as ApiSuccessEnvelope<T>;
}

export async function loginAdmin(email: string, password: string) {
  const res = await apiFetch<{ user: AuthenticatedUserView }>(
    '/api/v1/auth/login',
    {
      method: 'POST',
      body: { email, password },
      skipRefresh: true,
    },
  );
  return res.data.user;
}

export async function fetchCurrentAdmin() {
  const res = await apiFetch<AuthenticatedUserView>('/api/v1/auth/me', {
    skipRefresh: true,
  });
  return res.data;
}

export async function logoutAdmin() {
  await apiFetch<{ loggedOut: true }>('/api/v1/auth/logout', {
    method: 'POST',
    skipRefresh: true,
  });
}

export async function requestPasswordReset(email: string) {
  const res = await apiFetch<{ message: string }>(
    '/api/v1/auth/forgot-password',
    {
      method: 'POST',
      body: { email },
      skipRefresh: true,
    },
  );
  return res.data.message;
}

export async function submitPasswordReset(token: string, newPassword: string) {
  const res = await apiFetch<{ reset: true; message: string }>(
    '/api/v1/auth/reset-password',
    {
      method: 'POST',
      body: { token, newPassword },
      skipRefresh: true,
    },
  );
  return res.data;
}

export async function fetchDashboardMetrics(): Promise<DashboardMetricsResponse> {
  const res = await apiFetch<DashboardMetricsResponse>(
    '/api/v1/admin/dashboard',
  );
  return res.data;
}

function buildEnquiryQueryString(filters: EnquiryFilterParams): string {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.status) params.set('status', filters.status);
  if (filters.category) params.set('category', filters.category);
  if (filters.assignedTo) params.set('assignedTo', filters.assignedTo);
  if (filters.fromDate) params.set('fromDate', filters.fromDate);
  if (filters.toDate) params.set('toDate', filters.toDate);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchAdminEnquiries(filters: EnquiryFilterParams) {
  return apiFetch<AdminEnquiryListItemView[]>(
    `/api/v1/admin/enquiries${buildEnquiryQueryString(filters)}`,
  );
}

export async function fetchEnquiryAssignees(): Promise<StaffActorRef[]> {
  const res = await apiFetch<StaffActorRef[]>('/api/v1/admin/enquiries/assignees');
  return res.data;
}

export async function fetchAdminEnquiryById(
  id: string,
): Promise<AdminEnquiryDetailView> {
  const res = await apiFetch<AdminEnquiryDetailView>(
    `/api/v1/admin/enquiries/${id}`,
  );
  return res.data;
}

export async function updateAdminEnquiry(
  id: string,
  payload: { status?: EnquiryStatus; assignedToId?: string | null },
): Promise<AdminEnquiryDetailView> {
  const res = await apiFetch<AdminEnquiryDetailView>(
    `/api/v1/admin/enquiries/${id}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function createEnquiryFollowUp(
  id: string,
  payload: { note: string; newStatus?: EnquiryStatus; followUpDate?: string },
): Promise<{ followUp: EnquiryFollowUpView; enquiryStatus: EnquiryStatus }> {
  const res = await apiFetch<{
    followUp: EnquiryFollowUpView;
    enquiryStatus: EnquiryStatus;
  }>(`/api/v1/admin/enquiries/${id}/follow-ups`, {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

async function downloadAuthenticatedFile(
  url: string,
  fallbackFilename: string,
): Promise<void> {
  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'include',
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const disposition = response.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] ?? fallbackFilename;

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function exportEnquiriesXlsx(
  filters: Omit<EnquiryFilterParams, 'page' | 'limit'>,
): Promise<void> {
  const qs = buildEnquiryQueryString(filters);
  await downloadAuthenticatedFile(
    `/api/v1/admin/enquiries/export${qs}`,
    'enquiries-export.xlsx',
  );
}

export async function exportEnquiriesCsv(
  filters: Omit<EnquiryFilterParams, 'page' | 'limit'>,
): Promise<void> {
  return exportEnquiriesXlsx(filters);
}

export async function fetchMediaAssets(filters: MediaFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.category?.trim()) params.set('category', filters.category.trim());
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.consentVerified === 'true' || filters.consentVerified === 'false') {
    params.set('consentVerified', filters.consentVerified);
  }
  const qs = params.toString();
  return apiFetch<MediaAssetView[]>(`/api/v1/admin/media${qs ? `?${qs}` : ''}`);
}

export async function uploadMediaAsset(payload: {
  file: File;
  altText: string;
  category: string;
  consentVerified: boolean;
}): Promise<MediaAssetView> {
  const formData = new FormData();
  formData.append('file', payload.file);
  formData.append('altText', payload.altText.trim());
  formData.append('category', payload.category.trim());
  formData.append('consentVerified', payload.consentVerified ? 'true' : 'false');

  const res = await apiFetch<MediaAssetView>('/api/v1/admin/media', {
    method: 'POST',
    body: formData,
  });
  return res.data;
}

export async function updateMediaAsset(
  id: string,
  payload: {
    altText?: string;
    category?: string;
    consentVerified?: boolean;
    focusX?: number;
    focusY?: number;
    zoom?: number;
  },
): Promise<MediaAssetView> {
  const res = await apiFetch<MediaAssetView>(`/api/v1/admin/media/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return res.data;
}

export async function deleteMediaAsset(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/media/${id}`,
    {
      method: 'DELETE',
    },
  );
  return res.data;
}

export async function fetchAdminPages(): Promise<WebsitePageView[]> {
  const res = await apiFetch<WebsitePageView[]>('/api/v1/admin/pages');
  return res.data;
}

export async function fetchAdminPageBySlug(
  slug: string,
): Promise<WebsitePageView> {
  const res = await apiFetch<WebsitePageView>(
    `/api/v1/admin/pages/${encodeURIComponent(slug)}`,
  );
  return res.data;
}

export async function updateAdminPage(
  slug: string,
  payload: {
    title?: string;
    seoTitle?: string | null;
    seoDescription?: string | null;
    status?: 'DRAFT';
  },
): Promise<WebsitePageView> {
  const res = await apiFetch<WebsitePageView>(
    `/api/v1/admin/pages/${encodeURIComponent(slug)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function updateAdminPageSection(
  slug: string,
  sectionKey: string,
  payload: {
    heading?: string | null;
    subheading?: string | null;
    bodyJson?: Record<string, unknown>;
    displayOrder?: number;
    isVisible?: boolean;
    saveAsDraft?: boolean;
  },
): Promise<WebsitePageView> {
  const res = await apiFetch<WebsitePageView>(
    `/api/v1/admin/pages/${encodeURIComponent(slug)}/sections/${encodeURIComponent(sectionKey)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function publishAdminPage(slug: string): Promise<WebsitePageView> {
  const res = await apiFetch<WebsitePageView>(
    `/api/v1/admin/pages/${encodeURIComponent(slug)}/publish`,
    {
      method: 'POST',
    },
  );
  return res.data;
}

export async function unpublishAdminPage(
  slug: string,
): Promise<WebsitePageView> {
  const res = await apiFetch<WebsitePageView>(
    `/api/v1/admin/pages/${encodeURIComponent(slug)}/unpublish`,
    {
      method: 'POST',
    },
  );
  return res.data;
}

export async function createPreviewToken(
  entityType: PreviewEntityType,
  slug: string,
): Promise<PreviewTokenResponse> {
  const res = await apiFetch<PreviewTokenResponse>(
    '/api/v1/admin/preview-token',
    {
      method: 'POST',
      body: { entityType, slug },
    },
  );
  return res.data;
}

export async function fetchDraftPagePreview(
  slug: string,
  token: string,
): Promise<WebsitePageView> {
  const res = await apiFetch<WebsitePageView>(
    `/api/v1/pages/${encodeURIComponent(slug)}/preview?token=${encodeURIComponent(token)}`,
  );
  return res.data;
}

export async function fetchAdminServices(filters: ServiceFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.status) params.set('status', filters.status);
  if (filters.category?.trim()) params.set('category', filters.category.trim());
  if (filters.isClinical === 'true' || filters.isClinical === 'false') {
    params.set('isClinical', filters.isClinical);
  }
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  const qs = params.toString();
  return apiFetch<ServiceView[]>(
    `/api/v1/admin/services${qs ? `?${qs}` : ''}`,
  );
}

export async function createAdminService(payload: {
  slug: string;
  title: string;
  shortSummary: string;
  description: string;
  category: string;
  isClinical: boolean;
  clinicalReviewed: boolean;
  coverMediaId: string | null;
  displayOrder: number;
}): Promise<ServiceView> {
  const res = await apiFetch<ServiceView>('/api/v1/admin/services', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function updateAdminService(
  id: string,
  payload: Partial<{
    slug: string;
    title: string;
    shortSummary: string;
    description: string;
    category: string;
    isClinical: boolean;
    clinicalReviewed: boolean;
    coverMediaId: string | null;
    displayOrder: number;
  }>,
): Promise<ServiceView> {
  const res = await apiFetch<ServiceView>(`/api/v1/admin/services/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return res.data;
}

export async function publishAdminService(id: string): Promise<ServiceView> {
  const res = await apiFetch<ServiceView>(
    `/api/v1/admin/services/${id}/publish`,
    {
      method: 'POST',
    },
  );
  return res.data;
}

export async function unpublishAdminService(id: string): Promise<ServiceView> {
  const res = await apiFetch<ServiceView>(
    `/api/v1/admin/services/${id}/unpublish`,
    {
      method: 'POST',
    },
  );
  return res.data;
}

export async function deleteAdminService(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/services/${id}`,
    {
      method: 'DELETE',
    },
  );
  return res.data;
}

export async function fetchAdminStaff(filters: StaffFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.status) params.set('status', filters.status);
  if (
    filters.qualificationsVerified === 'true' ||
    filters.qualificationsVerified === 'false'
  ) {
    params.set('qualificationsVerified', filters.qualificationsVerified);
  }
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  const qs = params.toString();
  return apiFetch<AdminStaffMemberView[]>(
    `/api/v1/admin/staff${qs ? `?${qs}` : ''}`,
  );
}

export async function createAdminStaff(payload: {
  fullName: string;
  designation: string;
  qualifications: string | null;
  qualificationsVerified: boolean;
  bio: string;
  photoMediaId: string | null;
  displayOrder: number;
}): Promise<AdminStaffMemberView> {
  const res = await apiFetch<AdminStaffMemberView>('/api/v1/admin/staff', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function updateAdminStaff(
  id: string,
  payload: Partial<{
    fullName: string;
    designation: string;
    qualifications: string | null;
    qualificationsVerified: boolean;
    bio: string;
    photoMediaId: string | null;
    displayOrder: number;
  }>,
): Promise<AdminStaffMemberView> {
  const res = await apiFetch<AdminStaffMemberView>(`/api/v1/admin/staff/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return res.data;
}

export async function reorderAdminStaff(
  items: Array<{ id: string; displayOrder: number }>,
): Promise<{ reorderedCount: number }> {
  const res = await apiFetch<{ reorderedCount: number }>(
    '/api/v1/admin/staff/reorder',
    {
      method: 'PATCH',
      body: { items },
    },
  );
  return res.data;
}

export async function publishAdminStaff(
  id: string,
): Promise<AdminStaffMemberView> {
  const res = await apiFetch<AdminStaffMemberView>(
    `/api/v1/admin/staff/${id}/publish`,
    {
      method: 'POST',
    },
  );
  return res.data;
}

export async function unpublishAdminStaff(
  id: string,
): Promise<AdminStaffMemberView> {
  const res = await apiFetch<AdminStaffMemberView>(
    `/api/v1/admin/staff/${id}/unpublish`,
    {
      method: 'POST',
    },
  );
  return res.data;
}

export async function deleteAdminStaff(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/staff/${id}`,
    {
      method: 'DELETE',
    },
  );
  return res.data;
}

export async function fetchAdminGallery(filters: GalleryFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.status) params.set('status', filters.status);
  if (filters.category) params.set('category', filters.category);
  if (
    filters.consentVerified === 'true' ||
    filters.consentVerified === 'false'
  ) {
    params.set('consentVerified', filters.consentVerified);
  }
  const qs = params.toString();
  return apiFetch<GalleryItemView[]>(
    `/api/v1/admin/gallery${qs ? `?${qs}` : ''}`,
  );
}

export async function createAdminGalleryItem(payload: {
  title: string;
  caption: string | null;
  category: GalleryCategory;
  mediaType: GalleryMediaType;
  mediaId: string | null;
  externalVideoUrl: string | null;
  consentVerified: boolean;
  eventDate: string | null;
  displayOrder: number;
}): Promise<GalleryItemView> {
  const res = await apiFetch<GalleryItemView>('/api/v1/admin/gallery', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function updateAdminGalleryItem(
  id: string,
  payload: Partial<{
    title: string;
    caption: string | null;
    category: GalleryCategory;
    mediaType: GalleryMediaType;
    mediaId: string | null;
    externalVideoUrl: string | null;
    consentVerified: boolean;
    eventDate: string | null;
    displayOrder: number;
  }>,
): Promise<GalleryItemView> {
  const res = await apiFetch<GalleryItemView>(`/api/v1/admin/gallery/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return res.data;
}

export async function publishAdminGalleryItem(
  id: string,
): Promise<GalleryItemView> {
  const res = await apiFetch<GalleryItemView>(
    `/api/v1/admin/gallery/${id}/publish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function unpublishAdminGalleryItem(
  id: string,
): Promise<GalleryItemView> {
  const res = await apiFetch<GalleryItemView>(
    `/api/v1/admin/gallery/${id}/unpublish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function deleteAdminGalleryItem(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/gallery/${id}`,
    { method: 'DELETE' },
  );
  return res.data;
}

export async function fetchAdminTestimonials(filters: TestimonialFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.status) params.set('status', filters.status);
  if (
    filters.consentDocumented === 'true' ||
    filters.consentDocumented === 'false'
  ) {
    params.set('consentDocumented', filters.consentDocumented);
  }
  const qs = params.toString();
  return apiFetch<AdminTestimonialView[]>(
    `/api/v1/admin/testimonials${qs ? `?${qs}` : ''}`,
  );
}

export async function createAdminTestimonial(payload: {
  authorDisplayName: string;
  relationLabel: string | null;
  quote: string;
  consentDocumented: boolean;
  consentReference: string | null;
  displayOrder: number;
}): Promise<AdminTestimonialView> {
  const res = await apiFetch<AdminTestimonialView>(
    '/api/v1/admin/testimonials',
    {
      method: 'POST',
      body: payload,
    },
  );
  return res.data;
}

export async function updateAdminTestimonial(
  id: string,
  payload: Partial<{
    authorDisplayName: string;
    relationLabel: string | null;
    quote: string;
    consentDocumented: boolean;
    consentReference: string | null;
    displayOrder: number;
  }>,
): Promise<AdminTestimonialView> {
  const res = await apiFetch<AdminTestimonialView>(
    `/api/v1/admin/testimonials/${id}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function publishAdminTestimonial(
  id: string,
): Promise<AdminTestimonialView> {
  const res = await apiFetch<AdminTestimonialView>(
    `/api/v1/admin/testimonials/${id}/publish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function unpublishAdminTestimonial(
  id: string,
): Promise<AdminTestimonialView> {
  const res = await apiFetch<AdminTestimonialView>(
    `/api/v1/admin/testimonials/${id}/unpublish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function deleteAdminTestimonial(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/testimonials/${id}`,
    { method: 'DELETE' },
  );
  return res.data;
}

export async function fetchAdminAnnouncements(
  filters: AnnouncementFilterParams,
) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.status) params.set('status', filters.status);
  if (filters.announcementType) {
    params.set('announcementType', filters.announcementType);
  }
  if (filters.isPinned === 'true' || filters.isPinned === 'false') {
    params.set('isPinned', filters.isPinned);
  }
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  const qs = params.toString();
  return apiFetch<AnnouncementView[]>(
    `/api/v1/admin/announcements${qs ? `?${qs}` : ''}`,
  );
}

export async function createAdminAnnouncement(payload: {
  slug: string;
  title: string;
  summary: string;
  body: string;
  announcementType: AnnouncementType;
  eventStartAt: string | null;
  coverMediaId: string | null;
  isPinned: boolean;
}): Promise<AnnouncementView> {
  const res = await apiFetch<AnnouncementView>('/api/v1/admin/announcements', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function updateAdminAnnouncement(
  id: string,
  payload: Partial<{
    slug: string;
    title: string;
    summary: string;
    body: string;
    announcementType: AnnouncementType;
    eventStartAt: string | null;
    coverMediaId: string | null;
    isPinned: boolean;
  }>,
): Promise<AnnouncementView> {
  const res = await apiFetch<AnnouncementView>(
    `/api/v1/admin/announcements/${id}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function publishAdminAnnouncement(
  id: string,
): Promise<AnnouncementView> {
  const res = await apiFetch<AnnouncementView>(
    `/api/v1/admin/announcements/${id}/publish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function unpublishAdminAnnouncement(
  id: string,
): Promise<AnnouncementView> {
  const res = await apiFetch<AnnouncementView>(
    `/api/v1/admin/announcements/${id}/unpublish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function deleteAdminAnnouncement(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/announcements/${id}`,
    { method: 'DELETE' },
  );
  return res.data;
}

export async function fetchAdminBlogArticles(filters: BlogFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.status) params.set('status', filters.status);
  if (filters.topic?.trim()) params.set('topic', filters.topic.trim());
  if (filters.isMedicalTopic === 'true' || filters.isMedicalTopic === 'false') {
    params.set('isMedicalTopic', filters.isMedicalTopic);
  }
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  const qs = params.toString();
  return apiFetch<BlogArticleView[]>(
    `/api/v1/admin/blog${qs ? `?${qs}` : ''}`,
  );
}

export async function createAdminBlogArticle(payload: {
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  topic: string;
  authorName: string;
  isMedicalTopic: boolean;
  medicallyReviewed: boolean;
  reviewerName: string | null;
  coverMediaId: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
}): Promise<BlogArticleView> {
  const res = await apiFetch<BlogArticleView>('/api/v1/admin/blog', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function updateAdminBlogArticle(
  id: string,
  payload: Partial<{
    slug: string;
    title: string;
    excerpt: string;
    content: string;
    topic: string;
    authorName: string;
    isMedicalTopic: boolean;
    medicallyReviewed: boolean;
    reviewerName: string | null;
    coverMediaId: string | null;
    seoTitle: string | null;
    seoDescription: string | null;
  }>,
): Promise<BlogArticleView> {
  const res = await apiFetch<BlogArticleView>(`/api/v1/admin/blog/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return res.data;
}

export async function publishAdminBlogArticle(
  id: string,
): Promise<BlogArticleView> {
  const res = await apiFetch<BlogArticleView>(
    `/api/v1/admin/blog/${id}/publish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function unpublishAdminBlogArticle(
  id: string,
): Promise<BlogArticleView> {
  const res = await apiFetch<BlogArticleView>(
    `/api/v1/admin/blog/${id}/unpublish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function deleteAdminBlogArticle(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/blog/${id}`,
    { method: 'DELETE' },
  );
  return res.data;
}

export async function fetchAdminFaqCategories(): Promise<
  AdminFaqCategoryView[]
> {
  const res = await apiFetch<AdminFaqCategoryView[]>(
    '/api/v1/admin/faq-categories',
  );
  return res.data;
}

export async function createAdminFaqCategory(payload: {
  name: string;
  slug: string;
  displayOrder: number;
}): Promise<AdminFaqCategoryView> {
  const res = await apiFetch<AdminFaqCategoryView>(
    '/api/v1/admin/faq-categories',
    {
      method: 'POST',
      body: payload,
    },
  );
  return res.data;
}

export async function updateAdminFaqCategory(
  id: string,
  payload: Partial<{
    name: string;
    slug: string;
    displayOrder: number;
  }>,
): Promise<AdminFaqCategoryView> {
  const res = await apiFetch<AdminFaqCategoryView>(
    `/api/v1/admin/faq-categories/${id}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function deleteAdminFaqCategory(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/faq-categories/${id}`,
    { method: 'DELETE' },
  );
  return res.data;
}

export async function fetchAdminFaqs(filters: FaqFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.categoryId) params.set('categoryId', filters.categoryId);
  if (filters.status) params.set('status', filters.status);
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  const qs = params.toString();
  return apiFetch<AdminFaqView[]>(`/api/v1/admin/faqs${qs ? `?${qs}` : ''}`);
}

export async function createAdminFaq(payload: {
  categoryId: string;
  question: string;
  answer: string;
  displayOrder: number;
}): Promise<AdminFaqView> {
  const res = await apiFetch<AdminFaqView>('/api/v1/admin/faqs', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function updateAdminFaq(
  id: string,
  payload: Partial<{
    categoryId: string;
    question: string;
    answer: string;
    displayOrder: number;
  }>,
): Promise<AdminFaqView> {
  const res = await apiFetch<AdminFaqView>(`/api/v1/admin/faqs/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return res.data;
}

export async function publishAdminFaq(id: string): Promise<AdminFaqView> {
  const res = await apiFetch<AdminFaqView>(`/api/v1/admin/faqs/${id}/publish`, {
    method: 'POST',
  });
  return res.data;
}

export async function unpublishAdminFaq(id: string): Promise<AdminFaqView> {
  const res = await apiFetch<AdminFaqView>(
    `/api/v1/admin/faqs/${id}/unpublish`,
    { method: 'POST' },
  );
  return res.data;
}

export async function deleteAdminFaq(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/faqs/${id}`,
    { method: 'DELETE' },
  );
  return res.data;
}

export async function fetchAdminSettings(): Promise<AdminWebsiteSettingView[]> {
  const res = await apiFetch<AdminWebsiteSettingView[]>(
    '/api/v1/admin/settings',
  );
  return res.data;
}

export async function fetchPublicSettings(): Promise<PublicSettingsPayload> {
  const res = await apiFetch<PublicSettingsPayload>('/api/v1/settings/public');
  return res.data;
}

export async function updateAdminSetting(
  key: WebsiteSettingKey,
  payload: Record<string, unknown>,
): Promise<AdminWebsiteSettingView> {
  const res = await apiFetch<AdminWebsiteSettingView>(
    `/api/v1/admin/settings/${encodeURIComponent(key)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function fetchAdminUsers(filters: UsersFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.isActive === 'true' || filters.isActive === 'false') {
    params.set('isActive', filters.isActive);
  }
  if (filters.role?.trim()) params.set('role', filters.role.trim());
  const qs = params.toString();
  return apiFetch<AdminUserSummaryView[]>(
    `/api/v1/admin/users${qs ? `?${qs}` : ''}`,
  );
}

export async function createAdminUser(
  payload: CreateAdminUserPayload,
): Promise<AdminUserSummaryView> {
  const res = await apiFetch<AdminUserSummaryView>('/api/v1/admin/users', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function updateAdminUser(
  id: string,
  payload: UpdateAdminUserPayload,
): Promise<AdminUserSummaryView> {
  const res = await apiFetch<AdminUserSummaryView>(
    `/api/v1/admin/users/${id}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function updateAdminUserRoles(
  id: string,
  roleNames: string[],
): Promise<AdminUserSummaryView> {
  const res = await apiFetch<AdminUserSummaryView>(
    `/api/v1/admin/users/${id}/roles`,
    {
      method: 'PATCH',
      body: { roleNames },
    },
  );
  return res.data;
}

export async function deactivateAdminUser(
  id: string,
): Promise<{ deactivated: true; id: string }> {
  const res = await apiFetch<{ deactivated: true; id: string }>(
    `/api/v1/admin/users/${id}`,
    { method: 'DELETE' },
  );
  return res.data;
}

export async function fetchAdminRoles(): Promise<RoleWithPermissionsView[]> {
  const res = await apiFetch<RoleWithPermissionsView[]>('/api/v1/admin/roles');
  return res.data;
}

export async function fetchAuditLogs(filters: AuditLogFilterParams) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.actorId?.trim()) params.set('actorId', filters.actorId.trim());
  if (filters.action?.trim()) params.set('action', filters.action.trim());
  if (filters.resourceType?.trim()) {
    params.set('resourceType', filters.resourceType.trim());
  }
  if (filters.from?.trim()) params.set('from', filters.from.trim());
  if (filters.to?.trim()) params.set('to', filters.to.trim());
  const qs = params.toString();
  return apiFetch<AuditLogEntryView[]>(
    `/api/v1/admin/audit-logs${qs ? `?${qs}` : ''}`,
  );
}

// ============================================================================
// STEP 42B: ADMISSION DETAILS & PATIENT FINANCE
// ============================================================================

export async function fetchAdmissionSuggestions(
  q: string,
  limit = 15,
  options?: { includeArchived?: boolean },
): Promise<AdmissionSuggestionView[]> {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  params.set('limit', String(limit));
  if (options?.includeArchived) {
    params.set('includeArchived', 'true');
  }
  const res = await apiFetch<AdmissionSuggestionView[]>(
    `/api/v1/admin/admissions/suggestions?${params.toString()}`,
  );
  return res.data;
}

export async function fetchAdminAdmissionStats(): Promise<PatientAdmissionStatsView> {
  const res = await apiFetch<PatientAdmissionStatsView>(
    '/api/v1/admin/admissions/stats',
  );
  return res.data;
}

export async function fetchAdminAdmissions(filters: {
  page?: number;
  limit?: number;
  search?: string;
  admissionStatus?: string;
  admissionType?: string;
  fromDate?: string;
  toDate?: string;
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.admissionStatus?.trim()) {
    params.set('admissionStatus', filters.admissionStatus.trim());
  }
  if (filters.admissionType?.trim()) {
    params.set('admissionType', filters.admissionType.trim());
  }
  if (filters.fromDate?.trim()) params.set('fromDate', filters.fromDate.trim());
  if (filters.toDate?.trim()) params.set('toDate', filters.toDate.trim());
  const qs = params.toString();
  return apiFetch<{
    items: PatientAdmissionListItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }>(`/api/v1/admin/admissions${qs ? `?${qs}` : ''}`);
}

export async function createAdminAdmission(
  payload: Record<string, unknown>,
): Promise<PatientAdmissionDetailView> {
  const res = await apiFetch<PatientAdmissionDetailView>(
    '/api/v1/admin/admissions',
    {
      method: 'POST',
      body: payload,
    },
  );
  return res.data;
}

export async function fetchAdminAdmissionByName(
  patientName: string,
): Promise<PatientAdmissionDetailView> {
  const res = await apiFetch<PatientAdmissionDetailView>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}`,
  );
  return res.data;
}

export async function updateAdminAdmission(
  patientName: string,
  payload: Record<string, unknown>,
): Promise<PatientAdmissionDetailView> {
  const res = await apiFetch<PatientAdmissionDetailView>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function uploadAdmissionPatientPhoto(
  patientName: string,
  file: File,
): Promise<PatientAdmissionDetailView> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await apiFetch<PatientAdmissionDetailView>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/photo`,
    {
      method: 'POST',
      body: formData,
    },
  );
  return res.data;
}

export async function deleteAdmissionPatientPhoto(
  patientName: string,
): Promise<PatientAdmissionDetailView> {
  const res = await apiFetch<PatientAdmissionDetailView>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/photo`,
    {
      method: 'DELETE',
    },
  );
  return res.data;
}

function sanitizeDownloadPart(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|;\r\n]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

export async function exportAdmissionDocument(
  patientName: string,
  format: 'txt' | 'docx',
  patientId?: string,
): Promise<void> {
  const safeName = sanitizeDownloadPart(patientName, 'Patient');
  const fallback = patientId
    ? `${safeName}_${sanitizeDownloadPart(patientId, 'ID')}.${format}`
    : `${safeName}.${format}`;
  await downloadAuthenticatedFile(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/export?format=${format}`,
    fallback,
  );
}

export async function fetchAdminFinanceList(filters: {
  page?: number;
  limit?: number;
  patientName?: string;
  search?: string;
  status?: FinanceTransactionStatus | '';
  transactionType?: FinanceTransactionType | '';
  paymentMethod?: FinancePaymentMethod | '';
  fromDate?: string;
  toDate?: string;
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.patientName?.trim()) {
    params.set('patientName', filters.patientName.trim());
  }
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.status) params.set('status', filters.status);
  if (filters.transactionType) {
    params.set('transactionType', filters.transactionType);
  }
  if (filters.paymentMethod) {
    params.set('paymentMethod', filters.paymentMethod);
  }
  if (filters.fromDate?.trim()) params.set('fromDate', filters.fromDate.trim());
  if (filters.toDate?.trim()) params.set('toDate', filters.toDate.trim());
  const qs = params.toString();
  return apiFetch<{
    items: FinanceTransactionView[];
    summary: PatientFinanceSummaryView;
    meta: { page: number; limit: number; total: number; totalPages: number };
  }>(`/api/v1/admin/finance${qs ? `?${qs}` : ''}`);
}

export async function fetchPatientFinanceOverview(): Promise<PatientFinanceOverviewResponse> {
  const res = await apiFetch<PatientFinanceOverviewResponse>(
    '/api/v1/admin/finance/overview',
  );
  return res.data;
}

export async function emailSuperAdminFinanceOverview(
  duesOnly = true,
): Promise<SuperAdminFinanceEmailResponse> {
  const res = await apiFetch<SuperAdminFinanceEmailResponse>(
    '/api/v1/admin/finance/overview/email-super-admin',
    { method: 'POST', body: { duesOnly } },
  );
  return res.data;
}

export async function fetchPatientFinanceDashboard(
  patientName: string,
): Promise<PatientFinanceDashboardResponse> {
  const res = await apiFetch<PatientFinanceDashboardResponse>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/finance`,
  );
  return res.data;
}

export async function createPatientFinanceTransaction(
  patientName: string,
  payload: Record<string, unknown>,
): Promise<FinanceTransactionView> {
  const res = await apiFetch<FinanceTransactionView>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/finance`,
    {
      method: 'POST',
      body: payload,
    },
  );
  return res.data;
}

export async function updateFinanceTransaction(
  id: string,
  payload: Record<string, unknown>,
): Promise<FinanceTransactionView> {
  const res = await apiFetch<FinanceTransactionView>(
    `/api/v1/admin/finance/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function deleteFinanceTransaction(
  id: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch<{ deleted: true; id: string }>(
    `/api/v1/admin/finance/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
  return res.data;
}

export async function exportPatientFinanceExcel(
  patientName: string,
  options?: { scope?: 'all' | 'current_episode'; episodeSequence?: number },
): Promise<void> {
  const safeName = sanitizeDownloadPart(patientName, 'Patient');
  const currentDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
  }).format(new Date());
  const scope = options?.scope ?? 'all';
  const params = new URLSearchParams({ format: 'xlsx' });
  if (scope === 'current_episode') {
    params.set('scope', 'current_episode');
  }
  const fallbackName =
    scope === 'current_episode' && options?.episodeSequence
      ? `${safeName}_Episode${options.episodeSequence}_Finance_${currentDate}.xlsx`
      : `${safeName}_Finance_${currentDate}.xlsx`;
  await downloadAuthenticatedFile(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/finance/export?${params.toString()}`,
    fallbackName,
  );
}

// ============================================================================
// STEP 64: STATEMENTS, BATCHES, GUARDIAN VERIFICATION & EMAIL AUTOMATION
// ============================================================================

export async function verifyAdmissionGuardianEmail(
  patientName: string,
  payload: { verified: boolean; note: string },
): Promise<PatientAdmissionDetailView> {
  const res = await apiFetch<PatientAdmissionDetailView>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/guardian-email/verify`,
    { method: 'POST', body: payload },
  );
  return res.data;
}

export async function updateAdmissionGuardianPreferences(
  patientName: string,
  payload: { statementEmailExcluded: boolean; reason?: string },
): Promise<PatientAdmissionDetailView> {
  const res = await apiFetch<PatientAdmissionDetailView>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/guardian-email/preferences`,
    { method: 'PATCH', body: payload },
  );
  return res.data;
}

export async function triggerDischargeSettlement(
  patientName: string,
  payload: { dischargeDate?: string; dispatchWorker?: boolean } = {},
): Promise<{
  batchId: string;
  statementId: string;
  statementNumber: string;
  created: boolean;
  dischargeDate: string;
  dispatch: GithubDispatchFeedback | null;
}> {
  const res = await apiFetch<{
    batchId: string;
    statementId: string;
    statementNumber: string;
    created: boolean;
    dischargeDate: string;
    dispatch: GithubDispatchFeedback | null;
  }>(
    `/api/v1/admin/admissions/${encodeURIComponent(patientName)}/discharge-settlement`,
    { method: 'POST', body: payload },
  );
  return res.data;
}

export async function fetchFinanceStatements(filters: {
  page?: number;
  limit?: number;
  patientName?: string;
  billingYearMonth?: string;
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.patientName?.trim()) params.set('patientName', filters.patientName.trim());
  if (filters.billingYearMonth?.trim()) {
    params.set('billingYearMonth', filters.billingYearMonth.trim());
  }
  const qs = params.toString();
  return apiFetch<{
    items: PatientStatementListItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }>(`/api/v1/admin/finance/statements${qs ? `?${qs}` : ''}`);
}

export async function previewAdHocStatement(payload: {
  patientName: string;
  preset: StatementPeriodPreset;
  fromDate?: string;
  toDate?: string;
}): Promise<AdHocPreviewResponse> {
  const res = await apiFetch<AdHocPreviewResponse>(
    '/api/v1/admin/finance/statements/ad-hoc-preview',
    { method: 'POST', body: payload },
  );
  return res.data;
}

export async function generateArchivedStatement(payload: {
  patientName: string;
  preset: StatementPeriodPreset;
  fromDate?: string;
  toDate?: string;
  dispatchWorker?: boolean;
}) {
  const res = await apiFetch<{
    batchId: string;
    statementId: string;
    statementNumber: string;
    created: boolean;
    alreadyPending?: boolean;
    splitCount?: number;
    statements?: Array<{
      batchId: string;
      statementId: string;
      statementNumber: string;
      episodeId?: string | null;
      episodeSequence?: number | null;
      created: boolean;
      alreadyPending?: boolean;
    }>;
    message?: string;
    dispatch: GithubDispatchFeedback | null;
  }>('/api/v1/admin/finance/statements/generate', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function regenerateStatement(
  statementId: string,
  payload: { reason: string; dispatchWorker?: boolean },
) {
  const res = await apiFetch<{
    batchId: string | null;
    statementId: string;
    versionNumber?: number;
    ignored?: boolean;
    alreadyPending?: boolean;
    created?: boolean;
    message?: string;
    dispatch?: GithubDispatchFeedback | null;
  }>(`/api/v1/admin/finance/statements/${encodeURIComponent(statementId)}/regenerate`, {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function fetchStoredStatementPreview(
  statementId: string,
): Promise<StoredStatementPreviewResponse> {
  const res = await apiFetch<StoredStatementPreviewResponse>(
    `/api/v1/admin/finance/statements/${encodeURIComponent(statementId)}/preview`,
  );
  return res.data;
}

export async function mintStatementDownloadUrl(
  statementId: string,
): Promise<StatementDownloadUrlResponse> {
  const res = await apiFetch<StatementDownloadUrlResponse>(
    `/api/v1/admin/finance/statements/${encodeURIComponent(statementId)}/download-url`,
  );
  return res.data;
}

export async function deleteFinanceStatement(statementId: string) {
  const res = await apiFetch<{
    deleted: boolean;
    completed?: boolean;
    cleanupPending?: boolean;
    statementId: string;
    statementNumber: string;
    deletedPdfObjectsCount?: number;
    failedPdfDeletesCount?: number;
    cleanupWarning?: string;
  }>(`/api/v1/admin/finance/statements/${encodeURIComponent(statementId)}`, {
    method: 'DELETE',
  });
  return res.data;
}

export async function fetchInvoiceBatches(filters: {
  page?: number;
  limit?: number;
  status?: StatementBatchStatus | '';
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.status) params.set('status', filters.status);
  const qs = params.toString();
  return apiFetch<{
    items: InvoiceBatchSummaryView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }>(`/api/v1/admin/finance/batches${qs ? `?${qs}` : ''}`);
}

export async function fetchInvoiceBatchDetail(
  batchId: string,
): Promise<InvoiceBatchDetailView> {
  const res = await apiFetch<InvoiceBatchDetailView>(
    `/api/v1/admin/finance/batches/${encodeURIComponent(batchId)}`,
  );
  return res.data;
}

export async function triggerMonthlyInvoiceBatch(
  payload: { referenceDate?: string; dispatchWorker?: boolean } = {},
) {
  const res = await apiFetch<{
    batchId: string;
    billingYearMonth: string;
    created: boolean;
    totalQueuedJobs: number;
    pendingInBatch: number;
    status: StatementBatchStatus;
    dispatch: GithubDispatchFeedback | null;
  }>('/api/v1/admin/finance/batches/monthly', {
    method: 'POST',
    body: payload,
  });
  return res.data;
}

export async function retryFailedInvoiceBatch(batchId: string) {
  const res = await apiFetch<{
    batchId: string;
    retriedCount: number;
    dispatch: GithubDispatchFeedback | null;
  }>(`/api/v1/admin/finance/batches/${encodeURIComponent(batchId)}/retry-failed`, {
    method: 'POST',
    body: {},
  });
  return res.data;
}

export async function deletePendingInvoiceBatch(batchId: string) {
  const res = await apiFetch<{
    deleted: boolean;
    batchId: string;
    removedJobsCount: number;
  }>(`/api/v1/admin/finance/batches/${encodeURIComponent(batchId)}`, {
    method: 'DELETE',
  });
  return res.data;
}

export async function fetchEmailQuotaStatus(): Promise<EmailQuotaStatusView> {
  const res = await apiFetch<EmailQuotaStatusView>(
    '/api/v1/admin/finance/email-quota',
  );
  return res.data;
}

export async function fetchEmailCampaigns(filters: {
  page?: number;
  limit?: number;
  billingYearMonth?: string;
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.billingYearMonth?.trim()) {
    params.set('billingYearMonth', filters.billingYearMonth.trim());
  }
  const qs = params.toString();
  return apiFetch<{
    items: EmailCampaignSummaryView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }>(`/api/v1/admin/finance/campaigns${qs ? `?${qs}` : ''}`);
}

export async function previewBatchEmailRecipients(
  batchId: string,
): Promise<BatchRecipientPreviewResponse> {
  const res = await apiFetch<BatchRecipientPreviewResponse>(
    `/api/v1/admin/finance/batches/${encodeURIComponent(batchId)}/email-preview`,
  );
  return res.data;
}

export async function createEmailCampaign(batchId: string) {
  const res = await apiFetch<{
    campaignId: string;
    created: boolean;
    status: string;
    verifiedRecipients: number;
    excludedRecipients: number;
  }>('/api/v1/admin/finance/campaigns', {
    method: 'POST',
    body: { batchId },
  });
  return res.data;
}

export async function sendEmailCampaign(campaignId: string) {
  const res = await apiFetch<{
    campaignId: string;
    pendingCount: number;
    dispatch: GithubDispatchFeedback | null;
  }>(`/api/v1/admin/finance/campaigns/${encodeURIComponent(campaignId)}/send`, {
    method: 'POST',
    body: {},
  });
  return res.data;
}

export async function deleteQueuedEmailCampaign(campaignId: string) {
  const res = await apiFetch<{
    deleted: boolean;
    campaignId: string;
    removedDeliveriesCount: number;
  }>(`/api/v1/admin/finance/campaigns/${encodeURIComponent(campaignId)}`, {
    method: 'DELETE',
  });
  return res.data;
}

export async function retryFailedEmailCampaign(campaignId: string) {
  const res = await apiFetch<{
    campaignId: string;
    retriedCount: number;
    skippedSupersededCount?: number;
    dispatch: GithubDispatchFeedback | null;
  }>(`/api/v1/admin/finance/campaigns/${encodeURIComponent(campaignId)}/retry-failed`, {
    method: 'POST',
    body: {},
  });
  return res.data;
}

export async function fetchEmailDeliveryLogs(filters: {
  page?: number;
  limit?: number;
  campaignId?: string;
  deliveryStatus?: EmailDeliveryStatus | '';
  patientName?: string;
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.campaignId?.trim()) params.set('campaignId', filters.campaignId.trim());
  if (filters.deliveryStatus) params.set('deliveryStatus', filters.deliveryStatus);
  if (filters.patientName?.trim()) params.set('patientName', filters.patientName.trim());
  const qs = params.toString();
  return apiFetch<{
    items: EmailDeliveryLogItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }>(`/api/v1/admin/finance/delivery-logs${qs ? `?${qs}` : ''}`);
}

export interface GuardianEmailReadinessResponse {
  items: Array<{
    patientName: string;
    patientId: string;
    admissionStatus: string;
    guardianEmail: string | null;
    guardianEmailVerified: boolean;
    statementEmailExcluded: boolean;
  }>;
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  summary: {
    totalPatients: number;
    verifiedCount: number;
    unverifiedWithEmailCount: number;
    excludedCount: number;
  };
}

export async function fetchGuardianEmailReadiness(
  params: { page?: number; limit?: number } = {},
) {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await apiFetch<GuardianEmailReadinessResponse>(
    `/api/v1/admin/finance/settings/guardian-email-readiness${suffix}`,
  );
  return res.data;
}

export interface QueuedEmailDeliverySummaryResponse {
  pendingOrRetryCount: number;
  dueNowCount: number;
  distinctCampaignCount: number;
  oldestQueuedAt: string | null;
  campaignIds: string[];
}

export async function fetchQueuedEmailDeliverySummary() {
  const res = await apiFetch<QueuedEmailDeliverySummaryResponse>(
    '/api/v1/admin/finance/delivery-logs/queued-summary',
  );
  return res.data;
}

export async function drainQueuedEmailDeliveries() {
  const res = await apiFetch<
    QueuedEmailDeliverySummaryResponse & {
      dispatch: GithubDispatchFeedback | null;
    }
  >('/api/v1/admin/finance/delivery-logs/drain-queued', {
    method: 'POST',
    body: {},
  });
  return res.data;
}

export async function authorizeManualEmailResend(
  deliveryId: string,
  reason: string,
) {
  const res = await apiFetch<{
    deliveryJobId: string;
    campaignId: string;
    statementVersionId?: string;
    versionNumber?: number | null;
    upgradedToLatestVersion?: boolean;
    resendSequence: number;
    queueStatus: string;
    deliveryStatus: string;
    dispatch?: GithubDispatchFeedback | null;
  }>(`/api/v1/admin/finance/deliveries/${encodeURIComponent(deliveryId)}/resend`, {
    method: 'POST',
    body: { reason },
  });
  return res.data;
}

export async function archivePatientAdmission(
  patientName: string,
  payload?: { dischargeDate?: string; note?: string },
) {
  const res = await apiFetch<
    import('@/types/step42b').AdmissionArchiveListItemView
  >(`/api/v1/admin/admissions/${encodeURIComponent(patientName)}/archive`, {
    method: 'POST',
    body: payload ?? {},
  });
  return res.data;
}

export async function fetchArchiveLockStatus(): Promise<ArchiveLockStatusResponse> {
  const res = await apiFetch<ArchiveLockStatusResponse>(
    '/api/v1/admin/admissions/archives/lock-status',
  );
  return res.data;
}

export async function fetchAdmissionArchives(filters: {
  page?: number;
  limit?: number;
  search?: string;
  archiveStatus?: string;
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.archiveStatus) params.set('archiveStatus', filters.archiveStatus);
  const qs = params.toString();
  const res = await apiFetch<{
    items: import('@/types/step42b').AdmissionArchiveListItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }>(`/api/v1/admin/admissions/archives${qs ? `?${qs}` : ''}`);
  return res.data;
}

export async function fetchAdmissionArchiveDetail(archiveId: string) {
  const res = await apiFetch<
    import('@/types/step42b').AdmissionArchiveDetailResponse
  >(`/api/v1/admin/admissions/archives/${encodeURIComponent(archiveId)}`);
  return res.data;
}

export async function fetchArchivedFinanceLedger(archiveId: string) {
  const res = await apiFetch<
    import('@/types/step42b').ArchivedFinanceLedgerResponse
  >(
    `/api/v1/admin/admissions/archives/${encodeURIComponent(archiveId)}/finance-ledger`,
  );
  return res.data;
}

export async function restoreAdmissionArchive(
  archiveId: string,
  payload: {
    mode: 'readmission' | 'exact';
    readmissionDate?: string;
    allergiesConfirmed?: boolean;
    assignedRoomBedNo?: string | null;
    assignedCounsellor?: string | null;
  },
) {
  const res = await apiFetch<
    import('@/types/step42b').AdmissionArchiveRestoreResponse
  >(
    `/api/v1/admin/admissions/archives/${encodeURIComponent(archiveId)}/restore`,
    {
      method: 'POST',
      body: payload,
    },
  );
  return res.data;
}

export async function fetchArchiveOperations(filters: {
  page?: number;
  limit?: number;
  search?: string;
  operationType?: string;
  status?: string;
  fromDate?: string;
  toDate?: string;
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.operationType) params.set('operationType', filters.operationType);
  if (filters.status) params.set('status', filters.status);
  if (filters.fromDate) params.set('fromDate', filters.fromDate);
  if (filters.toDate) params.set('toDate', filters.toDate);
  const qs = params.toString();
  const res = await apiFetch<{
    items: import('@/types/step42b').ArchiveOperationListItemView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }>(`/api/v1/admin/admissions/archive-operations${qs ? `?${qs}` : ''}`);
  return res.data;
}

export async function fetchArchiveOperationDetail(operationId: string) {
  const res = await apiFetch<
    import('@/types/step42b').ArchiveOperationDetailView
  >(
    `/api/v1/admin/admissions/archive-operations/${encodeURIComponent(operationId)}`,
  );
  return res.data;
}

export async function fetchAdmissionEpisodes(filters: {
  page?: number;
  limit?: number;
  search?: string;
  patientId?: string;
  admissionStatus?: string;
  cohort?: 'all' | 'current' | 'archived' | 'multi_episode';
  isHistorical?: 'all' | 'true' | 'false';
}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.patientId?.trim()) params.set('patientId', filters.patientId.trim());
  if (filters.admissionStatus?.trim()) {
    params.set('admissionStatus', filters.admissionStatus.trim());
  }
  if (filters.cohort && filters.cohort !== 'all') {
    params.set('cohort', filters.cohort);
  }
  if (filters.isHistorical === 'true' || filters.isHistorical === 'false') {
    params.set('isHistorical', filters.isHistorical);
  }
  const qs = params.toString();
  const res = await apiFetch<{
    items: import('@/types/step42b').AdmissionEpisodeView[];
    meta: { page: number; limit: number; total: number; totalPages: number };
    summary: {
      totalEpisodes: number;
      historicalEpisodes: number;
      activeEpisodes: number;
      archivedPatientEpisodes: number;
      multiEpisodePatients: number;
    };
  }>(`/api/v1/admin/admissions/episodes${qs ? `?${qs}` : ''}`);
  return res.data;
}

export async function fetchAdmissionEpisodeById(episodeId: string) {
  const res = await apiFetch<import('@/types/step42b').AdmissionEpisodeView>(
    `/api/v1/admin/admissions/episodes/${encodeURIComponent(episodeId)}`,
  );
  return res.data;
}

export async function fetchPatientEpisodes(patientId: string) {
  const res = await apiFetch<import('@/types/step42b').PatientEpisodesResponse>(
    `/api/v1/admin/admissions/patients/${encodeURIComponent(patientId)}/episodes`,
  );
  return res.data;
}

export async function createPatientEpisode(
  patientId: string,
  payload: Record<string, unknown>,
) {
  const res = await apiFetch<import('@/types/step42b').AdmissionEpisodeView>(
    `/api/v1/admin/admissions/patients/${encodeURIComponent(patientId)}/episodes`,
    {
      method: 'POST',
      body: payload,
    },
  );
  return res.data;
}

export async function updateAdmissionEpisode(
  episodeId: string,
  payload: Record<string, unknown>,
) {
  const res = await apiFetch<import('@/types/step42b').AdmissionEpisodeView>(
    `/api/v1/admin/admissions/episodes/${encodeURIComponent(episodeId)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
  return res.data;
}

export async function deleteAdmissionEpisode(episodeId: string) {
  const res = await apiFetch<{
    deleted: true;
    completed?: boolean;
    cleanupPending?: boolean;
    cleanupWarnings?: string[];
    deletedEntirePatient?: boolean;
    id: string;
    patientId: string;
    patientName: string;
    deletedEpisodeSequence: number;
    remainingEpisodesCount: number;
    deletedTransactionsCount: number;
    deletedStatementsCount?: number;
    deletedPdfObjectsCount?: number;
    prunedFinanceArchivesCount?: number;
    promotedEpisodeId?: string | null;
  }>(`/api/v1/admin/admissions/episodes/${encodeURIComponent(episodeId)}`, {
    method: 'DELETE',
  });
  return res.data;
}

export async function syncPatientEpisodes(patientId: string) {
  const res = await apiFetch<
    import('@/types/step42b').EpisodeSyncSummaryResponse
  >(
    `/api/v1/admin/admissions/patients/${encodeURIComponent(patientId)}/episodes/sync`,
    {
      method: 'POST',
      body: {},
    },
  );
  return res.data;
}

export async function syncAllAdmissionEpisodes() {
  const res = await apiFetch<
    import('@/types/step42b').EpisodeSyncSummaryResponse
  >('/api/v1/admin/admissions/episodes/sync-all', {
    method: 'POST',
    body: {},
  });
  return res.data;
}

export async function permanentlyDeletePatient(
  patientId: string,
  payload: {
    confirmPatientName: string;
    acknowledged: true;
  },
) {
  const res = await apiFetch<
    import('@/types/step42b').PermanentDeletePatientResponse
  >(
    `/api/v1/admin/admissions/patients/${encodeURIComponent(patientId)}/permanent-delete`,
    {
      method: 'POST',
      body: payload,
    },
  );
  return res.data;
}
