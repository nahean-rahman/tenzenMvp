// WF-069 admin order detail (`/admin/orders/:id`) (T4-34; spec 06 §9; AORD-02, AORD-04…08, AORD-10, AORD-11,
// AORD-13; BR-ORD-08…11, BR-ORD-23, BR-FIN-11/12, BR-GEN-14). Covers: the detail sections (parties with the buyer
// contact (D5), items, shipment link, payment tracking masked for Operations and shown to Finance (BR-FIN-11), order
// total visible to both (BR-FIN-12), documents, activity, linked disputes / tickets empty until M5, no Unlock documents
// or Reassign while their flags are off); every intervention through OrderActionDialog with a reason and its audit
// row: put on hold → release, force status, extend the acceptance deadline, cancel before Processing; flag and clear
// flag; ops note; the role matrix (Operations everything; Disputes hold / release and notes only; Finance and Support
// read only; a buyer denied) with server 403s; spec 10 states (loading, error with Try Again, not found). Every
// fixture is new and fictional in the run's throwaway database.
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { BUYER_OWNER, signIn } from "../shell/helpers";
import { apiPost, auditRows, db, loaded, ready, shown, staffPage } from "./fixtures";
import { isoDay, makeOrder, makePayment, makeShipment, parties } from "./order-fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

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
const dbStatus = async (publicId: string) =>
  (await db.order.findUniqueOrThrow({ where: { publicId } })).status;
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
    const p = await parties();
    const o = await makeOrder(p, "in_transit");
    const s = await makeShipment(o.id, "in_transit", { eta: isoDay(10) });
    await makePayment(o.id, "awaiting");
    await staffPage(page, ["operations"]);
    await open(page, `/admin/orders/${o.publicId}`);
    await expect(page).toHaveTitle(new RegExp(`${o.publicId} \\| Order Operations`));
    await expect(page.getByRole("heading", { level: 1, name: o.publicId })).toBeVisible();
    await expect(status(page)).toContainText("In Transit");
    await expect(page.getByTestId("order-buyer")).toContainText(p.buyerName);
    await expect(page.getByTestId("order-buyer")).toContainText("Lena Fischer (fictional)");
    await expect(page.getByTestId("order-supplier")).toContainText(p.supplierName);
    await expect(page.getByTestId("order-total")).toContainText("$2,500.00");
    await expect(shown(page.getByText(`Jute shopping bags ${p.tok} (fictional)`))).toBeVisible();
    await expect(page.getByTestId(`shipment-link-${s.publicId}`)).toHaveAttribute(
      "href",
      `/admin/shipments/${s.publicId}`,
    );
    await expect(page.getByTestId("payment-masked")).toBeVisible();
    await expect(page.getByTestId("order-payment")).not.toContainText("$2,500.00");
    await expect(page.getByTestId("linked-records")).toContainText(
      "No disputes or support tickets",
    );
    await expect(page.getByTestId("action-cancel")).toHaveCount(0); // In Transit: cancel only before Processing.
    await expect(page.getByText(/Unlock Documents|Reassign/)).toHaveCount(0);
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
    expect(await dbStatus(o.publicId)).toBe("on_hold");
    expect((await auditRows("order.on_hold", { entityPublicId: o.publicId })).length).toBe(1);

    // Release → back to In Transit; audit order.released.
    await page.getByTestId("action-release").click();
    await expect(page.getByRole("alertdialog")).toContainText("In Transit");
    await confirmWithReason(page);
    await expect(status(page)).toContainText("In Transit");
    await expect(page.getByTestId("hold-alert")).toHaveCount(0);
    expect(await dbStatus(o.publicId)).toBe("in_transit");
    expect((await auditRows("order.released", { entityPublicId: o.publicId })).length).toBe(1);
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
    expect((await auditRows("order.note_added", { entityPublicId: o.publicId })).length).toBe(1);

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
    expect((await auditRows("order.flagged", { entityPublicId: o.publicId })).length).toBe(1);
    expect((await auditRows("order.flag_cleared", { entityPublicId: o.publicId })).length).toBe(1);
    await checkPage(page);
  });

  test("@WF-069 extend the acceptance deadline, then cancel before Processing (with audit rows)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const p = await parties();
    const o = await makeOrder(p, "pending_supplier_acceptance");
    await staffPage(page, ["super_admin"]);
    await open(page, `/admin/orders/${o.publicId}`);
    await expect(page.getByTestId("order-deadline")).toContainText("Auto-cancels on");

    await page.getByTestId("action-extend_deadline").click();
    const dialog = page.getByRole("alertdialog");
    const target = isoDay(9);
    await dialog.getByLabel("New acceptance deadline").fill(target);
    await confirmWithReason(page);
    await expect(page.getByText("Acceptance deadline extended").first()).toBeVisible();
    const row = await db.order.findUniqueOrThrow({ where: { publicId: o.publicId } });
    expect(row.acceptanceDeadline?.toISOString().slice(0, 10)).toBe(target);
    expect(
      (await auditRows("order.deadline_extended", { entityPublicId: o.publicId })).length,
    ).toBe(1);

    await page.getByTestId("action-cancel").click();
    await expect(page.getByRole("alertdialog")).toContainText("The order moves to Cancelled");
    await checkPage(page);
    await confirmWithReason(page);
    await expect(status(page)).toContainText("Cancelled");
    expect(await dbStatus(o.publicId)).toBe("cancelled");
    expect((await auditRows("order.cancelled", { entityPublicId: o.publicId })).length).toBe(1);
    await expect(page.getByTestId("action-cancel")).toHaveCount(0);
  });

  test("@WF-069 force status change with a reason (audit before / after)", async ({ page }) => {
    test.setTimeout(120_000);
    const p = await parties();
    const o = await makeOrder(p, "processing");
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
    expect(await dbStatus(o.publicId)).toBe("ready_for_shipment");
    const audit = await auditRows("order.status_forced", { entityPublicId: o.publicId });
    expect(audit.length).toBe(1);
  });

  test("@WF-069 roles: Finance sees amounts read-only, Disputes holds only, Support reads only, buyers denied", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const p = await parties();
    const o = await makeOrder(p, "processing");
    await makePayment(o.id, "awaiting");

    const fin = await rolePage(browser, ["finance"]);
    await open(fin, `/admin/orders/${o.publicId}`);
    await expect(fin.getByTestId("payment-amount")).toContainText("$2,500.00");
    await expect(fin.getByTestId("payment-masked")).toHaveCount(0);
    await expect(fin.getByTestId("no-actions")).toBeVisible();
    await expect(fin.getByTestId("order-flag")).toHaveCount(0);
    await expect(fin.getByTestId("note-submit")).toHaveCount(0);
    expect(await apiPost(fin, `/api/v1/admin/orders/${o.publicId}/hold`, { reason })).toMatchObject(
      { status: 403 },
    );
    await checkPage(fin);
    await fin.context().close();

    const sup = await rolePage(browser, ["support"]);
    await open(sup, `/admin/orders/${o.publicId}`);
    await expect(sup.getByTestId("payment-masked")).toBeVisible();
    await expect(sup.getByTestId("no-actions")).toBeVisible();
    await expect(sup.getByTestId("note-submit")).toHaveCount(0);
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
    const p = await parties();
    const o = await makeOrder(p, "accepted");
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
