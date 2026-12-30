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
  return process.env.NODE_ENV !== "production";
}

function buildStorageRemotePatterns(allowLocal: boolean): RemotePattern[] {
  const patterns: RemotePattern[] = allowLocal
    ? [
        {
          protocol: "http",
          hostname: "localhost",
          port: "9000",
          pathname: "/**",
        },
        {
          protocol: "http",
          hostname: "127.0.0.1",
          port: "9000",
          pathname: "/**",
        },
      ]
    : [];

  const envUrl =
    process.env.STORAGE_PUBLIC_BASE_URL ??
    process.env.NEXT_PUBLIC_STORAGE_BASE_URL;
  let hasConfiguredStoragePattern = false;
  if (envUrl) {
    try {
      const parsed = new URL(envUrl);
      const protocol = parsed.protocol.replace(":", "");
      if (protocol === "http" || protocol === "https") {
        if (
          process.env.NODE_ENV !== "production" ||
          (protocol === "https" && !isLoopbackHostname(parsed.hostname))
        ) {
          patterns.push({
            protocol,
            hostname: parsed.hostname,
            ...(parsed.port ? { port: parsed.port } : {}),
            pathname: `${parsed.pathname.replace(/\/$/, "")}/**`,
          });
          hasConfiguredStoragePattern = true;
        }
      }
    } catch {
      // Ignore malformed optional storage URL at build time
    }
  }

  if (!hasConfiguredStoragePattern) {
    patterns.push(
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
    );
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
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'self'",
          },
        ],
      },
    ];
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
