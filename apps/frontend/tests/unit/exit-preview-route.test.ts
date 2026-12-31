import { NextRequest } from "next/server";

const disableMock = vi.fn();

vi.mock("@/lib/env", () => ({
  getCanonicalSiteOrigin: () => "https://bolpurshantifoundation.in",
}));

vi.mock("next/headers", () => ({
  draftMode: vi.fn(async () => ({ disable: disableMock })),
}));

import { GET, POST } from "@/app/api/exit-preview/route";

describe("GET/POST /api/exit-preview open-redirect protection (HIGH-S2)", () => {
  beforeEach(() => {
    disableMock.mockClear();
  });

  it("redirects malicious redirectTo payloads safely to /", async () => {
    const malicious = [
      "/\\evil.com",
      "/\t/evil.com",
      "/\n/evil.com",
      "//evil.com",
      "https://evil.com",
    ];
    for (const payload of malicious) {
      const req = new NextRequest(
        `http://127.0.0.1:3000/api/exit-preview?redirectTo=${encodeURIComponent(payload)}`,
      );
      const res = await GET(req);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        "https://bolpurshantifoundation.in/",
      );
    }
  });

  it("preserves safe same-origin relative paths with query and hash", async () => {
    const req = new NextRequest(
      "http://127.0.0.1:3000/api/exit-preview",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirectTo: "/services/detox?tab=1#faq" }),
      },
    );
    const res = await POST(req);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      "https://bolpurshantifoundation.in/services/detox?tab=1#faq",
    );
  });
});
