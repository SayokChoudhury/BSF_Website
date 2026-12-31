import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: [
    {
      command: "node ./tests/e2e/helpers/start-test-backend.mjs",
      url: "http://localhost:4000/api/v1/health",
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // The backend webServer is started first and seeds the E2E database. Build
      // only after that so Next.js does not prerender empty CMS pages.
      command: "npx next build && npx next start -p 3000",
      url: "http://localhost:3000",
      // Keep preview and exit-preview redirects inside the isolated local E2E site.
      env: { NEXT_PUBLIC_SITE_URL: "http://localhost:3000" },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
