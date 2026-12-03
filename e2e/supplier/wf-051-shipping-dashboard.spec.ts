// WF-051 shipping dashboard `/supplier/shipments` (SSHP-01; spec 05 §11; T4-30). Covers: the happy path To prepare →
// Mark ready (SORD-09) → Create shipment in `ready` (SSHP-02, CTO D4) → Mark shipped = Picked Up (SSHP-05, D4) with no
// document required (B-32) and the optional Bill of Lading "PDF up to 20 MB" (BR-FILE-02, SSHP-07) → the order is
// Shipped and the row shows Missing Tracking; the 05 §11 tabs with the server's counts, search and its empty state;
// the empty, loading, error (Try Again) and permission-denied (API 403, buyer-only user) states; role gating (Owner,
// Manager and Logistics write, Sales may only Mark ready, Viewer and Finance read; the API refuses the same); no
// Pick & Pack (D-05); axe and no horizontal overflow. Fixtures are new and fictional in the run's throwaway database
// (NEEDS_DB). Reached directly: FF_RELEASE_M4_ORDERS and the nav links are T4-36.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { expectTableFitsBox } from "../design-system/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  BUYER_OWNER,
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  originHeader,
  pdfFile,
  signIn,
  signInFresh,
} from "./helpers";
import {
  choose,
  isoDay,
  makeOrder,
  makeShipment,
  orderRow,
  shipmentRow,
  shippingFixture,
  token,
} from "./shipments-fixtures";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

/** The visible row-actions cell of one row (table or card layout), keyed by shipment id or order id. */
const actions = (page: Page, id: string) =>
  page.locator(`[data-testid="shipment-actions-${id}"]:visible`);
const dashboard = (page: Page) => page.getByTestId("shipment-dashboard");
const count = (page: Page, tab: string) => page.getByTestId(`shipment-tab-count-${tab}`);

test.describe("@WF-051 supplier shipping dashboard (T4-30)", () => {
  test("@WF-051 happy path: Mark ready → Create shipment (Ready) → Mark shipped (Picked Up, optional B/L ≤ 20 MB)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const f = await shippingFixture(tok);
    const order = await makeOrder(f, "processing");
    await signInFresh(page, f.supplier.owner.email);

    await page.goto("/supplier/shipments");
    await expect(page).toHaveTitle(/^Shipping \|/);
    await expect(page.getByRole("heading", { level: 1, name: "Shipping" })).toBeVisible();
    await expect(page.getByTestId("shipment-tab-to_prepare")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(count(page, "to_prepare")).toHaveText(/1/);
    // D-05: no Pick & Pack; D-02: no AWB.
    await expect(dashboard(page)).not.toContainText("Pick & Pack");
    await expect(dashboard(page)).not.toContainText("AWB");
    await checkPage(page);

    // 1) Mark ready (SORD-09).
    await actions(page, order.publicId).getByRole("button", { name: "Mark Ready" }).click();
    const ready = page.getByRole("alertdialog", {
      name: `Mark ${order.publicId} ready for shipment?`,
    });
    await expect(ready).toBeVisible();
    await expectNoAxeViolations(page);
    await ready.getByRole("button", { name: "Mark Ready" }).click();
    await expect(page.getByTestId("shipment-flash")).toContainText(
      `${order.publicId} is ready for shipment`,
    );
    await expect.poll(async () => (await orderRow(order.id)).status).toBe("ready_for_shipment");
    await expect(count(page, "to_prepare")).toHaveText(/0/);
    await expect(count(page, "ready")).toHaveText(/1/);

    // 2) Create shipment (SSHP-02): validation first, then method, carrier, pickup date; created in `ready` (D4).
    await page.getByTestId("shipment-tab-ready").click();
    await expect(page.getByTestId("shipment-tab-ready")).toHaveAttribute("aria-current", "page");
    await actions(page, order.publicId).getByRole("button", { name: "Create Shipment" }).click();
    const create = page.getByRole("dialog", { name: `Create shipment for ${order.publicId}` });
    await expect(create).toBeVisible();
    await create.getByTestId("create-shipment-submit").click();
    await expect(create).toContainText("Choose how the goods travel.");
    await expect(create).toContainText("Add the pickup date.");
    await expect(create.getByRole("combobox", { name: /Shipping method/ })).toBeFocused();
    await choose(page, create, /Shipping method/, "Sea freight (FCL)");
    await choose(page, create, /^Carrier/, "Maersk");
    await create.getByLabel(/Pickup date/).fill(isoDay(0));
    await expectNoAxeViolations(page);
    await create.getByTestId("create-shipment-submit").click();
    await expect(create).toBeHidden();
    const flash = page.getByTestId("shipment-flash");
    await expect(flash).toContainText(/Shipment SHP-\d+ was created/);
    const shp = await db.shipment.findFirstOrThrow({
      where: { orderId: order.id },
      select: { publicId: true },
    });
    expect((await shipmentRow(shp.publicId)).status).toBe("ready");
    expect((await orderRow(order.id)).status).toBe("ready_for_shipment");

    // 3) Mark shipped (SSHP-05 Picked Up): no document required (B-32); the optional B/L says PDF up to 20 MB.
    await actions(page, shp.publicId).getByRole("button", { name: "Mark Shipped" }).click();
    const ship = page.getByRole("dialog", { name: `Mark ${shp.publicId} shipped?` });
    await expect(ship).toBeVisible();
    await expect(ship).toContainText(`moves order ${order.publicId} to Shipped`);
    await expect(ship).toContainText("Not required to mark shipped");
    await expect(ship).toContainText(/20 MB/);
    await expect(ship).not.toContainText(/10 MB/);
    await ship.locator('input[type="file"]').setInputFiles(pdfFile("bill-of-lading.pdf"));
    await expect(ship.getByText("bill-of-lading.pdf")).toBeVisible();
    await expect(ship.getByText("Uploaded", { exact: true })).toBeVisible({ timeout: 15_000 });
    await ship.getByLabel("Location").fill("Factory gate, Narayanganj");
    await expectNoAxeViolations(page);
    await ship.getByTestId("mark-shipped-submit").click();
    await expect(ship).toBeHidden();
    await expect(flash).toContainText(
      `${shp.publicId} was marked shipped. Order ${order.publicId} is now Shipped.`,
    );
    await expect(flash).toBeFocused();
    await expect.poll(async () => (await orderRow(order.id)).status).toBe("shipped");
    const after = await shipmentRow(shp.publicId);
    expect(after.status).toBe("picked_up");
    expect(after.missingTracking).toBe(true);
    const docs = await db.document.findMany({
      where: { ownerType: "shipment", ownerId: after.id },
    });
    expect(docs.map((d) => d.kind)).toEqual(["bl"]);

    // 4) Shipped tab: the row shows Missing Tracking and offers Add Tracking Number (WF-052).
    await page.getByTestId("shipment-tab-shipped").click();
    const row = actions(page, shp.publicId);
    await expect(row).toBeVisible();
    await expect(page.locator(":visible", { hasText: "Missing Tracking" }).first()).toBeVisible();
    await checkPage(page);
    await row.getByRole("link", { name: "Add Tracking Number" }).click();
    await page.waitForURL((u) => u.pathname === `/supplier/shipments/${shp.publicId}`);
    await expect(
      page.getByRole("heading", { level: 1, name: `Shipment ${shp.publicId}` }),
    ).toBeVisible();
  });

  test("@WF-051 tabs with counts, row columns and search (05 §11)", async ({ page }) => {
    test.setTimeout(90_000);
    const tok = token();
    const f = await shippingFixture(tok);
    const accepted = await makeOrder(f, "accepted");
    const readyNoShipment = await makeOrder(f, "ready_for_shipment");
    const shippedOrder = await makeOrder(f, "shipped");
    const shipped = await makeShipment(shippedOrder.id, "picked_up", { tracking: null });
    const transitOrder = await makeOrder(f, "in_transit");
    const transit = await makeShipment(transitOrder.id, "in_transit", {
      tracking: `TRK${tok.toUpperCase()}`,
      eta: isoDay(9),
    });
    const delayedOrder = await makeOrder(f, "in_transit");
    const delayed = await makeShipment(delayedOrder.id, "departed", { delayed: true });
    const deliveredOrder = await makeOrder(f, "delivered");
    const delivered = await makeShipment(deliveredOrder.id, "delivered");
    await signInFresh(page, f.supplier.owner.email);

    await page.goto("/supplier/shipments");
    for (const [tab, n] of [
      ["to_prepare", 1],
      ["ready", 1],
      ["shipped", 2], // picked_up + departed (delayed)
      ["in_transit", 1],
      ["delayed", 1],
      ["delivered", 1],
    ] as const) {
      await expect(count(page, tab), tab).toHaveText(new RegExp(`^\\(?${n}`));
    }
    await expect(
      actions(page, accepted.publicId).getByRole("link", {
        name: `View order ${accepted.publicId}`,
      }),
    ).toBeVisible();
    await expect(actions(page, accepted.publicId).getByRole("button")).toHaveCount(0); // Start processing is WF-050

    await page.goto("/supplier/shipments?tab=ready");
    await expect(
      actions(page, readyNoShipment.publicId).getByRole("button", { name: "Create Shipment" }),
    ).toBeVisible();

    await page.goto("/supplier/shipments?tab=in_transit");
    await expect(actions(page, transit.publicId)).toBeVisible();
    const view = page
      .locator('[data-testid="table-view"]:visible, [data-testid="card-view"]:visible')
      .first();
    await expect(view).toContainText(`TRK${tok.toUpperCase()}`);
    await expect(view).toContainText(f.buyer.companyName);
    // The full 05 §11 columns from the table width on (cards keep shipment, order, buyer, tracking and status).
    if (await page.getByTestId("table-view").isVisible()) {
      await expect(view).toContainText("Maersk");
      await expect(view).toContainText("Sea freight (FCL)");
      await expect(view).toContainText(/\d{2} [A-Z][a-z]{2} \d{4}/); // dates as 24 Nov 2026
      // UX-3 (T4-43): the table fits at 1440 with every column and the row action, no sideways scroll.
      await expectTableFitsBox(page.getByTestId("table-view"));
    }
    await checkPage(page);
    await page.goto("/supplier/shipments?tab=shipped");
    if (await page.getByTestId("table-view").isVisible()) await expectTableFitsBox(page.getByTestId("table-view"));

    await page.goto("/supplier/shipments?tab=delayed");
    await expect(actions(page, delayed.publicId)).toBeVisible();
    await page.goto("/supplier/shipments?tab=delivered");
    await expect(actions(page, delivered.publicId).getByRole("button")).toHaveCount(0);
    await page.goto("/supplier/shipments?tab=shipped");
    await expect(
      actions(page, shipped.publicId).getByRole("link", { name: "Add Tracking Number" }),
    ).toBeVisible();

    // Search by tracking number (In transit tab), then a search with no match and Clear Search.
    await page.goto("/supplier/shipments?tab=in_transit");
    await page.getByTestId("shipment-search").fill(`TRK${tok.toUpperCase()}`);
    await dashboard(page).getByRole("button", { name: "Search", exact: true }).click();
    await page.waitForURL(/q=TRK/);
    await expect(actions(page, transit.publicId)).toBeVisible();
    await page.getByTestId("shipment-search").fill(`nomatch${tok}`);
    await dashboard(page).getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByTestId("shipment-empty")).toContainText(
      "No shipments match your search",
    );
    await checkPage(page);
    await page.getByRole("link", { name: "Clear Search" }).click();
    await expect(actions(page, transit.publicId)).toBeVisible();
  });

  test("@WF-051 empty state for a supplier without orders", async ({ page }) => {
    const f = await shippingFixture(token());
    await signInFresh(page, f.supplier.owner.email);
    await page.goto("/supplier/shipments");
    await expect(page.getByTestId("shipment-empty")).toContainText("Nothing to prepare");
    await page.goto("/supplier/shipments?tab=delivered");
    await expect(page.getByTestId("shipment-empty")).toContainText("No delivered shipments yet");
    await checkPage(page);
  });

  test("@WF-051 loading, error with Try Again, and permission denied from the API", async ({
    page,
  }) => {
    const f = await shippingFixture(token());
    await signInFresh(page, f.supplier.owner.email);
    let mode: "slow" | "fail" | "deny" | "pass" = "slow";
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    await page.route("**/api/v1/supplier/shipments?*", async (route) => {
      if (mode === "slow") {
        await gate;
        return route.continue();
      }
      if (mode === "pass") return route.continue();
      return route.fulfill({
        status: mode === "fail" ? 500 : 403,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: mode === "fail" ? "INTERNAL_ERROR" : "FORBIDDEN",
            message: "x",
            requestId: "req_wf051",
            details: mode === "deny" ? { reason: "missing_permission" } : {},
          },
        }),
      });
    });
    await page.goto("/supplier/shipments");
    await expect(
      page.getByRole("status").filter({ hasText: "Loading your shipments" }),
    ).toBeVisible();
    mode = "fail";
    release();
    await expect(page.getByTestId("shipment-empty")).toBeVisible();

    await page.reload();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your shipments");
    await expect(err).toContainText("req_wf051");
    await checkPage(page);
    mode = "pass";
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("shipment-empty")).toContainText("Nothing to prepare");

    mode = "deny";
    await page.reload();
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await checkPage(page);
  });

  test("@WF-051 roles: Logistics writes, Sales only marks ready, Viewer and Finance read; buyer-only users are denied", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const f = await shippingFixture(token(), ["logistics", "sales", "viewer", "finance"]);
    const processing = await makeOrder(f, "processing");
    const ready = await makeOrder(f, "ready_for_shipment");
    const readyShip = await makeOrder(f, "ready_for_shipment");
    const shp = await makeShipment(readyShip.id, "ready", { tracking: null });

    // Logistics (supplier.shipments.write): every action.
    await signInFresh(page, f.supplier.members.logistics!.email);
    await page.goto("/supplier/shipments");
    await expect(
      actions(page, processing.publicId).getByRole("button", { name: "Mark Ready" }),
    ).toBeVisible();
    await page.goto("/supplier/shipments?tab=ready");
    await expect(
      actions(page, ready.publicId).getByRole("button", { name: "Create Shipment" }),
    ).toBeVisible();
    await expect(
      actions(page, shp.publicId).getByRole("button", { name: "Mark Shipped" }),
    ).toBeVisible();

    // Sales (supplier.orders.update only): Mark ready, nothing else; the API refuses Create shipment.
    await page.context().clearCookies();
    await signInFresh(page, f.supplier.members.sales!.email);
    await page.goto("/supplier/shipments");
    await expect(
      actions(page, processing.publicId).getByRole("button", { name: "Mark Ready" }),
    ).toBeVisible();
    await page.goto("/supplier/shipments?tab=ready");
    await expect(actions(page, ready.publicId)).toBeVisible();
    await expect(actions(page, ready.publicId).getByRole("button")).toHaveCount(0);
    await expect(actions(page, shp.publicId).getByRole("button")).toHaveCount(0);
    await expect(
      actions(page, shp.publicId).getByRole("link", { name: "Add Tracking Number" }),
    ).toHaveCount(0);
    const salesCreate = await page.request.post(
      `/api/v1/supplier/orders/${ready.publicId}/shipments`,
      {
        headers: { ...originHeader(page), "idempotency-key": randomUUID() },
        data: { method: "air", carrier: "Test Air (fictional)", pickupDate: isoDay(0) },
      },
    );
    expect(salesCreate.status()).toBe(403);

    // Viewer and Finance: read only; the API refuses Mark ready and Mark shipped.
    for (const role of ["viewer", "finance"] as const) {
      await page.context().clearCookies();
      await signInFresh(page, f.supplier.members[role]!.email);
      await page.goto("/supplier/shipments");
      await expect(actions(page, processing.publicId)).toBeVisible();
      await expect(actions(page, processing.publicId).getByRole("button")).toHaveCount(0);
      const markReady = await page.request.post(
        `/api/v1/supplier/orders/${processing.publicId}/mark-ready`,
        {
          headers: { ...originHeader(page), "idempotency-key": randomUUID() },
        },
      );
      expect(markReady.status(), role).toBe(403);
      const event = await page.request.post(`/api/v1/supplier/shipments/${shp.publicId}/events`, {
        headers: originHeader(page),
        data: { status: "picked_up", occurredAt: new Date().toISOString() },
      });
      expect(event.status(), role).toBe(403);
    }
    await checkPage(page);
    expect((await orderRow(processing.id)).status).toBe("processing");
    expect((await shipmentRow(shp.publicId)).status).toBe("ready");

    // A buyer-only user: the portal denies the page and the API answers 403.
    await page.context().clearCookies();
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/shipments");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(dashboard(page)).toHaveCount(0);
    expect((await page.request.get("/api/v1/supplier/shipments")).status()).toBe(403);
  });
});
