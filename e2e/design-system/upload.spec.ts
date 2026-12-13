import { expect, test, type FileChooser } from "@playwright/test";
import { SG, expectNoAxeViolations } from "./helpers";

const URL = `${SG}/components`;
const MB = 1024 * 1024;

test.describe("@WF-120 file upload library", () => {
  test("@WF-120 rejects a document over 20 MB and an unsupported type with clear messages", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#wf-120");
    await expect(s).toContainText("images up to 10 MB, documents up to 20 MB");
    await s.locator('input[type="file"]').setInputFiles([
      {
        name: "huge-catalogue.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.alloc(20 * MB + 1),
      },
      { name: "certificate-scan.tiff", mimeType: "image/tiff", buffer: Buffer.from("tiff") },
    ]);
    const list = s.getByRole("list", { name: "Uploads" });
    const big = list.getByRole("listitem").filter({ hasText: "huge-catalogue.pdf" });
    await expect(big).toHaveAttribute("data-status", "rejected");
    await expect(big).toContainText("The limit for documents is 20 MB");
    const tiff = list.getByRole("listitem").filter({ hasText: "certificate-scan.tiff" });
    await expect(tiff).toContainText("Unsupported type. Use JPG, PNG, WebP or PDF.");
  });

  test("@WF-120 rejects an image over 10 MB", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-120");
    await s
      .locator('input[type="file"]')
      .setInputFiles({
        name: "factory-weaving.jpg",
        mimeType: "image/jpeg",
        buffer: Buffer.alloc(10 * MB + 1),
      });
    await expect(s.getByRole("listitem").filter({ hasText: "factory-weaving.jpg" })).toContainText(
      "The limit for images is 10 MB",
    );
  });

  test("@WF-120 uploads a valid file with progress, then offers remove", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-120");
    await s
      .locator('input[type="file"]')
      .setInputFiles({
        name: "jute-bag-front.png",
        mimeType: "image/png",
        buffer: Buffer.alloc(1024),
      });
    const item = s.getByRole("listitem").filter({ hasText: "jute-bag-front.png" });
    await expect(item).toHaveAttribute("data-status", "done");
    await expect(item).toContainText("Uploaded");
    await item.getByRole("button", { name: "Remove jute-bag-front.png" }).click();
    await expect(item).toHaveCount(0);
  });

  test("@WF-120 failed upload shows the error and can be retried", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-120");
    await s
      .locator('input[type="file"]')
      .setInputFiles({
        name: "fail-report.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.alloc(2048),
      });
    const item = s.getByRole("listitem").filter({ hasText: "fail-report.pdf" });
    await expect(item).toHaveAttribute("data-status", "error");
    await expect(item).toContainText("The server could not store this file");
    await item.getByRole("button", { name: "Retry" }).click();
    await expect(item).toHaveAttribute("data-status", "error");
  });

  test("@WF-120 browse button is keyboard operable and drag-drop zone exists", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-120");
    await expect(s.getByTestId("dropzone")).toBeVisible();
    const browse = s.getByRole("button", { name: "Browse Files" });
    // Enter must reach the hydrated button with focus on it. On staging the style guide page can still be settling
    // (hydration, focus moved by a late render), so a press can be lost: focus, check focus, press, and retry until
    // the chooser opens (staging runs at 768 / 1280 / 1440 px timed out on a single attempt).
    let chooser: FileChooser | undefined;
    await expect(async () => {
      await browse.focus();
      await expect(browse).toBeFocused({ timeout: 1_000 });
      [chooser] = await Promise.all([
        page.waitForEvent("filechooser", { timeout: 3_000 }),
        page.keyboard.press("Enter"),
      ]);
    }).toPass({ timeout: 20_000 });
    expect(chooser?.isMultiple()).toBe(true);
  });

  test("@WF-120 has no axe violations", async ({ page }) => {
    await page.goto(URL);
    await expectNoAxeViolations(page, "#wf-120");
  });
});
