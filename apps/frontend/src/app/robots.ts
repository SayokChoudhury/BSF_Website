import type { MetadataRoute } from "next";
import { resolveSiteUrl } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  const siteUrl = resolveSiteUrl();

  return {
    rules: [
      {
        userAgent: "*",
        // The favicon URL may include a cache-busting query string. Keep this
        // prefix allow rule more specific than the /api/ disallow rule.
        allow: ["/", "/api/favicon"],
        disallow: ["/api/", "/preview"],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
