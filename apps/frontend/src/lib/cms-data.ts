import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import {
  fetchDraftAnnouncementPreview,
  fetchDraftBlogArticlePreview,
  fetchDraftPagePreview,
  fetchDraftServicePreview,
  fetchPublicAnnouncementBySlug,
  fetchPublicAnnouncements,
  fetchPublicBlogArticleBySlug,
  fetchPublicBlogArticles,
  fetchPublicFaqs,
  fetchPublicGallery,
  fetchPublicPage,
  fetchPublicServiceBySlug,
  fetchPublicServices,
  fetchPublicStaff,
  fetchPublicTestimonials,
  type ApiResult,
} from "@/lib/api-client";
import type {
  AnnouncementView,
  BlogArticleView,
  GalleryItemView,
  PublicFaqCategoryGroupView,
  PublicStaffMemberView,
  PublicTestimonialView,
  ServiceView,
  WebsitePageView,
} from "@/types/api";

type ApiFailureResult = Extract<ApiResult<never>, { ok: false }>;

class TransientCmsFetchError extends Error {
  constructor(public readonly apiError: ApiFailureResult) {
    super(
      apiError.message ||
        `CMS fetch failed (${apiError.code || apiError.status})`,
    );
    this.name = "TransientCmsFetchError";
  }
}

export function isTransientApiFailure<T>(result: ApiResult<T>): boolean {
  return (
    !result.ok &&
    (result.isOffline || result.status === 0 || result.status >= 500)
  );
}

function assertCacheableApiResult<T>(result: ApiResult<T>): ApiResult<T> {
  if (!result.ok && isTransientApiFailure(result)) {
    const offlineError: ApiFailureResult = {
      ...result,
      isOffline: true,
    };
    // Next.js 16 Cache Components fails `next build` if a "use cache" function
    // throws during prerendering. Return the typed offline result at build time
    // (paired with `deferPrerenderOnOffline` in <Suspense> pages), and throw at
    // runtime so transient backend blips never poison the "use cache" store.
    if (process.env.NEXT_PHASE === "phase-production-build") {
      return offlineError;
    }
    throw new TransientCmsFetchError(offlineError);
  }
  return result;
}

async function runWithoutPoisoningCache<T>(
  cachedFn: () => Promise<ApiResult<T>>,
): Promise<ApiResult<T>> {
  try {
    return await cachedFn();
  } catch (err) {
    if (err instanceof TransientCmsFetchError) {
      return err.apiError;
    }
    return {
      ok: false,
      status: 0,
      code: "NETWORK_UNAVAILABLE",
      message:
        "The service is temporarily unreachable. Please try again shortly.",
      isTimeout: false,
      isOffline: true,
    };
  }
}

/**
 * Defers static prerendering / route caching when a `<Suspense>` boundary hits
 * a transient offline backend failure so fallback cards are never baked into
 * `.next` build output or cached across subsequent runtime requests.
 */
export async function deferPrerenderOnOffline(
  isOffline: boolean,
): Promise<void> {
  if (!isOffline) return;
  try {
    await connection();
  } catch {
    // No-op outside Next.js request/prerender contexts (e.g. unit tests)
  }
}

async function fetchCachedPage(
  slug: string,
): Promise<ApiResult<WebsitePageView>> {
  "use cache";
  cacheLife("cms");
  cacheTag("pages", `page:${slug}`);
  return assertCacheableApiResult(await fetchPublicPage(slug));
}

export async function getCachedPage(
  slug: string,
): Promise<ApiResult<WebsitePageView>> {
  return runWithoutPoisoningCache(() => fetchCachedPage(slug));
}

export async function getPageWithOptionalDraft(
  slug: string,
  previewToken?: string | null,
): Promise<ApiResult<WebsitePageView>> {
  if (previewToken) {
    const previewResult = await fetchDraftPagePreview(slug, previewToken);
    if (previewResult.ok) {
      return previewResult;
    }
  }
  return getCachedPage(slug);
}

async function fetchCachedServices(
  category?: string,
): Promise<ApiResult<ServiceView[]>> {
  "use cache";
  cacheLife("cms");
  cacheTag("services", "home");
  return assertCacheableApiResult(await fetchPublicServices(category));
}

export async function getCachedServices(
  category?: string,
): Promise<ApiResult<ServiceView[]>> {
  return runWithoutPoisoningCache(() => fetchCachedServices(category));
}

async function fetchCachedServiceBySlug(
  slug: string,
): Promise<ApiResult<ServiceView>> {
  "use cache";
  cacheLife("cms");
  cacheTag("services", `service:${slug}`);
  return assertCacheableApiResult(await fetchPublicServiceBySlug(slug));
}

export async function getCachedServiceBySlug(
  slug: string,
): Promise<ApiResult<ServiceView>> {
  return runWithoutPoisoningCache(() => fetchCachedServiceBySlug(slug));
}

export async function getServiceBySlugWithOptionalDraft(
  slug: string,
  previewToken?: string | null,
): Promise<ApiResult<ServiceView>> {
  if (previewToken) {
    const previewResult = await fetchDraftServicePreview(slug, previewToken);
    if (previewResult.ok) {
      return previewResult;
    }
  }
  return getCachedServiceBySlug(slug);
}

async function fetchCachedTestimonials(): Promise<
  ApiResult<PublicTestimonialView[]>
> {
  "use cache";
  cacheLife("cms");
  cacheTag("testimonials", "home");
  return assertCacheableApiResult(await fetchPublicTestimonials());
}

export async function getCachedTestimonials(): Promise<
  ApiResult<PublicTestimonialView[]>
> {
  return runWithoutPoisoningCache(() => fetchCachedTestimonials());
}

async function fetchCachedAnnouncements(params: {
  page?: number;
  limit?: number;
  announcementType?: string;
}): Promise<ApiResult<AnnouncementView[]>> {
  "use cache";
  cacheLife("cms");
  cacheTag("announcements", "home");
  return assertCacheableApiResult(await fetchPublicAnnouncements(params));
}

export async function getCachedAnnouncements(
  limitOrParams:
    | number
    | { page?: number; limit?: number; announcementType?: string } = 3,
): Promise<ApiResult<AnnouncementView[]>> {
  const params =
    typeof limitOrParams === "number"
      ? { page: 1, limit: limitOrParams }
      : limitOrParams;
  return runWithoutPoisoningCache(() => fetchCachedAnnouncements(params));
}

async function fetchCachedAnnouncementBySlug(
  slug: string,
): Promise<ApiResult<AnnouncementView>> {
  "use cache";
  cacheLife("cms");
  cacheTag("announcements", `announcement:${slug}`);
  return assertCacheableApiResult(await fetchPublicAnnouncementBySlug(slug));
}

export async function getCachedAnnouncementBySlug(
  slug: string,
): Promise<ApiResult<AnnouncementView>> {
  return runWithoutPoisoningCache(() => fetchCachedAnnouncementBySlug(slug));
}

export async function getAnnouncementBySlugWithOptionalDraft(
  slug: string,
  previewToken?: string | null,
): Promise<ApiResult<AnnouncementView>> {
  if (previewToken) {
    const previewResult = await fetchDraftAnnouncementPreview(
      slug,
      previewToken,
    );
    if (previewResult.ok) {
      return previewResult;
    }
  }
  return getCachedAnnouncementBySlug(slug);
}

async function fetchCachedBlogArticles(params?: {
  page?: number;
  limit?: number;
  topic?: string;
  search?: string;
}): Promise<ApiResult<BlogArticleView[]>> {
  "use cache";
  cacheLife("cms");
  cacheTag("blog", "home");
  return assertCacheableApiResult(await fetchPublicBlogArticles(params));
}

export async function getCachedBlogArticles(params?: {
  page?: number;
  limit?: number;
  topic?: string;
  search?: string;
}): Promise<ApiResult<BlogArticleView[]>> {
  return runWithoutPoisoningCache(() => fetchCachedBlogArticles(params));
}

async function fetchCachedBlogArticleBySlug(
  slug: string,
): Promise<ApiResult<BlogArticleView>> {
  "use cache";
  cacheLife("cms");
  cacheTag("blog", `blog:${slug}`);
  return assertCacheableApiResult(await fetchPublicBlogArticleBySlug(slug));
}

export async function getCachedBlogArticleBySlug(
  slug: string,
): Promise<ApiResult<BlogArticleView>> {
  return runWithoutPoisoningCache(() => fetchCachedBlogArticleBySlug(slug));
}

export async function getBlogArticleBySlugWithOptionalDraft(
  slug: string,
  previewToken?: string | null,
): Promise<ApiResult<BlogArticleView>> {
  if (previewToken) {
    const previewResult = await fetchDraftBlogArticlePreview(
      slug,
      previewToken,
    );
    if (previewResult.ok) {
      return previewResult;
    }
  }
  return getCachedBlogArticleBySlug(slug);
}

async function fetchCachedFaqs(): Promise<
  ApiResult<PublicFaqCategoryGroupView[]>
> {
  "use cache";
  cacheLife("cms");
  cacheTag("faqs");
  return assertCacheableApiResult(await fetchPublicFaqs());
}

export async function getCachedFaqs(): Promise<
  ApiResult<PublicFaqCategoryGroupView[]>
> {
  return runWithoutPoisoningCache(() => fetchCachedFaqs());
}

async function fetchCachedGallery(
  category?: string,
): Promise<ApiResult<GalleryItemView[]>> {
  "use cache";
  cacheLife("cms");
  cacheTag("gallery", "home");
  return assertCacheableApiResult(await fetchPublicGallery(category));
}

export async function getCachedGallery(
  category?: string,
): Promise<ApiResult<GalleryItemView[]>> {
  return runWithoutPoisoningCache(() => fetchCachedGallery(category));
}

async function fetchCachedStaff(): Promise<
  ApiResult<PublicStaffMemberView[]>
> {
  "use cache";
  cacheLife("cms");
  cacheTag("staff", "about");
  return assertCacheableApiResult(await fetchPublicStaff());
}

export async function getCachedStaff(): Promise<
  ApiResult<PublicStaffMemberView[]>
> {
  return runWithoutPoisoningCache(() => fetchCachedStaff());
}

export function getSectionString(
  bodyJson: unknown,
  key: string,
  fallback = "",
): string {
  if (typeof bodyJson === "object" && bodyJson !== null && !Array.isArray(bodyJson)) {
    const val = (bodyJson as Record<string, unknown>)[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return fallback;
}

export function getSectionStringArray(
  bodyJson: unknown,
  key: string,
): string[] {
  if (typeof bodyJson === "object" && bodyJson !== null && !Array.isArray(bodyJson)) {
    const val = (bodyJson as Record<string, unknown>)[key];
    if (Array.isArray(val)) {
      return val.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0,
      );
    }
  }
  return [];
}

export const DEFAULT_VISION_MISSION = {
  heading: "Our Vision & Mission",
  visionHeading: "Our Vision",
  vision:
    "A supportive community where individuals affected by substance addiction and their families can access dignified, structured recovery support.",
  missionHeading: "Our Mission",
  mission:
    "To provide compassionate rehabilitation, counselling, and family education rooted in confidentiality, respect, and responsible guidance.",
} as const;

export function resolveSafeCtaHref(
  rawHref: string,
  fallbackHref: string,
): string {
  const trimmed = rawHref.trim();
  if (trimmed.startsWith("/") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  return fallbackHref;
}

export function indexVisibleSections(
  sections: WebsitePageView["sections"] | undefined,
): Map<string, WebsitePageView["sections"][number]> {
  const map = new Map<string, WebsitePageView["sections"][number]>();
  if (!sections) return map;
  for (const section of sections) {
    if (section.isVisible) {
      map.set(section.sectionKey, section);
    }
  }
  return map;
}
