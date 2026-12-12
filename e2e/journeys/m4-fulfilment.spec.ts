// T4-41: the M4 fulfilment journey (docs/reviews/M4/scope.md §10, docs/WORKFLOWS.md) end to end through the real UI,
// with the M4 switch on (T4-36): every workspace page is reached through its real navigation (sidebar, or the
// drawer below 768 px) and the order and shipment pages through their list links; only the product page is opened by
// URL (the marketplace journey to it is M2's). CTO decision: WF tags only — `@J1`, `@J3` and `@J4` stay reserved for the
// full M5 journeys (M3 precedent), so this spec carries the WF-IDs it walks.
//   1. J1 steps 10–13 / J3 step 10–11a: a buyer requests an order from the product page (WF-006/007 "Request order")
//      → cart → review & shipping → payment terms & confirm (WF-020…023) → the supplier accepts, starts processing,
//      adds a proforma invoice and marks ready (WF-049/050) → creates the shipment and records Picked Up, the tracking
//      number, Departed, a delay and In Transit (WF-051/052) → the buyer tracks it (WF-027) and confirms delivery
//      (WF-095/026) → payment record Pending Clearance, clearance eligible 3 days later (D1, BR-PAY-03).
//   2. Direct order → the supplier rejects with a reason → the buyer is told and Operations get the notice (BR-NOT-06).
//   3. J4 step 6: on a second order, created from an accepted quotation and shipped with a delay, Operations see it in
//      the Exceptions view (WF-068), hold it and release it (WF-069), then mark the shipment delivered with evidence
//      (WF-070/098).
//   4. CRON-04 (5-day auto-cancel) and CRON-05 (7-day auto-confirm, open dispute skipped) through the real cron routes
//      with the `now` test clock, in their own 1993 window so no other order in the database is touched (M3 expiry
//      journey pattern); the results are then checked on the buyer's order page.
// At every step the order is asserted through the product API (AORD-02 status and timeline `order_events`, ASHP-02
// shipments, AUD-01 audit rows, the payment record) and TSUP-08 / the run's database for the two stored facts no API
// shows (clearance_eligible_at, delivery-evidence count). Every fixture is new and fictional; seed rows (the Jute Bags
// category) are only read.
// Local and remote (T6-16, ./trade.ts): with TEST_SUPPORT_SECRET in the runner environment the buyer and supplier come
// from the test-support API (TSUP-03 trade_world) and the CRON-04/05 steps age the journey's own orders (TSUP-07)
// before calling the cron routes at real time; otherwise the run's database and the `now` job clock stand in.
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { loaded, ready } from "../admin/fixtures";
import { db } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
} from "../design-system/helpers";
import { hydrated } from "../shell/helpers";
import { chooseFileAndAwaitUpload, pdfFile, pickOption } from "../supplier/helpers";
import { choose, isoDay } from "../supplier/shipments-fixtures";
import { rolePage } from "./harness";
import { signInOn, token } from "./m3-helpers";
import {
  DAY,
  JUTE_BAGS,
  NEEDS_TRADE_HARNESS,
  TRADE_RUNNABLE,
  VIA_TSUP,
  adminOrder,
  age,
  apiAs,
  auditActions,
  cron,
  cronDenied,
  getJson,
  notices,
  orderFacts,
  orderFor,
  recordFullReceipt,
  releaseTrade,
  staffApi,
  tradeWorld,
  type World,
} from "./trade";

const key = () => ({ "idempotency-key": randomUUID() });

test.beforeEach(() => test.skip(!TRADE_RUNNABLE, NEEDS_TRADE_HARNESS));
// Trade namespaces first (their rows reference the staff fixtures), then the staff namespaces.
test.afterEach(releaseTrade);
test.afterAll(releaseStaffFixtures);

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

// ---- navigation ----------------------------------------------------------------------------------------------------

type App = "Buyer" | "Supplier" | "Admin";

/** Follows a workspace nav link: the sidebar from 768 px, the menu drawer (or the bottom nav) below. */
async function navTo(page: Page, app: App, label: string, path: string) {
  await hydrated(page);
  if (isMobile(page)) {
    const open = page.getByTestId("portal-menu-open");
    if (await open.isVisible()) {
      await open.click();
      const drawer = page.getByRole("dialog", { name: `${app} menu` });
      await expect(drawer).toBeVisible();
      await drawer.getByRole("link", { name: label, exact: true }).click();
    } else {
      await page.getByTestId("bottom-nav").getByRole("link", { name: label, exact: true }).click();
    }
  } else {
    await page
      .getByTestId("portal-sidebar")
      .getByRole("link", { name: label, exact: true })
      .click();
  }
  await page.waitForURL((u) => u.pathname === path);
}

/** Opens a record from its list: the row link (a table at wide widths, a card list on narrow ones). */
async function openFromList(page: Page, href: string) {
  const link = page.locator(`a[href="${href}"]:visible`).first();
  await expect(link).toBeVisible({ timeout: 15_000 });
  await link.click();
  await page.waitForURL((u) => u.pathname === href);
}

/** A 2FA-enrolled staff member on a page of its own. */
async function staffOn(browser: Browser, role: StaffRole, tag: string) {
  const page = await rolePage(browser);
  const user = await enrolledStaffSession(page, [role], `j4-${tag}`);
  return { page, user };
}

// ---- order state through the product API ----------------------------------------------------------------------------

/** ASHP-02 (staff): one shipment. */
type AdminShipment = {
  id: string;
  status: string;
  trackingNumber: string | null;
  missingTracking: boolean;
  delayed: boolean;
  delayReason: string | null;
};

const at = (v: string | null | undefined) => (v ? new Date(v) : null);

/**
 * The order as AORD-02 shows it to a Super Admin, its shipments (ASHP-02, with the delivery-evidence count of TSUP-08
 * or the run's database), its timeline `order_events` (`kind[:toStatus]`, oldest first) and the audit actions of the
 * order, its shipments and its payment (AUD-01).
 */
async function state(reader: APIRequestContext, w: World, publicId: string) {
  const o = await adminOrder(reader, publicId);
  const facts = await orderFacts(w, publicId);
  const shipments = [];
  for (const ref of o.shipments as { id: string }[]) {
    const sh = await getJson<AdminShipment>(reader, `/api/v1/admin/shipments/${ref.id}`);
    shipments.push({
      publicId: sh.id,
      status: sh.status,
      trackingNumber: sh.trackingNumber,
      missingTracking: sh.missingTracking,
      delayed: sh.delayed,
      delayReason: sh.delayReason,
      deliveryEvidenceCount: facts.shipments.find((f) => f.id === sh.id)?.deliveryEvidenceCount ?? 0,
    });
  }
  const audit = [
    ...(await auditActions(reader, "Order", publicId)),
    ...(
      await Promise.all(shipments.map((sh) => auditActions(reader, "Shipment", sh.publicId)))
    ).flat(),
    ...(o.payment ? await auditActions(reader, "Payment", o.payment.id) : []),
  ];
  return {
    status: o.status,
    acceptanceDeadline: at(o.acceptanceDeadline),
    submittedAt: at(o.submittedAt),
    deliveredAt: at(o.delivery.deliveredAt ?? o.deliveredAt),
    deliveryConfirmedAt: at(o.delivery.confirmedAt),
    deliveryCondition: o.delivery.condition,
    autoConfirmed: o.delivery.autoConfirmed,
    autoConfirmDueAt: at(o.delivery.autoConfirmAt),
    clearanceEligibleAt: at(facts.clearanceEligibleAt),
    cancelReason: o.cancelReason,
    rejectReason: o.rejectReason,
    onHoldFromStatus: o.onHold?.fromStatus ?? null,
    payment: o.payment ? [o.payment.status] : [],
    shipments,
    events: o.events,
    audit,
  };
}

/** Asserts the order's status, payment record and that the listed events and audit actions were written. */
async function expectState(
  reader: APIRequestContext,
  w: World,
  publicId: string,
  want: { status: string; payment?: string[]; events?: string[]; audit?: string[] },
) {
  const s = await state(reader, w, publicId);
  expect(s.status, `${publicId} status`).toBe(want.status);
  if (want.payment) expect(s.payment, `${publicId} payment record`).toEqual(want.payment);
  if (want.events)
    expect(s.events, `${publicId} order_events`).toEqual(expect.arrayContaining(want.events));
  if (want.audit)
    expect(s.audit, `${publicId} audit rows`).toEqual(expect.arrayContaining(want.audit));
  return s;
}

const shipmentStatus = (page: Page) => page.getByTestId("shipment-status");
const orderStatus = (page: Page) => page.getByTestId("order-status");

// ---- 1. J1 10–13 / J3 10–11a: direct order → accept → process → ship → track → confirm --------------------------------

test.describe("M4 fulfilment journey", () => {
  test("@WF-006 @WF-007 @WF-020 @WF-021 @WF-022 @WF-023 @WF-049 @WF-050 @WF-051 @WF-052 @WF-027 @WF-095 @WF-026 @WF-025 buyer requests an order → supplier accepts, processes, ships with tracking, events and a delay → buyer tracks and confirms delivery → payment Pending Clearance", async ({
    page,
    browser,
  }) => {
    test.setTimeout(360_000);
    const tok = token();
    const w = await tradeWorld("j-m4");
    const { b, s } = w;
    const product = s.product!;
    // AORD-02 / ASHP-02 / AUD-01 reads as a Super Admin.
    const reader = (await staffApi("super_admin", "j-m4-reader")).api;
    const supApi = await apiAs(s.owner.email);
    await signInOn(page, b.owner.email);

    // ---- 1. Buyer: product → Request order (ORD-01) → cart → review → payment terms → Place order (ORD-03) -------
    await page.goto(product.path);
    await expect(page.getByRole("heading", { level: 1, name: product.name })).toBeVisible();
    await hydrated(page);
    const requestOrder = isMobile(page)
      ? page.getByTestId("sticky-action-bar").getByRole("button", { name: "Request order" })
      : page.getByTestId("pdp-request-order");
    await requestOrder.click();
    await page.waitForURL(
      (u) => u.pathname === "/buyer/orders/new" && u.searchParams.get("from") === "cart",
    );
    const card = page.getByTestId("supplier-draft-card");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(product.name);
    await checkPage(page);
    // ORD-05 as the buyer: the one Draft with this supplier, its line at the product's MOQ.
    const drafts = await getJson<{
      items: { id: string; lines?: { quantity: number; product: { id: string } | null }[] }[];
    }>(
      await apiAs(b.owner.email),
      `/api/v1/buyer/orders?status=draft&supplierId=${s.companyId}&includeLines=true`,
    );
    expect(drafts.items).toHaveLength(1);
    const orderId = drafts.items[0]!.id;
    expect(drafts.items[0]!.lines!.map((l) => ({ quantity: l.quantity, productId: l.product?.id }))).toEqual([
      { quantity: 500, productId: product.publicId },
    ]); // the product's MOQ
    // A Draft is the buyer's own (the admin console lists submitted orders): ORD-06 as the buyer, no payment record.
    const draftView = await getJson<{ status: string; payment: unknown }>(
      await apiAs(b.owner.email),
      `/api/v1/buyer/orders/${orderId}`,
    );
    expect([draftView.status, draftView.payment]).toEqual(["draft", null]);

    await card.getByTestId("checkout-supplier").click();
    await page.waitForURL(
      (u) => u.searchParams.get("step") === "review" && u.searchParams.get("order") === orderId,
    );
    await page.getByRole("radio", { name: /Hamburg warehouse/ }).check();
    // FF_DIRECT_ORDER_MOQ_CHECK on (B-40 approved D-31, BR-ORD-27): the incoterm is the WF-021 "Shipping option" list of
    // the incoterms the product offers (this product ships FOB only).
    const shipping = page.getByRole("radiogroup", { name: /Shipping option/ });
    await expect(shipping.getByRole("radio")).toHaveCount(1);
    await shipping.getByRole("radio", { name: /^FOB/ }).click();
    await checkPage(page);
    await page.getByTestId("continue-to-payment").click();
    await page.waitForURL((u) => u.searchParams.get("step") === "confirm");
    await page.getByRole("radio", { name: "T/T", exact: true }).click();
    await page.getByTestId("place-order").click();
    await page.waitForURL(`**/buyer/orders/${orderId}/confirmation`);
    await expect(page.getByTestId("order-confirmation")).toContainText(`${orderId} was sent to`);
    await checkPage(page);
    const placed = await expectState(reader, w, orderId, {
      status: "pending_supplier_acceptance",
      payment: [],
      events: ["status_changed:pending_supplier_acceptance"],
      audit: ["order.submitted"],
    });
    expect(
      (placed.acceptanceDeadline!.getTime() - placed.submittedAt!.getTime()) / DAY,
    ).toBeCloseTo(5, 3);
    expect(await notices(supApi, "order.submitted_supplier", orderId)).toHaveLength(1);

    // The buyer's Orders list (nav) shows it; its row opens the detail.
    await navTo(page, "Buyer", "Orders", "/buyer/orders");
    await openFromList(page, `/buyer/orders/${orderId}`);
    await expect(orderStatus(page)).toContainText("Pending Supplier Acceptance");

    // ---- 2. Supplier: Orders (nav) → the order → Accept (SORD-03: D1 payment record) ------------------------------
    const sup = await rolePage(browser);
    await signInOn(sup, s.owner.email);
    await sup.goto("/supplier");
    await navTo(sup, "Supplier", "Orders", "/supplier/orders");
    await openFromList(sup, `/supplier/orders/${orderId}`);
    await expect(sup.getByRole("heading", { level: 1 })).toHaveText(orderId);
    await expect(sup.getByTestId("order-buyer-company")).toBeVisible();
    await checkPage(sup);
    const actions = sup.getByTestId("order-actions-panel");
    await actions.getByTestId("order-accept").click();
    await sup
      .getByRole("alertdialog", { name: new RegExp(`Accept order ${orderId}`) })
      .getByRole("button", { name: "Accept Order" })
      .click();
    await expect(orderStatus(sup)).toContainText("Accepted");
    await expect(sup.getByTestId("order-payment")).toContainText("Awaiting Payment");
    await expectState(reader, w, orderId, {
      status: "accepted",
      payment: ["awaiting"],
      events: ["status_changed:accepted"],
      audit: ["order.accepted"],
    });

    // ---- 3. Processing → a proforma invoice (SORD-08) → Ready for Shipment (SORD-06, SORD-09) ---------------------
    await actions.getByTestId("order-start-processing").click();
    await expect(orderStatus(sup)).toContainText("Processing");
    await expectState(reader, w, orderId, {
      status: "processing",
      events: ["status_changed:processing"],
      audit: ["order.processing_started"],
    });
    const form = sup.getByTestId("order-documents").getByRole("form", { name: "Add a document" });
    await form.getByRole("combobox", { name: "Document type" }).click();
    await sup.getByRole("option", { name: "Proforma invoice", exact: true }).click();
    await chooseFileAndAwaitUpload(sup, form.locator('input[type="file"]'), pdfFile(`pi-${tok}.pdf`));
    await expect(form.getByText(`pi-${tok}.pdf uploaded.`)).toBeAttached();
    await form.getByRole("button", { name: "Add Document" }).click();
    await expect(sup.getByRole("list", { name: "Order documents" })).toContainText(
      "Proforma invoice",
    );
    await expectState(reader, w, orderId, { status: "processing", events: ["document_uploaded"] });
    await actions.getByTestId("order-mark-ready").click();
    await expect(orderStatus(sup)).toContainText("Ready for Shipment");
    await expectState(reader, w, orderId, {
      status: "ready_for_shipment",
      events: ["status_changed:ready_for_shipment"],
      audit: ["order.ready_for_shipment"],
    });

    // ---- 4. Create shipment (SSHP-02, in Ready, D4) → Mark shipped (Picked Up) → tracking number (SSHP-04) --------
    await actions.getByTestId("order-create-shipment").click();
    const create = sup.getByRole("dialog", { name: `Create shipment for ${orderId}` });
    await pickOption(sup, "Shipping method", "Sea freight (FCL)");
    await create
      .getByTestId("shipment-carrier-text")
      .fill(`Karnaphuli Forwarders ${tok.slice(0, 4)} (fictional)`);
    await create.getByTestId("shipment-pickup").fill(isoDay(0));
    await create.getByTestId("shipment-create-submit").click();
    await sup.waitForURL(/\/supplier\/shipments\/SHP-\d+$/);
    const shipmentId = new URL(sup.url()).pathname.split("/").pop()!;
    await expect(shipmentStatus(sup)).toHaveText("Ready");
    let st = await expectState(reader, w, orderId, {
      status: "ready_for_shipment",
      events: ["shipment_created"],
    });
    expect(st.shipments).toMatchObject([
      { publicId: shipmentId, status: "ready", trackingNumber: null },
    ]);
    await checkPage(sup);

    await sup
      .getByTestId("shipment-header-actions")
      .getByRole("button", { name: "Mark Shipped" })
      .click();
    await sup
      .getByRole("dialog", { name: `Mark ${shipmentId} shipped?` })
      .getByTestId("mark-shipped-submit")
      .click();
    await expect(shipmentStatus(sup)).toHaveText("Picked Up");
    await expect(orderStatus(sup)).toHaveText("Shipped");
    st = await expectState(reader, w, orderId, {
      status: "shipped",
      events: ["shipment_status", "status_changed:shipped"],
      audit: ["order.shipped", "shipment.picked_up"],
    });
    expect(st.shipments[0]).toMatchObject({ status: "picked_up", missingTracking: true });

    const tracking = `MAEU${tok.slice(0, 7).toUpperCase()}`;
    const details = sup.getByTestId("shipment-details-form");
    await details.getByTestId("tracking-number").fill(tracking);
    await details.getByTestId("eta").fill(isoDay(14));
    await details.getByTestId("shipment-details-save").click();
    await expect(sup.getByTestId("shipment-notice")).toContainText("Shipment details saved.");
    st = await expectState(reader, w, orderId, { status: "shipped", events: ["tracking_added"] });
    expect(st.shipments[0]).toMatchObject({ trackingNumber: tracking, missingTracking: false });

    // ---- 5. Shipment events: Departed, a delay (SSHP-06, BR-SHP-03), In Transit (SSHP-05 → order In Transit) ------
    const ev = sup.getByTestId("add-event-form");
    await choose(sup, ev, /New status/, "Departed");
    await ev.getByTestId("add-event-submit").click();
    await expect(shipmentStatus(sup)).toHaveText("Departed");
    await expect(orderStatus(sup)).toHaveText("Shipped");
    await sup.getByRole("button", { name: "Report Delay" }).click();
    const delay = sup.getByRole("dialog", { name: `Report a delay on ${shipmentId}` });
    await choose(sup, delay, /Reason/, "Port congestion");
    await delay.getByLabel(/New estimated arrival/).fill(isoDay(21));
    await delay.getByTestId("report-delay-submit").click();
    await expect(sup.getByTestId("shipment-notice")).toContainText("Delay reported");
    st = await expectState(reader, w, orderId, { status: "shipped", events: ["shipment_delayed"] });
    expect(st.shipments[0]).toMatchObject({ delayed: true, delayReason: "port_congestion" });
    await choose(sup, ev, /New status/, "In Transit");
    await ev.getByLabel(/Location/).fill("Colombo transshipment");
    await ev.getByTestId("add-event-submit").click();
    await expect(orderStatus(sup)).toHaveText("In Transit");
    st = await expectState(reader, w, orderId, {
      status: "in_transit",
      payment: ["awaiting"],
      events: ["status_changed:in_transit"],
      audit: ["order.in_transit", "shipment.departed", "shipment.delayed", "shipment.in_transit"],
    });
    expect(st.shipments[0]!.status).toBe("in_transit");
    await checkPage(sup);
    await sup.context().close();
    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS): Pending Clearance needs the full amount received AND the delivery
    // confirmed, so Finance records the buyer's payment (PAY-03) before the buyer confirms.
    expect((await recordFullReceipt(orderId)).status).toBe("received");
    await expectState(reader, w, orderId, { status: "in_transit", payment: ["received"] });

    // ---- 6. Buyer: Shipments (nav) → the shipment (BSHP-03/01): tracking, delay → Confirm Delivery (ORD-08) -------
    await page.goto("/buyer");
    await navTo(page, "Buyer", "Shipments", "/buyer/shipments");
    await openFromList(page, `/buyer/shipments/${shipmentId}`);
    const tracker = page.getByTestId("shipment-tracker");
    await expect(tracker).toContainText("In Transit");
    await expect(tracker).toContainText(tracking);
    await expect(tracker).toContainText("Colombo transshipment");
    await expect(page.getByTestId("shipment-delayed")).toContainText("Port congestion");
    await checkPage(page);
    await page.getByTestId("shipment-confirm-delivery").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/orders/${orderId}#delivery$`));
    await page.getByTestId("order-confirm-delivery").click();
    const confirm = page.getByRole("alertdialog", {
      name: new RegExp(`Confirm delivery of ${orderId}`),
    });
    await confirm.getByRole("radio", { name: "Good" }).click();
    await confirm.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(confirm).toBeHidden();
    await expect(page.getByTestId("order-notice")).toContainText("Delivery confirmed");
    await expect(orderStatus(page)).toContainText("Delivered");

    // ---- 7. Payment record Pending Clearance; clearance eligible 3 days after confirmation (D1, BR-PAY-03) --------
    await expect(page.getByTestId("order-payment-status")).toContainText("Pending Clearance");
    await expect(page.getByTestId("order-payment")).toContainText(/Clearance eligible/);
    await checkPage(page);
    const done = await expectState(reader, w, orderId, {
      status: "delivered",
      payment: ["pending_clearance"],
      events: ["status_changed:delivered", "delivery_confirmed"],
      audit: ["order.delivered", "order.delivery_confirmed", "payment.pending_clearance"],
    });
    expect(done).toMatchObject({ deliveryCondition: "good", autoConfirmed: false });
    expect(
      (done.clearanceEligibleAt!.getTime() - done.deliveryConfirmedAt!.getTime()) / DAY,
    ).toBeCloseTo(3, 3);
    // The buyer's confirmation from In Transit also moved the shipment to Delivered (system, D2).
    expect(done.shipments[0]!.status).toBe("delivered");
    expect(await notices(supApi, "order.delivery_confirmed_supplier", orderId)).toHaveLength(1);
  });

  // ---- 2. direct order → supplier rejects with a reason → buyer told, Operations notified (BR-NOT-06) ---------------

  test("@WF-050 @WF-026 @WF-025 supplier rejects a direct order with a reason → the buyer sees it Rejected; Operations get the notice", async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const tok = token();
    const w = await tradeWorld("j-m4r");
    const { b, s } = w;
    const reader = (await staffApi("super_admin", "j-m4r-reader")).api;
    // An Operations member on duty (signed in: their notification centre is read through NTF-01).
    const ops = await staffApi("operations", `j-m4r-ops-${tok.slice(0, 6)}`);
    const { orderId } = await orderFor(w, "pending");

    await signInOn(page, s.owner.email);
    await page.goto("/supplier");
    await navTo(page, "Supplier", "Orders", "/supplier/orders");
    await openFromList(page, `/supplier/orders/${orderId}`);
    await page.getByTestId("order-actions-panel").getByTestId("order-reject").click();
    const reject = page.getByRole("alertdialog", { name: new RegExp(`Reject order ${orderId}`) });
    const reason = `We cannot meet the requested lead time ${tok.slice(0, 6)} (fictional)`;
    await reject.getByRole("textbox", { name: /Reason/ }).fill(reason);
    await checkPage(page);
    await reject.getByRole("button", { name: "Reject Order" }).click();
    await expect(page.getByTestId("order-rejected")).toContainText(reason);
    const st = await expectState(reader, w, orderId, {
      status: "rejected",
      payment: [],
      events: ["status_changed:rejected"],
      audit: ["order.rejected"],
    });
    expect(st.rejectReason).toBe(reason);
    expect(await notices(await apiAs(b.owner.email), "order.rejected_buyer", orderId)).toHaveLength(1);
    expect(await notices(ops.api, "order.rejected_staff", orderId)).toHaveLength(1);

    const buyer = await rolePage(browser);
    await signInOn(buyer, b.owner.email);
    await buyer.goto("/buyer");
    await navTo(buyer, "Buyer", "Orders", "/buyer/orders");
    await openFromList(buyer, `/buyer/orders/${orderId}`);
    await expect(orderStatus(buyer)).toContainText("Rejected");
    await expect(buyer.getByTestId("order-detail")).toContainText(reason);
    await checkPage(buyer);
    await buyer.context().close();
  });

  // ---- 3. J4 step 6: Operations monitor exceptions, hold / release, mark delivered with evidence -----------------

  test("@WF-068 @WF-069 @WF-070 @WF-098 @WF-091 order from an accepted quotation, shipped with a delay → Operations see it in Exceptions, hold and release it, and mark the shipment delivered with evidence", async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);
    const tok = token();
    const w = await tradeWorld("j-m4o");
    const { b, s } = w;
    const reader = (await staffApi("super_admin", "j-m4o-reader")).api;

    // An RFQ of B (RFQ-01/03) quoted by S (SQT-02/05, WF-047 output), accepted by the buyer (BQT-06 → order,
    // ADR-008 §4) — all through the real API.
    const buyerApi = await apiAs(b.owner.email);
    const jute = await getJson<{ id: string }>(buyerApi, `/api/v1/categories/${JUTE_BAGS}`);
    const rfqRes = await buyerApi.post("/api/v1/buyer/rfqs", {
      headers: key(),
      data: {
        title: `Jute totes ${tok} (fictional)`,
        categoryId: jute.id,
        description: "<p>Natural jute, 40 x 35 cm (fictional).</p>",
        quantity: 2000,
        unit: "pcs",
        incoterm: "FOB",
        destinationCountry: "DE",
        destinationPort: "Hamburg",
      },
    });
    expect(rfqRes.status(), await rfqRes.text()).toBe(201);
    const rfqId = ((await rfqRes.json()) as { id: string }).id;
    const pub = await buyerApi.post(`/api/v1/buyer/rfqs/${rfqId}/publish`, { data: {} });
    expect(pub.status(), await pub.text()).toBe(200);
    const supApi = await apiAs(s.owner.email);
    const qc = await supApi.post("/api/v1/supplier/quotations", {
      headers: key(),
      data: {
        rfqId,
        quantity: 2000,
        unit: "pcs",
        unitPrice: { amountMinor: 150, currency: "USD" },
        moq: 500,
        leadTimeDays: 30,
        incoterm: "FOB",
        port: "Chattogram",
        paymentTerms: "30% deposit, 70% before shipment",
      },
    });
    expect(qc.status(), await qc.text()).toBe(201);
    const quoteId = ((await qc.json()) as { id: string }).id;
    const qs = await supApi.post(`/api/v1/supplier/quotations/${quoteId}/submit`, { data: {} });
    expect(qs.status(), await qs.text()).toBe(200);
    const accepted = await buyerApi.post(`/api/v1/buyer/quotations/${quoteId}/accept`, {
      headers: key(),
    });
    expect(accepted.status(), await accepted.text()).toBe(200);
    // ORD-05: the buyer's one order, created from the quotation.
    const orders = await getJson<{ items: { id: string }[] }>(buyerApi, "/api/v1/buyer/orders");
    expect(orders.items).toHaveLength(1);
    const orderId = orders.items[0]!.id;
    await expectState(reader, w, orderId, { status: "pending_supplier_acceptance", payment: [] });

    // The supplier side through its API (the UI path is step 1): accept → process → ready → ship with tracking →
    // Picked Up, Departed, a delay, In Transit.
    const sup = supApi;
    const ok = async (res: Awaited<ReturnType<typeof sup.post>>, status = 200) => {
      expect(res.status(), await res.text()).toBe(status);
      return (await res.json()) as Record<string, unknown>;
    };
    await ok(
      await sup.post(`/api/v1/supplier/orders/${orderId}/accept`, { headers: key(), data: {} }),
    );
    await ok(
      await sup.post(`/api/v1/supplier/orders/${orderId}/start-processing`, {
        headers: key(),
        data: {},
      }),
    );
    await ok(
      await sup.post(`/api/v1/supplier/orders/${orderId}/mark-ready`, { headers: key(), data: {} }),
    );
    const shp = await ok(
      await sup.post(`/api/v1/supplier/orders/${orderId}/shipments`, {
        headers: key(),
        data: {
          method: "sea_fcl",
          carrier: "Maersk",
          pickupDate: isoDay(0),
          trackingNumber: `MAEU${tok.slice(0, 7).toUpperCase()}`,
          eta: isoDay(20),
        },
      }),
      201,
    );
    const shipmentId = shp.id as string;
    for (const status of ["picked_up", "departed", "in_transit"]) {
      await ok(
        await sup.post(`/api/v1/supplier/shipments/${shipmentId}/events`, {
          headers: key(),
          data: { status, occurredAt: new Date().toISOString(), location: "Chattogram port" },
        }),
        201,
      );
      if (status === "departed")
        await ok(
          await sup.post(`/api/v1/supplier/shipments/${shipmentId}/delay`, {
            headers: key(),
            data: {
              reason: "vessel_delay",
              note: "Vessel rolled to the next sailing (fictional).",
              newEta: isoDay(30),
            },
          }),
        );
    }
    await expectState(reader, w, orderId, {
      status: "in_transit",
      payment: ["awaiting"],
      events: ["shipment_delayed", "status_changed:in_transit"],
    });

    // ---- Operations: Orders (nav) → Exceptions view lists the delayed order (WF-068, J4 6) ------------------------
    const { page: ops } = await staffOn(browser, "operations", tok.slice(0, 6));
    await ops.goto("/admin");
    await navTo(ops, "Admin", "Orders", "/admin/orders");
    await ready(ops);
    await loaded(ops);
    await ops.getByTestId("order-views").getByRole("link", { name: "Exceptions" }).click();
    await ops.waitForURL((u) => u.searchParams.get("tab") === "exceptions");
    await loaded(ops);
    await ops.getByTestId("order-search").fill(orderId);
    await ops.getByTestId("order-search-submit").click();
    await ops.waitForURL(
      (u) => u.searchParams.get("q") === orderId && u.searchParams.get("tab") === "exceptions",
    );
    await loaded(ops);
    // The Exceptions view, searched by the id, lists exactly this order (its shipment is delayed).
    await expect
      .poll(async () => [
        ...new Set(
          await ops
            .locator('[data-testid^="order-link-"]:visible')
            .evaluateAll((els) =>
              els.map((e) => e.getAttribute("data-testid")!.replace("order-link-", "")),
            ),
        ),
      ])
      .toEqual([orderId]);
    await checkPage(ops);
    await openFromList(ops, `/admin/orders/${orderId}`);
    await ready(ops);
    await loaded(ops);
    await expect(orderStatus(ops)).toContainText("In Transit");

    // Hold (AORD-06) → On Hold, then Release (AORD-07) → back to In Transit; both with a reason and an audit row.
    const confirmReason = async (reason: string) => {
      const dialog = ops.getByRole("alertdialog");
      await dialog.getByRole("textbox", { name: /Reason/ }).fill(reason);
      await dialog.getByTestId("reason-dialog-confirm").click();
      await expect(ops.getByRole("alertdialog")).toHaveCount(0);
    };
    await ops.getByTestId("action-hold").click();
    await confirmReason("Buyer reported a payment discrepancy (fictional)");
    await expect(orderStatus(ops)).toContainText("On Hold");
    let st = await expectState(reader, w, orderId, {
      status: "on_hold",
      payment: ["awaiting"],
      events: ["status_changed:on_hold"],
      audit: ["order.on_hold"],
    });
    expect(st.onHoldFromStatus).toBe("in_transit");
    await checkPage(ops);
    await ops.getByTestId("action-release").click();
    await confirmReason("Discrepancy resolved with both parties (fictional)");
    await expect(orderStatus(ops)).toContainText("In Transit");
    await expectState(reader, w, orderId, {
      status: "in_transit",
      events: ["status_changed:in_transit"],
      audit: ["order.released"],
    });

    // ---- Shipments (nav) → the shipment → Mark delivered with evidence (ASHP-05, BR-ORD-15) ------------------------
    await navTo(ops, "Admin", "Shipments", "/admin/shipments");
    await ready(ops);
    await loaded(ops);
    await ops.getByTestId("shipment-search").fill(shipmentId);
    await ops.getByTestId("shipment-search-submit").click();
    await loaded(ops);
    await openFromList(ops, `/admin/shipments/${shipmentId}`);
    await ready(ops);
    await loaded(ops);
    await ops.getByTestId("action-mark_delivered").click();
    const dialog = ops.getByRole("alertdialog");
    await dialog
      .getByRole("textbox", { name: /Reason/ })
      .fill("Carrier proof of delivery received by e-mail (fictional)");
    await dialog.locator('input[type="file"]').setInputFiles(pdfFile(`pod-${tok.slice(0, 6)}.pdf`));
    // Wait for the finished upload (its status line), not just the file name: a confirm while it is still uploading
    // only moves focus to the evidence field.
    await expect(dialog.getByText(`pod-${tok.slice(0, 6)}.pdf uploaded.`)).toBeAttached({
      timeout: 20_000,
    });
    await expect(dialog.getByText(/Uploading/)).toHaveCount(0, { timeout: 20_000 });
    await checkPage(ops);
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(ops.getByRole("alertdialog")).toHaveCount(0);
    await expect(shipmentStatus(ops)).toContainText("Delivered");
    st = await expectState(reader, w, orderId, {
      status: "delivered",
      // Ops mark delivered does not confirm for the buyer: the record stays Awaiting until confirmation (D1).
      payment: ["awaiting"],
      events: ["status_changed:delivered"],
      audit: ["order.delivered", "shipment.delivered"],
    });
    expect(st.shipments[0]!.deliveryEvidenceCount).toBe(1);
    expect(st.deliveryConfirmedAt).toBeNull();
    expect((st.autoConfirmDueAt!.getTime() - st.deliveredAt!.getTime()) / DAY).toBeCloseTo(7, 3);
    await ops.context().close();

    // The buyer sees Delivered awaiting their confirmation (WF-026).
    await signInOn(page, b.owner.email);
    await page.goto("/buyer");
    await navTo(page, "Buyer", "Orders", "/buyer/orders");
    await openFromList(page, `/buyer/orders/${orderId}`);
    await expect(orderStatus(page)).toContainText("Delivered");
    await expect(page.getByTestId("order-confirm-delivery")).toBeVisible();
  });
});

// ---- 4. CRON-04 / CRON-05 through the real cron routes ------------------------------------------------------------

// The jobs are global. DB mode (local, no test-support secret): the fixtures are moved into their own 1993 window and
// each job runs at a `now` clock inside it, so every other order (deadlines and due dates in the present) is later than
// that clock and is never touched. TSUP mode (remote / staging, ADR-012): no clock can move, so the journey ages its OWN
// namespaced orders (TSUP-07) to an hour before the 5-day / 7-day instant, runs the job at real time (nothing of ours
// moves), ages them one more hour and runs it again. Hour-granular ageing stands in for the minute before the instant.
test.describe("M4 order jobs (CRON-04, CRON-05)", () => {
  test("@WF-026 @WF-050 @WF-095 CRON-04 cancels an order not accepted within 5 days; CRON-05 confirms a delivery after 7 days and skips an order with an open dispute; the buyer sees both", async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== "chromium-1280",
      "the order jobs are global: one run at a time",
    );
    test.setTimeout(240_000);
    const w = await tradeWorld("j-m4c");
    const { b, s } = w;
    const reader = (await staffApi("super_admin", "j-m4c-reader")).api;
    const buyerApi = await apiAs(b.owner.email);
    const supApi = await apiAs(s.owner.email);

    // CRON-04 fixture: placed through ORD-01..03; DB mode: submitted 1993-07-01 06:00 (deadline + 5 days).
    const { orderId: pendingId } = await orderFor(w, "pending");
    const submitted = new Date("1993-07-01T06:00:00.000Z");
    if (!VIA_TSUP)
      await db.order.update({
        where: { publicId: pendingId },
        data: { submittedAt: submitted, acceptanceDeadline: new Date(submitted.getTime() + 5 * DAY) },
      });
    // CRON-05 fixtures: two orders delivered by the supplier (SSHP-05); DB mode: delivered 1993-07-01 06:00 (due + 7
    // days).
    const delivered = async () => {
      const { orderId, shipmentId } = await orderFor(w, "in_transit");
      const r = await supApi.post(`/api/v1/supplier/shipments/${shipmentId}/events`, {
        headers: key(),
        data: { status: "delivered", occurredAt: new Date().toISOString() },
      });
      expect(r.status(), await r.text()).toBe(201);
      if (!VIA_TSUP)
        await db.order.update({
          where: { publicId: orderId },
          data: { deliveredAt: submitted, autoConfirmDueAt: new Date(submitted.getTime() + 7 * DAY) },
        });
      return orderId;
    };
    const confirmId = await delivered();
    const disputedId = await delivered();
    // The second has an open dispute (DSP-01 by the buyer, BR-DSP-02); its Awaiting payment keeps its status
    // (ADR-011 item 3: only received / pending-clearance payments go on hold).
    const opened = await buyerApi.post(`/api/v1/buyer/orders/${disputedId}/disputes`, {
      headers: key(),
      data: {
        category: "short_shipment",
        description: `Two cartons missing on arrival ${token()} (fictional).`,
      },
    });
    expect(opened.status(), await opened.text()).toBe(201);
    expect((await adminOrder(reader, disputedId)).hasOpenDispute).toBe(true);
    await expectState(reader, w, pendingId, { status: "pending_supplier_acceptance", payment: [] });
    for (const id of [confirmId, disputedId])
      await expectState(reader, w, id, { status: "delivered", payment: ["awaiting"] });

    // Without the secret the routes are refused.
    await cronDenied(page.request, "orders-auto-cancel");
    await cronDenied(page.request, "orders-auto-confirm");

    // A job run: at the DB-mode clock `at`, at real time in TSUP mode.
    const run = (job: string, at: string) => cron(page.request, job, VIA_TSUP ? undefined : new Date(at));

    // CRON-04: just before the deadline nothing of ours moves; at the deadline (inclusive) the order is cancelled.
    if (VIA_TSUP) await age(w, "orders", pendingId, 5 * 24 - 1);
    const early = await run("orders-auto-cancel", "1993-07-06T05:59:00.000Z");
    expect(early.affectedIds ?? []).not.toContain(pendingId);
    await expectState(reader, w, pendingId, { status: "pending_supplier_acceptance" });
    if (VIA_TSUP) await age(w, "orders", pendingId, 1);
    const cancel = await run("orders-auto-cancel", "1993-07-06T06:00:00.000Z");
    expect(cancel.affectedIds).toContain(pendingId);
    const cancelled = await expectState(reader, w, pendingId, {
      status: "cancelled",
      payment: [],
      events: ["status_changed:cancelled"],
      audit: ["order.cancelled"],
    });
    expect(cancelled.cancelReason).toBeTruthy();
    expect(await notices(buyerApi, "order.auto_cancelled_buyer", pendingId)).toHaveLength(1);
    expect(await notices(supApi, "order.auto_cancelled_supplier", pendingId)).toHaveLength(1);
    // Idempotent: a second run at the same clock changes nothing of ours.
    expect(
      (await run("orders-auto-cancel", "1993-07-06T06:00:00.000Z")).affectedIds ?? [],
    ).not.toContain(pendingId);
    expect(
      (await state(reader, w, pendingId)).events.filter((e) => e === "status_changed:cancelled"),
    ).toHaveLength(1);

    // CRON-05: just before the due date nothing; at the due date the undisputed order is confirmed automatically.
    if (VIA_TSUP) for (const id of [confirmId, disputedId]) await age(w, "orders", id, 7 * 24 - 1);
    const before = await run("orders-auto-confirm", "1993-07-08T05:59:00.000Z");
    expect(before.affectedIds ?? []).not.toContain(confirmId);
    await expectState(reader, w, confirmId, { status: "delivered", payment: ["awaiting"] });
    if (VIA_TSUP) for (const id of [confirmId, disputedId]) await age(w, "orders", id, 1);
    const confirm = await run("orders-auto-confirm", "1993-07-08T06:00:00.000Z");
    expect(confirm.affectedIds).toContain(confirmId);
    expect(confirm.affectedIds ?? []).not.toContain(disputedId);
    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS): the automatic confirmation alone leaves the unpaid payment Awaiting;
    // Finance then records the full receipt (PAY-03) and it moves to Pending Clearance, eligible 3 days after the
    // confirmation (not after the receipt).
    await expectState(reader, w, confirmId, { status: "delivered", payment: ["awaiting"], events: ["auto_confirmed"] });
    expect((await recordFullReceipt(confirmId)).status).toBe("pending_clearance");
    const auto = await expectState(reader, w, confirmId, {
      status: "delivered",
      payment: ["pending_clearance"],
      events: ["auto_confirmed"],
      audit: ["order.auto_confirmed", "payment.pending_clearance"],
    });
    expect(auto.autoConfirmed).toBe(true);
    expect(auto.deliveryConfirmedAt).not.toBeNull();
    expect(
      (auto.clearanceEligibleAt!.getTime() - auto.deliveryConfirmedAt!.getTime()) / DAY,
    ).toBeCloseTo(3, 3);
    expect(await notices(buyerApi, "order.auto_confirmed_buyer", confirmId)).toHaveLength(1);
    // The open dispute holds it (BR-DSP-02).
    const held = await expectState(reader, w, disputedId, { status: "delivered", payment: ["awaiting"] });
    expect(held).toMatchObject({ autoConfirmed: false, deliveryConfirmedAt: null });
    expect(
      (await run("orders-auto-confirm", "1993-07-08T06:00:00.000Z")).affectedIds ?? [],
    ).not.toContain(confirmId);

    // The buyer sees both results on the order pages, reached through the Orders nav.
    await signInOn(page, b.owner.email);
    await page.goto("/buyer");
    await navTo(page, "Buyer", "Orders", "/buyer/orders");
    await openFromList(page, `/buyer/orders/${pendingId}`);
    await expect(orderStatus(page)).toContainText("Cancelled");
    await checkPage(page);
    await page.goto("/buyer/orders");
    await openFromList(page, `/buyer/orders/${confirmId}`);
    await expect(orderStatus(page)).toContainText("Delivered");
    await expect(page.getByTestId("delivery-confirmed")).toBeVisible();
    await expect(page.getByTestId("order-payment-status")).toContainText("Pending Clearance");
    await expect(page.getByTestId("order-confirm-delivery")).toHaveCount(0);
    await checkPage(page);
  });
});
