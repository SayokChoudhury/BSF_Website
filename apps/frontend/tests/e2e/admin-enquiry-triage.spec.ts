import { expect, test } from "@playwright/test";
import { BACKEND_ORIGIN, loginToAdminPortal } from "./helpers/admin-auth";

test.describe("Admin Enquiry Triage Workflow", () => {
  test("admin logs in, locates enquiry, adds follow-up note, transitions to IN_PROGRESS, and reloads to verify persistence", async ({
    page,
  }) => {
    const uniqueName = `Triage E2E ${Date.now()}`;

    // 1. Submit an enquiry via public page so it enters the Admin inbox
    await page.goto("/enquire");
    await page.getByLabel(/your name/i).fill(uniqueName);
    await page
      .getByLabel(/relationship to person seeking support/i)
      .fill("Brother");
    await page.getByLabel(/phone number/i).fill("+91 9876543211");
    await page
      .getByLabel(/how can we help/i)
      .fill("Playwright E2E triage test enquiry regarding counselling schedule.");
    await page
      .getByRole("checkbox", {
        name: /i consent to bolpur shanti foundation storing these enquiry details/i,
      })
      .check();
    await page.getByRole("button", { name: /submit enquiry/i }).click();

    const refCode = (
      await page.locator("p.font-mono").first().innerText()
    ).trim();
    expect(refCode).toMatch(/^BSF-\d{4}-\d{6}$/);

    // 2. Log into Backend Admin Portal and locate the enquiry
    await loginToAdminPortal(page);
    await page.goto(`${BACKEND_ORIGIN}/admin/enquiries`);

    await page.getByPlaceholder(/search/i).first().fill(refCode);
    await page.getByRole("button", { name: /^search$/i }).click();

    const enquiryLink = page.getByRole("link", { name: refCode }).first();
    await expect(enquiryLink).toBeVisible();
    await enquiryLink.click();

    await page.waitForURL("**/admin/enquiries/*");

    // 3. Record follow-up note with optional IN_PROGRESS status transition
    const noteText = `Called family back for E2E verification (${refCode}).`;
    await page.locator("#followup-note").fill(noteText);
    await page.locator("#followup-status").selectOption("IN_PROGRESS");
    await page.getByRole("button", { name: /record follow-up note/i }).click();

    await expect(page.getByText(noteText)).toBeVisible();
    await expect(page.locator("#detail-status")).toHaveValue("IN_PROGRESS");

    // 4. Reload and confirm PostgreSQL persistence
    await page.reload();
    await expect(page.locator("#detail-status")).toHaveValue("IN_PROGRESS");
    await expect(page.getByText(noteText)).toBeVisible();
  });
});
