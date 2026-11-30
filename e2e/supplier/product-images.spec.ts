// Review M1 R2: images of a product that is not public yet (pending review) must render for the supplier (WF-039)
// and for the moderator (WF-064). They are served through the authorised UPL-05 path, not the public UPL-09 route
// (which answers 404 until the product is approved). Each test creates its own supplier, product and images.
import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { staffPage } from "../admin/fixtures";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { apiCreateCompleteProduct, createSupplier, jutebagsCategory, originHeader, signInFresh } from "./helpers";

/** Every <img> in `scope` has finished loading real pixels (naturalWidth > 0). */
async function expectImagesRendered(page: Page, testId: string) {
  const imgs = page.getByTestId(testId).locator("img");
  await expect(imgs.first()).toBeVisible();
  const n = await imgs.count();
  expect(n).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < n; i++) {
    const img = imgs.nth(i);
    await expect(img).toHaveAttribute("src", /\/api\/v1\/uploads\/[0-9a-f-]{36}\/content$/);
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth), {
      message: `image ${i + 1} renders`,
    }).toBeGreaterThan(0);
  }
}

async function pendingProduct(page: Page, tag: string) {
  // Verified level is enough to submit; no decided case, so the shared verification queue tabs stay as seeded.
  const s = await createSupplier({ tag, level: "verified" });
  await signInFresh(page, s.owner.email);
  const { sub: category } = await jutebagsCategory(); // a leaf without required attributes
  const id = await apiCreateCompleteProduct(page, category.id, `Review image check ${tag} (fictional)`);
  const submitted = await page.request.post(`/api/v1/supplier/products/${id}/submit`, { headers: originHeader(page), data: {} });
  expect(submitted.status(), await submitted.text()).toBe(200);
  return { s, id };
}

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-039 @WF-064 product images before approval (review M1 R2)", () => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);

  test("@WF-039 the supplier sees the images of a pending product", async ({ page }) => {
    const { id } = await pendingProduct(page, "r2img-sup");
    await page.goto(`/supplier/products/${id}`);
    await expect(page.getByTestId("product-detail")).toHaveAttribute("data-status", "pending_review");
    await expectImagesRendered(page, "product-detail");
    // The public route still refuses the file while the product is not live.
    const src = await page.getByTestId("product-detail").locator("img").first().getAttribute("src");
    const uploadId = /uploads\/([0-9a-f-]{36})\/content/.exec(src!)![1];
    expect((await page.request.get(`/api/v1/files/${uploadId}`)).status()).toBe(404);
  });

  test("@WF-064 the moderator sees the images of the pending listing", async ({ page, browser }) => {
    const supplierPage = await browser.newPage({ baseURL: test.info().project.use.baseURL });
    const { id } = await pendingProduct(supplierPage, "r2img-mod");
    await supplierPage.close();
    await staffPage(page, ["moderator"], "r2img");
    await page.goto(`/admin/moderation/${id}`);
    await expect(page.getByRole("heading", { level: 1, name: `Moderation — ${id}` })).toBeVisible();
    await expectImagesRendered(page, "listing");
  });
});
