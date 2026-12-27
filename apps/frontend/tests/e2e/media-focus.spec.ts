import { expect, test, type Page } from "@playwright/test";
import {
  adminFetchJson,
  BACKEND_ORIGIN,
  loginToAdminPortal,
} from "./helpers/admin-auth";

interface MediaAssetSummary {
  id: string;
  originalFilename: string;
  altText: string;
  focusX: number;
  focusY: number;
  zoom: number;
}

async function uploadFocusFixture(page: Page): Promise<MediaAssetSummary> {
  return page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 240;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Unable to create focus test image.");
    context.fillStyle = "#d9e8e5";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#1e5f5b";
    context.fillRect(16, 148, 128, 92);
    context.fillStyle = "#d39d78";
    context.beginPath();
    context.arc(80, 54, 31, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#263331";
    context.fillRect(51, 18, 58, 13);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Unable to encode focus test image."));
      }, "image/png");
    });
    const form = new FormData();
    form.append("file", blob, "focus-adjust-e2e.png");
    form.append("altText", "E2E focus adjustment portrait");
    form.append("category", "staff");
    const csrf = document.cookie
      .split(";")
      .map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith("bsf_csrf="))
      ?.slice("bsf_csrf=".length);
    if (!csrf) throw new Error("CSRF cookie missing in focus test.");

    const response = await fetch("/api/v1/admin/media", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": decodeURIComponent(csrf) },
      body: form,
    });
    const payload = (await response.json()) as {
      data?: MediaAssetSummary;
      error?: { message?: string };
    };
    if (!response.ok || !payload.data) {
      throw new Error(payload.error?.message ?? "Unable to upload test image.");
    }
    return payload.data;
  });
}

test.describe("Media Library image focus", () => {
  test("adjusts crop and zoom before selecting a staff image", async ({ page }) => {
    await loginToAdminPortal(page);
    const asset = await uploadFocusFixture(page);

    try {
      await page.goto(`${BACKEND_ORIGIN}/admin/staff`);
      await page.getByRole("button", { name: "Add Staff Member" }).click();
      await page.getByRole("button", { name: "Select Photo" }).click();

      const picker = page.getByRole("dialog", {
        name: "Select Portrait from Media Library",
      });
      await expect(picker).toBeVisible();
      await picker
        .getByRole("button", {
          name: `Adjust focus for ${asset.originalFilename}`,
        })
        .click();

      const editor = page.getByRole("dialog", { name: "Adjust image focus" });
      await expect(editor).toBeVisible();
      const horizontal = editor.getByRole("slider", {
        name: "Horizontal image focus",
      });
      const vertical = editor.getByRole("slider", {
        name: "Vertical image focus",
      });
      const zoom = editor.getByRole("slider", { name: "Image zoom" });
      await horizontal.focus();
      await horizontal.press("End");
      await vertical.focus();
      await vertical.press("Home");
      await zoom.focus();
      await zoom.press("End");

      await editor
        .getByRole("button", { name: "Save focus and select" })
        .click();
      await expect(editor).not.toBeVisible();
      await expect(picker).not.toBeVisible();
      await expect(page.getByText(asset.altText, { exact: true })).toBeVisible();

      const updatedList = await adminFetchJson<{ data: MediaAssetSummary[] }>(
        page,
        `/api/v1/admin/media?search=${encodeURIComponent(asset.originalFilename)}&limit=100`,
      );
      expect(updatedList.payload.data.find((item) => item.id === asset.id)).toMatchObject({
        focusX: 100,
        focusY: 0,
        zoom: 3,
      });
    } finally {
      const deleted = await adminFetchJson(page, `/api/v1/admin/media/${asset.id}`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(200);
    }
  });
});
