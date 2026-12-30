import type { MetadataRoute } from "next";
import { cacheLife, cacheTag } from "next/cache";
import type { ApiResult } from "@/lib/api-client";
import {
  getCachedAnnouncements,
  getCachedBlogArticles,
  getCachedServices,
  isTransientApiFailure,
} from "@/lib/cms-data";
import { resolveSiteUrl } from "@/lib/seo";

const SITEMAP_PAGE_LIMIT = 50;
const SITEMAP_MAX_PAGES = 20;

const STATIC_ROUTES: ReadonlyArray<{
  path: string;
  changeFrequency: NonNullable<
    MetadataRoute.Sitemap[number]["changeFrequency"]
  >;
  priority: number;
}> = [
  { path: "/", changeFrequency: "weekly", priority: 1.0 },
  { path: "/about", changeFrequency: "monthly", priority: 0.8 },
  { path: "/services", changeFrequency: "weekly", priority: 0.9 },
  { path: "/process", changeFrequency: "monthly", priority: 0.8 },
  { path: "/enquire", changeFrequency: "monthly", priority: 0.9 },
  { path: "/team", changeFrequency: "monthly", priority: 0.7 },
  { path: "/gallery", changeFrequency: "weekly", priority: 0.7 },
  { path: "/announcements", changeFrequency: "daily", priority: 0.8 },
  { path: "/donate", changeFrequency: "monthly", priority: 0.7 },
  { path: "/blog", changeFrequency: "weekly", priority: 0.8 },
  { path: "/contact", changeFrequency: "monthly", priority: 0.8 },
  { path: "/faq", changeFrequency: "monthly", priority: 0.7 },
  { path: "/privacy-policy", changeFrequency: "yearly", priority: 0.4 },
  { path: "/terms", changeFrequency: "yearly", priority: 0.4 },
];

function throwOnUnexpectedClientError<T>(
  result: ApiResult<T>,
  resourceLabel: string,
): void {
  if (
    !result.ok &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    !isTransientApiFailure(result) &&
    result.status >= 400 &&
    result.status < 500 &&
    result.status !== 404
  ) {
    throw new Error(
      `Unexpected HTTP ${result.status} while generating ${resourceLabel} sitemap entries: ${result.message}`,
    );
  }
}

async function fetchAllSitemapPages<T extends { slug: string }>(
  fetchPage: (page: number) => Promise<ApiResult<T[]>>,
  resourceLabel: string,
): Promise<ApiResult<T[]>> {
  const first = await fetchPage(1);
  if (!first.ok) {
    throwOnUnexpectedClientError(first, resourceLabel);
    return first;
  }

  const totalPages = Math.min(
    SITEMAP_MAX_PAGES,
    Math.max(1, first.meta?.totalPages ?? 1),
  );
  const seenSlugs = new Set<string>();
  const items: T[] = [];

  for (const item of first.data) {
    if (!seenSlugs.has(item.slug)) {
      seenSlugs.add(item.slug);
      items.push(item);
    }
  }

  if (totalPages > 1) {
    const rest = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, idx) => fetchPage(idx + 2)),
    );
    for (const pageResult of rest) {
      if (!pageResult.ok) {
        throwOnUnexpectedClientError(pageResult, resourceLabel);
        if (
          process.env.NEXT_PHASE !== "phase-production-build" &&
          isTransientApiFailure(pageResult)
        ) {
          return pageResult;
        }
        // Preserve valid items already fetched from pages 1..k-1 instead of discarding them.
        break;
      }
      for (const item of pageResult.data) {
        if (!seenSlugs.has(item.slug)) {
          seenSlugs.add(item.slug);
          items.push(item);
        }
      }
    }
  }

  return {
    ok: true,
    status: first.status,
    data: items,
    ...(first.meta ? { meta: first.meta } : {}),
  };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  "use cache";
  cacheLife("cms");
  cacheTag("pages", "services", "announcements", "blog");

  const siteUrl = resolveSiteUrl();

  const [servicesResult, announcementsResult, blogResult] = await Promise.all([
    getCachedServices(),
    fetchAllSitemapPages(
      (page) =>
        getCachedAnnouncements({ page, limit: SITEMAP_PAGE_LIMIT }),
      "announcements",
    ),
    fetchAllSitemapPages(
      (page) =>
        getCachedBlogArticles({ page, limit: SITEMAP_PAGE_LIMIT }),
      "blog",
    ),
  ]);

  if (
    process.env.NEXT_PHASE !== "phase-production-build" &&
    (isTransientApiFailure(servicesResult) ||
      isTransientApiFailure(announcementsResult) ||
      isTransientApiFailure(blogResult))
  ) {
    throw new Error("Transient backend failure while generating sitemap.");
  }

  const staticEntries: MetadataRoute.Sitemap = STATIC_ROUTES.map((route) => ({
    url: `${siteUrl}${route.path === "/" ? "" : route.path}`,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  const serviceEntries: MetadataRoute.Sitemap = servicesResult.ok
    ? servicesResult.data.map((service) => ({
        url: `${siteUrl}/services/${encodeURIComponent(service.slug)}`,
        lastModified: service.updatedAt
          ? new Date(service.updatedAt)
          : undefined,
        changeFrequency: "monthly",
        priority: 0.8,
      }))
    : [];

  const announcementEntries: MetadataRoute.Sitemap = announcementsResult.ok
    ? announcementsResult.data.map((item) => ({
        url: `${siteUrl}/announcements/${encodeURIComponent(item.slug)}`,
        lastModified: item.updatedAt ? new Date(item.updatedAt) : undefined,
        changeFrequency: "weekly",
        priority: 0.7,
      }))
    : [];

  const blogEntries: MetadataRoute.Sitemap = blogResult.ok
    ? blogResult.data.map((article) => ({
        url: `${siteUrl}/blog/${encodeURIComponent(article.slug)}`,
        lastModified: article.updatedAt
          ? new Date(article.updatedAt)
          : undefined,
        changeFrequency: "monthly",
        priority: 0.7,
      }))
    : [];

  return [
    ...staticEntries,
    ...serviceEntries,
    ...announcementEntries,
    ...blogEntries,
  ];
}
