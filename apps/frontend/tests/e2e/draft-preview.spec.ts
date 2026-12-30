import { expect, test } from "@playwright/test";
import {
  adminFetchJson,
  BACKEND_ORIGIN,
  loginToAdminPortal,
} from "./helpers/admin-auth";

test.describe("Signed Draft Preview & Exit Preview", () => {
  test("unpublished draft page title is hidden publicly, visible via /api/preview?token=..., and exits cleanly", async ({
    page,
  }) => {
    await loginToAdminPortal(page);
    await page.goto(`${BACKEND_ORIGIN}/admin/pages`);

    const originalRes = await adminFetchJson<{
      data: {
        slug: string;
        title: string;
        seoTitle: string | null;
        seoDescription: string | null;
        status: "DRAFT" | "PUBLISHED" | "UNPUBLISHED";
      };
    }>(page, "/api/v1/admin/pages/about");

    const original = originalRes.payload.data;
    const draftTitle = `Draft About Heading ${Date.now()}`;

    try {
      // Save About page in DRAFT status with a unique draft heading
      const updateRes = await adminFetchJson(page, "/api/v1/admin/pages/about", {
        method: "PATCH",
        body: {
          title: draftTitle,
          status: "DRAFT",
        },
      });
      expect(updateRes.status).toBe(200);

      // Issue 5-minute HMAC preview token from backend
      const previewTokenRes = await adminFetchJson<{
        data: { previewUrl: string; token: string };
      }>(page, "/api/v1/admin/preview-token", {
        method: "POST",
        body: { entityType: "page", slug: "about" },
      });
      expect(previewTokenRes.status).toBe(200);
      const previewUrl = previewTokenRes.payload.data.previewUrl;

      // 1. Public /about WITHOUT preview token must NOT display unpublished draft title
      await page.goto("/about");
      await expect(page.getByRole("heading", { level: 1, name: draftTitle })).toHaveCount(0);

      // 2. Tampered preview token is rejected with 401
      const badRes = await page.goto(
        "/api/preview?token=invalid.tampered.token&entityType=page&slug=about",
      );
      expect(badRes?.status()).toBe(401);

      // 3. Valid signed /api/preview link enables DraftPreviewBanner + renders draft title
      await page.goto(previewUrl);
      await page.waitForURL("**/about");
      await expect(page.getByText(/draft preview mode/i)).toBeVisible();
      await expect(
        page.getByRole("heading", { level: 1, name: draftTitle }),
      ).toBeVisible();

      // 4. Exit Preview disables draft mode and hides draft title
      await page.getByRole("button", { name: /exit preview/i }).click();
      await page.waitForURL("**/");
      await page.goto("/about");
      await expect(page.getByText(/draft preview mode/i)).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1, name: draftTitle })).toHaveCount(0);
    } finally {
      // Restore original About page title, SEO metadata, and publish state
      await page.goto(`${BACKEND_ORIGIN}/admin/pages`);
      const patchRes = await adminFetchJson(page, "/api/v1/admin/pages/about", {
        method: "PATCH",
        body: {
          title: original.title,
          seoTitle: original.seoTitle,
          seoDescription: original.seoDescription,
        },
      });
      expect(patchRes.status).toBe(200);

      if (original.status === "PUBLISHED") {
        const publishRes = await adminFetchJson(
          page,
          "/api/v1/admin/pages/about/publish",
          { method: "POST" },
        );
        expect(publishRes.status).toBe(200);
      } else if (original.status === "UNPUBLISHED") {
        const unpublishRes = await adminFetchJson(
          page,
          "/api/v1/admin/pages/about/unpublish",
          { method: "POST" },
        );
        expect(unpublishRes.status).toBe(200);
      }
    }
  });

  test("draft preview works for announcement, blog article, and service records (HIGH-C5)", async ({
    page,
  }) => {
    const suffix = String(Date.now());
    const entities = [
      {
        entityType: "announcement" as const,
        slug: `e2e-draft-ann-${suffix}`,
        title: `Draft Announcement ${suffix}`,
        createPath: "/api/v1/admin/announcements",
        deletePath: (id: string) => `/api/v1/admin/announcements/${id}`,
        publicPath: (slug: string) => `/announcements/${slug}`,
        payload: {
          slug: `e2e-draft-ann-${suffix}`,
          title: `Draft Announcement ${suffix}`,
          summary: "Draft announcement summary for preview E2E test.",
          body: "Detailed body content for draft announcement preview E2E testing.",
          announcementType: "NOTICE",
          isPinned: false,
        },
      },
      {
        entityType: "blog" as const,
        slug: `e2e-draft-blog-${suffix}`,
        title: `Draft Blog ${suffix}`,
        createPath: "/api/v1/admin/blog",
        deletePath: (id: string) => `/api/v1/admin/blog/${id}`,
        publicPath: (slug: string) => `/blog/${slug}`,
        payload: {
          slug: `e2e-draft-blog-${suffix}`,
          title: `Draft Blog ${suffix}`,
          excerpt: "Draft blog excerpt for preview E2E test.",
          content:
            "Detailed article content for draft blog preview E2E verification.",
          topic: "Wellness",
          authorName: "E2E Reviewer",
        },
      },
      {
        entityType: "service" as const,
        slug: `e2e-draft-svc-${suffix}`,
        title: `Draft Service ${suffix}`,
        createPath: "/api/v1/admin/services",
        deletePath: (id: string) => `/api/v1/admin/services/${id}`,
        publicPath: (slug: string) => `/services/${slug}`,
        payload: {
          slug: `e2e-draft-svc-${suffix}`,
          title: `Draft Service ${suffix}`,
          shortSummary: "Draft service summary for preview E2E test.",
          description:
            "Detailed service description for draft preview E2E verification.",
          category: "Rehabilitation",
        },
      },
    ];

    await loginToAdminPortal(page);

    for (const item of entities) {
      await page.goto(`${BACKEND_ORIGIN}/admin/pages`);
      const created = await adminFetchJson<{ data: { id: string } }>(
        page,
        item.createPath,
        { method: "POST", body: item.payload },
      );
      expect(created.status).toBe(201);
      const createdId = created.payload.data.id;

      try {
        const tokenRes = await adminFetchJson<{
          data: { previewUrl: string };
        }>(page, "/api/v1/admin/preview-token", {
          method: "POST",
          body: { entityType: item.entityType, slug: item.slug },
        });
        expect(tokenRes.status).toBe(200);

        await page.goto(item.publicPath(item.slug));
        // Under Next.js cacheComponents + <Suspense>, notFound() streams the 404 boundary
        // after flushing headers, so assert the draft title is hidden and NotFoundPage renders.
        await expect(
          page.getByRole("heading", { level: 1, name: item.title }),
        ).toHaveCount(0);
        await expect(
          page.getByText(/404\s*·\s*Page Not Found/i),
        ).toBeVisible();

        await page.goto(tokenRes.payload.data.previewUrl);
        await page.waitForURL(`**${item.publicPath(item.slug)}`);
        await expect(page.getByText(/draft preview mode/i)).toBeVisible();
        await expect(
          page.getByRole("heading", { level: 1, name: item.title }),
        ).toBeVisible();

        await page.getByRole("button", { name: /exit preview/i }).click();
        await page.waitForURL("**/");
      } finally {
        await page.goto(`${BACKEND_ORIGIN}/admin/pages`);
        await adminFetchJson(page, item.deletePath(createdId), {
          method: "DELETE",
        });
      }
    }
  });
});
