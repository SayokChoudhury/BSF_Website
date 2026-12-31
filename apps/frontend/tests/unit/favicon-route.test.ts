const {
  fetchPublicSettingsResultMock,
  sharpMock,
  sharpRotateMock,
  sharpResizeMock,
  sharpPngMock,
  sharpToBufferMock,
} = vi.hoisted(() => ({
  fetchPublicSettingsResultMock: vi.fn(),
  sharpMock: vi.fn(),
  sharpRotateMock: vi.fn(),
  sharpResizeMock: vi.fn(),
  sharpPngMock: vi.fn(),
  sharpToBufferMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  fetchPublicSettingsResult: fetchPublicSettingsResultMock,
}));

vi.mock("sharp", () => ({ default: sharpMock }));

describe("GET /api/favicon security, normalization, and fallback", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetModules();
    fetchPublicSettingsResultMock.mockReset();
    sharpMock.mockReset();
    sharpRotateMock.mockReset();
    sharpResizeMock.mockReset();
    sharpPngMock.mockReset();
    sharpToBufferMock.mockReset();

    sharpMock.mockReturnValue({ rotate: sharpRotateMock });
    sharpRotateMock.mockReturnValue({ resize: sharpResizeMock });
    sharpResizeMock.mockReturnValue({ png: sharpPngMock });
    sharpPngMock.mockReturnValue({ toBuffer: sharpToBufferMock });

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

  function setFaviconUrl(url: string) {
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: { site_identity: { faviconUrl: url } },
    });
  }

  function webpResponse() {
    return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
      status: 200,
      headers: { "content-type": "image/webp" },
    });
  }

  it("falls back to default favicon for disallowed origins without calling fetch", async () => {
    setFaviconUrl("http://169.254.169.254/latest/meta-data/");
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await invokeGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/x-icon");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("blocks favicon URLs when no storage or API origins are configured", async () => {
    delete process.env.STORAGE_PUBLIC_BASE_URL;
    delete process.env.NEXT_PUBLIC_STORAGE_BASE_URL;
    delete process.env.NEXT_PUBLIC_API_URL;
    setFaviconUrl("https://media.bolpurshantifoundation.in/favicon.png");
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await invokeGet();
    expect(res.headers.get("content-type")).toBe("image/x-icon");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects redirects, unsupported MIME types, and response bodies over 512 KB", async () => {
    const validUrl =
      "https://media.bolpurshantifoundation.in/storage/site/favicon.png";
    setFaviconUrl(validUrl);

    const redirectFetch = vi.fn().mockRejectedValue(new TypeError("redirect"));
    globalThis.fetch = redirectFetch as unknown as typeof fetch;
    const redirectRes = await invokeGet();
    expect(redirectFetch).toHaveBeenCalledWith(
      validUrl,
      expect.objectContaining({ redirect: "error" }),
    );
    expect(redirectRes.headers.get("content-type")).toBe("image/x-icon");
    expect(redirectRes.headers.get("x-content-type-options")).toBe("nosniff");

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

    vi.resetModules();
    let cancelled = false;
    let pullCount = 0;
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount += 1;
        controller.enqueue(new Uint8Array(300 * 1024));
        if (pullCount > 5) controller.close();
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

    const oversizedRes = await invokeGet();
    expect(oversizedRes.headers.get("content-type")).toBe("image/x-icon");
    expect(oversizedRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(cancelled).toBe(true);
  });

  it.each([
    ["image/png", "favicon.png"],
    ["image/webp", "favicon.webp"],
    ["image/jpeg", "favicon.jpg"],
  ])("normalizes %s to a square 192x192 PNG", async (mime, filename) => {
    const validUrl = `https://media.bolpurshantifoundation.in/storage/site/${filename}`;
    setFaviconUrl(validUrl);

    const upstreamBytes = new Uint8Array([1, 2, 3, 4, 5]);
    const normalizedPngBytes = Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
    sharpToBufferMock.mockResolvedValue(normalizedPngBytes);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(upstreamBytes, {
        status: 200,
        headers: { "content-type": mime },
      }),
    ) as unknown as typeof fetch;

    const res = await invokeGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(sharpMock).toHaveBeenCalledWith(
      expect.any(Buffer),
      expect.objectContaining({
        failOn: "error",
        limitInputPixels: 4_000_000,
      }),
    );
    expect(sharpResizeMock).toHaveBeenCalledWith({
      width: 192,
      height: 192,
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
    expect(sharpPngMock).toHaveBeenCalledWith({
      compressionLevel: 9,
      adaptiveFiltering: true,
    });
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(
      new Uint8Array(normalizedPngBytes),
    );
  });

  it("passes an ICO favicon through without invoking Sharp", async () => {
    const validUrl =
      "https://media.bolpurshantifoundation.in/storage/site/favicon.ico";
    setFaviconUrl(validUrl);
    const icoBytes = new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16]);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(icoBytes, {
        status: 200,
        headers: { "content-type": "image/x-icon" },
      }),
    ) as unknown as typeof fetch;

    const res = await invokeGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/x-icon");
    expect(sharpMock).not.toHaveBeenCalled();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(icoBytes);
  });

  it("keeps the previous valid favicon when a later WebP conversion itself fails", async () => {
    const validUrl =
      "https://media.bolpurshantifoundation.in/storage/site/favicon.webp";
    setFaviconUrl(validUrl);

    const lastGoodPng = Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10, 10, 20,
    ]);
    sharpToBufferMock
      .mockResolvedValueOnce(lastGoodPng)
      .mockRejectedValueOnce(new Error("Sharp could not decode the new image"));
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(webpResponse())
      .mockResolvedValueOnce(webpResponse()) as unknown as typeof fetch;

    const firstRes = await invokeGet();
    expect(firstRes.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await firstRes.arrayBuffer())).toEqual(
      new Uint8Array(lastGoodPng),
    );

    const secondRes = await invokeGet();
    expect(secondRes.status).toBe(200);
    expect(secondRes.headers.get("content-type")).toBe("image/png");
    expect(secondRes.headers.get("cache-control")).toBe(
      "public, max-age=60, must-revalidate",
    );
    expect(new Uint8Array(await secondRes.arrayBuffer())).toEqual(
      new Uint8Array(lastGoodPng),
    );
    expect(sharpToBufferMock).toHaveBeenCalledTimes(2);
  });

  it("falls back safely when conversion fails or normalized PNG exceeds 512 KB", async () => {
    const validUrl =
      "https://media.bolpurshantifoundation.in/storage/site/favicon.webp";
    setFaviconUrl(validUrl);
    globalThis.fetch = vi.fn().mockResolvedValue(webpResponse()) as unknown as typeof fetch;

    sharpToBufferMock
      .mockRejectedValueOnce(new Error("invalid WebP"))
      .mockResolvedValueOnce(Buffer.alloc(512 * 1024 + 1));

    const failedConversionRes = await invokeGet();
    expect(failedConversionRes.status).toBe(200);
    expect(failedConversionRes.headers.get("content-type")).toBe("image/x-icon");

    const oversizedOutputRes = await invokeGet();
    expect(oversizedOutputRes.status).toBe(200);
    expect(oversizedOutputRes.headers.get("content-type")).toBe("image/x-icon");
  });

  it("allows default Supabase public storage and R2 HTTPS URLs when storage env vars are unset", async () => {
    delete process.env.STORAGE_PUBLIC_BASE_URL;
    delete process.env.NEXT_PUBLIC_STORAGE_BASE_URL;
    process.env.NEXT_PUBLIC_API_URL = "https://admin.bolpurshantifoundation.in";

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const supabaseUrl =
      "https://abc123def.supabase.co/storage/v1/object/public/bsf-prod-media/site/favicon.png";
    setFaviconUrl(supabaseUrl);
    sharpToBufferMock.mockResolvedValue(Buffer.from(pngBytes));
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(pngBytes, {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    ) as unknown as typeof fetch;

    const supabaseRes = await invokeGet();
    expect(supabaseRes.status).toBe(200);
    expect(supabaseRes.headers.get("content-type")).toBe("image/png");
    expect(supabaseRes.headers.get("cache-control")).toBe(
      "public, max-age=300, must-revalidate",
    );

    vi.resetModules();
    const r2Url = "https://pub-123456.r2.dev/site/favicon.ico";
    setFaviconUrl(r2Url);
    const icoBytes = new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16]);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(icoBytes, {
        status: 200,
        headers: { "content-type": "image/x-icon" },
      }),
    ) as unknown as typeof fetch;
    const r2Res = await invokeGet();
    expect(r2Res.status).toBe(200);
    expect(r2Res.headers.get("content-type")).toBe("image/x-icon");

    for (const blockedUrl of [
      "https://abc123def.supabase.co/rest/v1/patients",
      "http://abc123def.supabase.co/storage/v1/object/public/bsf-prod-media/favicon.png",
      "https://attacker.example/favicon.png",
    ]) {
      vi.resetModules();
      setFaviconUrl(blockedUrl);
      const spy = vi.fn();
      globalThis.fetch = spy as unknown as typeof fetch;
      const blockedRes = await invokeGet();
      expect(blockedRes.headers.get("content-type")).toBe("image/x-icon");
      expect(spy).not.toHaveBeenCalled();
    }

    vi.resetModules();
    process.env.STORAGE_PUBLIC_BASE_URL =
      "https://media.bolpurshantifoundation.in/storage";
    setFaviconUrl(supabaseUrl);
    const strictSpy = vi.fn();
    globalThis.fetch = strictSpy as unknown as typeof fetch;
    const strictRes = await invokeGet();
    expect(strictRes.headers.get("content-type")).toBe("image/x-icon");
    expect(strictSpy).not.toHaveBeenCalled();
  });
});
