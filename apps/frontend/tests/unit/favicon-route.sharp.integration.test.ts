// @vitest-environment node

import sharp from "sharp";

const { fetchPublicSettingsResultMock } = vi.hoisted(() => ({
  fetchPublicSettingsResultMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  fetchPublicSettingsResult: fetchPublicSettingsResultMock,
}));

// A small, valid 8x4 WebP fixture. The route must return a real square PNG.
const SMALL_RECTANGULAR_WEBP_BASE64 =
  "UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoIAAQAAUAmJaACdLoAA5gA/vLrfrynxNt/9tD/9aH/60P+yAAAAA==";

describe("GET /api/favicon using the real Sharp implementation", () => {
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
  });

  it("returns valid 192x192 PNG bytes from a rectangular WebP favicon", async () => {
    const faviconUrl =
      "https://media.bolpurshantifoundation.in/storage/site/favicon.webp";
    fetchPublicSettingsResultMock.mockResolvedValue({
      ok: true,
      data: { site_identity: { faviconUrl } },
    });

    const webpBytes = Buffer.from(SMALL_RECTANGULAR_WEBP_BASE64, "base64");
    const sourceMetadata = await sharp(webpBytes).metadata();
    expect(sourceMetadata.format).toBe("webp");
    expect(sourceMetadata.width).toBe(8);
    expect(sourceMetadata.height).toBe(4);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(webpBytes, {
        status: 200,
        headers: { "content-type": "image/webp" },
      }),
    ) as unknown as typeof fetch;

    const { GET } = await import("@/app/api/favicon/route");
    const response = await GET();
    const outputBytes = Buffer.from(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(outputBytes.subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );

    const outputMetadata = await sharp(outputBytes).metadata();
    expect(outputMetadata.format).toBe("png");
    expect(outputMetadata.width).toBe(192);
    expect(outputMetadata.height).toBe(192);
    expect(outputMetadata.hasAlpha).toBe(true);
  });
});
