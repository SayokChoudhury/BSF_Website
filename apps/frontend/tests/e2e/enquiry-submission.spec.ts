import { expect, test } from "@playwright/test";

test.describe("Public Admission Enquiry Submission", () => {
  test("visitor submits /enquire with consent and receives confirmed BSF reference code", async ({
    page,
  }) => {
    await page.goto("/enquire");

    await page.getByLabel(/your name/i).fill("Playwright Test Enquirer");
    await page
      .getByLabel(/relationship to person seeking support/i)
      .fill("Sister");
    await page.getByLabel(/phone number/i).fill("+91 9830011223");
    await page
      .getByLabel(/how can we help/i)
      .fill("Seeking confidential information on admission steps and counselling.");

    await page
      .getByRole("checkbox", {
        name: /i consent to bolpur shanti foundation storing these enquiry details/i,
      })
      .check();

    await page.getByRole("button", { name: /submit enquiry/i }).click();

    await expect(
      page.getByRole("heading", { name: /enquiry received confidentially/i }),
    ).toBeVisible();

    const refElement = page.locator("p.font-mono").first();
    await expect(refElement).toBeVisible();
    await expect(refElement).toHaveText(/^BSF-\d{4}-\d{6}$/);
  });
});
