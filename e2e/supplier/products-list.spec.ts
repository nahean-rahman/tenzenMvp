import { expect, test } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  BUYER_OWNER,
  SUP1001,
  SUPPLIER_OWNER,
  apiCreateCompleteProduct,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  jutebagsCategory,
  originHeader,
  signIn,
  signInFresh,
  tableView,
} from "./helpers";

interface ListBody {
  items: { id: string; status: string }[];
  counts: Record<string, number>;
}

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-038 supplier product list", () => {
  test("@WF-038 the Owner sees status tabs with counts, products and bulk selection (PRD-01)", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    const api = (await (await page.request.get("/api/v1/supplier/products?limit=20")).json()) as ListBody;
    await page.goto("/supplier/products");
    const list = page.getByTestId("product-list");
    await expect(list.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();
    await expect(list.getByTestId("product-summary")).toContainText(`${api.counts.all} listings`);
    await expect(list.getByTestId("product-tab-all")).toContainText(`(${api.counts.all})`);
    await expect(list.getByTestId("product-tab-rejected")).toContainText(`(${api.counts.rejected})`);
    await expect(tableView(page).getByTestId("product-link")).toHaveCount(api.items.length);
    await expect(list.getByTestId("product-add")).toHaveAttribute("href", "/supplier/products/new");
    await expect(list.getByTestId("product-bulk-upload")).toHaveAttribute("href", "/supplier/products/import");
    await expect(tableView(page).getByRole("checkbox", { name: /Select all/ })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-038 tabs filter by status; a rejected row shows its reason and Fix and Resubmit", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    const rejected = (await (
      await page.request.get("/api/v1/supplier/products?status=rejected")
    ).json()) as ListBody;
    await page.goto("/supplier/products");
    await page.getByTestId("product-tab-rejected").click();
    await expect(page.getByTestId("product-tab-rejected")).toHaveAttribute("aria-pressed", "true");
    const view = tableView(page);
    await expect(view.getByTestId("product-link")).toHaveCount(rejected.items.length);
    for (const s of await view.getByTestId("product-status").all()) {
      await expect(s).toHaveAttribute("data-status", "rejected");
    }
    if (rejected.items.length) {
      await expect(view.getByRole("link", { name: /Fix and Resubmit/ }).first()).toBeVisible();
    }
    await expectNoAxeViolations(page);
  });

  // UX-1 (UX review M1): at 375 a rejected card put the reason beside the title and squeezed the name to one
  // character per line. Status and reason now sit under the title, which keeps a readable width.
  test("@WF-038 at 375 a rejected product card keeps a readable title with the reason below it", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products?status=rejected");
    await page.getByTestId("product-tab-rejected").click();
    const cards = page.getByTestId("card-view");
    const reason = cards.getByTestId("product-rejection").first();
    await expect(reason).toBeVisible();
    const card = cards.locator("li").filter({ has: page.getByTestId("product-rejection") }).first();
    const title = card.getByTestId("product-link");
    const titleBox = (await title.boundingBox())!;
    expect(titleBox.width).toBeGreaterThanOrEqual(120);
    // The reason is on its own row under the title, not beside it.
    const reasonBox = (await reason.boundingBox())!;
    expect(reasonBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
    // A readable card, not one letter per line (it was about 900 px tall).
    expect((await card.boundingBox())!.height).toBeLessThan(400);
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-038 filtered-empty state with Clear Filters; empty state for a supplier with no products", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products");
    const search = page.getByTestId("product-search");
    await search.fill("no-such-product-zz-9");
    await search.press("Enter");
    await expect(tableView(page).getByTestId("product-filtered-empty")).toContainText(
      "No products match these filters",
    );
    await expectNoAxeViolations(page);
    await tableView(page).getByRole("button", { name: "Clear Filters" }).click();
    await expect(tableView(page).getByTestId("product-link").first()).toBeVisible();
  });

  test("@WF-038 a supplier without products gets the first-product empty state", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "plist-empty", level: "verified" });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products");
    const empty = page.getByTestId("product-empty");
    await expect(empty).toContainText("No products yet");
    await expect(empty.getByRole("link", { name: "Add Your First Product" })).toHaveAttribute(
      "href",
      "/supplier/products/new",
    );
    await expectNoAxeViolations(page);
  });

  test("@WF-038 journey: bulk submit two complete drafts, then bulk archive (PRD-11)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "plist-bulk", level: "verified" });
    await signInFresh(page, s.owner.email);
    const { sub } = await jutebagsCategory();
    const a = await apiCreateCompleteProduct(page, sub.id, "Bulk Jute Tote A (fictional)");
    const b = await apiCreateCompleteProduct(page, sub.id, "Bulk Jute Tote B (fictional)");
    await page.goto("/supplier/products");
    const view = tableView(page);
    await view.getByRole("checkbox", { name: /Select all/ }).click();
    const bar = page.getByRole("region", { name: "Bulk actions" });
    await expect(bar).toContainText("2 selected");
    await bar.getByTestId("bulk-submit").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Submit Products" }).click();
    await expect(page.getByText("2 products sent for review")).toBeVisible();
    for (const id of [a, b]) {
      const p = await (await page.request.get(`/api/v1/supplier/products/${id}`)).json();
      expect(p.status).toBe("pending_review");
    }
    await expect(view.getByTestId("product-status").first()).toHaveAttribute("data-status", "pending_review");
    // Pending products can't be archived: the bulk result reports it per item.
    await view.getByRole("checkbox", { name: /Select all/ }).click();
    await page.getByRole("region", { name: "Bulk actions" }).getByTestId("bulk-archive").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive Products" }).click();
    await expect(page.getByText("0 of 2 archived")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("@WF-038 Sales can add but not archive, bulk or import; Viewer can't add (UI and API)", async ({ page }) => {
    await signIn(page, SUP1001.sales);
    await page.goto("/supplier/products");
    const list = page.getByTestId("product-list");
    await expect(list.getByTestId("product-add")).toBeVisible();
    await expect(list.getByTestId("product-bulk-upload")).toHaveCount(0);
    await expect(tableView(page).getByRole("checkbox", { name: /Select all/ })).toHaveCount(0);
    const any = (await (await page.request.get("/api/v1/supplier/products?limit=1")).json()) as ListBody;
    const id = any.items[0]?.id ?? "PRD-6302";
    expect(
      (
        await page.request.post("/api/v1/supplier/products/bulk", {
          headers: originHeader(page),
          data: { action: "archive", productIds: [id] },
        })
      ).status(),
    ).toBe(403);
    expect(
      (await page.request.post(`/api/v1/supplier/products/${id}/archive`, { headers: originHeader(page), data: {} })).status(),
    ).toBe(403);
    await page.goto("/supplier/products/import");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await page.context().clearCookies();

    await signIn(page, SUP1001.viewer);
    await page.goto("/supplier/products");
    await expect(page.getByTestId("product-list").getByTestId("product-add")).toHaveCount(0);
    await page.goto("/supplier/products/new");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("@WF-038 error state with reference and Try Again", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    let fail = true;
    await page.route("**/api/v1/supplier/products?*", (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId: "req-e2e-plist" } }),
          })
        : route.continue(),
    );
    await page.goto("/supplier/products");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your products");
    await expect(err).toContainText("req-e2e-plist");
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByTestId("product-list")).toBeVisible();
  });

  test("@WF-038 buyers and signed-out visitors don't reach supplier products", async ({ page }) => {
    await page.goto("/supplier/products");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fsupplier%2Fproducts/);
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/products");
    await expect(page.getByTestId("product-list")).toHaveCount(0);
    expect((await page.request.get("/api/v1/supplier/products")).status()).toBe(403);
  });
});
