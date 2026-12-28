import { expect, test } from "@playwright/test";

const HOME_CAROUSELS = [
  "Campus gallery",
  "Activities and programmes gallery",
  "Featured rehabilitation services",
  "Family and community reflections",
  "Latest announcements",
] as const;

test.describe("Public content carousels", () => {
  test("home carousels expose controls and advance on small screens", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    let checkedCarouselCount = 0;
    for (const label of HOME_CAROUSELS) {
      const carousel = page.getByRole("region", { name: label });
      if ((await carousel.count()) === 0) continue;
      const slides = carousel.locator('[aria-roledescription="slide"]');
      if ((await slides.count()) < 2) continue;

      const viewport = carousel.getByRole("group", { name: `${label} items` });
      const next = carousel.getByRole("button", {
        name: `Next ${label} item`,
      });
      await expect(next).toBeEnabled();
      await next.click();
      await expect
        .poll(() => viewport.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
      checkedCarouselCount += 1;
    }

    test.skip(
      checkedCarouselCount === 0,
      "The E2E database has no home section with multiple published items.",
    );
  });

  test("the full gallery uses the same interactive carousel controls", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/gallery");
    const carousel = page.getByRole("region", { name: "Gallery items" });
    if ((await carousel.count()) === 0) {
      test.skip(true, "The E2E database has no published gallery items.");
      return;
    }

    const slides = carousel.locator('[aria-roledescription="slide"]');
    if ((await slides.count()) < 2) {
      test.skip(true, "The E2E database has fewer than two published gallery items.");
      return;
    }
    const viewport = carousel.getByRole("group", { name: "Gallery items items" });
    const next = carousel.getByRole("button", { name: "Next Gallery items item" });
    await expect(next).toBeEnabled();
    await next.click();
    await expect
      .poll(() => viewport.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(0);
  });
});
