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

    for (const label of HOME_CAROUSELS) {
      const carousel = page.getByRole("region", { name: label });
      await expect(
        carousel,
        `${label} should render on the home page`,
      ).toHaveCount(1);

      const slides = carousel.locator('[aria-roledescription="slide"]');
      await expect
        .poll(() => slides.count(), {
          message: `${label} should have multiple items`,
        })
        .toBeGreaterThanOrEqual(2);

      const viewport = carousel.getByRole("group", { name: `${label} items` });
      const next = carousel.getByRole("button", {
        name: `Next ${label} item`,
      });
      await expect(next).toBeEnabled();
      await next.click();
      await expect
        .poll(() => viewport.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
    }
  });

  test("the full gallery uses the same interactive carousel controls", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/gallery");
    const carousel = page.getByRole("region", { name: "Gallery items" });
    await expect(carousel).toHaveCount(1);

    const slides = carousel.locator('[aria-roledescription="slide"]');
    await expect
      .poll(() => slides.count(), {
        message: "The full gallery should have multiple items",
      })
      .toBeGreaterThanOrEqual(2);

    const viewport = carousel.getByRole("group", {
      name: "Gallery items items",
    });
    const next = carousel.getByRole("button", {
      name: "Next Gallery items item",
    });
    await expect(next).toBeEnabled();
    await next.click();
    await expect
      .poll(() => viewport.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(0);
  });

  test("the announcements page uses the shared interactive carousel", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/announcements");

    const carousel = page.getByRole("region", {
      name: "Published announcements",
    });
    await expect(carousel).toHaveCount(1);

    const slides = carousel.locator('[aria-roledescription="slide"]');
    await expect
      .poll(() => slides.count(), {
        message: "The announcements page should render the seeded notices",
      })
      .toBeGreaterThanOrEqual(2);

    await expect(
      carousel.getByRole("link", { name: /E2E Carousel Notice One/i }),
    ).toBeVisible();
    await expect(
      carousel.getByRole("link", { name: /E2E Carousel Notice Two/i }),
    ).toBeVisible();

    const imageAnnouncement = carousel.getByRole("link", {
      name: /E2E Carousel Notice One/i,
    });
    const coverImage = imageAnnouncement.locator("img");
    await expect(coverImage).toHaveCount(1);
    await expect(coverImage).toHaveCSS("object-fit", "cover");
    await expect(coverImage).toHaveCSS("object-position", "38% 42%");
    await expect
      .poll(() =>
        coverImage.evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);

    const viewport = carousel.getByRole("group", {
      name: "Published announcements items",
    });
    const next = carousel.getByRole("button", {
      name: "Next Published announcements item",
    });
    await expect(next).toBeEnabled();
    await next.click();
    await expect
      .poll(() => viewport.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(0);
  });
});
