import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { fetchPublicSettingsResult } from "@/lib/api-client";

async function serveDefaultFavicon(): Promise<NextResponse> {
  const icoPath = join(process.cwd(), "public", "default-favicon.ico");
  const bytes = await readFile(icoPath);
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": "image/x-icon",
      "Cache-Control": "public, max-age=60, must-revalidate",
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

  if (faviconUrl && isAllowedHttpUrl(faviconUrl)) {
    try {
      const upstream = await fetch(faviconUrl, {
        signal: AbortSignal.timeout(4000),
      });
      if (upstream.ok) {
        const arrayBuffer = await upstream.arrayBuffer();
        const contentType =
          upstream.headers.get("content-type")?.trim() || "image/webp";
        return new NextResponse(arrayBuffer, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "public, max-age=60, must-revalidate",
          },
        });
      }
    } catch {
      // Fall back to bundled default favicon if storage is unreachable.
    }
  }

  return serveDefaultFavicon();
}
