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

  test("desktop hides mobile toggle and mobile drawer renders full-height nav links at 375px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const openBtn = page.getByRole("button", { name: /open navigation menu/i });
    await expect(openBtn).not.toBeVisible();
    await expect(
      page.getByRole("navigation", { name: /primary navigation/i }),
    ).toBeVisible();

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(openBtn).toBeVisible();
    await openBtn.click();

    const drawer = page.getByRole("dialog", { name: /mobile site navigation/i });
    await expect(drawer).toBeVisible();
    const drawerBox = await page.locator("#mobile-nav-drawer").boundingBox();
    expect(drawerBox?.height ?? 0).toBeGreaterThanOrEqual(800);

    const mobileNav = drawer.getByRole("navigation", {
      name: /mobile navigation links/i,
    });
    await expect(mobileNav.getByRole("link", { name: "Home" })).toBeVisible();
    await expect(mobileNav.getByRole("link", { name: "About" })).toBeVisible();
    await expect(
      mobileNav.getByRole("link", { name: "Services" }),
    ).toBeVisible();
    await expect(
      drawer.getByRole("link", { name: /enquire confidentially/i }),
    ).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    await openBtn.click();
    await expect(drawer).toBeVisible();
    await page.getByRole("button", { name: /close navigation menu/i }).click();
    await expect(drawer).toHaveCount(0);
  });
});
