import { expect, test } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import {
  BUYER_OWNER,
  STATE_OWNERS,
  SUP1001,
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  signIn,
} from "./helpers";

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-035 supplier dashboard", () => {
  test("@WF-035 the Owner sees KPIs, verification status, tasks and activity from SUP-05", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    const api = await page.request.get("/api/v1/supplier/dashboard");
    expect(api.status()).toBe(200);
    const data = (await api.json()) as {
      kpis: {
        productsApproved: number;
        newInquiries: number;
        pendingClearance: { amountMinor?: number };
      };
      verification: { progressPercent: number };
    };
    await page.goto("/supplier");
    const dash = page.getByTestId("supplier-dashboard");
    await expect(
      dash.getByRole("heading", { level: 1, name: "Welcome back, Kamal" }),
    ).toBeVisible();
    await expect(dash.getByTestId("kpi-products")).toContainText(
      String(data.kpis.productsApproved),
    );
    await expect(dash.getByTestId("kpi-inquiries")).toContainText(String(data.kpis.newInquiries));
    await expect(dash.getByTestId("kpi-clearance")).toContainText("$");
    const ver = dash.getByTestId("dashboard-verification");
    await expect(ver).toContainText("Verified Exporter (ERC)");
    await expect(ver.getByRole("progressbar", { name: "Documents provided" })).toHaveAttribute(
      "aria-valuenow",
      String(data.verification.progressPercent),
    );
    await expect(ver.getByTestId("dashboard-open-verification")).toHaveAttribute(
      "href",
      "/supplier/verification",
    );
    await expect(dash.getByTestId("dashboard-tasks")).toBeVisible();
    await expect(dash.getByTestId("dashboard-activity")).toBeVisible();
    await expect(dash.getByTestId("dashboard-add-product")).toHaveAttribute(
      "href",
      "/supplier/products/new",
    );
    await expect(page.getByTestId("portal-main")).not.toContainText(/\bM\d\b/);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-035 finance figures are masked for roles without finance access", async ({ page }) => {
    await signIn(page, SUP1001.sales);
    await page.goto("/supplier");
    const dash = page.getByTestId("supplier-dashboard");
    await expect(dash.getByTestId("kpi-clearance")).toContainText("Not available for your role");
    await expect(dash.getByTestId("kpi-clearance")).not.toContainText("$");
    await expectNoAxeViolations(page);
  });

  test("@WF-035 an unfinished registration is the first thing the Owner sees", async ({ page }) => {
    await signIn(page, STATE_OWNERS.notStarted);
    await page.goto("/supplier");
    const dash = page.getByTestId("supplier-dashboard");
    await expect(dash.getByText("Finish your registration").first()).toBeVisible();
    await expect(dash.getByTestId("dashboard-finish-registration")).toHaveAttribute(
      "href",
      "/onboarding/supplier",
    );
    await expect(dash.getByTestId("dashboard-add-product")).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-035 error state with reference and Try Again", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    let fail = true;
    await page.route("**/api/v1/supplier/dashboard", (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "INTERNAL_ERROR", message: "x", requestId: "req-e2e-dash" },
            }),
          })
        : route.continue(),
    );
    await page.goto("/supplier");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your dashboard");
    await expect(err).toContainText("req-e2e-dash");
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByTestId("supplier-dashboard")).toBeVisible();
  });

  test("@WF-035 buyers and signed-out visitors don't reach the supplier dashboard", async ({
    page,
  }) => {
    await page.goto("/supplier");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fsupplier/);
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier");
    await expect(page.getByTestId("supplier-dashboard")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Set Up a Supplier Account" })).toBeVisible();
    // The API refuses too.
    expect((await page.request.get("/api/v1/supplier/dashboard")).status()).toBe(403);
  });
});
