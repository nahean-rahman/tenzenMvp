// QA (T1-31): spec 10 loading and error states for the supplier screens that had no state test (WF-036, WF-039,
// WF-041, WF-043, WF-087). While the API is held the page shows its busy skeleton; when the API fails the page shows
// "We couldn't load …" with the request reference and Try Again, which recovers once the API answers. The failure is
// injected in the browser (page.route); server, session and data are real. Read-only on the seed (SUP-1001, PRD-6304),
// so it also runs remotely.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import {
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  signIn,
} from "./helpers";

async function holdFailRecover(
  page: Page,
  o: { path: string; api: RegExp; resource: string; recovered: () => Locator },
) {
  let fail = true;
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route(o.api, async (route) => {
    if (route.request().method() !== "GET" || !fail) return route.fallback();
    await held;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "SERVICE_UNAVAILABLE", message: "x", requestId: "req_qa_states" },
      }),
    });
  });
  await page.goto(o.path);
  await expect(
    page.locator('#main [role="status"][aria-busy="true"]').first(),
    `${o.path} skeleton`,
  ).toBeVisible();
  release();
  const err = page.getByTestId("load-error");
  await expect(err, `${o.path} error`).toContainText(`We couldn't load ${o.resource}`);
  await expect(err).toContainText("req_qa_states");
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
  fail = false;
  await err.getByRole("button", { name: "Try Again" }).click();
  await expect(o.recovered(), `${o.path} recovered`).toBeVisible();
  await expect(page.getByTestId("load-error")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
}

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-036 @WF-039 @WF-041 @WF-043 @WF-087 supplier screen states", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
  });

  test("@WF-036 company profile: skeleton, error with reference, Try Again", async ({ page }) => {
    await holdFailRecover(page, {
      path: "/supplier/company",
      api: /\/api\/v1\/supplier\/company$/,
      resource: "the company profile",
      recovered: () => page.getByRole("heading", { level: 1 }),
    });
  });

  test("@WF-039 product detail: skeleton, error with reference, Try Again", async ({ page }) => {
    await holdFailRecover(page, {
      path: "/supplier/products/PRD-6304",
      api: /\/api\/v1\/supplier\/products\/PRD-6304$/,
      resource: "the product",
      recovered: () => page.getByTestId("product-detail"),
    });
  });

  test("@WF-041 edit product: skeleton, error with reference, Try Again", async ({ page }) => {
    await holdFailRecover(page, {
      path: "/supplier/products/PRD-6304/edit",
      api: /\/api\/v1\/supplier\/products\/PRD-6304$/,
      resource: "the product form",
      recovered: () => page.getByTestId("product-form"),
    });
  });

  test("@WF-043 moderation appeal: skeleton, error with reference, Try Again", async ({ page }) => {
    await holdFailRecover(page, {
      path: "/supplier/products/PRD-6304/appeal",
      api: /\/api\/v1\/supplier\/products\/PRD-6304$/,
      resource: "the moderation decision",
      recovered: () => page.getByRole("heading", { level: 1 }),
    });
  });

  test("@WF-087 resubmission form: skeleton, error with reference, Try Again", async ({ page }) => {
    await holdFailRecover(page, {
      path: "/supplier/verification/resubmit",
      api: /\/api\/v1\/supplier\/verification$/,
      resource: "the resubmission form",
      recovered: () => page.getByRole("heading", { level: 1 }),
    });
  });
});
