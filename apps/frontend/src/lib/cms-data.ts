import { cacheLife, cacheTag } from "next/cache";
import {
  fetchDraftPagePreview,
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

export async function getCachedPage(
  slug: string,
): Promise<ApiResult<WebsitePageView>> {
  "use cache";
  cacheLife("hours");
  cacheTag("pages", `page:${slug}`);
  return fetchPublicPage(slug);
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

export async function getCachedServices(
  category?: string,
): Promise<ApiResult<ServiceView[]>> {
  "use cache";
  cacheLife("hours");
  cacheTag("services", "home");
  return fetchPublicServices(category);
}

export async function getCachedServiceBySlug(
  slug: string,
): Promise<ApiResult<ServiceView>> {
  "use cache";
  cacheLife("hours");
  cacheTag("services", `service:${slug}`);
  return fetchPublicServiceBySlug(slug);
}

export async function getCachedTestimonials(): Promise<
  ApiResult<PublicTestimonialView[]>
> {
  "use cache";
  cacheLife("hours");
  cacheTag("testimonials", "home");
  return fetchPublicTestimonials();
}

export async function getCachedAnnouncements(
  limitOrParams:
    | number
    | { page?: number; limit?: number; announcementType?: string } = 3,
): Promise<ApiResult<AnnouncementView[]>> {
  "use cache";
  cacheLife("hours");
  cacheTag("announcements", "home");
  const params =
    typeof limitOrParams === "number"
      ? { page: 1, limit: limitOrParams }
      : limitOrParams;
  return fetchPublicAnnouncements(params);
}

export async function getCachedAnnouncementBySlug(
  slug: string,
): Promise<ApiResult<AnnouncementView>> {
  "use cache";
  cacheLife("hours");
  cacheTag("announcements", `announcement:${slug}`);
  return fetchPublicAnnouncementBySlug(slug);
}

export async function getCachedBlogArticles(params?: {
  page?: number;
  limit?: number;
  topic?: string;
  search?: string;
}): Promise<ApiResult<BlogArticleView[]>> {
  "use cache";
  cacheLife("hours");
  cacheTag("blog", "home");
  return fetchPublicBlogArticles(params);
}

export async function getCachedBlogArticleBySlug(
  slug: string,
): Promise<ApiResult<BlogArticleView>> {
  "use cache";
  cacheLife("hours");
  cacheTag("blog", `blog:${slug}`);
  return fetchPublicBlogArticleBySlug(slug);
}

export async function getCachedFaqs(): Promise<
  ApiResult<PublicFaqCategoryGroupView[]>
> {
  "use cache";
  cacheLife("hours");
  cacheTag("faqs");
  return fetchPublicFaqs();
}

export async function getCachedGallery(
  category?: string,
): Promise<ApiResult<GalleryItemView[]>> {
  "use cache";
  cacheLife("hours");
  cacheTag("gallery", "home");
  return fetchPublicGallery(category);
}

export async function getCachedStaff(): Promise<
  ApiResult<PublicStaffMemberView[]>
> {
  "use cache";
  cacheLife("hours");
  cacheTag("staff", "about");
  return fetchPublicStaff();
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
