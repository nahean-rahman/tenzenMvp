// M4 QA buyer screen audit (T4-38): the gaps the builder specs left in the spec 10 states.
//   - WF-025 orders list, WF-026 order detail, WF-027 shipment detail and the /buyer/shipments list (D9): the LOADING
//     state (the API held open) and then the content once it answers. All four announce it through the shared
//     LoadingRegion (the two detail skeletons since A11Y-01 / QA M4 S2, T4-43).
//   - WF-095 confirm delivery from Delivered (not yet confirmed) by a Manager: a server failure keeps the dialog open
//     with the reason and the reference; another member confirming meanwhile turns the retry into 409 "already
//     confirmed" with the order reloaded; one confirmation and one Pending Clearance move in the database.
// Orders are driven through the real API on new fictional companies.
import { expect, test, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db, isolateClient } from "../auth/helpers";
import { apiSession, signInOn } from "../journeys/m3-helpers";
import { recordFullReceipt } from "../journeys/trade";
import { NEEDS_DB, REMOTE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../supplier/helpers";
import { buyerCompany, placeOrder, supplierWithProduct, token } from "./m4-order-fixtures";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

/** Holds every GET matching `pattern` until `release()` is called; later requests pass straight through. */
async function holdApi(page: Page, pattern: RegExp) {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  let held = true;
  await page.route(pattern, async (route: Route) => {
    if (held && route.request().method() === "GET") await gate;
    await route.continue();
  });
  return () => {
    held = false;
    release();
  };
}

test.describe("@WF-025 @WF-026 @WF-027 buyer order and shipment pages: loading state", () => {
  test("@WF-025 @WF-026 @WF-027 each page shows its loading state while the API is pending, then the content", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`m4bqa-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`m4bqa-${tok.slice(6, 12)}`);
    const { orderId, shipmentId } = await placeOrder(b, s, "in_transit");
    await signInOn(page, b.manager.email);

    // WF-025 list: an announced status region, then the row.
    let release = await holdApi(page, /\/api\/v1\/buyer\/orders\?/);
    await page.goto("/buyer/orders");
    await expect(page.getByRole("status").filter({ hasText: "Loading your orders" })).toBeAttached();
    release();
    await expect(page.getByTestId("order-list")).toContainText(orderId);
    await expect(page.getByRole("status").filter({ hasText: "Loading your orders" })).toHaveCount(0);
    await page.unrouteAll({ behavior: "wait" });

    // WF-026 detail: the skeleton, then the order.
    release = await holdApi(page, new RegExp(`/api/v1/buyer/orders/${orderId}$`));
    await page.goto(`/buyer/orders/${orderId}`);
    await expect(page.getByTestId("order-loading")).toBeVisible();
    // A11Y-01: a labelled, busy status region announces the load.
    const orderBusy = page.getByTestId("order-loading").getByRole("status");
    await expect(orderBusy).toHaveText("Loading the order");
    await expect(orderBusy).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("order-detail")).toHaveCount(0);
    release();
    await expect(page.getByTestId("order-detail")).toBeVisible();
    await expect(page.getByTestId("order-loading")).toHaveCount(0);
    await expect(page.getByTestId("order-status")).toContainText("In Transit");
    await page.unrouteAll({ behavior: "wait" });

    // /buyer/shipments list (D9): an announced status region, then the row.
    release = await holdApi(page, /\/api\/v1\/buyer\/shipments\?/);
    await page.goto("/buyer/shipments");
    await expect(page.getByRole("status").filter({ hasText: "Loading your shipments" })).toBeAttached();
    release();
    await expect(page.getByTestId("shipment-list")).toContainText(shipmentId!);
    await page.unrouteAll({ behavior: "wait" });

    // WF-027 detail: the skeleton, then the tracker.
    release = await holdApi(page, new RegExp(`/api/v1/buyer/shipments/${shipmentId}$`));
    await page.goto(`/buyer/shipments/${shipmentId}`);
    await expect(page.getByTestId("shipment-loading")).toBeVisible();
    const shipmentBusy = page.getByTestId("shipment-loading").getByRole("status");
    await expect(shipmentBusy).toHaveText("Loading the shipment");
    await expect(shipmentBusy).toHaveAttribute("aria-busy", "true");
    release();
    await expect(page.getByTestId("shipment-detail")).toBeVisible();
    await expect(page.getByTestId("shipment-loading")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-095 confirm delivery: failures", () => {
  test("@WF-095 @WF-026 from Delivered: a server error keeps the dialog with the reference; a teammate's confirmation meanwhile turns the retry into 'already confirmed'", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`m4bqc-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`m4bqc-${tok.slice(6, 12)}`);
    const { orderId, shipmentId } = await placeOrder(b, s, "in_transit");
    // The supplier records Delivered (SSHP-05): the order is Delivered and not yet confirmed (BR-ORD-14).
    const sup = await apiSession(s.owner.email);
    const ev = await sup.post(`/api/v1/supplier/shipments/${shipmentId}/events`, {
      headers: { "idempotency-key": randomUUID() },
      data: { status: "delivered", occurredAt: new Date().toISOString() },
    });
    expect(ev.status(), await ev.text()).toBe(201);
    await sup.dispose();
    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS): Finance has recorded the full receipt (PAY-03), so the confirmation
    // below moves the payment to Pending Clearance.
    expect((await recordFullReceipt(orderId)).status).toBe("received");

    await signInOn(page, b.manager.email);
    await page.goto(`/buyer/orders/${orderId}`);
    await expect(page.getByTestId("order-detail")).toBeVisible();
    await expect(page.getByTestId("order-status")).toContainText("Delivered");
    await expect(page.getByTestId("delivery-confirmed")).toHaveCount(0);

    // 1. A server failure: the dialog stays open with an alert that carries the reference; nothing is written.
    let fail = true;
    await page.route(`**/api/v1/buyer/orders/${orderId}/confirm-delivery`, (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "boom", requestId: "req_m4qa_095" } }),
          })
        : route.continue(),
    );
    await page.getByTestId("order-confirm-delivery").click();
    const d = page.getByRole("alertdialog", { name: new RegExp(`Confirm delivery of ${orderId}`) });
    await expect(d).toBeVisible();
    await d.getByRole("radio", { name: "Good" }).click();
    await d.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(d.getByRole("alert")).toContainText("req_m4qa_095");
    await expect(d).toBeVisible();
    await expect(d.getByRole("radio", { name: "Good" })).toBeChecked();
    expect((await db.order.findUniqueOrThrow({ where: { publicId: orderId } })).deliveryConfirmedAt).toBeNull();
    await expectNoAxeViolations(page);

    // 2. The Owner confirms from another session meanwhile; the Manager's retry is a 409 with a clear message.
    const owner = await apiSession(b.owner.email);
    const conf = await owner.post(`/api/v1/buyer/orders/${orderId}/confirm-delivery`, {
      headers: { "idempotency-key": randomUUID() },
      data: { condition: "good" },
    });
    expect(conf.status(), await conf.text()).toBe(200);
    await owner.dispose();
    fail = false;
    await d.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(d.getByRole("alert")).toContainText(/already confirmed|changed meanwhile/);
    await d.getByRole("button", { name: "Go Back" }).click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId("delivery-confirmed")).toBeVisible();
    await expect(page.getByTestId("order-confirm-delivery")).toHaveCount(0);
    await expect(page.getByTestId("order-payment-status")).toContainText("Pending Clearance");

    // Exactly one confirmation and one payment move.
    const row = await db.order.findUniqueOrThrow({ where: { publicId: orderId }, select: { id: true, autoConfirmed: true } });
    expect(row.autoConfirmed).toBe(false);
    const audit = await db.auditLog.findMany({ where: { entityId: row.id, action: "order.delivery_confirmed" } });
    expect(audit).toHaveLength(1);
    const pays = await db.payment.findMany({ where: { orderId: row.id }, select: { status: true } });
    expect(pays.map((p) => p.status)).toEqual(["pending_clearance"]);
    await expectNoHorizontalOverflow(page);
  });
});
