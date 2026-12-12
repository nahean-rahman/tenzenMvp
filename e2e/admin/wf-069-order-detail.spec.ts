// WF-069 admin order detail (`/admin/orders/:id`) (T4-34; spec 06 §9; AORD-02, AORD-04…08, AORD-10, AORD-11,
// AORD-13; BR-ORD-08…11, BR-ORD-23, BR-FIN-11/12, BR-GEN-14). Covers: the detail sections (parties with the buyer
// contact (D5), items, shipment link, payment tracking masked for Operations and shown to Finance (BR-FIN-11), order
// total visible to both (BR-FIN-12), documents, activity, linked disputes / tickets empty until M5, no Unlock documents
// or Reassign while their flags are off); every intervention through OrderActionDialog with a reason and its audit
// row: put on hold → release, force status, extend the acceptance deadline, cancel before Processing; flag and clear
// flag; ops note; the role matrix (Operations everything; Disputes hold / release and notes only; Finance and Support
// read only; a buyer denied) with server 403s; spec 10 states (loading, error with Try Again, not found). Every
// fixture is new and fictional.
//
// Two sources for the order, one set of assertions (T6-19):
// - with the test-support API (remote preview / staging, or a local run that exports TEST_SUPPORT_SECRET): a TSUP-03
//   trade_world whose order is driven to the stage through the real product API (accept creates the `awaiting`
//   payment row, BR-PAY-01); the order status, deadline and audit rows are read back through AORD-02 and AUD-01 as
//   the signed-in staff member; TSUP-04 removes the namespaces in afterAll;
// - otherwise: rows written into the run's throwaway database (./order-fixtures.ts) and read back from it, as before.
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE, TSUP_AVAILABLE } from "../remote";
import { BUYER_OWNER, signIn } from "../shell/helpers";
import { releaseSmokeFixtures, tradeOrder, tradeWorld, type TradeStage } from "../staging-smoke/harness";
import { apiPost, auditRows, db, expectSupportConsoleOnly, loaded, ready, shown, staffPage } from "./fixtures";
import { isoDay, makeOrder, makePayment, makeShipment, parties } from "./order-fixtures";

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
});

// TSUP-04: this worker's trade and staff namespaces (no-op without the test-support API).
test.afterAll(async () => releaseSmokeFixtures());

const VIA_API = TSUP_AVAILABLE;

interface OpsOrder {
  publicId: string;
  buyerName: string;
  supplierName: string;
  itemName: string;
  shipmentPublicId: string | null;
}

/**
 * An order in `stage` with fictional parties: through the trade API with the test-support API, else in the database
 * (one line of 2,000 jute bags, $2,500.00; an In Transit shipment due in 10 days; `payment` adds the awaiting row).
 */
async function opsOrder(stage: TradeStage, opts: { payment?: boolean } = {}): Promise<OpsOrder> {
  if (VIA_API) {
    const w = await tradeWorld("wf069");
    const o = await tradeOrder(w, stage);
    return { publicId: o.orderId, buyerName: w.buyer.name, supplierName: w.supplier.name, itemName: w.product.name, shipmentPublicId: o.shipmentId };
  }
  const p = await parties();
  const o = await makeOrder(p, stage);
  const s = stage === "in_transit" ? await makeShipment(o.id, "in_transit", { eta: isoDay(10) }) : null;
  if (opts.payment) await makePayment(o.id, "awaiting");
  return {
    publicId: o.publicId,
    buyerName: p.buyerName,
    supplierName: p.supplierName,
    itemName: `Jute shopping bags ${p.tok} (fictional)`,
    shipmentPublicId: s?.publicId ?? null,
  };
}

/** AORD-02 as the page's staff member. */
async function adminOrder(page: Page, publicId: string) {
  const res = await page.request.get(`/api/v1/admin/orders/${publicId}`);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as { status: string; acceptanceDeadline: string | null; total: { amountMinor: number; currency: string } };
}

/** The order total as the console formats it ($2,500.00 for the database fixture). */
async function totalText(page: Page, publicId: string) {
  if (!VIA_API) return "$2,500.00";
  const { total } = await adminOrder(page, publicId);
  return new Intl.NumberFormat("en-US", { style: "currency", currency: total.currency }).format(total.amountMinor / 100);
}

/** Audit rows of `action` for the order: the database locally, AUD-01 as the page's staff member otherwise. */
async function auditCount(page: Page, action: string, publicId: string) {
  if (!VIA_API) return (await auditRows(action, { entityPublicId: publicId })).length;
  const res = await page.request.get(`/api/v1/admin/audit-logs?action=${encodeURIComponent(action)}&entityId=${publicId}`);
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { items: { action: string }[] }).items.filter((i) => i.action === action).length;
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await ready(page);
  await loaded(page);
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

async function rolePage(browser: Browser, roles: StaffRole[]) {
  const use = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? null,
    extraHTTPHeaders: use.extraHTTPHeaders ?? {},
  });
  const page = await ctx.newPage();
  await staffPage(page, roles);
  return page;
}

const status = (page: Page) => page.getByTestId("order-status");
const dbStatus = async (page: Page, publicId: string) =>
  VIA_API ? (await adminOrder(page, publicId)).status : (await db.order.findUniqueOrThrow({ where: { publicId } })).status;
const reason = "Checked with both parties by phone (fictional)";

/** Fill the dialog's reason and confirm (OrderActionDialog / ReasonDialog). */
async function confirmWithReason(page: Page) {
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: /Reason/ }).fill(reason);
  await dialog.getByTestId("reason-dialog-confirm").click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
}

test.describe("@WF-069 admin order detail", () => {
  test("@WF-069 sections, payment masked for Operations, hold → release, note, flag → clear (with audit rows)", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const o = await opsOrder("in_transit", { payment: true });
    await staffPage(page, ["operations"]);
    const total = await totalText(page, o.publicId);
    await open(page, `/admin/orders/${o.publicId}`);
    await expect(page).toHaveTitle(new RegExp(`${o.publicId} \\| Order Operations`));
    await expect(page.getByRole("heading", { level: 1, name: o.publicId })).toBeVisible();
    await expect(status(page)).toContainText("In Transit");
    await expect(page.getByTestId("order-buyer")).toContainText(o.buyerName);
    await expect(page.getByTestId("order-buyer")).toContainText("Lena Fischer (fictional)");
    await expect(page.getByTestId("order-supplier")).toContainText(o.supplierName);
    await expect(page.getByTestId("order-total")).toContainText(total);
    await expect(shown(page.getByText(o.itemName))).toBeVisible();
    await expect(page.getByTestId(`shipment-link-${o.shipmentPublicId}`)).toHaveAttribute(
      "href",
      `/admin/shipments/${o.shipmentPublicId}`,
    );
    await expect(page.getByTestId("payment-masked")).toBeVisible();
    await expect(page.getByTestId("order-payment")).not.toContainText(total);
    await expect(page.getByTestId("linked-records")).toContainText(
      "No disputes or support tickets",
    );
    await expect(page.getByTestId("action-cancel")).toHaveCount(0); // In Transit: cancel only before Processing.
    // FF_SHIPMENT_REASSIGN on (B-86, approved D-31): Operations may reassign the order's shipment (AORD-12);
    // "Unlock a Document" (B-85) shows only while a current document is locked, and this order has none.
    await expect(page.getByTestId(`reassign-${o.shipmentPublicId}`)).toHaveText("Reassign Shipment");
    await expect(page.getByTestId("action-unlock_documents")).toHaveCount(0);
    await checkPage(page);

    // Put on hold → On Hold with the alert; audit order.on_hold.
    await page.getByTestId("action-hold").click();
    await expect(page.getByRole("alertdialog")).toContainText(o.publicId);
    await page.getByRole("alertdialog").getByTestId("reason-dialog-confirm").click();
    await expect(page.getByRole("alertdialog")).toBeVisible(); // reason required
    await confirmWithReason(page);
    await expect(status(page)).toContainText("On Hold");
    // A11Y-03 (T4-43): Put On Hold is no longer offered; focus moves to the new status, not <body>.
    await expect(page.locator('[data-testid="order-detail"] [data-testid="order-status"]')).toBeFocused();
    await expect(page.getByTestId("hold-alert")).toContainText(reason);
    expect(await dbStatus(page, o.publicId)).toBe("on_hold");
    expect(await auditCount(page, "order.on_hold", o.publicId)).toBe(1);

    // Release → back to In Transit; audit order.released.
    await page.getByTestId("action-release").click();
    await expect(page.getByRole("alertdialog")).toContainText("In Transit");
    await confirmWithReason(page);
    await expect(status(page)).toContainText("In Transit");
    await expect(page.getByTestId("hold-alert")).toHaveCount(0);
    expect(await dbStatus(page, o.publicId)).toBe("in_transit");
    expect(await auditCount(page, "order.released", o.publicId)).toBe(1);
    await expect(page.getByTestId("order-activity").locator("li").first()).toBeVisible();

    // Ops note (staff only).
    await page.getByTestId("note-submit").click();
    await expect(page.getByTestId("ops-notes")).toContainText("Write the note first.");
    await page
      .getByTestId("note-body")
      .fill("Supplier promised the B/L copy by Friday (fictional).");
    await page.getByTestId("note-submit").click();
    await expect(page.getByTestId("ops-note")).toContainText(
      "Supplier promised the B/L copy by Friday (fictional).",
    );
    expect(await auditCount(page, "order.note_added", o.publicId)).toBe(1);

    // Flag → Flagged chip → clear.
    await page.getByTestId("order-flag").click();
    await page.getByRole("alertdialog").getByRole("combobox", { name: "Flag type" }).click();
    await page.getByRole("option", { name: "Document missing" }).click();
    await page.getByTestId("flag-dialog-reason").fill("Packing list not uploaded yet (fictional)");
    await page.getByTestId("flag-dialog-confirm").click();
    await expect(page.getByTestId("order-flag-item")).toContainText("Document missing");
    await expect(
      page.locator('[data-testid="order-signals"] [data-signal="flagged"]'),
    ).toBeVisible();
    await page.getByTestId("order-clear-flag").click();
    await page.getByTestId("clear-dialog-confirm").click();
    await expect(page.getByTestId("order-flag-item")).toHaveAttribute(
      "data-flag-status",
      "cleared",
    );
    expect(await auditCount(page, "order.flagged", o.publicId)).toBe(1);
    expect(await auditCount(page, "order.flag_cleared", o.publicId)).toBe(1);
    await checkPage(page);
  });

  test("@WF-069 extend the acceptance deadline, then cancel before Processing (with audit rows)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const o = await opsOrder("pending_supplier_acceptance");
    await staffPage(page, ["super_admin"]);
    await open(page, `/admin/orders/${o.publicId}`);
    await expect(page.getByTestId("order-deadline")).toContainText("Auto-cancels on");

    await page.getByTestId("action-extend_deadline").click();
    const dialog = page.getByRole("alertdialog");
    const target = isoDay(9);
    await dialog.getByLabel("New acceptance deadline").fill(target);
    await confirmWithReason(page);
    await expect(page.getByText("Acceptance deadline extended").first()).toBeVisible();
    const deadline = VIA_API
      ? (await adminOrder(page, o.publicId)).acceptanceDeadline
      : (await db.order.findUniqueOrThrow({ where: { publicId: o.publicId } })).acceptanceDeadline?.toISOString();
    expect(deadline?.slice(0, 10)).toBe(target);
    expect(await auditCount(page, "order.deadline_extended", o.publicId)).toBe(1);

    await page.getByTestId("action-cancel").click();
    await expect(page.getByRole("alertdialog")).toContainText("The order moves to Cancelled");
    await checkPage(page);
    await confirmWithReason(page);
    await expect(status(page)).toContainText("Cancelled");
    expect(await dbStatus(page, o.publicId)).toBe("cancelled");
    expect(await auditCount(page, "order.cancelled", o.publicId)).toBe(1);
    await expect(page.getByTestId("action-cancel")).toHaveCount(0);
  });

  test("@WF-069 force status change with a reason (audit before / after)", async ({ page }) => {
    test.setTimeout(120_000);
    const o = await opsOrder("processing");
    await staffPage(page, ["operations"]);
    await open(page, `/admin/orders/${o.publicId}`);
    await page.getByTestId("action-force_status").click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(dialog).toContainText("Choose the new status.");
    await dialog.getByRole("combobox", { name: "New status" }).click();
    await expect(page.getByRole("option", { name: "Processing", exact: true })).toHaveCount(0);
    await expect(page.getByRole("option", { name: "On Hold", exact: true })).toHaveCount(0);
    // Security L-3 (ADR-010 item 4): forceStatusTargets leaves out the finance-owned statuses the server refuses.
    await expect(page.getByRole("option", { name: "Payment Cleared", exact: true })).toHaveCount(0);
    await expect(page.getByRole("option", { name: "Completed", exact: true })).toHaveCount(0);
    await page.getByRole("option", { name: "Ready for Shipment", exact: true }).click();
    await confirmWithReason(page);
    await expect(status(page)).toContainText("Ready for Shipment");
    expect(await dbStatus(page, o.publicId)).toBe("ready_for_shipment");
    expect(await auditCount(page, "order.status_forced", o.publicId)).toBe(1);
  });

  test("@WF-069 roles: Finance sees amounts read-only, Disputes holds only, Support has no Admin console (B-46), buyers denied", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const o = await opsOrder("processing", { payment: true });

    const fin = await rolePage(browser, ["finance"]);
    await open(fin, `/admin/orders/${o.publicId}`);
    await expect(fin.getByTestId("payment-amount")).toContainText(await totalText(fin, o.publicId));
    await expect(fin.getByTestId("payment-masked")).toHaveCount(0);
    await expect(fin.getByTestId("no-actions")).toBeVisible();
    await expect(fin.getByTestId("order-flag")).toHaveCount(0);
    await expect(fin.getByTestId("note-submit")).toHaveCount(0);
    expect(await apiPost(fin, `/api/v1/admin/orders/${o.publicId}/hold`, { reason })).toMatchObject(
      { status: 403 },
    );
    await checkPage(fin);
    await fin.context().close();

    // B-46 (approved D-31, FF_SUPPORT_NO_ADMIN_CONSOLE): a support-only user holds no Admin console; the shell
    // denies the page. The order read (AORD-02) still masks the payment amount for Support (BR-FIN-11), and the
    // writes stay refused.
    const sup = await rolePage(browser, ["support"]);
    await sup.goto(`/admin/orders/${o.publicId}`);
    await ready(sup);
    await expectSupportConsoleOnly(sup);
    await expect(sup.getByTestId("order-detail")).toHaveCount(0);
    const supRead = await sup.request.get(`/api/v1/admin/orders/${o.publicId}`);
    expect(supRead.status()).toBe(200);
    expect((await supRead.json()).payment).toMatchObject({ masked: true, amount: null });
    expect(await apiPost(sup, `/api/v1/admin/orders/${o.publicId}/hold`, { reason })).toMatchObject({ status: 403 });
    await sup.context().close();

    const dis = await rolePage(browser, ["disputes"]);
    await open(dis, `/admin/orders/${o.publicId}`);
    await expect(dis.getByTestId("action-hold")).toBeVisible();
    for (const a of ["force_status", "cancel", "extend_deadline"])
      await expect(dis.getByTestId(`action-${a}`)).toHaveCount(0);
    await expect(dis.getByTestId("order-flag")).toHaveCount(0);
    await expect(dis.getByTestId("note-submit")).toBeVisible();
    expect(
      await apiPost(dis, `/api/v1/admin/orders/${o.publicId}/force-status`, {
        toStatus: "accepted",
        reason,
      }),
    ).toMatchObject({ status: 403 });
    await dis.getByTestId("action-hold").click();
    await confirmWithReason(dis);
    await expect(status(dis)).toContainText("On Hold");
    await expect(dis.getByTestId("action-release")).toBeVisible();
    await dis.context().close();

    const use = test.info().project.use;
    const ctx = await browser.newContext({
      baseURL: use.baseURL,
      viewport: use.viewport ?? null,
      extraHTTPHeaders: use.extraHTTPHeaders ?? {},
    });
    const buyer = await ctx.newPage();
    await signIn(buyer, BUYER_OWNER);
    await buyer.goto(`/admin/orders/${o.publicId}`);
    await expect(buyer.getByTestId("permission-denied")).toBeVisible();
    await expect(buyer.getByTestId("order-detail")).toHaveCount(0);
    await ctx.close();
  });

  test("@WF-069 spec 10 states: loading, error with Try Again, not found", async ({ page }) => {
    test.setTimeout(120_000);
    const o = await opsOrder("accepted");
    await staffPage(page, ["operations"]);
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    let fail = true;
    await page.route(new RegExp(`/api/v1/admin/orders/${o.publicId}$`), async (route) => {
      if (fail) {
        await held;
        fail = false;
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_t434_069" },
          }),
        });
      }
      return route.fallback();
    });
    await page.goto(`/admin/orders/${o.publicId}`);
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load this order");
    await expect(err).toContainText("req_t434_069");
    await checkPage(page);
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("order-detail")).toBeVisible();
    await page.unrouteAll({ behavior: "wait" });

    await open(page, "/admin/orders/ORD-99999999");
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this record");
    // UX-11 (T4-43): a safe way back instead of Try Again.
    await expect(page.getByTestId("not-found-exit")).toHaveText("Back to Orders");
    await expect(page.getByTestId("not-found-exit")).toHaveAttribute("href", "/admin/orders");
    await expect(page.getByTestId("not-found").getByRole("button", { name: "Try Again" })).toHaveCount(0);
  });
});
