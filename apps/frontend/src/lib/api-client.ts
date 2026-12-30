import { getClientEnv, getServerEnv } from "@/lib/env";
import type {
  AnnouncementView,
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
  BlogArticleView,
  CreateEnquiryPayload,
  GalleryItemView,
  PaginationMeta,
  PublicEnquiryReceipt,
  PublicFaqCategoryGroupView,
  PublicSettingsPayload,
  PublicStaffMemberView,
  PublicTestimonialView,
  ServiceView,
  ValidationIssueDetail,
  WebsitePageView,
} from "@/types/api";

export interface ApiFetchOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: HeadersInit;
  tags?: string[];
  revalidate?: number | false;
  cache?: RequestCache;
  timeoutMs?: number;
  baseUrl?: string;
  omitNextCacheOption?: boolean;
}

export type ApiResult<T> =
  | {
      ok: true;
      status: number;
      data: T;
      meta?: PaginationMeta;
    }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      details?: ValidationIssueDetail[];
      isTimeout: boolean;
      isOffline: boolean;
    };

const DEFAULT_TIMEOUT_MS = 5000;

function resolveApiBaseUrl(explicitBaseUrl?: string): string | null {
  if (explicitBaseUrl?.trim()) {
    return explicitBaseUrl.trim().replace(/\/$/, "");
  }

  if (typeof window === "undefined") {
    try {
      return getServerEnv().API_BASE_URL.replace(/\/$/, "");
    } catch {
      const raw = process.env.API_BASE_URL?.trim();
      return raw ? raw.replace(/\/$/, "") : null;
    }
  }

  try {
    return getClientEnv().NEXT_PUBLIC_API_URL.replace(/\/$/, "");
  } catch {
    const raw = process.env.NEXT_PUBLIC_API_URL?.trim();
    return raw ? raw.replace(/\/$/, "") : null;
  }
}

function normalizePath(path: string): string {
  return path.startsWith("/") ? path : `/${path}`;
}

/**
 * Resilient typed fetch wrapper for communicating with the Backend REST API.
 * Uses AbortController timeouts and returns a typed fallback result on
 * network failures, timeouts, or non-200 responses without crashing SSR.
 */
export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<ApiResult<T>> {
  const baseUrl = resolveApiBaseUrl(options.baseUrl);
  if (!baseUrl) {
    return {
      ok: false,
      status: 0,
      code: "API_NOT_CONFIGURED",
      message: "Backend API base URL is not configured.",
      isTimeout: false,
      isOffline: true,
    };
  }

  const method = options.method ?? "GET";
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = new Headers(options.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (options.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const nextCacheConfig =
    !options.omitNextCacheOption &&
    (options.tags?.length || options.revalidate !== undefined)
      ? {
          ...(options.tags?.length ? { tags: options.tags } : {}),
          ...(options.revalidate !== undefined
            ? { revalidate: options.revalidate }
            : {}),
        }
      : undefined;

  try {
    const response = await fetch(`${baseUrl}${normalizePath(path)}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
      ...(options.cache ? { cache: options.cache } : {}),
      ...(nextCacheConfig ? { next: nextCacheConfig } : {}),
    });

    let parsedJson: unknown = null;
    try {
      parsedJson = await response.json();
    } catch {
      parsedJson = null;
    }

    if (!response.ok) {
      const errorEnvelope = parsedJson as Partial<ApiErrorEnvelope> | null;
      return {
        ok: false,
        status: response.status,
        code: errorEnvelope?.error?.code || "HTTP_ERROR",
        message:
          errorEnvelope?.error?.message ||
          response.statusText ||
          "Unable to complete request.",
        details: errorEnvelope?.error?.details,
        isTimeout: false,
        isOffline: false,
      };
    }

    const successEnvelope = parsedJson as Partial<ApiSuccessEnvelope<T>> | null;
    if (!successEnvelope || successEnvelope.success !== true) {
      return {
        ok: false,
        status: response.status,
        code: "INVALID_RESPONSE",
        message: "Received an unexpected response format from the server.",
        isTimeout: false,
        isOffline: false,
      };
    }

    return {
      ok: true,
      status: response.status,
      data: successEnvelope.data as T,
      ...(successEnvelope.meta ? { meta: successEnvelope.meta } : {}),
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "AbortError" ||
        err.message.toLowerCase().includes("aborted"));

    return {
      ok: false,
      status: 0,
      code: isTimeout ? "REQUEST_TIMEOUT" : "NETWORK_UNAVAILABLE",
      message: isTimeout
        ? "The request timed out while connecting to the server."
        : "The service is temporarily unreachable. Please try again shortly.",
      isTimeout,
      isOffline: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPublicSettingsResult(): Promise<
  ApiResult<PublicSettingsPayload>
> {
  return apiFetch<PublicSettingsPayload>("/api/v1/settings/public", {
    omitNextCacheOption: true,
  });
}

export async function fetchPublicPage(
  slug: string,
): Promise<ApiResult<WebsitePageView>> {
  return apiFetch<WebsitePageView>(
    `/api/v1/pages/${encodeURIComponent(slug)}`,
    { omitNextCacheOption: true },
  );
}

export async function fetchDraftPagePreview(
  slug: string,
  token: string,
): Promise<ApiResult<WebsitePageView>> {
  return apiFetch<WebsitePageView>(
    `/api/v1/pages/${encodeURIComponent(slug)}/preview?token=${encodeURIComponent(token)}`,
    { cache: "no-store", omitNextCacheOption: true },
  );
}

export async function fetchPublicServices(
  category?: string,
): Promise<ApiResult<ServiceView[]>> {
  const qs = category?.trim()
    ? `?category=${encodeURIComponent(category.trim())}`
    : "";
  return apiFetch<ServiceView[]>(`/api/v1/services${qs}`, {
    omitNextCacheOption: true,
  });
}

export async function fetchPublicServiceBySlug(
  slug: string,
): Promise<ApiResult<ServiceView>> {
  return apiFetch<ServiceView>(
    `/api/v1/services/${encodeURIComponent(slug)}`,
    { omitNextCacheOption: true },
  );
}

export async function fetchDraftServicePreview(
  slug: string,
  token: string,
): Promise<ApiResult<ServiceView>> {
  return apiFetch<ServiceView>(
    `/api/v1/services/${encodeURIComponent(slug)}/preview?token=${encodeURIComponent(token)}`,
    { cache: "no-store", omitNextCacheOption: true },
  );
}

export async function fetchPublicStaff(): Promise<
  ApiResult<PublicStaffMemberView[]>
> {
  return apiFetch<PublicStaffMemberView[]>("/api/v1/staff", {
    omitNextCacheOption: true,
  });
}

export async function fetchPublicGallery(
  category?: string,
): Promise<ApiResult<GalleryItemView[]>> {
  const qs = category?.trim()
    ? `?category=${encodeURIComponent(category.trim())}`
    : "";
  return apiFetch<GalleryItemView[]>(`/api/v1/gallery${qs}`, {
    omitNextCacheOption: true,
  });
}

export async function fetchPublicTestimonials(): Promise<
  ApiResult<PublicTestimonialView[]>
> {
  return apiFetch<PublicTestimonialView[]>("/api/v1/testimonials", {
    omitNextCacheOption: true,
  });
}

export async function fetchPublicAnnouncements(params?: {
  page?: number;
  limit?: number;
  announcementType?: string;
}): Promise<ApiResult<AnnouncementView[]>> {
  const qs = new URLSearchParams();
  if (params?.page) qs.set("page", String(params.page));
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.announcementType?.trim()) {
    qs.set("announcementType", params.announcementType.trim());
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<AnnouncementView[]>(`/api/v1/announcements${suffix}`, {
    omitNextCacheOption: true,
  });
}

export async function fetchPublicAnnouncementBySlug(
  slug: string,
): Promise<ApiResult<AnnouncementView>> {
  return apiFetch<AnnouncementView>(
    `/api/v1/announcements/${encodeURIComponent(slug)}`,
    { omitNextCacheOption: true },
  );
}

export async function fetchDraftAnnouncementPreview(
  slug: string,
  token: string,
): Promise<ApiResult<AnnouncementView>> {
  return apiFetch<AnnouncementView>(
    `/api/v1/announcements/${encodeURIComponent(slug)}/preview?token=${encodeURIComponent(token)}`,
    { cache: "no-store", omitNextCacheOption: true },
  );
}

export async function fetchPublicBlogArticles(params?: {
  page?: number;
  limit?: number;
  topic?: string;
  search?: string;
}): Promise<ApiResult<BlogArticleView[]>> {
  const qs = new URLSearchParams();
  if (params?.page) qs.set("page", String(params.page));
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.topic?.trim()) qs.set("topic", params.topic.trim());
  if (params?.search?.trim()) qs.set("search", params.search.trim());
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<BlogArticleView[]>(`/api/v1/blog${suffix}`, {
    omitNextCacheOption: true,
  });
}

export async function fetchPublicBlogArticleBySlug(
  slug: string,
): Promise<ApiResult<BlogArticleView>> {
  return apiFetch<BlogArticleView>(
    `/api/v1/blog/${encodeURIComponent(slug)}`,
    { omitNextCacheOption: true },
  );
}

export async function fetchDraftBlogArticlePreview(
  slug: string,
  token: string,
): Promise<ApiResult<BlogArticleView>> {
  return apiFetch<BlogArticleView>(
    `/api/v1/blog/${encodeURIComponent(slug)}/preview?token=${encodeURIComponent(token)}`,
    { cache: "no-store", omitNextCacheOption: true },
  );
}

export async function fetchPublicFaqs(): Promise<
  ApiResult<PublicFaqCategoryGroupView[]>
> {
  return apiFetch<PublicFaqCategoryGroupView[]>("/api/v1/faqs", {
    omitNextCacheOption: true,
  });
}

export async function submitPublicEnquiry(
  payload: CreateEnquiryPayload,
): Promise<ApiResult<PublicEnquiryReceipt>> {
  return apiFetch<PublicEnquiryReceipt>("/api/v1/enquiries", {
    method: "POST",
    body: payload,
    timeoutMs: 8000,
    omitNextCacheOption: true,
  });
}
