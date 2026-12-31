import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { fetchPublicSettingsResult } from "@/lib/api-client";

const MAX_FAVICON_BYTES = 512 * 1024;
const MAX_FAVICON_PIXELS = 4_000_000;
const FAVICON_OUTPUT_SIZE = 192;
const ALLOWED_FAVICON_MIME_TYPES = new Set([
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/png",
  "image/webp",
  "image/jpeg",
]);
const ICO_MIME_TYPES = new Set([
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

interface CachedFavicon {
  bytes: Uint8Array;
  contentType: string;
}

let lastGoodFavicon: CachedFavicon | null = null;

async function serveDefaultFavicon(cacheable: boolean): Promise<NextResponse> {
  const icoPath = join(process.cwd(), "public", "default-favicon.ico");
  const bytes = await readFile(icoPath);
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": "image/x-icon",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": cacheable
        ? "public, max-age=300, must-revalidate"
        : "no-store, max-age=0",
    },
  });
}

const SUPABASE_PUBLIC_STORAGE_HOST = /^[a-z0-9-]+\.supabase\.co$/i;
const R2_PUBLIC_STORAGE_HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.r2\.dev$/i;

function getAllowedFaviconOrigins(): {
  origins: Set<string>;
  hasConfiguredStorageOrigin: boolean;
} {
  const origins = new Set<string>();
  const storageCandidates = [
    process.env.STORAGE_PUBLIC_BASE_URL,
    process.env.NEXT_PUBLIC_STORAGE_BASE_URL,
  ];
  let hasConfiguredStorageOrigin = false;
  for (const raw of storageCandidates) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        origins.add(parsed.origin);
        hasConfiguredStorageOrigin = true;
      }
    } catch {
      // Ignore malformed env origin.
    }
  }

  const apiOriginRaw = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (apiOriginRaw) {
    try {
      const parsed = new URL(apiOriginRaw);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed env origin.
    }
  }
  return { origins, hasConfiguredStorageOrigin };
}

function isAllowedDefaultStorageFallback(parsed: URL): boolean {
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== "443") return false;
  const host = parsed.hostname.toLowerCase();
  if (
    SUPABASE_PUBLIC_STORAGE_HOST.test(host) &&
    parsed.pathname.startsWith("/storage/v1/object/public/")
  ) {
    return true;
  }
  return R2_PUBLIC_STORAGE_HOST.test(host);
}

function isAllowedFaviconUrl(rawUrl: string): boolean {
  const { origins, hasConfiguredStorageOrigin } = getAllowedFaviconOrigins();
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (origins.has(parsed.origin)) {
      return true;
    }
    // Match next.config.ts remotePatterns fallback strictly when no explicit
    // storage base URL env var is configured (e.g. default Supabase/R2 hosts).
    if (!hasConfiguredStorageOrigin && isAllowedDefaultStorageFallback(parsed)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function normalizeAllowedContentType(rawHeader: string | null): string | null {
  if (!rawHeader) return null;
  const mime = rawHeader.split(";")[0]?.trim().toLowerCase() ?? "";
  return ALLOWED_FAVICON_MIME_TYPES.has(mime) ? mime : null;
}

/**
 * Convert raster favicon sources to a square PNG for Google Search.
 * Keep ICO files unchanged because ICO is a Google-supported format and can
 * contain multiple embedded icon sizes for browsers and operating systems.
 */
async function normalizeFavicon(
  bytes: Uint8Array,
  contentType: string,
): Promise<CachedFavicon | null> {
  if (ICO_MIME_TYPES.has(contentType)) {
    return { bytes, contentType };
  }

  try {
    // Load Sharp only for raster image responses. Other site media routes and
    // ICO responses do not incur image-processing work.
    const { default: sharp } = await import("sharp");
    const pngBytes = await sharp(Buffer.from(bytes), {
      failOn: "error",
      limitInputPixels: MAX_FAVICON_PIXELS,
    })
      .rotate()
      .resize({
        width: FAVICON_OUTPUT_SIZE,
        height: FAVICON_OUTPUT_SIZE,
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer();

    if (pngBytes.byteLength === 0 || pngBytes.byteLength > MAX_FAVICON_BYTES) {
      return null;
    }

    return { bytes: new Uint8Array(pngBytes), contentType: "image/png" };
  } catch {
    // Invalid, unsupported, or over-limit raster data must not replace the
    // last-good favicon. The caller serves the cached/default icon instead.
    return null;
  }
}

async function readBodyWithByteCap(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader) {
    const declared = Number.parseInt(lengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
  }

  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength <= maxBytes ? buf : null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return null;
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function GET(): Promise<NextResponse> {
  const result = await fetchPublicSettingsResult();
  const faviconUrl = result.ok
    ? result.data.site_identity.faviconUrl?.trim() || null
    : null;

  if (result.ok && !faviconUrl) {
    lastGoodFavicon = null;
    return serveDefaultFavicon(true);
  }

  if (faviconUrl && isAllowedFaviconUrl(faviconUrl)) {
    try {
      const upstream = await fetch(faviconUrl, {
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      });
      if (upstream.ok) {
        const contentType = normalizeAllowedContentType(
          upstream.headers.get("content-type"),
        );
        if (!contentType) {
          await upstream.body?.cancel().catch(() => undefined);
        } else {
          const bytes = await readBodyWithByteCap(upstream, MAX_FAVICON_BYTES);
          if (bytes && bytes.byteLength > 0) {
            const favicon = await normalizeFavicon(bytes, contentType);
            if (favicon) {
              lastGoodFavicon = favicon;
              return new NextResponse(Buffer.from(favicon.bytes), {
                status: 200,
                headers: {
                  "Content-Type": favicon.contentType,
                  "X-Content-Type-Options": "nosniff",
                  "Cache-Control": "public, max-age=300, must-revalidate",
                },
              });
            }
          }
        }
      }
    } catch {
      // Fall back to last cached custom favicon or bundled default on errors.
    }
  }

  if (lastGoodFavicon) {
    return new NextResponse(Buffer.from(lastGoodFavicon.bytes), {
      status: 200,
      headers: {
        "Content-Type": lastGoodFavicon.contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=60, must-revalidate",
      },
    });
  }

  return serveDefaultFavicon(false);
}
