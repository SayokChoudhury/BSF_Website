import { cacheLife, cacheTag } from "next/cache";

const OEMBED_PROVIDERS: ReadonlyArray<{
  matches: (hostname: string) => boolean;
  endpoint: (targetUrl: string) => string;
}> = [
  {
    matches: (h) => h === "youtu.be" || h === "youtube.com" || h.endsWith(".youtube.com"),
    endpoint: (u) =>
      `https://www.youtube.com/oembed?url=${encodeURIComponent(u)}&format=json`,
  },
  {
    matches: (h) => h === "vimeo.com" || h.endsWith(".vimeo.com"),
    endpoint: (u) =>
      `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`,
  },
  {
    matches: (h) =>
      h === "dailymotion.com" ||
      h.endsWith(".dailymotion.com") ||
      h === "dai.ly",
    endpoint: (u) =>
      `https://www.dailymotion.com/services/oembed?url=${encodeURIComponent(u)}`,
  },
];

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower === "0.0.0.0" ||
    lower.endsWith(".local")
  ) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (!ipv4Match) return false;
  const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
  return (
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

export function isSafeExternalHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractYouTubeVideoId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  let candidate: string | null = null;

  if (host === "youtu.be") {
    candidate = url.pathname.split("/").filter(Boolean)[0] ?? null;
  } else if (host === "youtube.com" || host.endsWith(".youtube.com")) {
    const segments = url.pathname.split("/").filter(Boolean);
    if (url.pathname === "/watch") {
      candidate = url.searchParams.get("v");
    } else if (
      segments.length >= 2 &&
      (segments[0] === "shorts" ||
        segments[0] === "embed" ||
        segments[0] === "live")
    ) {
      candidate = segments[1];
    }
  }

  if (candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate)) {
    return candidate;
  }
  return null;
}

export function extractMetaThumbnailFromHtml(
  html: string,
  baseUrl: URL,
): string | null {
  const sample = html.slice(0, 150_000);
  const metaTagRegex = /<meta\b[^>]*>/gi;
  const targetKeys = new Set([
    "og:image:secure_url",
    "og:image",
    "twitter:image:src",
    "twitter:image",
  ]);

  let match: RegExpExecArray | null;
  const found = new Map<string, string>();

  while ((match = metaTagRegex.exec(sample)) !== null) {
    const tag = match[0];
    const keyMatch = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const contentMatch = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!keyMatch || !contentMatch) continue;

    const key = keyMatch[1].toLowerCase().trim();
    if (!targetKeys.has(key) || found.has(key)) continue;

    const rawContent = contentMatch[1].replace(/&amp;/g, "&").trim();
    try {
      const resolved = new URL(rawContent, baseUrl);
      if (isSafeExternalHttpUrl(resolved.toString())) {
        found.set(key, resolved.toString());
      }
    } catch {
      // Ignore malformed meta image URLs
    }
  }

  for (const key of [
    "og:image:secure_url",
    "og:image",
    "twitter:image:src",
    "twitter:image",
  ]) {
    const hit = found.get(key);
    if (hit) return hit;
  }
  return null;
}

async function tryResolveOEmbed(targetUrl: URL): Promise<string | null> {
  const hostname = targetUrl.hostname.toLowerCase();
  const provider = OEMBED_PROVIDERS.find((entry) => entry.matches(hostname));
  if (!provider) return null;

  try {
    const res = await fetch(provider.endpoint(targetUrl.toString()), {
      signal: AbortSignal.timeout(2500),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { thumbnail_url?: unknown };
    if (typeof data.thumbnail_url === "string") {
      const safe = isSafeExternalHttpUrl(data.thumbnail_url);
      if (safe) return safe.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves a thumbnail URL from an external video page via oEmbed or OpenGraph
 * metadata, returning `null` so the UI falls back cleanly if unavailable.
 */
export async function resolveExternalVideoThumbnail(
  rawVideoUrl: string,
): Promise<string | null> {
  "use cache";
  cacheLife("hours");
  cacheTag("gallery", "video-thumbnails");

  const parsed = isSafeExternalHttpUrl(rawVideoUrl);
  if (!parsed) return null;

  const oembedThumb = await tryResolveOEmbed(parsed);
  if (oembedThumb) return oembedThumb;

  const directYtId = extractYouTubeVideoId(parsed);
  if (directYtId) {
    return `https://i.ytimg.com/vi/${directYtId}/hqdefault.jpg`;
  }

  try {
    const res = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(2500),
      redirect: "follow",
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "BolpurShantiFoundation-GalleryPreview/1.0",
      },
    });
    if (!res.ok) return null;

    const finalUrl = isSafeExternalHttpUrl(res.url || parsed.toString());
    if (!finalUrl) return null;

    if (finalUrl.toString() !== parsed.toString()) {
      const redirectedOEmbed = await tryResolveOEmbed(finalUrl);
      if (redirectedOEmbed) return redirectedOEmbed;
      const redirectedYtId = extractYouTubeVideoId(finalUrl);
      if (redirectedYtId) {
        return `https://i.ytimg.com/vi/${redirectedYtId}/hqdefault.jpg`;
      }
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html") && !contentType.includes("xhtml")) {
      return null;
    }

    const html = await res.text();
    return extractMetaThumbnailFromHtml(html, finalUrl);
  } catch {
    return null;
  }
}

export async function resolveVideoThumbnailsMap(
  urls: readonly (string | null | undefined)[],
): Promise<Record<string, string>> {
  const unique = Array.from(
    new Set(urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0)),
  );
  if (unique.length === 0) return {};

  const resolvedEntries = await Promise.all(
    unique.map(async (url) => {
      const thumb = await resolveExternalVideoThumbnail(url);
      return thumb ? ([url, thumb] as const) : null;
    }),
  );

  const map: Record<string, string> = {};
  for (const entry of resolvedEntries) {
    if (entry) {
      map[entry[0]] = entry[1];
    }
  }
  return map;
}
