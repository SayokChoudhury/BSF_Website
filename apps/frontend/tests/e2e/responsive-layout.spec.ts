import { expect, test } from "@playwright/test";

const VIEWPORT_ROUTES = [
  "/",
  "/about",
  "/services",
  "/process",
  "/enquire",
  "/contact",
  "/faq",
] as const;

test.describe("Responsive Layout & Mobile Navigation", () => {
  test("zero horizontal overflow at desktop (1440px) and mobile (375px)", async ({
    page,
  }) => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(viewport);
      for (const route of VIEWPORT_ROUTES) {
        await page.goto(route);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        );
        expect(
          overflow,
          `Unexpected horizontal overflow on ${route} at ${viewport.width}px`,
        ).toBe(false);
      }
    }
  });

  test("mobile drawer opens and closes cleanly via button and Escape at 375px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");

    const openBtn = page.getByRole("button", { name: /open navigation menu/i });
    await expect(openBtn).toBeVisible();
    await openBtn.click();

    const drawer = page.getByRole("dialog", { name: /mobile site navigation/i });
    await expect(drawer).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    await openBtn.click();
    await expect(drawer).toBeVisible();
    await page.getByRole("button", { name: /close navigation menu/i }).click();
    await expect(drawer).toHaveCount(0);
  });
});
