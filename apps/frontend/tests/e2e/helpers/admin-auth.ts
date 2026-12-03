import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";

export const BACKEND_ORIGIN =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ||
  "http://localhost:4000";

function parseEnvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {};
  const result: Record<string, string> = {};
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const rawVal = trimmed.slice(eqIndex + 1).trim();
    result[key] = rawVal.replace(/^['"]|['"]$/g, "");
  }
  return result;
}

export function getE2EAdminCredentials(): { email: string; password: string } {
  const backendEnv = parseEnvFile(
    resolve(process.cwd(), "../backend/.env"),
  );
  const email =
    process.env.E2E_ADMIN_EMAIL ||
    backendEnv.INITIAL_SUPER_ADMIN_EMAIL ||
    "superadmin@bsf.local";
  const password =
    process.env.E2E_ADMIN_PASSWORD ||
    backendEnv.INITIAL_SUPER_ADMIN_PASSWORD ||
    "ReplaceWithStrongDevPassword123!";
  return { email, password };
}

export async function loginToAdminPortal(page: Page): Promise<void> {
  const { email, password } = getE2EAdminCredentials();
  await page.goto(`${BACKEND_ORIGIN}/admin/login`);

  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: /sign in to admin portal/i }).click();

  await page.waitForURL("**/admin/dashboard", { timeout: 15_000 });
  await expect(
    page.getByRole("heading", { level: 1, name: /dashboard|operations/i }).or(
      page.getByText(/bolpur shanti/i).first(),
    ),
  ).toBeVisible();
}

export async function adminFetchJson<T>(
  page: Page,
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<{ status: number; payload: T }> {
  return page.evaluate(
    async ({ path: reqPath, method, body }) => {
      const csrfMatch = document.cookie
        .split(";")
        .map((c) => c.trim())
        .find((c) => c.startsWith("bsf_csrf="));
      const csrfToken = csrfMatch
        ? decodeURIComponent(csrfMatch.slice("bsf_csrf=".length))
        : "";

      const res = await fetch(reqPath, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(method !== "GET" ? { "X-CSRF-Token": csrfToken } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const payload = (await res.json()) as T;
      return { status: res.status, payload };
    },
    {
      path,
      method: options.method ?? "GET",
      body: options.body,
    },
  );
}
