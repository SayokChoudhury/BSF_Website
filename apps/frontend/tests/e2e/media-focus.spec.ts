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

async function uploadFocusFixture(
  page: Page,
  width = 160,
  height = 240,
): Promise<MediaAssetSummary> {
  return page.evaluate(async ({ width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Unable to create focus test image.");
    context.fillStyle = "#d9e8e5";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#1e5f5b";
    context.fillRect(0, Math.round(height * 0.62), width, Math.round(height * 0.38));
    context.fillStyle = "#d39d78";
    context.beginPath();
    context.arc(width / 2, height * 0.23, Math.min(width, height) * 0.13, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#263331";
    context.fillRect(width * 0.32, height * 0.1, width * 0.36, height * 0.05);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Unable to encode focus test image."));
      }, "image/png");
    });
    const form = new FormData();
    form.append("file", blob, `focus-adjust-e2e-${width}x${height}.png`);
    form.append("altText", `E2E focus adjustment ${width}x${height}`);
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
  }, { width, height });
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
      // A portrait image in the default landscape preview only has vertical
      // overflow. Zooming introduces overflow on both axes and must enable both.
      await expect(horizontal).toBeDisabled();
      await expect(vertical).toBeEnabled();
      const previewRatio = editor.getByRole("combobox", { name: "Preview crop ratio" });
      await previewRatio.selectOption("tall");
      await expect(horizontal).toBeEnabled();
      await expect(vertical).toBeDisabled();
      await previewRatio.selectOption("wide");
      await expect(horizontal).toBeDisabled();
      await expect(vertical).toBeEnabled();
      await zoom.focus();
      await zoom.press("End");
      await expect(horizontal).toBeEnabled();
      await expect(vertical).toBeEnabled();

      // The preview must actually move on both axes after zoom. Merely enabling
      // the sliders is insufficient: object-position alone cannot pan an axis
      // that had no natural object-fit overflow before zooming.
      const previewImage = editor.locator('img[alt^="Crop preview for"]');
      const centeredTransform = await previewImage.evaluate(
        (image) => getComputedStyle(image).transform,
      );

      // Dragging the image itself must also pan both axes while zoomed.
      const previewFrame = editor.getByTestId("media-focus-preview-frame");
      const frameBox = await previewFrame.boundingBox();
      expect(frameBox).not.toBeNull();
      if (!frameBox) throw new Error("Media focus preview frame is not measurable.");
      await page.mouse.move(
        frameBox.x + frameBox.width / 2,
        frameBox.y + frameBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        frameBox.x + frameBox.width * 0.6,
        frameBox.y + frameBox.height * 0.6,
      );
      await page.mouse.up();
      const draggedTransform = await previewImage.evaluate(
        (image) => getComputedStyle(image).transform,
      );
      expect(draggedTransform).not.toBe(centeredTransform);

      await horizontal.focus();
      await horizontal.press("End");
      const horizontallyMovedTransform = await previewImage.evaluate(
        (image) => getComputedStyle(image).transform,
      );
      expect(horizontallyMovedTransform).not.toBe(centeredTransform);

      await vertical.focus();
      await vertical.press("Home");
      const verticallyMovedTransform = await previewImage.evaluate(
        (image) => getComputedStyle(image).transform,
      );
      expect(verticallyMovedTransform).not.toBe(horizontallyMovedTransform);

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

  test("exposes the correct focus axis for landscape and portrait crops", async ({ page }) => {
    await loginToAdminPortal(page);
    const asset = await uploadFocusFixture(page, 1672, 941);

    try {
      await page.goto(`${BACKEND_ORIGIN}/admin/staff`);
      await page.getByRole("button", { name: "Add Staff Member" }).click();
      await page.getByRole("button", { name: "Select Photo" }).click();
      const picker = page.getByRole("dialog", { name: "Select Portrait from Media Library" });
      await picker.getByRole("button", {
        name: `Adjust focus for ${asset.originalFilename}`,
      }).click();

      const editor = page.getByRole("dialog", { name: "Adjust image focus" });
      const horizontal = editor.getByRole("slider", { name: "Horizontal image focus" });
      const vertical = editor.getByRole("slider", { name: "Vertical image focus" });
      await expect(horizontal).toBeEnabled();
      await expect(vertical).toBeDisabled();

      await editor.getByRole("combobox", { name: "Preview crop ratio" }).selectOption("banner");
      await expect(horizontal).toBeDisabled();
      await expect(vertical).toBeEnabled();

      await editor.getByRole("combobox", { name: "Preview crop ratio" }).selectOption("portrait");
      await expect(horizontal).toBeEnabled();
      await expect(vertical).toBeDisabled();
    } finally {
      const deleted = await adminFetchJson(page, `/api/v1/admin/media/${asset.id}`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(200);
    }
  });

});
