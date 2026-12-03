import { expect, test } from "@playwright/test";

const PUBLIC_ROUTES = [
  "/",
  "/about",
  "/services",
  "/process",
  "/enquire",
  "/team",
  "/gallery",
  "/announcements",
  "/donate",
  "/blog",
  "/contact",
  "/faq",
  "/privacy-policy",
  "/terms",
] as const;

test.describe("Public Website Navigation & Ethical Guardrails", () => {
  test("all public routes load with HTTP 200 and exactly one <h1> per page", async ({
    page,
  }) => {
    for (const route of PUBLIC_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `Route ${route} should return 200`).toBe(200);

      await expect(
        page.getByRole("heading", { level: 1 }),
        `Route ${route} must render exactly 1 <h1>`,
      ).toHaveCount(1);
    }
  });

  test("unknown service slug renders friendly 404 page", async ({ page }) => {
    await page.goto("/services/non-existent-slug");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: /we could not find the page you requested/i,
      }),
    ).toBeVisible();
    await expect(page.getByText(/404/i)).toBeVisible();
  });

  test("/process displays mandatory medical assessment disclaimer", async ({
    page,
  }) => {
    await page.goto("/process");
    await expect(
      page.getByText(/does not substitute for an individual medical/i),
    ).toBeVisible();
  });

  test("/donate hides bank details when bankDetailsAuthorized is false", async ({
    page,
  }) => {
    await page.goto("/donate");
    await expect(
      page.getByRole("heading", { name: /direct contribution verification/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /authorised bank transfer details/i }),
    ).toHaveCount(0);
  });
});
