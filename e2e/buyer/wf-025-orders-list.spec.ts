// WF-025 buyer orders list `/buyer/orders` (ORD-05; spec 04 §11; T4-25). Columns ID, items, supplier, placed, total
// (minor units, order currency), status (Disputed chip, D12 late cancel), payment status (null until accepted, CTO D1)
// and shipment ETA; filters status / supplier / placed date and search in the URL; empty and filtered-zero states; the
// error state with Try Again; supplier-only users denied. Export CSV is not built (FF_EXTRA_EXPORTS off, B-38). Every
// order is driven through the real API on new fictional companies (e2e/buyer/m4-order-fixtures.ts). Reached directly:
// the nav link arrives with the M4 switch in T4-36.
import { expect, test, type Page } from "@playwright/test";
import { db, isolateClient } from "../auth/helpers";
import { signInOn } from "../journeys/m3-helpers";
import { expectTableFitsBox } from "../design-system/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { SUPPLIER_OWNER, expectNoAxeViolations, expectNoHorizontalOverflow, signIn } from "../supplier/helpers";
import { buyerCompany, placeOrder, supplierWithProduct, token } from "./m4-order-fixtures";

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

const rowOf = (page: Page, orderId: string) =>
  page
    .locator("tr:visible, li:visible, [role=listitem]:visible")
    .filter({ has: page.locator(`a[href="/buyer/orders/${orderId}"]:visible`) })
    .first();
const visibleLinks = (page: Page) => page.locator('[data-testid="order-link"]:visible');

async function pick(page: Page, field: string, option: RegExp) {
  await page.getByRole("combobox", { name: field }).click();
  await page.getByRole("option", { name: option }).click();
}

test.describe("@WF-025 buyer orders list", () => {
  test("@WF-025 empty state, then rows with every 04 §11 column from the real API (ORD-05)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const tok = token();
    const b = await buyerCompany(`wf025a-${tok.slice(0, 6)}`);
    await signInOn(page, b.owner.email);

    await page.goto("/buyer/orders");
    await expect(page).toHaveTitle("Orders | Tenzen.shop");
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(page.getByTestId("order-empty")).toContainText("No orders yet");
    await expect(page.getByRole("button", { name: /Export CSV/i })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    const s = await supplierWithProduct(`wf025a-${tok.slice(6, 12)}`);
    const pending = await placeOrder(b, s, "pending", { quantity: 600 });
    const transit = await placeOrder(b, s, "in_transit", { quantity: 1000 });

    await page.reload();
    await expect(visibleLinks(page)).toHaveCount(2);
    const pRow = rowOf(page, pending.orderId);
    await expect(pRow).toContainText(pending.orderId);
    await expect(pRow).toContainText(s.product.name);
    await expect(pRow).toContainText(s.companyName);
    await expect(pRow.getByTestId("order-status")).toContainText("Pending Supplier Acceptance");
    // 600 × 1.50 USD (range price: lower bound) = $900.00, from minor units.
    await expect(pRow).toContainText("$900.00");
    // No payment tracking record before the supplier accepts (CTO D1).
    await expect(pRow.getByTestId("order-payment-status")).toContainText("No payment record yet");

    const tRow = rowOf(page, transit.orderId);
    await expect(tRow.getByTestId("order-status")).toContainText("In Transit");
    await expect(tRow.getByTestId("order-payment-status")).toContainText("Awaiting");
    await expect(tRow).toContainText("$1,500.00");
    // Placed date as `24 Nov 2026`.
    await expect(tRow).toContainText(/\d{1,2} [A-Z][a-z]{2} \d{4}/);

    // A Disputed chip from `hasOpenDispute` (BR-ORD-02; disputes are opened in M5, so the flag is set on the row).
    await db.order.update({ where: { publicId: pending.orderId }, data: { hasOpenDispute: true } });
    await page.reload();
    await expect(rowOf(page, pending.orderId).getByTestId("order-status")).toContainText("Disputed");

    await rowOf(page, transit.orderId).locator(`a[href="/buyer/orders/${transit.orderId}"]:visible`).first().click();
    await expect(page).toHaveURL(new RegExp(`/buyer/orders/${transit.orderId}$`));
    await expect(page.getByTestId("order-detail")).toBeVisible();

    await page.goto("/buyer/orders");
    await expect(visibleLinks(page)).toHaveCount(2);
    // UX-1 (T4-43): the placed date sits under the ID and payment under the status; from 1280 (beside the sidebar,
    // M5 UX-2) the table shows the View action without scrolling sideways (Shipment ETA from 1440), narrower the cards do.
    await expect(rowOf(page, transit.orderId).getByTestId("order-date")).toContainText(/^Placed \d{1,2} [A-Z][a-z]{2} \d{4}$/);
    if (page.viewportSize()!.width >= 1280) await expectTableFitsBox(page.getByTestId("table-view"));
    else await expect(page.getByTestId("table-view")).toBeHidden();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // UX-12 (T4-43): a Draft has not been placed; its row shows when it was created.
    const draft = await placeOrder(b, s, "draft", { quantity: 700 });
    await page.reload();
    await expect(rowOf(page, draft.orderId).getByTestId("order-date")).toContainText(/^Created /);
  });

  test("@WF-025 filters by status, supplier, placed date and search live in the URL; filtered-zero and Clear", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`wf025f-${tok.slice(0, 6)}`);
    const s1 = await supplierWithProduct(`wf025f-${tok.slice(6, 12)}`);
    const s2 = await supplierWithProduct(`wf025g-${tok.slice(6, 12)}`);
    const a = await placeOrder(b, s1, "pending");
    const c = await placeOrder(b, s2, "accepted");
    await signInOn(page, b.owner.email);

    await page.goto("/buyer/orders");
    await expect(visibleLinks(page)).toHaveCount(2);

    await pick(page, "Status", /^Accepted/);
    await page.getByTestId("order-filter-apply").click();
    await expect(page).toHaveURL(/status=accepted/);
    await expect(visibleLinks(page)).toHaveCount(1);
    await expect(rowOf(page, c.orderId)).toBeVisible();

    await page.goto("/buyer/orders");
    await expect(visibleLinks(page)).toHaveCount(2);
    await pick(page, "Supplier", new RegExp(s1.companyName));
    await page.getByTestId("order-filter-apply").click();
    await expect(page).toHaveURL(new RegExp(`supplier=${s1.publicId}`));
    await expect(visibleLinks(page)).toHaveCount(1);
    await expect(rowOf(page, a.orderId)).toBeVisible();

    // Search by order id.
    await page.goto(`/buyer/orders?q=${c.orderId}`);
    await expect(page.getByTestId("order-search")).toHaveValue(c.orderId);
    await expect(visibleLinks(page)).toHaveCount(1);
    await expect(rowOf(page, c.orderId)).toBeVisible();

    // Placed date: today is in range; a past range is filtered-zero.
    const today = new Date().toISOString().slice(0, 10);
    await page.goto(`/buyer/orders?from=${today}&to=${today}`);
    await expect(visibleLinks(page)).toHaveCount(2);
    await page.goto("/buyer/orders?from=2020-01-01&to=2020-01-31");
    await expect(page.getByTestId("order-empty")).toContainText("No orders match these filters");
    await expectNoAxeViolations(page);
    await page.getByTestId("order-empty").getByRole("link", { name: "Clear Filters" }).click();
    await expect(page).toHaveURL(/\/buyer\/orders$/);
    await expect(visibleLinks(page)).toHaveCount(2);

    // A start date after the end date is caught before the request.
    await page.getByTestId("order-filter-from").fill("2026-12-10");
    await page.getByTestId("order-filter-to").fill("2026-12-01");
    await expect(page.getByText("Choose a date on or after the start date.")).toBeVisible();
    await expect(page.getByTestId("order-filter-apply")).toBeDisabled();
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-025 load error shows a reference and Try Again recovers; a viewer sees the list", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const tok = token();
    const b = await buyerCompany(`wf025e-${tok.slice(0, 6)}`);
    await signInOn(page, b.viewer.email);
    let fail = true;
    await page.route("**/api/v1/buyer/orders?*", (route) =>
      fail && route.request().url().includes("limit=20")
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            headers: { "x-request-id": "req-wf025-test" },
            body: JSON.stringify({ error: { code: "internal", message: "boom", requestId: "req-wf025-test" } }),
          })
        : route.continue(),
    );
    await page.goto("/buyer/orders");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your orders");
    await expect(err).toContainText("req-wf025-test");
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("load-error")).toHaveCount(0);
    await expect(page.getByTestId("order-empty")).toContainText("No orders yet");
  });

  test("@WF-025 a supplier-only user is denied (buyer.orders.view)", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/buyer/orders");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("order-list")).toHaveCount(0);
    const api = await page.request.get("/api/v1/buyer/orders");
    expect(api.status()).toBe(403);
    await expectNoAxeViolations(page);
  });
});
