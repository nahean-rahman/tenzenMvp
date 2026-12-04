// Spec 10 loading and error states for every M1 admin screen in this lane (WF-059, WF-060, WF-061, WF-063, WF-064,
// WF-065, WF-066, WF-090): while the API is slow the page shows its skeleton; when it fails the page shows the error
// with the request reference and Try Again, which recovers once the API answers again. The failure is injected in the
// browser (page.route); the server and data are real.
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { loaded, makeBuyer, makePendingProduct, ready, staffPage } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

async function failThenRecover(page: Page, path: string, api: RegExp, after: () => Promise<void>) {
  let fail = true;
  let gate: () => void = () => {};
  const held = new Promise<void>((r) => (gate = r));
  await page.route(api, async (route) => {
    if (route.request().method() !== "GET" || !fail) return route.fallback();
    await held; // keep the first response pending so the skeleton is observable
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "boom", requestId: "req_e2e_admin" } }),
    });
  });
  await page.goto(path);
  await ready(page);
  await expect(page.getByTestId("page-loading").first()).toBeVisible();
  gate();
  const err = page.getByTestId("load-error").first();
  await expect(err).toBeVisible();
  await expect(err).toContainText("req_e2e_admin");
  await expectNoAxeViolations(page);
  await expectNoHorizontalOverflow(page);
  fail = false;
  await err.getByRole("button", { name: "Try Again" }).click();
  await loaded(page);
  await expect(page.getByTestId("load-error")).toHaveCount(0);
  await after();
}

test.describe("@WF-059 @WF-060 @WF-061 @WF-063 @WF-064 @WF-065 @WF-066 @WF-090 loading and error states", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-059 @WF-061 @WF-063 @WF-066 @WF-090 list screens show the skeleton, then the error with reference and Try Again", async ({ page }) => {
    await staffPage(page, ["super_admin"]);
    const lists: [string, RegExp, string][] = [
      ["/admin/users", /\/api\/v1\/admin\/users\?/, "User Management"],
      ["/admin/suppliers", /\/api\/v1\/admin\/suppliers\?/, "Supplier Management"],
      ["/admin/moderation", /\/api\/v1\/admin\/moderation\/queue/, "Product Moderation Queue"],
      ["/admin/categories/hs-codes", /\/api\/v1\/admin\/hs-codes\?/, "HS Code Mapping"],
      ["/admin/settings/verification", /\/api\/v1\/admin\/flag-rules/, "Automated Flagging Rules"],
    ];
    for (const [path, api, title] of lists) {
      await failThenRecover(page, path, api, async () => {
        await expect(page.getByRole("heading", { level: 1, name: title }), path).toBeVisible();
      });
      await page.unrouteAll({ behavior: "wait" });
    }
  });

  test("@WF-060 @WF-064 detail screens show the skeleton, then the error with reference and Try Again", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["super_admin"]);
    const buyer = await makeBuyer("states");
    const { product } = await makePendingProduct("states");
    await failThenRecover(page, `/admin/users/${buyer.id}`, new RegExp(`/api/v1/admin/users/${buyer.id}$`), async () => {
      await expect(page.getByRole("heading", { level: 1, name: buyer.name })).toBeVisible();
    });
    await page.unrouteAll({ behavior: "wait" });
    await failThenRecover(
      page,
      `/admin/moderation/${product.publicId}`,
      new RegExp(`/api/v1/admin/moderation/products/${product.publicId}$`),
      async () => {
        await expect(page.getByRole("heading", { level: 1, name: `Moderation — ${product.publicId}` })).toBeVisible();
      },
    );
  });

  test("@WF-065 the category tree shows its error with Try Again", async ({ page }) => {
    await staffPage(page, ["moderator"]);
    let fail = true;
    await page.route(/\/api\/v1\/admin\/categories$/, (route) =>
      fail && route.request().method() === "GET"
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "boom", requestId: "req_e2e_tree" } }),
          })
        : route.fallback(),
    );
    await page.goto("/admin/categories");
    await ready(page);
    const err = page.getByTestId("load-error");
    await expect(err).toBeVisible();
    await expect(err).toContainText("req_e2e_tree");
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByRole("tree", { name: "Category tree" })).toBeVisible();
  });
});
