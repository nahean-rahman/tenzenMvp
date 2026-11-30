// UX-21 / UX-22 / UX-24 (M1 UX review, round 2): supplier console screens follow the width of the content area beside
// the sidebar (main is a CSS container), not the viewport. At 768 px that area is about 450 px wide.
import { expect, test } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { expectTableFitsBox, expectUsableInput, expectWithin } from "../design-system/helpers";
import {
  SUPPLIER_OWNER,
  createSupplier,
  expectNoHorizontalOverflow,
  pickOption,
  pngFile,
  signIn,
  signInFresh,
} from "./helpers";

const AT_768 = "chromium-768";

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("supplier console at 768 px (content beside the sidebar)", () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== AT_768, "checks the 768 px layout");
    await page.setViewportSize({ width: 768, height: 900 });
  });

  test("@WF-038 the product search is usable and products are cards, not a squeezed table", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products");
    const cards = page.getByTestId("card-view");
    await expect(cards.getByTestId("product-link").first()).toBeVisible();
    await expect(page.getByTestId("table-view")).toBeHidden();
    await expectUsableInput(page.getByTestId("product-search"));
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-037 the invite email is usable and the permissions table shows every role without scrolling", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/settings/team");
    await expect(page.getByRole("heading", { level: 1, name: "Team & Access" })).toBeVisible();
    await expectUsableInput(page.getByTestId("team-invite-email"));
    // The Send Invite button stays inside the invite card.
    const form = page.getByTestId("team-invite-form");
    await expectWithin(form.getByTestId("team-invite-send"), form);
    // UX-22: every role (Viewer is the last) is on screen, not behind a sideways scroll.
    const matrix = page.getByTestId("role-matrix");
    const region = matrix.getByRole("region", { name: "Role permissions table" });
    expect(await region.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const viewer = matrix.locator('[data-role="viewer"]').first();
    await expect(viewer).toBeVisible();
    await expect(viewer).toContainText("Viewer");
    await expectWithin(viewer, matrix);
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-042 the image step sits before the CSV, keeps one list and its buttons inside the card", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pimport-768", level: "verified" });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/import");
    await pickOption(page, "Category for these products", /Jute Bags$/);
    const panel = page.getByTestId("import-images");
    // UX-27: the image card comes before the CSV upload, and the stepper names the step.
    const csv = page.getByTestId("import-upload");
    expect((await panel.boundingBox())!.y).toBeLessThan((await csv.boundingBox())!.y);
    await expect(page.getByRole("region", { name: "Progress" })).toContainText("Upload Images");
    await panel
      .getByTestId("import-images-upload")
      .locator('input[type="file"]')
      .setInputFiles([pngFile("w768-1.png"), pngFile("w768-2.png"), pngFile("w768-3.png")]);
    await expect(panel.getByTestId("import-image-ref")).toHaveCount(3);
    // One list: each reference sits in the upload list's own row for that file.
    const uploads = panel.getByRole("list", { name: "Uploads: product images" });
    await expect(uploads.getByTestId("import-image-ref")).toHaveCount(3);
    await expect(panel.getByRole("list")).toHaveCount(1);
    await expectUsableInput(panel.getByTestId("import-images-row-value"));
    await expectWithin(panel.getByTestId("import-images-copy-all"), panel);
    await expectWithin(panel.getByTestId("import-images-clear"), panel);
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("supplier product list at 1280 px", () => {
  test("@WF-038 every column fits: status badges are not covered by the actions column (UX-24)", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "chromium-1280", "checks the 1280 px layout");
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products");
    const table = page.getByTestId("table-view");
    await expect(table.getByTestId("product-link").first()).toBeVisible();
    expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    // Each status badge is on top at its right end (nothing sticky covers it).
    const statuses = table.getByTestId("product-status");
    const n = await statuses.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const badge = statuses.nth(i).locator("[data-tone]").first();
      const uncovered = await badge.evaluate((el) => {
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.right - 3, r.top + r.height / 2);
        return hit !== null && el.contains(hit);
      });
      expect(uncovered, `status badge ${i + 1} is fully visible`).toBe(true);
    }
  });
});

// UX-34 (M1 UX review, round 3): the same check as the admin tables at both desktop widths.
test.describe("supplier product list at 1280 and 1440 px", () => {
  test("@WF-038 the table does not scroll sideways and each row's last action is inside the table box", async ({
    page,
  }, info) => {
    test.skip(!["chromium-1280", "chromium-1440"].includes(info.project.name), "checks the 1280 and 1440 px layouts");
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products");
    const table = page.getByTestId("table-view");
    await expect(table.getByTestId("product-link").first()).toBeVisible();
    await expectTableFitsBox(table);
    await expectNoHorizontalOverflow(page);
  });
});
