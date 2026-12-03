import { apiFetch } from "@/lib/api-client";

describe("apiFetch", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns structured API_NOT_CONFIGURED error when base URL cannot be resolved", async () => {
    const savedApiBase = process.env.API_BASE_URL;
    const savedPublicApi = process.env.NEXT_PUBLIC_API_URL;
    delete process.env.API_BASE_URL;
    delete process.env.NEXT_PUBLIC_API_URL;

    const result = await apiFetch("/api/v1/services", { baseUrl: "   " });

    if (savedApiBase !== undefined) process.env.API_BASE_URL = savedApiBase;
    if (savedPublicApi !== undefined)
      process.env.NEXT_PUBLIC_API_URL = savedPublicApi;

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("API_NOT_CONFIGURED");
      expect(result.isOffline).toBe(true);
    }
  });

  it("returns structured error envelope without throwing on non-200 responses", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid enquiry input.",
            details: [{ field: "phone", message: "Invalid phone." }],
          },
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    ) as typeof fetch;

    const result = await apiFetch("/api/v1/enquiries", {
      method: "POST",
      baseUrl: "http://localhost:4000",
      body: {},
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(422);
      expect(result.code).toBe("VALIDATION_ERROR");
      expect(result.details).toEqual([
        { field: "phone", message: "Invalid phone." },
      ]);
      expect(result.isOffline).toBe(false);
    }
  });

  it("aborts slow requests via AbortController and sets isTimeout=true", async () => {
    globalThis.fetch = vi.fn().mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const abortErr = new Error("The operation was aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        }),
    ) as typeof fetch;

    const pending = apiFetch("/api/v1/pages/about", {
      baseUrl: "http://localhost:4000",
      timeoutMs: 1500,
    });

    await vi.advanceTimersByTimeAsync(1600);
    const result = await pending;

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("REQUEST_TIMEOUT");
      expect(result.isTimeout).toBe(true);
      expect(result.isOffline).toBe(true);
    }
  });

  it("returns NETWORK_UNAVAILABLE when fetch rejects unexpectedly", async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error("ECONNREFUSED")) as typeof fetch;

    const result = await apiFetch("/api/v1/health", {
      baseUrl: "http://localhost:4000",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("NETWORK_UNAVAILABLE");
      expect(result.isOffline).toBe(true);
      expect(result.isTimeout).toBe(false);
    }
  });
});
