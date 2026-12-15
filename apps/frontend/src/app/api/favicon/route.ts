import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { fetchPublicSettingsResult } from "@/lib/api-client";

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
      "Cache-Control": cacheable
        ? "public, max-age=300, must-revalidate"
        : "no-store, max-age=0",
    },
  });
}

function isAllowedHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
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

  if (faviconUrl && isAllowedHttpUrl(faviconUrl)) {
    try {
      const upstream = await fetch(faviconUrl, {
        signal: AbortSignal.timeout(4000),
      });
      if (upstream.ok) {
        const bytes = new Uint8Array(await upstream.arrayBuffer());
        const contentType =
          upstream.headers.get("content-type")?.trim() || "image/webp";
        lastGoodFavicon = { bytes, contentType };
        return new NextResponse(Buffer.from(bytes), {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "public, max-age=300, must-revalidate",
          },
        });
      }
    } catch {
      // Fall back to last cached custom favicon or bundled default without caching the transient fallback.
    }
  }

  if (lastGoodFavicon) {
    return new NextResponse(Buffer.from(lastGoodFavicon.bytes), {
      status: 200,
      headers: {
        "Content-Type": lastGoodFavicon.contentType,
        "Cache-Control": "public, max-age=60, must-revalidate",
      },
    });
  }

  return serveDefaultFavicon(false);
}
