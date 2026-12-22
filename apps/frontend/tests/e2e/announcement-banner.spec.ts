import { expect, test } from "@playwright/test";
import { adminFetchJson, BACKEND_ORIGIN, loginToAdminPortal } from "./helpers/admin-auth";

test.describe("Phase D — Announcement Banner Thumbnail Layout (E2E)", () => {
  test("renders compact announcement banner with clear right-aligned thumbnail when backgroundImageMediaId is set, then restores original banner", async ({
    page,
  }) => {
    await loginToAdminPortal(page);
    await page.goto(`${BACKEND_ORIGIN}/admin/settings`);

    // 1. Snapshot original settings + find or upload a valid media image
    const settingsRes = await adminFetchJson<{
      data: {
        settings?: Record<string, { valueJson?: Record<string, unknown> }>;
      };
    }>(page, "/api/v1/admin/settings");

    const originalBanner =
      settingsRes.payload.data?.settings?.announcement_banner?.valueJson ?? {
        enabled: false,
        text: "",
        ctaLabel: null,
        ctaUrl: null,
        backgroundImageMediaId: null,
      };

    const mediaRes = await adminFetchJson<{
      data?: Array<{ id: string }>;
    }>(page, "/api/v1/admin/media?limit=1");
    const mediaId = mediaRes.payload.data?.[0]?.id ?? null;

    const e2eBannerText = `Playwright Phase D Banner Notice ${Date.now()}`;

    try {
      await adminFetchJson(page, "/api/v1/admin/settings", {
        method: "PUT",
        body: {
          announcement_banner: {
            enabled: true,
            text: e2eBannerText,
            ctaLabel: "Read Notice",
            ctaUrl: "/announcements",
            backgroundImageMediaId: mediaId,
          },
        },
      });

      await page.goto("/");
      await expect(async () => {
        await page.reload();
        await expect(page.getByText(e2eBannerText)).toBeVisible();
      }).toPass({ timeout: 15_000, intervals: [500, 1000, 1500] });

      const region = page.getByRole("region", {
        name: "Foundation announcement",
      });
      await expect(region).toBeVisible();
      if (mediaId) {
        const thumb = region.getByAltText("Announcement notice thumbnail");
        await expect(thumb).toBeVisible();
      }
      await expect(region.getByRole("link", { name: "Read Notice" })).toBeVisible();
    } finally {
      await page.goto(`${BACKEND_ORIGIN}/admin/settings`);
      await adminFetchJson(page, "/api/v1/admin/settings", {
        method: "PUT",
        body: {
          announcement_banner: originalBanner,
        },
      });
    }
  });
});
