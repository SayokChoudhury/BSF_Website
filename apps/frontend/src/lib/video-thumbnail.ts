import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { cacheLife, cacheTag } from "next/cache";

const MAX_OEMBED_BYTES = 64 * 1024;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_REDIRECT_HOPS = 3;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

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

function stripIpv6BracketsAndZone(hostname: string): string {
  let clean = hostname.trim().toLowerCase();
  if (clean.startsWith("[") && clean.endsWith("]")) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf("%");
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }
  return clean;
}

function isBlockedIpv4Parts(a: number, b: number, c: number, d: number): boolean {
  if (
    [a, b, c, d].some(
      (octet) => !Number.isInteger(octet) || octet < 0 || octet > 255,
    )
  ) {
    return true;
  }
  return (
    a === 0 ||
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function expandIpv6ToHextets(addr: string): number[] | null {
  let normalized = addr.toLowerCase();
  const dottedTail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(
    normalized,
  );
  if (dottedTail) {
    const octets = dottedTail.slice(1).map(Number);
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, dottedTail.index)}${hi}:${lo}`;
  }

  const parts = normalized.split("::");
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(":").filter(Boolean) : [];
  const right = parts[1] ? parts[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if ((parts.length === 1 && missing !== 0) || missing < 0) return null;

  const full = [
    ...left,
    ...Array.from({ length: parts.length === 2 ? missing : 0 }, () => "0"),
    ...right,
  ];
  if (full.length !== 8) return null;

  const hextets = full.map((h) => Number.parseInt(h, 16));
  if (hextets.some((h) => !Number.isInteger(h) || h < 0 || h > 0xffff)) {
    return null;
  }
  return hextets;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const clean = stripIpv6BracketsAndZone(rawIp);
  const family = isIP(clean);
  if (family === 4) {
    const parts = clean.split(".").map(Number);
    return isBlockedIpv4Parts(parts[0], parts[1], parts[2], parts[3]);
  }
  if (family === 6) {
    const hextets = expandIpv6ToHextets(clean);
    if (!hextets) return true;

    const allZeroPrefix5 = hextets.slice(0, 5).every((h) => h === 0);
    // :: and ::1
    if (allZeroPrefix5 && hextets[5] === 0 && hextets[6] === 0 && hextets[7] <= 1) {
      return true;
    }
    // ::ffff:0:0/96 IPv4-mapped IPv6 (covers dotted & hex forms)
    if (allZeroPrefix5 && hextets[5] === 0xffff) {
      const a = (hextets[6] >> 8) & 0xff;
      const b = hextets[6] & 0xff;
      const c = (hextets[7] >> 8) & 0xff;
      const d = hextets[7] & 0xff;
      return isBlockedIpv4Parts(a, b, c, d);
    }
    // NAT64 well-known prefix 64:ff9b::/96
    if (hextets[0] === 0x0064 && hextets[1] === 0xff9b) {
      return true;
    }
    // fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast)
    const first = hextets[0];
    if (
      (first >= 0xfc00 && first <= 0xfdff) ||
      (first >= 0xfe80 && first <= 0xfebf) ||
      first >= 0xff00
    ) {
      return true;
    }
    return false;
  }
  return false;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const bare = stripIpv6BracketsAndZone(hostname);
  if (!bare) return true;
  if (
    bare === "localhost" ||
    bare.endsWith(".localhost") ||
    bare.endsWith(".local") ||
    bare.endsWith(".internal")
  ) {
    return true;
  }

  const family = isIP(bare);
  if (family !== 0) {
    return isBlockedIpAddress(bare);
  }

  // Reject single-label internal hostnames (e.g. http://backend:4000)
  if (!bare.includes(".")) {
    return true;
  }

  // Reject non-canonical numeric IPv4 hostnames (hex, octal, integer, shorthand)
  const labels = bare.split(".");
  if (labels.every((label) => /^(?:0x[0-9a-f]+|\d+)$/i.test(label))) {
    const isCanonicalQuad =
      /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(bare);
    if (!isCanonicalQuad) return true;
    const [a, b, c, d] = labels.map(Number);
    return isBlockedIpv4Parts(a, b, c, d);
  }

  return false;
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

async function isSafeResolvedExternalUrl(rawUrl: string): Promise<URL | null> {
  const parsed = isSafeExternalHttpUrl(rawUrl);
  if (!parsed) return null;

  const bareHost = stripIpv6BracketsAndZone(parsed.hostname);
  if (isIP(bareHost) !== 0) {
    return isBlockedIpAddress(bareHost) ? null : parsed;
  }

  try {
    const records = await lookup(bareHost, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      return null;
    }
    for (const record of records) {
      if (isBlockedIpAddress(record.address)) {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

async function readResponseBytesWithCap(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const declared = Number.parseInt(contentLength, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
  }

  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength <= maxBytes ? bytes : null;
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
      redirect: "error",
      signal: AbortSignal.timeout(2500),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const rawBytes = await readResponseBytesWithCap(res, MAX_OEMBED_BYTES);
    if (!rawBytes) return null;
    const data = JSON.parse(new TextDecoder("utf-8").decode(rawBytes)) as {
      thumbnail_url?: unknown;
    };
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

  const parsed = await isSafeResolvedExternalUrl(rawVideoUrl);
  if (!parsed) return null;

  const oembedThumb = await tryResolveOEmbed(parsed);
  if (oembedThumb) return oembedThumb;

  const directYtId = extractYouTubeVideoId(parsed);
  if (directYtId) {
    return `https://i.ytimg.com/vi/${directYtId}/hqdefault.jpg`;
  }

  try {
    let currentUrl = parsed;
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const res = await fetch(currentUrl.toString(), {
        signal: AbortSignal.timeout(2500),
        redirect: "manual",
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": "BolpurShantiFoundation-GalleryPreview/1.0",
        },
      });

      if (REDIRECT_STATUS_CODES.has(res.status)) {
        const location = res.headers.get("location")?.trim();
        await res.body?.cancel().catch(() => undefined);
        if (!location || hop === MAX_REDIRECT_HOPS) {
          return null;
        }
        const nextUrl = await isSafeResolvedExternalUrl(
          new URL(location, currentUrl).toString(),
        );
        if (!nextUrl) {
          return null;
        }
        const redirectedOEmbed = await tryResolveOEmbed(nextUrl);
        if (redirectedOEmbed) return redirectedOEmbed;
        const redirectedYtId = extractYouTubeVideoId(nextUrl);
        if (redirectedYtId) {
          return `https://i.ytimg.com/vi/${redirectedYtId}/hqdefault.jpg`;
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }

      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      if (!contentType.includes("text/html") && !contentType.includes("xhtml")) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }

      const htmlBytes = await readResponseBytesWithCap(res, MAX_HTML_BYTES);
      if (!htmlBytes) {
        return null;
      }
      const html = new TextDecoder("utf-8").decode(htmlBytes);
      return extractMetaThumbnailFromHtml(html, currentUrl);
    }
    return null;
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
