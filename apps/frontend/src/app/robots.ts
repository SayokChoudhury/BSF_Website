import type { MetadataRoute } from "next";
import { resolveSiteUrl } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  const siteUrl = resolveSiteUrl();

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/preview"],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
