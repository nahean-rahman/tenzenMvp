import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  SUP1001,
  SUPPLIER_OWNER,
  apiCreateCompleteProduct,
  createSupplier,
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  jutebagsCategory,
  moderate,
  originHeader,
  pickOption,
  pngFile,
  signIn,
  signInFresh,
  solidPng,
} from "./helpers";

const form = (page: Page) => page.getByTestId("product-form");
const next = (page: Page) => form(page).getByTestId("pf-next").click();

/**
 * Review M1 NF-1: every image in the form's gallery editor loads real pixels (naturalWidth > 0). A freshly uploaded
 * file is not attached or public yet, so the form must use the authorised UPL-05 path, not the public file route.
 */
async function expectFormImagesRendered(page: Page, count: number) {
  const imgs = form(page).getByRole("list", { name: "Product images" }).locator("img");
  await expect(imgs).toHaveCount(count);
  for (let i = 0; i < count; i++) {
    const img = imgs.nth(i);
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth), {
        message: `form image ${i + 1} renders`,
      })
      .toBeGreaterThan(0);
  }
}

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-040 add product", () => {
  test("@WF-040 the four-step form with live preview loads for the Owner", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products/new");
    const f = form(page);
    await expect(f.getByRole("heading", { level: 1, name: "Add New Product" })).toBeVisible();
    await expect(f.getByTestId("product-step")).toHaveText("Basic Info");
    await expect(f.getByTestId("product-preview")).toContainText("Untitled product");
    await f.getByTestId("pf-name").fill("Preview Jute Bag");
    await expect(f.getByTestId("product-preview")).toContainText("Preview Jute Bag");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-040 submitting an empty form lists every missing field; a summary link opens its step", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products/new");
    await form(page).getByTestId("pf-submit").click();
    const summary = form(page).getByTestId("error-summary");
    await expect(summary).toBeVisible();
    await expect(summary.locator('[data-field="name"]')).toBeVisible();
    await expect(summary.locator('[data-field="categoryId"]')).toBeVisible();
    await expect(form(page).getByTestId("pf-name")).toBeFocused();
    await expectNoAxeViolations(page);
  });

  test("@WF-040 journey: add a product with images and submit it → Pending Review", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "padd", level: "verified" });
    const { top, sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/new");
    const f = form(page);
    await f.getByTestId("pf-name").fill("Laminated Jute Shopping Bag (fictional)");
    await pickOption(page, "Category", top.name);
    await pickOption(page, /^Sub-category/, sub.name);
    await f.locator('[contenteditable="true"]').fill("Laminated jute bag with reinforced cotton handles.");
    await f.getByTestId("pf-keyword").fill("jute bag");
    await f.getByTestId("pf-keyword").press("Enter");
    await next(page);
    await expect(f.getByTestId("product-step")).toHaveText("Specifications");
    await next(page);
    await expect(f.getByTestId("product-step")).toHaveText("Pricing & Units");
    await pickOption(page, "Price type", "Price range");
    await f.getByTestId("pf-price-min").fill("1.20");
    await f.getByTestId("pf-price-max").fill("1.65");
    await pickOption(page, "Unit", "pc");
    await f.getByTestId("pf-moq").fill("1000");
    await next(page);
    await expect(f.getByTestId("product-step")).toHaveText("Media & Shipping");
    await f.locator('input[type="file"]').first().setInputFiles([pngFile("a.png"), pngFile("b.png"), pngFile("c.png")]);
    await expect(f.getByRole("list", { name: "Product images" }).getByRole("listitem")).toHaveCount(3);
    await expectFormImagesRendered(page, 3);
    await f.getByTestId("pf-lead-time").fill("30");
    await expect(f.getByTestId("product-preview")).toContainText("$1.20 – $1.65 / pc");
    await f.getByTestId("pf-submit").click();
    await expect(page).toHaveURL(/\/supplier\/products\/PRD-\d+$/);
    const d = page.getByTestId("product-detail");
    await expect(d).toHaveAttribute("data-status", "pending_review");
    const id = /PRD-\d+/.exec(page.url())![0];
    const p = await (await page.request.get(`/api/v1/supplier/products/${id}`)).json();
    expect(p).toMatchObject({
      status: "pending_review",
      priceMin: { amountMinor: 120, currency: "USD" },
      priceMax: { amountMinor: 165, currency: "USD" },
      moq: 1000,
      keywords: ["jute bag"],
    });
    expect(p.images).toHaveLength(3);
    await expectNoAxeViolations(page);
  });

  test("@WF-040 the image rule is shown; a too-small or wrongly shaped image is refused per file (BR-PRD-04)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pimgrule", level: "verified" });
    const { top } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/new");
    const f = form(page);
    await f.getByTestId("pf-name").fill("Image Rule Jute Bag (fictional)");
    await pickOption(page, "Category", top.name);
    for (let i = 0; i < 3; i++) await next(page);
    await expect(f.getByTestId("product-step")).toHaveText("Media & Shipping");
    await expect(f.getByTestId("pf-image-rule")).toHaveText("Square (1:1) or 4:3 photos, at least 800 px on the shortest side.");
    await f.locator('input[type="file"]').first().setInputFiles([
      { name: "tiny.png", mimeType: "image/png", buffer: solidPng(400, 400) },
      { name: "banner.png", mimeType: "image/png", buffer: solidPng(1600, 900) },
      { name: "good.png", mimeType: "image/png", buffer: solidPng(1200, 900) },
    ]);
    // The per-file message shows on the file's row in the upload list (the live region also announces it).
    const uploads = f.getByRole("list", { name: "Uploads" });
    await expect(uploads.getByText("This image is 400×400 px. Product images need at least 800 px on the shortest side.")).toBeVisible();
    await expect(uploads.getByText("This image is 1600×900 px. Product images must be square (1:1) or 4:3 (landscape or portrait).")).toBeVisible();
    await expect(f.getByRole("list", { name: "Product images" }).getByRole("listitem")).toHaveCount(1);
    await expectFormImagesRendered(page, 1);
    await expectNoAxeViolations(page);
  });

  test("@WF-040 Save as Draft needs only name and category; the page becomes the draft's edit page", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pdraft", level: "verified" });
    const { top } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/new");
    await form(page).getByTestId("pf-name").fill("Draft Jute Runner (fictional)");
    await pickOption(page, "Category", top.name);
    await form(page).getByTestId("pf-save-draft").click();
    await expect(page.getByText("Draft saved")).toBeVisible();
    await expect(page).toHaveURL(/\/supplier\/products\/PRD-\d+\/edit$/);
  });

  test("@WF-040 an unverified supplier can save and submit for review (BR-PRD-17)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "punverified" });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    const id = await apiCreateCompleteProduct(page, sub.id, "Unverified Jute Bag (fictional)");
    await page.goto(`/supplier/products/${id}/edit`);
    await expectNoAxeViolations(page);
    // FF_UNVERIFIED_SUPPLIER_LISTING (B-09 approved, BR-PRD-17): an unverified supplier may submit products.
    await form(page).getByTestId("pf-submit").click();
    await expect(page).toHaveURL(new RegExp(`/supplier/products/${id}$`));
    await expect(page.getByTestId("product-detail")).toHaveAttribute("data-status", "pending_review");
    expect((await db.product.findUniqueOrThrow({ where: { publicId: id } })).status).toBe("pending_review");
  });

  test("@WF-040 a Viewer can't add products", async ({ page }) => {
    await signIn(page, SUP1001.viewer);
    await page.goto("/supplier/products/new");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("product-form")).toHaveCount(0);
  });
});

test.describe("@WF-041 edit product", () => {
  test("@WF-041 journey: editing an approved product creates a revision; the live version stays", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pedit", level: "verified" });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    const id = await apiCreateCompleteProduct(page, sub.id, "Live Jute Tote (fictional)");
    const sub1 = await page.request.post(`/api/v1/supplier/products/${id}/submit`, { headers: originHeader(page), data: {} });
    expect(sub1.status(), await sub1.text()).toBe(200);
    await moderate(id, "approved");
    await page.goto(`/supplier/products/${id}/edit`);
    const f = form(page);
    await expect(f.getByRole("heading", { level: 1, name: "Edit Product" })).toBeVisible();
    await expect(f).toContainText("changes to an approved listing go back to review");
    await expect(f.getByTestId("pf-name")).toHaveValue("Live Jute Tote (fictional)");
    await f.getByTestId("pf-name").fill("Live Jute Tote, revised (fictional)");
    // NF-1: the saved images and a newly uploaded one all render in the editor.
    await next(page);
    await next(page);
    await next(page);
    await expect(f.getByTestId("product-step")).toHaveText("Media & Shipping");
    await expectFormImagesRendered(page, 3);
    await f.locator('input[type="file"]').first().setInputFiles([pngFile("d.png")]);
    await expect(f.getByRole("list", { name: "Product images" }).getByRole("listitem")).toHaveCount(4);
    await expectFormImagesRendered(page, 4);
    await f.getByTestId("pf-submit").click();
    await expect(page).toHaveURL(new RegExp(`/supplier/products/${id}$`));
    const d = page.getByTestId("product-detail");
    await expect(d).toHaveAttribute("data-status", "approved");
    await expect(d.getByTestId("product-revision")).toContainText("Your changes are waiting for review");
    // The live listing keeps its name until moderation approves the revision (BR-PRD-03).
    await expect(d.getByRole("heading", { level: 1 })).toHaveText("Live Jute Tote (fictional)");
    const p = await (await page.request.get(`/api/v1/supplier/products/${id}`)).json();
    expect(p.pendingRevision).toMatchObject({ status: "pending_review" });
    expect(p.pendingRevision.snapshot.name).toBe("Live Jute Tote, revised (fictional)");
    const queued = await db.productRevision.findFirstOrThrow({
      where: { product: { publicId: id }, status: "pending_review" },
      select: { id: true, submittedAt: true },
    });
    // FF_PRODUCT_REVISION_REPLACE (B-50 approved, BR-PRD-20): one open revision per product; a further edit updates
    // it and restarts its queue age.
    await page.goto(`/supplier/products/${id}/edit`);
    await expect(page.getByTestId("product-form-locked")).toHaveCount(0);
    await expect(f.getByTestId("pf-name")).toHaveValue("Live Jute Tote, revised (fictional)");
    await f.getByTestId("pf-name").fill("Live Jute Tote, revised twice (fictional)");
    await f.getByTestId("pf-submit").click();
    await expect(page).toHaveURL(new RegExp(`/supplier/products/${id}$`));
    await expect(d.getByTestId("product-revision")).toContainText("Your changes are waiting for review");
    await expect(d.getByRole("heading", { level: 1 })).toHaveText("Live Jute Tote (fictional)");
    const revs = await db.productRevision.findMany({
      where: { product: { publicId: id }, status: { in: ["draft", "pending_review"] } },
      select: { id: true, status: true, submittedAt: true, snapshot: true },
    });
    expect(revs.map((r) => [r.id, r.status])).toEqual([[queued.id, "pending_review"]]);
    expect((revs[0]!.snapshot as { name: string }).name).toBe("Live Jute Tote, revised twice (fictional)");
    expect(revs[0]!.submittedAt!.getTime()).toBeGreaterThan(queued.submittedAt!.getTime());
    await expectNoAxeViolations(page);
  });

  test("@WF-041 a concurrent change shows the ADR-005 conflict banner with Reload", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pconflict", level: "verified" });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    const id = await apiCreateCompleteProduct(page, sub.id, "Conflict Jute Bag (fictional)");
    await page.goto(`/supplier/products/${id}/edit`);
    await expect(form(page).getByTestId("pf-name")).toHaveValue("Conflict Jute Bag (fictional)");
    // Someone else saves first.
    await db.product.update({ where: { publicId: id }, data: { version: { increment: 1 } } });
    await form(page).getByTestId("pf-name").fill("Conflict Jute Bag v2 (fictional)");
    await form(page).getByTestId("pf-save-draft").click();
    // A11Y-14: the banner is a focused, named region rather than role="alert".
    const banner = page.getByRole("region", { name: /Someone else changed this product/ });
    await expect(banner).toBeVisible();
    await expect(banner).toBeFocused();
    await expectNoAxeViolations(page);
    await banner.getByRole("button", { name: /Reload/ }).click();
    await expect(form(page).getByTestId("pf-name")).toHaveValue("Conflict Jute Bag (fictional)");
  });

  test("@WF-041 a product waiting for review can't be edited", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products/PRD-6303"); // pending review (seed)
    await page.goto("/supplier/products/PRD-6303/edit");
    await expect(page.getByTestId("product-form-locked")).toContainText("waiting for review");
    await expectNoAxeViolations(page);
  });

  test("@WF-041 another company's product is not found in the editor", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products/PRD-6307/edit");
    await expect(page.getByTestId("product-not-found")).toBeVisible();
  });
});
