// WF-027 shipment tracking `/buyer/shipments/:id` (BSHP-01/02, ORD-08 link) and the `/buyer/shipments` list (BSHP-03,
// CTO D9; T4-27). The tracker shows status, carrier, tracking number with the carrier link, route, ETA and the events
// recorded by the supplier; "updated by the supplier and Tenzen operations" stands in for a carrier feed (D-02); Delayed
// shows the reason and new ETA; Missing tracking offers Remind supplier to owners and managers only; Confirm Delivery
// leads to the order's delivery view (WF-095); there is no buyer "Report Delay" (05 §11). The list has tabs with the
// server's counts, search, empty / filtered-zero / error states. Shipments are created by the supplier through the real
// API on new fictional companies.
import { expect, test, type Page } from "@playwright/test";
import { db, isolateClient } from "../auth/helpers";
import { signInOn } from "../journeys/m3-helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { SUPPLIER_OWNER, expectNoAxeViolations, expectNoHorizontalOverflow, signIn } from "../supplier/helpers";
import { buyerCompany, placeOrder, reportDelay, supplierWithProduct, token } from "./m4-order-fixtures";

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

async function openShipment(page: Page, id: string) {
  await page.goto(`/buyer/shipments/${id}`);
  await expect(page.getByTestId("shipment-detail")).toBeVisible();
}
const shipmentLinks = (page: Page) => page.locator('[data-testid="shipment-link"]:visible');

test.describe("@WF-027 shipment tracking", () => {
  test("@WF-027 in transit: tracker, events, carrier link, manual-tracking note; Confirm Delivery leads to the order (ORD-08 view)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const tok = token();
    const b = await buyerCompany(`wf027t-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf027t-${tok.slice(6, 12)}`);
    const { orderId, shipmentId } = await placeOrder(b, s, "in_transit");
    await signInOn(page, b.owner.email);

    await openShipment(page, shipmentId!);
    await expect(page).toHaveTitle(`${shipmentId} · Shipment tracking | Tenzen.shop`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(shipmentId!);
    const tracker = page.getByTestId("shipment-tracker");
    await expect(tracker).toContainText("In Transit");
    await expect(tracker).toContainText("Maersk");
    await expect(tracker).toContainText(/MAEU\d+/);
    await expect(tracker).toContainText("Chattogram, BD");
    await expect(tracker).toContainText("Hamburg, DE");
    const events = tracker.getByRole("list", { name: "Tracking events" });
    // Created in Ready (D4), then Picked Up, Departed and In Transit recorded by the supplier.
    await expect(events.getByRole("listitem")).toHaveCount(4);
    await expect(events).toContainText("Transshipment, Colombo");
    await expect(tracker).toContainText(
      "Tracking events are updated by the supplier and Tenzen operations. Live carrier feeds are not part of V1.",
    );
    await expect(page.getByRole("button", { name: /Report Delay/i })).toHaveCount(0);
    await expect(page.getByTestId("shipment-remind")).toHaveCount(0);
    await expect(page.getByTestId("shipment-missing-tracking")).toHaveCount(0);
    await expect(page.getByTestId("shipment-documents")).toContainText("No shipment documents yet");
    await expect(page.locator('[data-testid="shipment-detail"] [data-variant="primary"]')).toHaveCount(1);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("shipment-confirm-delivery").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/orders/${orderId}#delivery$`));
    await expect(page.getByTestId("delivery-confirmation")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Delivery" })).toBeFocused();
    await expect(page.getByTestId("order-confirm-delivery")).toBeVisible();
  });

  test("@WF-027 missing tracking: the owner reminds the supplier (BSHP-02); a viewer cannot; delayed shows reason and new ETA", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`wf027m-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf027m-${tok.slice(6, 12)}`);
    const { shipmentId } = await placeOrder(b, s, "shipped", { tracking: false });

    await signInOn(page, b.viewer.email);
    await openShipment(page, shipmentId!);
    await expect(page.getByTestId("shipment-missing-tracking")).toContainText("hasn't added tracking yet");
    await expect(page.getByTestId("shipment-remind")).toHaveCount(0);
    await expect(page.getByTestId("shipment-confirm-delivery")).toHaveCount(0);
    const denied = await page.request.post(`/api/v1/buyer/shipments/${shipmentId}/remind-supplier`, {
      headers: { origin: new URL(page.url()).origin },
      data: {},
    });
    expect(denied.status()).toBe(403);

    await page.context().clearCookies();
    await signInOn(page, b.owner.email);
    await openShipment(page, shipmentId!);
    await expect(page.getByTestId("shipment-tracker")).toContainText(/Missing tracking/i);
    await expectNoAxeViolations(page);
    await page.getByTestId("shipment-remind").click();
    await expect(page.getByTestId("shipment-notice")).toContainText("Reminder sent");
    await expect(page.getByTestId("shipment-notice")).toContainText(s.companyName);
    const notices = await db.notification.count({
      where: { userId: s.owner.id, data: { path: ["shipmentId"], equals: shipmentId! } },
    });
    expect(notices).toBeGreaterThan(0);

    await reportDelay(s, shipmentId!);
    await page.reload();
    const delayed = page.getByTestId("shipment-delayed");
    await expect(delayed).toContainText("This shipment is delayed");
    await expect(delayed).toContainText("Port congestion");
    await expect(delayed).toContainText(/New ETA \d{1,2} [A-Z][a-z]{2} \d{4}/);
    await expect(page.getByTestId("shipment-tracker")).toContainText("Delayed");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-027 another company's shipment is not found; malformed id 404; supplier-only denied; load error recovers", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const tok = token();
    const b = await buyerCompany(`wf027x-${tok.slice(0, 6)}`);
    const other = await buyerCompany(`wf027y-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf027x-${tok.slice(6, 12)}`);
    const { shipmentId } = await placeOrder(b, s, "ready");

    await signInOn(page, other.owner.email);
    await page.goto(`/buyer/shipments/${shipmentId}`);
    await expect(page.getByTestId("shipment-not-found")).toContainText("Shipment not found");
    const res = await page.goto("/buyer/shipments/not-a-shipment");
    expect(res?.status()).toBe(404);

    await page.context().clearCookies();
    await signInOn(page, b.owner.email);
    let fail = true;
    await page.route(`**/api/v1/buyer/shipments/${shipmentId}`, (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "internal", message: "boom", requestId: "req-wf027-test" } }),
          })
        : route.continue(),
    );
    await page.goto(`/buyer/shipments/${shipmentId}`);
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load this shipment");
    await expect(err).toContainText("req-wf027-test");
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("shipment-detail")).toBeVisible();
    await expect(page.getByTestId("shipment-tracker")).toContainText("Ready");

    await page.context().clearCookies();
    await signIn(page, SUPPLIER_OWNER);
    for (const path of ["/buyer/shipments", `/buyer/shipments/${shipmentId}`]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("shipment-detail")).toHaveCount(0);
      await expect(page.getByTestId("shipment-list")).toHaveCount(0);
    }
    expect((await page.request.get("/api/v1/buyer/shipments")).status()).toBe(403);
  });
});

test.describe("@WF-027 shipments list (D9)", () => {
  test("@WF-027 empty, then tabs with server counts, search, filtered-zero and row links (BSHP-03)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`wf027l-${tok.slice(0, 6)}`);
    await signInOn(page, b.viewer.email);
    await page.goto("/buyer/shipments");
    await expect(page).toHaveTitle("Shipments | Tenzen.shop");
    await expect(page.getByRole("heading", { level: 1, name: "Shipments" })).toBeVisible();
    await expect(page.getByTestId("shipment-empty")).toContainText("No shipments yet");
    await expectNoAxeViolations(page);

    const s = await supplierWithProduct(`wf027l-${tok.slice(6, 12)}`);
    const inTransit = await placeOrder(b, s, "in_transit");
    const missing = await placeOrder(b, s, "shipped", { tracking: false });
    await page.reload();
    await expect(shipmentLinks(page)).toHaveCount(2);
    await expect(page.getByTestId("shipment-tab-count-all")).toContainText("2");
    await expect(page.getByTestId("shipment-tab-count-missing_tracking")).toContainText("1");
    await expect(page.getByTestId("shipment-tab-count-delivered")).toContainText("0");

    await page.getByTestId("shipment-tab-missing_tracking").click();
    await expect(page).toHaveURL(/tab=missing_tracking/);
    await expect(shipmentLinks(page)).toHaveCount(1);
    await expect(shipmentLinks(page).first()).toContainText(missing.shipmentId!);

    await page.getByTestId("shipment-tab-delivered").click();
    await expect(page.getByTestId("shipment-empty")).toContainText("No delivered shipments");

    await page.goto("/buyer/shipments");
    await page.getByTestId("shipment-search").fill(inTransit.orderId);
    await page.getByRole("search", { name: "Search your shipments" }).getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(new RegExp(`q=${inTransit.orderId}`));
    await expect(shipmentLinks(page)).toHaveCount(1);
    await expect(shipmentLinks(page).first()).toContainText(inTransit.shipmentId!);
    await page.goto(`/buyer/shipments?q=${tok}`);
    await expect(page.getByTestId("shipment-empty")).toContainText("No shipments match your search");
    await page.getByRole("link", { name: "Show All Shipments" }).click();
    await expect(shipmentLinks(page)).toHaveCount(2);

    await shipmentLinks(page).filter({ hasText: inTransit.shipmentId! }).click();
    await expect(page).toHaveURL(new RegExp(`/buyer/shipments/${inTransit.shipmentId}$`));
    await expect(page.getByTestId("shipment-detail")).toBeVisible();
    await page.goto("/buyer/shipments");
    await expect(shipmentLinks(page)).toHaveCount(2);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-027 list load error shows a reference and Try Again recovers", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const tok = token();
    const b = await buyerCompany(`wf027e-${tok.slice(0, 6)}`);
    await signInOn(page, b.owner.email);
    let fail = true;
    await page.route("**/api/v1/buyer/shipments?*", (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "internal", message: "boom", requestId: "req-wf027l-test" } }),
          })
        : route.continue(),
    );
    await page.goto("/buyer/shipments");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your shipments");
    await expect(err).toContainText("req-wf027l-test");
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("shipment-empty")).toContainText("No shipments yet");
  });
});
