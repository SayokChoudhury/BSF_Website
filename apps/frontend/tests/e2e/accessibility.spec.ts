import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  adminFetchJson,
  BACKEND_ORIGIN,
  loginToAdminPortal,
} from "./helpers/admin-auth";

const AUDIT_ROUTES = [
  "/",
  "/about",
  "/services",
  "/process",
  "/enquire",
  "/team",
  "/gallery",
  "/contact",
  "/faq",
  "/donate",
  "/announcements",
  "/blog",
  "/privacy-policy",
  "/terms",
] as const;

test.describe("WCAG 2.2 AA Accessibility & Keyboard Audits", () => {
  for (const route of AUDIT_ROUTES) {
    test(`zero critical or serious WCAG 2.2 AA violations on ${route}`, async ({
      page,
    }) => {
      await page.goto(route);
      await page.waitForLoadState("networkidle");

      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();

      const blocking = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious",
      );

      expect(
        blocking,
        `Accessibility violations found on ${route}: ${JSON.stringify(
          blocking.map((v) => ({
            id: v.id,
            impact: v.impact,
            description: v.description,
            nodes: v.nodes.map((n) => n.target),
          })),
          null,
          2,
        )}`,
      ).toEqual([]);
    });
  }

  test("skip-to-main-content link receives focus on first Tab and moves focus/navigation cleanly", async ({
    page,
  }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");

    const skipLink = page.getByRole("link", { name: /skip to main content/i });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();

    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeVisible();
  });

  test("FAQ accordions and gallery category tabs are operable via keyboard", async ({
    page,
  }) => {
    await loginToAdminPortal(page);
    await page.goto(`${BACKEND_ORIGIN}/admin/faqs`);

    const catRes = await adminFetchJson<{
      data: Array<{ id: string }>;
    }>(page, "/api/v1/admin/faq-categories");
    const categoryId = catRes.payload.data?.[0]?.id;
    let createdFaqId: string | null = null;

    try {
      if (categoryId) {
        const createRes = await adminFetchJson<{ data: { id: string } }>(
          page,
          "/api/v1/admin/faqs",
          {
            method: "POST",
            body: {
              categoryId,
              question: `Keyboard A11y Test Question ${Date.now()}?`,
              answer: "<p>Accessible keyboard accordion test answer.</p>",
              displayOrder: 99,
            },
          },
        );
        createdFaqId = createRes.payload.data?.id ?? null;
        if (createdFaqId) {
          await adminFetchJson(
            page,
            `/api/v1/admin/faqs/${createdFaqId}/publish`,
            { method: "POST" },
          );
        }
      }

      await page.goto("/faq");
      await expect(async () => {
        await page.reload();
        const count = await page
          .locator("#main-content button[aria-expanded]")
          .count();
        expect(count).toBeGreaterThan(0);
      }).toPass({ timeout: 10_000, intervals: [500, 1000] });

      const firstAccordion = page
        .locator("#main-content button[aria-expanded]")
        .first();
      await firstAccordion.focus();
      const before = await firstAccordion.getAttribute("aria-expanded");
      await page.keyboard.press("Enter");
      const after = await firstAccordion.getAttribute("aria-expanded");
      expect(after).not.toBe(before);

      await page.goto("/gallery");
      const tabButtons = page.getByRole("tab");
      if ((await tabButtons.count()) > 1) {
        const secondTab = tabButtons.nth(1);
        await secondTab.focus();
        await page.keyboard.press("Enter");
        await expect(secondTab).toHaveAttribute("aria-selected", "true");
      }
    } finally {
      if (createdFaqId) {
        await page.goto(`${BACKEND_ORIGIN}/admin/faqs`);
        await adminFetchJson(
          page,
          `/api/v1/admin/faqs/${createdFaqId}/unpublish`,
          { method: "POST" },
        );
        await adminFetchJson(page, `/api/v1/admin/faqs/${createdFaqId}`, {
          method: "DELETE",
        });
      }
    }
  });

  test("respects prefers-reduced-motion media query", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    const scrollBehavior = await page.evaluate(
      () => getComputedStyle(document.documentElement).scrollBehavior,
    );
    expect(scrollBehavior).toBe("auto");
  });
});
