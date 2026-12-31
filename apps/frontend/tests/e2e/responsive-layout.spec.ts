import { expect, test } from "@playwright/test";
import { BACKEND_ORIGIN, loginToAdminPortal } from "./helpers/admin-auth";

const VIEWPORT_ROUTES = [
  "/",
  "/about",
  "/services",
  "/services/e2e-carousel-support-one",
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

  test("contact and footer map iframes fill their containers at desktop and mobile viewports", async ({
    page,
  }) => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto("/contact");

      const contactMap = page.locator(
        'iframe[title="Bolpur Shanti Foundation Campus Map"]',
      );
      const footerMap = page.locator('footer iframe[title*="map"]');

      await expect(contactMap).toBeVisible();
      await expect(footerMap).toBeVisible();

      for (const mapFrame of [contactMap, footerMap]) {
        await expect(mapFrame).toHaveAttribute(
          "src",
          /^https:\/\/www\.google\.com\/maps\/embed/,
        );
        await expect(mapFrame).toHaveAttribute(
          "referrerpolicy",
          "strict-origin-when-cross-origin",
        );

        const dims = await mapFrame.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          const parentRect = el.parentElement?.getBoundingClientRect();
          return {
            width: rect.width,
            height: rect.height,
            parentWidth: parentRect?.width ?? 0,
            parentHeight: parentRect?.height ?? 0,
          };
        });

        expect(dims.width).toBeGreaterThan(200);
        expect(dims.height).toBeGreaterThan(100);
        expect(Math.abs(dims.width - dims.parentWidth)).toBeLessThanOrEqual(2);
        expect(Math.abs(dims.height - dims.parentHeight)).toBeLessThanOrEqual(2);
      }
    }
  });

  test("emits baseline security response headers on public frontend (HIGH-S9)", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response).not.toBeNull();
    const headers = response!.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'self'");
  });

  test("admin /admin/settings Identity & Logo backgrounds do not overflow at mobile widths (DONE-1)", async ({
    page,
  }) => {
    await loginToAdminPortal(page);
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${BACKEND_ORIGIN}/admin/settings`);
      await expect(
        page.getByText(/Desktop Background \(Landscape\)/i),
      ).toBeVisible();
      await expect(
        page.getByText(/Mobile Background \(Portrait\)/i),
      ).toBeVisible();
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(
        overflow,
        `Unexpected horizontal overflow on /admin/settings at ${width}px`,
      ).toBe(false);
    }
  });
});
