const fetchPublicSettingsResultMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  fetchPublicSettingsResult: fetchPublicSettingsResultMock,
}));

describe("GET /api/favicon SSRF, MIME, and byte-cap hardening (HIGH-S8)", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetModules();
    fetchPublicSettingsResultMock.mockReset();
    process.env = {
      ...originalEnv,
      STORAGE_PUBLIC_BASE_URL: "https://media.bolpurshantifoundation.in/storage",
      NEXT_PUBLIC_STORAGE_BASE_URL: "",
      NEXT_PUBLIC_API_URL: "https://admin.bolpurshantifoundation.in",
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  async function invokeGet() {
    const mod = await import("@/app/api/favicon/route");
    return mod.GET();
  }

  it("falls back to default favicon with nosniff for disallowed origins without calling fetch", async () => {
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: {
        site_identity: { faviconUrl: "http://169.254.169.254/latest/meta-data/" },
      },
    });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await invokeGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/x-icon");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("falls back to default favicon when no storage/api origins are configured", async () => {
    delete process.env.STORAGE_PUBLIC_BASE_URL;
    delete process.env.NEXT_PUBLIC_STORAGE_BASE_URL;
    delete process.env.NEXT_PUBLIC_API_URL;
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: {
        site_identity: {
          faviconUrl: "https://media.bolpurshantifoundation.in/favicon.png",
        },
      },
    });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await invokeGet();
    expect(res.headers.get("content-type")).toBe("image/x-icon");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects redirects, disallowed MIME types (text/html, image/svg+xml), and >512 KB bodies", async () => {
    const validUrl =
      "https://media.bolpurshantifoundation.in/storage/site/favicon.png";
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: { site_identity: { faviconUrl: validUrl } },
    });

    // Redirect rejected via redirect: 'error'
    const redirectFetch = vi.fn().mockRejectedValue(new TypeError("redirect"));
    globalThis.fetch = redirectFetch as unknown as typeof fetch;
    const redirectRes = await invokeGet();
    expect(redirectFetch).toHaveBeenCalledWith(
      validUrl,
      expect.objectContaining({ redirect: "error" }),
    );
    expect(redirectRes.headers.get("content-type")).toBe("image/x-icon");
    expect(redirectRes.headers.get("x-content-type-options")).toBe("nosniff");

    // Disallowed MIME types
    for (const mime of ["text/html; charset=utf-8", "image/svg+xml"]) {
      vi.resetModules();
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response("<svg/>", {
          status: 200,
          headers: { "content-type": mime },
        }),
      ) as unknown as typeof fetch;
      const mimeRes = await invokeGet();
      expect(mimeRes.headers.get("content-type")).toBe("image/x-icon");
      expect(mimeRes.headers.get("x-content-type-options")).toBe("nosniff");
    }

    // Stream > 512 KB rejected & cancelled
    vi.resetModules();
    let cancelled = false;
    let pullCount = 0;
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount += 1;
        controller.enqueue(new Uint8Array(300 * 1024));
        if (pullCount > 5) {
          controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(oversizedStream, {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    ) as unknown as typeof fetch;
    const bigRes = await invokeGet();
    expect(bigRes.headers.get("content-type")).toBe("image/x-icon");
    expect(bigRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(cancelled).toBe(true);
  });

  it("serves valid image/png favicon from allowlisted origin with nosniff", async () => {
    const validUrl =
      "https://media.bolpurshantifoundation.in/storage/site/favicon.png";
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: { site_identity: { faviconUrl: validUrl } },
    });
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(pngBytes, {
        status: 200,
        headers: { "content-type": "image/png; charset=binary" },
      }),
    ) as unknown as typeof fetch;

    const res = await invokeGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(pngBytes);
  });

  it("allows default Supabase public storage and R2 HTTPS URLs when storage base URL env vars are unset (POST-H2)", async () => {
    delete process.env.STORAGE_PUBLIC_BASE_URL;
    delete process.env.NEXT_PUBLIC_STORAGE_BASE_URL;
    process.env.NEXT_PUBLIC_API_URL = "https://admin.bolpurshantifoundation.in";

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const supabaseUrl =
      "https://abc123def.supabase.co/storage/v1/object/public/bsf-prod-media/site/favicon.png";
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: { site_identity: { faviconUrl: supabaseUrl } },
    });
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(pngBytes, {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    ) as unknown as typeof fetch;

    const supRes = await invokeGet();
    expect(supRes.status).toBe(200);
    expect(supRes.headers.get("content-type")).toBe("image/png");
    expect(supRes.headers.get("cache-control")).toBe(
      "public, max-age=300, must-revalidate",
    );

    vi.resetModules();
    const r2Url = "https://pub-123456.r2.dev/site/favicon.ico";
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: { site_identity: { faviconUrl: r2Url } },
    });
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(pngBytes, {
        status: 200,
        headers: { "content-type": "image/x-icon" },
      }),
    ) as unknown as typeof fetch;
    const r2Res = await invokeGet();
    expect(r2Res.status).toBe(200);
    expect(r2Res.headers.get("content-type")).toBe("image/x-icon");

    // Non-storage Supabase paths, http://, and arbitrary hosts must still be blocked
    for (const blockedUrl of [
      "https://abc123def.supabase.co/rest/v1/patients",
      "http://abc123def.supabase.co/storage/v1/object/public/bsf-prod-media/favicon.png",
      "https://attacker.example/favicon.png",
    ]) {
      vi.resetModules();
      fetchPublicSettingsResultMock.mockResolvedValue({
        ok: true,
        data: { site_identity: { faviconUrl: blockedUrl } },
      });
      const spy = vi.fn();
      globalThis.fetch = spy as unknown as typeof fetch;
      const blockedRes = await invokeGet();
      expect(blockedRes.headers.get("content-type")).toBe("image/x-icon");
      expect(spy).not.toHaveBeenCalled();
    }

    // When STORAGE_PUBLIC_BASE_URL IS explicitly configured, fallback to other Supabase hosts is disabled
    vi.resetModules();
    process.env.STORAGE_PUBLIC_BASE_URL =
      "https://media.bolpurshantifoundation.in/storage";
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: { site_identity: { faviconUrl: supabaseUrl } },
    });
    const strictSpy = vi.fn();
    globalThis.fetch = strictSpy as unknown as typeof fetch;
    const strictRes = await invokeGet();
    expect(strictRes.headers.get("content-type")).toBe("image/x-icon");
    expect(strictSpy).not.toHaveBeenCalled();
  });
});
