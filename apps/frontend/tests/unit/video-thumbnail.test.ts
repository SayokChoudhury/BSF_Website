const dnsLookupMock = vi.fn();

vi.mock("node:dns/promises", () => ({
  lookup: (...args: unknown[]) => dnsLookupMock(...args),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

import {
  extractMetaThumbnailFromHtml,
  extractYouTubeVideoId,
  isBlockedIpAddress,
  isSafeExternalHttpUrl,
  resolveExternalVideoThumbnail,
} from "@/lib/video-thumbnail";

describe("External Video Thumbnail Helpers", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    dnsLookupMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("extracts YouTube video IDs from watch, shorts, embed, live, and youtu.be URLs", () => {
    expect(
      extractYouTubeVideoId(
        new URL("https://www.youtube.com/shorts/Liwtkoj2HV8"),
      ),
    ).toBe("Liwtkoj2HV8");
    expect(
      extractYouTubeVideoId(
        new URL("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
      ),
    ).toBe("dQw4w9WgXcQ");
    expect(
      extractYouTubeVideoId(new URL("https://youtu.be/dQw4w9WgXcQ?t=10")),
    ).toBe("dQw4w9WgXcQ");
    expect(
      extractYouTubeVideoId(
        new URL("https://www.youtube.com/embed/dQw4w9WgXcQ"),
      ),
    ).toBe("dQw4w9WgXcQ");
    expect(
      extractYouTubeVideoId(new URL("https://example.com/watch?v=dQw4w9WgXcQ")),
    ).toBeNull();
  });

  it("rejects non-http(s), single-label, numeric obfuscated, IPv6-mapped, and private/reserved URLs (HIGH-C3)", () => {
    const blocked = [
      "http://localhost:4000/video",
      "http://127.0.0.1/video",
      "http://192.168.1.5/video",
      "http://100.64.0.1/video",
      "http://0.0.0.1/video",
      "http://[::ffff:127.0.0.1]/video",
      "http://[::ffff:169.254.169.254]/latest/meta-data/",
      "http://[fc00::1]/video",
      "http://[fe80::1]/video",
      "http://backend:4000/internal",
      "http://2130706433/video",
      "http://0x7f000001/video",
      "http://0177.0.0.1/video",
      "http://127.1/video",
      "javascript:alert(1)",
    ];
    for (const candidate of blocked) {
      expect(isSafeExternalHttpUrl(candidate), candidate).toBeNull();
    }

    expect(isBlockedIpAddress("::ffff:169.254.169.254")).toBe(true);
    expect(isBlockedIpAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedIpAddress("100.64.10.2")).toBe(true);
    expect(isBlockedIpAddress("93.184.216.34")).toBe(false);
    expect(
      isSafeExternalHttpUrl("https://www.youtube.com/shorts/Liwtkoj2HV8")
        ?.hostname,
    ).toBe("www.youtube.com");
  });

  it("blocks DNS rebinding to private IPs, redirects to loopback, and >256 KB streams while allowing YouTube/Vimeo (HIGH-C3)", async () => {
    // 1. DNS returns private/loopback IP -> null without fetching
    dnsLookupMock.mockResolvedValueOnce([{ address: "::ffff:169.254.169.254", family: 6 }]);
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    expect(
      await resolveExternalVideoThumbnail("https://evil.example.org/video"),
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. 302 redirect to 127.0.0.1 -> null
    dnsLookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1:4000/admin" },
      }),
    ) as unknown as typeof fetch;
    expect(
      await resolveExternalVideoThumbnail("https://public.example.org/redir"),
    ).toBeNull();

    // 3. HTML stream > 256 KB -> null and cancelled
    let cancelled = false;
    let pulls = 0;
    const bigStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(150 * 1024));
        if (pulls > 5) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(bigStream, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    ) as unknown as typeof fetch;
    expect(
      await resolveExternalVideoThumbnail("https://public.example.org/huge"),
    ).toBeNull();
    expect(cancelled).toBe(true);

    // 4. YouTube thumbnail resolves cleanly via oEmbed
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ) as unknown as typeof fetch;
    expect(
      await resolveExternalVideoThumbnail("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    ).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

    // 5. Vimeo thumbnail resolves cleanly via oEmbed
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ thumbnail_url: "https://i.vimeocdn.com/video/12345.jpg" }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ) as unknown as typeof fetch;
    expect(
      await resolveExternalVideoThumbnail("https://vimeo.com/123456789"),
    ).toBe("https://i.vimeocdn.com/video/12345.jpg");
  });

  it("extracts and resolves OpenGraph/Twitter thumbnails from external HTML pages", () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="Sample" />
          <meta property="og:image" content="/media/thumb.jpg?w=640&amp;q=80" />
        </head>
      </html>
    `;
    const thumb = extractMetaThumbnailFromHtml(
      html,
      new URL("https://example.org/videos/123"),
    );
    expect(thumb).toBe("https://example.org/media/thumb.jpg?w=640&q=80");
  });
});
