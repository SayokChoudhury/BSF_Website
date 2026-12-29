import type { NextConfig } from "next";
import type { RemotePattern } from "next/dist/shared/lib/image-config";

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]"
  );
}

function isLocalStorageOrigin(): boolean {
  if (process.env.NODE_ENV !== "production") {
    return true;
  }

  const storageUrl =
    process.env.STORAGE_PUBLIC_BASE_URL ??
    process.env.NEXT_PUBLIC_STORAGE_BASE_URL;
  if (storageUrl) {
    try {
      return isLoopbackHostname(new URL(storageUrl).hostname);
    } catch {
      return false;
    }
  }

  const apiOrSiteUrl =
    process.env.API_BASE_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    process.env.NEXT_PUBLIC_SITE_URL;
  if (!apiOrSiteUrl) {
    return false;
  }
  try {
    return isLoopbackHostname(new URL(apiOrSiteUrl).hostname);
  } catch {
    return false;
  }
}

function buildStorageRemotePatterns(allowLocal: boolean): RemotePattern[] {
  const patterns: RemotePattern[] = [
    ...(allowLocal
      ? [
          {
            protocol: "http" as const,
            hostname: "localhost",
            port: "9000",
            pathname: "/**",
          },
          {
            protocol: "http" as const,
            hostname: "127.0.0.1",
            port: "9000",
            pathname: "/**",
          },
        ]
      : []),
    {
      protocol: "https",
      hostname: "**.r2.dev",
      pathname: "/**",
    },
    {
      protocol: "https",
      hostname: "**.supabase.co",
      pathname: "/storage/v1/object/public/**",
    },
  ];

  const envUrl =
    process.env.STORAGE_PUBLIC_BASE_URL ??
    process.env.NEXT_PUBLIC_STORAGE_BASE_URL;
  if (envUrl) {
    try {
      const parsed = new URL(envUrl);
      const protocol = parsed.protocol.replace(":", "");
      if (protocol === "http" || protocol === "https") {
        patterns.push({
          protocol,
          hostname: parsed.hostname,
          ...(parsed.port ? { port: parsed.port } : {}),
          pathname: `${parsed.pathname.replace(/\/$/, "")}/**`,
        });
      }
    } catch {
      // Ignore malformed optional storage URL at build time
    }
  }

  return patterns;
}

const allowLocalStorage = isLocalStorageOrigin();

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  cacheLife: {
    cms: {
      stale: 60,
      revalidate: 300,
      expire: 900,
    },
  },
  images: {
    remotePatterns: buildStorageRemotePatterns(allowLocalStorage),
    dangerouslyAllowLocalIP: allowLocalStorage,
    unoptimized: process.env.NEXT_IMAGE_UNOPTIMIZED === "true",
  },
  async redirects() {
    return [
      {
        source: "/home",
        destination: "/",
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/favicon.ico",
        destination: "/api/favicon",
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
