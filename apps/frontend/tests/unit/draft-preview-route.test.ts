import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { PREVIEW_TOKEN_COOKIE_NAME, type PreviewEntityType } from "@/lib/preview";

const PREVIEW_SECRET = "test-preview-secret-minimum-32-characters-long!!";

const mocks = vi.hoisted(() => ({
  draftEnable: vi.fn(),
  draftIsEnabled: true,
  siteUrl: "https://bolpurshantifoundation.in",
  cookieGet: vi.fn(),
  fetchDraftPagePreview: vi.fn(),
  fetchDraftServicePreview: vi.fn(),
  fetchDraftBlogArticlePreview: vi.fn(),
  fetchDraftAnnouncementPreview: vi.fn(),
}));

vi.mock("next/headers", () => ({
  draftMode: vi.fn(async () => ({
    isEnabled: mocks.draftIsEnabled,
    enable: mocks.draftEnable,
  })),
  cookies: vi.fn(async () => ({
    get: mocks.cookieGet,
  })),
}));

vi.mock("@/lib/env", () => ({
  getCanonicalSiteOrigin: () => new URL(mocks.siteUrl).origin,
  getServerEnv: () => ({
    PREVIEW_SECRET,
    NEXT_PUBLIC_SITE_URL: mocks.siteUrl,
    NEXT_PUBLIC_API_URL: "http://127.0.0.1:4000",
    API_BASE_URL: "http://127.0.0.1:4000",
    REVALIDATE_SECRET: "test-revalidate-secret-minimum-32-characters!",
  }),
}));

vi.mock("@/lib/api-client", () => ({
  fetchDraftPagePreview: mocks.fetchDraftPagePreview,
  fetchDraftServicePreview: mocks.fetchDraftServicePreview,
  fetchDraftBlogArticlePreview: mocks.fetchDraftBlogArticlePreview,
  fetchDraftAnnouncementPreview: mocks.fetchDraftAnnouncementPreview,
}));

import { GET } from "@/app/api/preview/route";
import { getOptionalPreviewTokenForEntity } from "@/lib/preview-server";

function signToken(entityType: PreviewEntityType, slug: string, expOffsetMs = 300_000): string {
  const now = Date.now();
  const payloadB64 = Buffer.from(
    JSON.stringify({ entityType, slug, iat: now, exp: now + expOffsetMs }),
    "utf8",
  ).toString("base64url");
  const sig = createHmac("sha256", PREVIEW_SECRET)
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sig}`;
}

describe("Draft preview route & scoped cookie helper (HIGH-C5)", () => {
  afterEach(() => {
    mocks.draftIsEnabled = true;
    mocks.siteUrl = "https://bolpurshantifoundation.in";
    vi.clearAllMocks();
  });

  it.each([
    {
      entityType: "page" as const,
      slug: "about",
      mock: () => mocks.fetchDraftPagePreview,
      expectedPath: "/about",
    },
    {
      entityType: "announcement" as const,
      slug: "draft-notice",
      mock: () => mocks.fetchDraftAnnouncementPreview,
      expectedPath: "/announcements/draft-notice",
    },
    {
      entityType: "blog" as const,
      slug: "draft-article",
      mock: () => mocks.fetchDraftBlogArticlePreview,
      expectedPath: "/blog/draft-article",
    },
    {
      entityType: "service" as const,
      slug: "draft-service",
      mock: () => mocks.fetchDraftServicePreview,
      expectedPath: "/services/draft-service",
    },
  ])(
    "validates $entityType preview with backend before enabling draftMode and redirects cleanly",
    async ({ entityType, slug, mock, expectedPath }) => {
      const token = signToken(entityType, slug);
      mock().mockResolvedValue({ ok: true, status: 200, data: { slug } });

      // Simulate the internal origin Next.js can observe behind a reverse proxy.
      const req = new NextRequest(
        `http://127.0.0.1:3000/api/preview?entityType=${entityType}&slug=${slug}&token=${encodeURIComponent(token)}`,
      );
      const res = await GET(req);

      expect(mock()).toHaveBeenCalledWith(slug, token);
      expect(mocks.draftEnable).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        `https://bolpurshantifoundation.in${expectedPath}`,
      );
      expect(res.cookies.get(PREVIEW_TOKEN_COOKIE_NAME)?.value).toBe(token);
    },
  );

  it("rejects preview and does NOT enable draftMode when backend returns 404", async () => {
    const token = signToken("blog", "missing-post");
    mocks.fetchDraftBlogArticlePreview.mockResolvedValue({
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Blog article not found.",
      isTimeout: false,
      isOffline: false,
    });

    const req = new NextRequest(
      `http://127.0.0.1:3000/api/preview?entityType=blog&slug=missing-post&token=${encodeURIComponent(token)}`,
    );
    const res = await GET(req);

    expect(res.status).toBe(404);
    expect(mocks.draftEnable).not.toHaveBeenCalled();
  });

  it("scopes getOptionalPreviewTokenForEntity strictly to matching entityType and slug", async () => {
    const blogToken = signToken("blog", "recovery-guide");
    mocks.cookieGet.mockReturnValue({ value: blogToken });

    await expect(
      getOptionalPreviewTokenForEntity("blog", "recovery-guide"),
    ).resolves.toBe(blogToken);
    await expect(
      getOptionalPreviewTokenForEntity("blog", "different-slug"),
    ).resolves.toBeNull();
    await expect(
      getOptionalPreviewTokenForEntity("announcement", "recovery-guide"),
    ).resolves.toBeNull();

    mocks.draftIsEnabled = false;
    await expect(
      getOptionalPreviewTokenForEntity("blog", "recovery-guide"),
    ).resolves.toBeNull();
  });
});
