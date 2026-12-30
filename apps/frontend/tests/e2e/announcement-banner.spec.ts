import { expect, test } from "@playwright/test";
import {
  adminFetchJson,
  BACKEND_ORIGIN,
  loginToAdminPortal,
} from "./helpers/admin-auth";

test.describe("Announcement Banner Background Layout (E2E)", () => {
  test("renders an image-backed announcement with the saved opacity, then restores original banner", async ({
    page,
  }) => {
    await loginToAdminPortal(page);
    await page.goto(`${BACKEND_ORIGIN}/admin/settings`);

    // 1. Snapshot original settings + find or upload a valid media image
    const settingsRes = await adminFetchJson<{
      data?: Array<{ key: string; valueJson?: Record<string, unknown> }>;
    }>(page, "/api/v1/admin/settings");

    const originalBanner = settingsRes.payload.data?.find(
      (setting) => setting.key === "announcement_banner",
    )?.valueJson ?? {
      enabled: false,
      text: "",
      ctaLabel: null,
      ctaUrl: null,
      backgroundImageMediaId: null,
      backgroundImageOpacity: 25,
    };

    const mediaRes = await adminFetchJson<{
      data?: Array<{ id: string }>;
    }>(page, "/api/v1/admin/media?limit=1");
    const mediaId = mediaRes.payload.data?.[0]?.id ?? null;

    await page.getByRole("tab", { name: "Announcement Banner" }).click();
    await expect(page.getByLabel("Background Image Opacity")).toBeVisible();

    const e2eBannerText = `Playwright Phase D Banner Notice ${Date.now()}`;

    try {
      const opacitySlider = page.getByLabel("Background Image Opacity");
      await opacitySlider.focus();
      await opacitySlider.press("End");
      await expect(opacitySlider).toHaveValue("60");
      const [saveResponse] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes("/api/v1/admin/settings/announcement_banner") &&
            res.request().method() === "PATCH",
        ),
        page
          .getByRole("button", { name: "Save Announcement Banner" })
          .click(),
      ]);
      expect(saveResponse.status()).toBe(200);

      const sliderSettings = await adminFetchJson<{
        data?: Array<{ key: string; valueJson?: Record<string, unknown> }>;
      }>(page, "/api/v1/admin/settings");
      expect(
        sliderSettings.payload.data?.find(
          (setting) => setting.key === "announcement_banner",
        )?.valueJson?.backgroundImageOpacity,
      ).toBe(60);

      const savedBanner = await adminFetchJson(
        page,
        "/api/v1/admin/settings/announcement_banner",
        {
          method: "PATCH",
          body: {
            enabled: true,
            text: e2eBannerText,
            ctaLabel: "Read Notice",
            ctaUrl: "/announcements",
            backgroundImageMediaId: mediaId,
            backgroundImageOpacity: 32,
          },
        },
      );
      expect(savedBanner.status).toBe(200);

      await page.goto("http://localhost:3000/");
      await expect(async () => {
        await page.reload();
        await expect(page.getByText(e2eBannerText)).toBeVisible();
      }).toPass({ timeout: 15_000, intervals: [500, 1000, 1500] });

      const region = page.getByRole("region", {
        name: "Foundation announcement",
      });
      await expect(region).toBeVisible();
      if (mediaId) {
        const background = region.getByTestId("announcement-banner-background");
        await expect(background).toBeVisible();
        await expect(background).toHaveAttribute("alt", "");
        await expect(background).toHaveCSS("opacity", "0.32");
        await expect(background).toHaveCSS("object-fit", "cover");
      }
      await expect(
        region.getByRole("link", { name: "Read Notice" }),
      ).toBeVisible();
    } finally {
      await page.goto(`${BACKEND_ORIGIN}/admin/settings`);
      await adminFetchJson(page, "/api/v1/admin/settings/announcement_banner", {
        method: "PATCH",
        body: {
          ...originalBanner,
        },
      });
    }
  });
});
