import { expect, test } from "@playwright/test";
import {
  adminFetchJson,
  BACKEND_ORIGIN,
  loginToAdminPortal,
} from "./helpers/admin-auth";

test.describe("CMS Publish & Public ISR Revalidation", () => {
  test("admin creates draft announcement, publishes it, verifies it appears on /announcements, and cleans up", async ({
    page,
  }) => {
    const suffix = Date.now();
    const title = `E2E Awareness Camp ${suffix}`;
    const slug = `e2e-awareness-camp-${suffix}`;

    await loginToAdminPortal(page);
    await page.goto(`${BACKEND_ORIGIN}/admin/announcements`);

    try {
      await page.getByRole("button", { name: /new announcement/i }).click();
      await page.locator("#ann-title").fill(title);
      await page.locator("#ann-slug").fill(slug);
      await page
        .locator("#ann-summary")
        .fill("Community awareness programme announced during Playwright E2E.");
      await page
        .locator("#ann-body")
        .fill("<p>Open awareness programme details verified via Playwright.</p>");

      await page.getByRole("button", { name: /save & publish/i }).click();
      await expect(page.getByText(`"${title}"`)).toBeVisible();

      // Verify announcement becomes visible on public /announcements after ISR revalidation
      await page.goto("/announcements");
      await expect(async () => {
        await page.reload();
        await expect(page.getByText(title)).toBeVisible();
      }).toPass({ timeout: 15_000, intervals: [500, 1000, 1500] });
    } finally {
      // Clean up test announcement using authenticated admin API session
      await page.goto(`${BACKEND_ORIGIN}/admin/announcements`);
      const listRes = await adminFetchJson<{
        data: Array<{ id: string; slug: string }>;
      }>(page, `/api/v1/admin/announcements?search=${encodeURIComponent(slug)}`);

      const created = listRes.payload.data?.find((item) => item.slug === slug);
      if (created) {
        await adminFetchJson(
          page,
          `/api/v1/admin/announcements/${created.id}/unpublish`,
          { method: "POST" },
        );
        await adminFetchJson(
          page,
          `/api/v1/admin/announcements/${created.id}`,
          { method: "DELETE" },
        );
      }
    }
  });
});
