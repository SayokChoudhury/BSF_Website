import type { ApiResult } from "@/lib/api-client";
import type { AnnouncementView, BlogArticleView, ServiceView } from "@/types/api";

const mocks = vi.hoisted(() => ({
  getCachedServices: vi.fn(),
  getCachedAnnouncements: vi.fn(),
  getCachedBlogArticles: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock("@/lib/seo", () => ({
  resolveSiteUrl: () => "https://bolpurshantifoundation.in",
}));

vi.mock("@/lib/cms-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cms-data")>();
  return {
    ...actual,
    getCachedServices: mocks.getCachedServices,
    getCachedAnnouncements: mocks.getCachedAnnouncements,
    getCachedBlogArticles: mocks.getCachedBlogArticles,
  };
});

import sitemap from "@/app/sitemap";

function makeAnnouncement(slug: string, updatedAt = "2026-12-01T00:00:00.000Z"): AnnouncementView {
  return {
    id: `id-${slug}`,
    slug,
    title: slug,
    summary: "Summary",
    body: "<p>Body</p>",
    announcementType: "NOTICE",
    eventStartAt: null,
    coverMediaId: null,
    coverMedia: null,
    isPinned: false,
    status: "PUBLISHED",
    publishedAt: updatedAt,
    createdAt: updatedAt,
    updatedAt,
  };
}

function makeBlog(slug: string, updatedAt = "2026-12-02T00:00:00.000Z"): BlogArticleView {
  return {
    id: `id-${slug}`,
    slug,
    title: slug,
    excerpt: "Excerpt",
    content: "<p>Content</p>",
    topic: "Awareness",
    authorName: "BSF",
    isMedicalTopic: false,
    medicallyReviewed: false,
    reviewerName: null,
    coverMediaId: null,
    coverMedia: null,
    seoTitle: null,
    seoDescription: null,
    status: "PUBLISHED",
    publishedAt: updatedAt,
    createdAt: updatedAt,
    updatedAt,
  };
}

describe("sitemap.xml pagination (HIGH-C1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("requests limit=50, paginates across all pages, and deduplicates slugs", async () => {
    const services: ApiResult<ServiceView[]> = {
      ok: true,
      status: 200,
      data: [
        {
          id: "svc-1",
          slug: "detox-care",
          title: "Detox Care",
          shortSummary: "Summary",
          description: "Desc",
          category: "Clinical",
          isClinical: true,
          clinicalReviewed: true,
          coverMediaId: null,
          coverMedia: null,
          displayOrder: 1,
          status: "PUBLISHED",
          publishedAt: "2026-12-01T00:00:00.000Z",
          createdById: null,
          updatedById: null,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    };

    mocks.getCachedServices.mockResolvedValue(services);
    mocks.getCachedAnnouncements.mockImplementation(
      async (params: { page: number; limit: number }) => {
        expect(params.limit).toBe(50);
        if (params.page === 1) {
          return {
            ok: true,
            status: 200,
            data: [makeAnnouncement("ann-1"), makeAnnouncement("ann-shared")],
            meta: { page: 1, limit: 50, total: 3, totalPages: 2 },
          };
        }
        return {
          ok: true,
          status: 200,
          data: [makeAnnouncement("ann-shared"), makeAnnouncement("ann-2")],
          meta: { page: 2, limit: 50, total: 3, totalPages: 2 },
        };
      },
    );

    mocks.getCachedBlogArticles.mockImplementation(
      async (params: { page: number; limit: number }) => {
        expect(params.limit).toBe(50);
        if (params.page === 1) {
          return {
            ok: true,
            status: 200,
            data: [makeBlog("blog-1")],
            meta: { page: 1, limit: 50, total: 2, totalPages: 2 },
          };
        }
        return {
          ok: true,
          status: 200,
          data: [makeBlog("blog-2")],
          meta: { page: 2, limit: 50, total: 2, totalPages: 2 },
        };
      },
    );

    const entries = await sitemap();
    const urls = entries.map((e) => e.url);

    expect(urls).toContain("https://bolpurshantifoundation.in/services/detox-care");
    expect(urls).toContain("https://bolpurshantifoundation.in/announcements/ann-1");
    expect(urls).toContain("https://bolpurshantifoundation.in/announcements/ann-2");
    expect(
      urls.filter((u) => u === "https://bolpurshantifoundation.in/announcements/ann-shared"),
    ).toHaveLength(1);
    expect(urls).toContain("https://bolpurshantifoundation.in/blog/blog-1");
    expect(urls).toContain("https://bolpurshantifoundation.in/blog/blog-2");
    expect(mocks.getCachedAnnouncements).toHaveBeenCalledTimes(2);
    expect(mocks.getCachedBlogArticles).toHaveBeenCalledTimes(2);
  });

  it("throws at runtime on unexpected HTTP 422 instead of silently emitting empty sections", async () => {
    mocks.getCachedServices.mockResolvedValue({ ok: true, status: 200, data: [] });
    mocks.getCachedAnnouncements.mockResolvedValue({
      ok: false,
      status: 422,
      code: "VALIDATION_ERROR",
      message: "limit must be <= 50",
      isTimeout: false,
      isOffline: false,
    });
    mocks.getCachedBlogArticles.mockResolvedValue({
      ok: true,
      status: 200,
      data: [],
      meta: { page: 1, limit: 50, total: 0, totalPages: 1 },
    });

    await expect(sitemap()).rejects.toThrow(/Unexpected HTTP 422/);
  });

  it("throws at runtime when a subsequent page hits a transient backend failure", async () => {
    mocks.getCachedServices.mockResolvedValue({ ok: true, status: 200, data: [] });
    mocks.getCachedAnnouncements.mockResolvedValue({
      ok: true,
      status: 200,
      data: [makeAnnouncement("ann-1")],
      meta: { page: 1, limit: 50, total: 60, totalPages: 2 },
    });
    mocks.getCachedBlogArticles.mockImplementation(async (params: { page: number }) => {
      if (params.page === 1) {
        return {
          ok: true,
          status: 200,
          data: [makeBlog("blog-1")],
          meta: { page: 1, limit: 50, total: 60, totalPages: 2 },
        };
      }
      return {
        ok: false,
        status: 503,
        code: "SERVICE_UNAVAILABLE",
        message: "Down",
        isTimeout: false,
        isOffline: true,
      };
    });

    await expect(sitemap()).rejects.toThrow(/Transient backend failure/);
  });

  it("returns static entries during phase-production-build when backend is offline", async () => {
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    const offline = {
      ok: false as const,
      status: 0,
      code: "NETWORK_UNAVAILABLE",
      message: "Offline",
      isTimeout: false,
      isOffline: true,
    };
    mocks.getCachedServices.mockResolvedValue(offline);
    mocks.getCachedAnnouncements.mockResolvedValue(offline);
    mocks.getCachedBlogArticles.mockResolvedValue(offline);

    const entries = await sitemap();
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some((e) => e.url === "https://bolpurshantifoundation.in")).toBe(true);
  });

  it("keeps already-fetched page 1 items during phase-production-build when page 2 fails (POST-M15)", async () => {
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    mocks.getCachedServices.mockResolvedValue({ ok: true, status: 200, data: [] });
    mocks.getCachedAnnouncements.mockImplementation(
      async (params: { page: number }) => {
        if (params.page === 1) {
          return {
            ok: true,
            status: 200,
            data: [makeAnnouncement("ann-kept")],
            meta: { page: 1, limit: 50, total: 60, totalPages: 2 },
          };
        }
        return {
          ok: false,
          status: 503,
          code: "SERVICE_UNAVAILABLE",
          message: "Down",
          isTimeout: false,
          isOffline: true,
        };
      },
    );
    mocks.getCachedBlogArticles.mockResolvedValue({
      ok: true,
      status: 200,
      data: [],
      meta: { page: 1, limit: 50, total: 0, totalPages: 1 },
    });

    const entries = await sitemap();
    expect(entries.map((e) => e.url)).toContain(
      "https://bolpurshantifoundation.in/announcements/ann-kept",
    );
  });
});
