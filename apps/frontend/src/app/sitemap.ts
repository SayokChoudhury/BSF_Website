import type { MetadataRoute } from "next";
import { cacheLife, cacheTag } from "next/cache";
import {
  getCachedAnnouncements,
  getCachedBlogArticles,
  getCachedServices,
  isTransientApiFailure,
} from "@/lib/cms-data";
import { resolveSiteUrl } from "@/lib/seo";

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

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  "use cache";
  cacheLife("cms");
  cacheTag("pages", "services", "announcements", "blog");

  const siteUrl = resolveSiteUrl();

  const [servicesResult, announcementsResult, blogResult] = await Promise.all([
    getCachedServices(),
    getCachedAnnouncements({ page: 1, limit: 100 }),
    getCachedBlogArticles({ page: 1, limit: 100 }),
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
