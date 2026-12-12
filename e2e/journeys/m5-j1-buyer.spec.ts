// T5-26: journey J1 (buyer), M5 steps 14–15 (docs/reviews/M5/scope.md §10; GOALS J1; CLAUDE.md automatic rules
// "An order becomes clearance-eligible 3 days after confirmation"; BR-PAY-03, BR-NOT-09, CTO D2). Earlier steps are
// re-run through the real M4 API (order placed, accepted, processed, shipped, In Transit), then:
//   13. the buyer confirms delivery on the order page (WF-026, ORD-08) → Delivered, payment Pending Clearance,
//       "Clearance eligible" exactly 3 days later; the supplier is told;
//       Finance sees it as Upcoming with "Eligible on <date>" and PAY-05 refuses it (409 not_yet) — the clock has not
//       moved;
//   +3 days (controllable clock, see ./m5-helpers.ts);
//   14. Finance clears it from the eligible queue (WF-071, PAY-05) → Payment Cleared; the buyer, the supplier and
//       Finance are notified (BR-NOT-09); order events and audit rows for each step. B-12 (FF_COMPLETE_ON_SETTLEMENT,
//       approved D-31): the order stays Payment Cleared until the settlement that includes it is Paid, so Finance
//       then settles it (STL-02 → STL-04 → STL-05, under $50,000: one approval) and the order becomes Completed;
//   15. both sides see the clearance: the buyer opens the notice from the notification centre and lands on the order
//       (Completed, payment Settled); the supplier does the same and finds the payment in Finance (WF-053);
//       the Finance dashboard (WF-099) reflects the cleared amount; the Admin dashboard (WF-058) shows live data.
// Local and remote (T6-16): fixtures and "+3 days" through the test-support API when TEST_SUPPORT_SECRET is set, the
// run's database otherwise (./trade.ts); every check reads the product API. 375 / 768 / 1280.
import { expect, test } from "@playwright/test";
import { formatDate } from "@tenzen/shared";
import { releaseStaffFixtures } from "../auth/staff-api";
import {
  HOUR,
  auditOf,
  checkPage,
  clearanceClock,
  inTransitOrder,
  notices,
  openNotice,
  orderState,
  qaWidthsOnly,
  shown,
  staffOn,
  tradeWorld,
  userOn,
  visit,
  write,
} from "./m5-helpers";
import { NEEDS_TRADE_HARNESS, TRADE_RUNNABLE, apiAs, recordFullReceipt, releaseTrade, staffApi } from "./trade";

test.beforeEach(() => {
  test.skip(!TRADE_RUNNABLE, NEEDS_TRADE_HARNESS);
  qaWidthsOnly();
});
// Trade namespaces first (their rows reference the staff fixtures), then the staff namespaces.
test.afterEach(releaseTrade);
test.afterAll(releaseStaffFixtures);

const OPS = "/admin/finance?tab=operations";

test.describe("@J1 buyer journey: delivery → clearance → completed", () => {
  test("@J1 @WF-026 @WF-071 @WF-099 @WF-053 @WF-058 buyer confirms delivery → +3 days eligible → Finance clears → Payment Cleared → Completed; everyone notified and both sides see it", async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const w = await tradeWorld("j1");
    // Reads through AORD-02 / PAY-09 / AUD-01 as a Super Admin (amounts unmasked).
    const reader = (await staffApi("super_admin", "j1-reader")).api;
    const { orderId } = await inTransitOrder(w);
    let st = await orderState(reader, orderId);
    expect(st.status).toBe("in_transit");
    expect(st.payment.status).toBe("awaiting");

    // ---- 13. Buyer confirms delivery (WF-026, ORD-08) ---------------------------------------------------------------
    const buyer = await userOn(browser, w.b.owner.email);
    await visit(buyer, `/buyer/orders/${orderId}`);
    await expect(buyer.getByTestId("order-payment-status")).toContainText("Awaiting Payment");
    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS): Pending Clearance needs the full amount received AND the delivery
    // confirmed, so Finance records the buyer's payment (PAY-03) first.
    expect((await recordFullReceipt(orderId)).status).toBe("received");
    await buyer.getByTestId("order-confirm-delivery").click();
    const confirm = buyer.getByRole("alertdialog", {
      name: new RegExp(`Confirm delivery of ${orderId}`),
    });
    await confirm.getByRole("radio", { name: "Good" }).click();
    await confirm.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(confirm).toBeHidden();
    await expect(buyer.getByTestId("order-notice")).toContainText("Delivery confirmed");
    await expect(buyer.getByTestId("order-status")).toContainText("Delivered");
    await expect(buyer.getByTestId("order-payment-status")).toContainText("Pending Clearance");
    st = await orderState(reader, orderId);
    expect(st.status).toBe("delivered");
    expect(st.payment.status).toBe("pending_clearance");
    const eligibleAt = st.payment.clearanceEligibleAt!;
    expect(eligibleAt.getTime() - st.deliveryConfirmedAt!.getTime()).toBe(72 * HOUR);
    await expect(buyer.getByTestId("order-payment")).toContainText(formatDate(eligibleAt));
    await checkPage(buyer);
    const supApi = await apiAs(w.s.owner.email);
    const buyerApi = await apiAs(w.b.owner.email);
    expect(await notices(supApi, "order.delivery_confirmed_supplier", orderId)).toHaveLength(1);

    // Finance before the clock moves: Upcoming with its date, nothing to clear, PAY-05 refuses (409 not_yet).
    const fin = await staffOn(browser, ["finance"], `J1 Finance ${w.tok.slice(0, 4)}`);
    const queueFor = async (view: string) => {
      await visit(fin.page, `${OPS}&view=${view}`);
      await fin.page.getByTestId("clearance-search").fill(orderId);
      await fin.page.getByTestId("clearance-search-submit").click();
      await expect(fin.page.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
    };
    await queueFor("upcoming");
    await expect(shown(fin.page.getByTestId(`details-${orderId}`))).toBeVisible();
    await expect(
      fin.page
        .getByTestId("clearance-queue")
        .locator('[data-clearance="not_yet"]')
        .filter({ visible: true })
        .first(),
    ).toContainText(`Eligible on ${formatDate(eligibleAt)}`);
    await expect(fin.page.getByTestId(`clear-${orderId}`)).toHaveCount(0);
    const early = await write(
      fin.page,
      "POST",
      `/api/v1/admin/finance/payments/${st.payment.id}/clear`,
    );
    expect(early.status).toBe(409);
    expect(early.details?.blockedBy).toBe("not_yet");
    expect((await orderState(reader, orderId)).payment.status).toBe("pending_clearance");

    // ---- +3 days ------------------------------------------------------------------------------------------------------
    await clearanceClock(w, orderId, 3);
    st = await orderState(reader, orderId);
    expect(st.payment.clearanceEligibleAt!.getTime() - st.deliveryConfirmedAt!.getTime()).toBe(
      72 * HOUR,
    );
    expect(st.payment.clearanceEligibleAt!.getTime()).toBeLessThan(Date.now());

    // ---- 14. Finance clears it (WF-071, PAY-05) → Payment Cleared → Completed ------------------------------------------
    await queueFor("upcoming");
    await expect(fin.page.getByTestId(`details-${orderId}`)).toHaveCount(0);
    await queueFor("eligible");
    await shown(fin.page.getByTestId(`clear-${orderId}`)).click();
    const dlg = fin.page.getByRole("dialog");
    await expect(dlg).toContainText(`Clear the payment for ${orderId}?`);
    await expect(dlg).toContainText(w.supplierName);
    await fin.page
      .getByTestId("clear-dialog-note")
      .fill("Buyer's T/T matched on the bank statement (fictional).");
    await fin.page.getByTestId("clear-dialog-confirm").click();
    await expect(fin.page.getByText("Payment cleared", { exact: true }).first()).toBeVisible();
    await expect(fin.page.getByTestId(`clear-${orderId}`)).toHaveCount(0);
    st = await orderState(reader, orderId);
    expect(st.payment.status).toBe("cleared");
    expect(st.payment.clearedById).toBe(fin.user.id);
    // B-12: Payment Cleared, not Completed yet (the settlement is not Paid).
    expect(st.status).toBe("payment_cleared");
    expect(st.events).toEqual(
      expect.arrayContaining([
        "status_changed:delivered",
        "delivery_confirmed",
        "status_changed:payment_cleared",
      ]),
    );
    expect(st.events).not.toContain("status_changed:completed");
    expect(await auditOf(reader, "Order", orderId)).not.toContain("order.completed");
    expect(await auditOf(reader, "Payment", st.payment.id)).toEqual([
      "payment.created",
      "payment.received", // PAY-03 by Finance before the confirmation (B-13)
      "payment.pending_clearance",
      "payment.cleared",
    ]);
    // Clearing twice is refused.
    expect(
      (await write(fin.page, "POST", `/api/v1/admin/finance/payments/${st.payment.id}/clear`))
        .status,
    ).toBe(409);

    // B-12: Finance settles the cleared payment (STL-02 → STL-04, one approval under $50,000 → STL-05 Paid); marking
    // the settlement Paid completes the order.
    const created = await write(fin.page, "POST", "/api/v1/admin/finance/settlements", {
      supplierId: w.s.companyId,
      paymentIds: [st.payment.id],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const stlId = created.body!.id as string;
    const approved = await write(fin.page, "POST", `/api/v1/admin/finance/settlements/${stlId}/approve`);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const paid = await write(fin.page, "POST", `/api/v1/admin/finance/settlements/${stlId}/mark-paid`, {
      reference: `BEFTN-J1-${w.tok.slice(0, 4).toUpperCase()}`,
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    st = await orderState(reader, orderId);
    expect(st.payment.status).toBe("settled");
    expect(st.status).toBe("completed");
    expect(st.events).toEqual(
      expect.arrayContaining(["status_changed:payment_cleared", "status_changed:completed"]),
    );
    expect(st.events.indexOf("status_changed:payment_cleared")).toBeLessThan(
      st.events.indexOf("status_changed:completed"),
    );
    const orderAudit = await auditOf(reader, "Order", orderId);
    expect(orderAudit).toEqual(
      expect.arrayContaining([
        "order.delivered",
        "order.delivery_confirmed",
        "order.payment_cleared",
        "order.completed",
      ]),
    );

    // BR-NOT-09: buyer members, supplier members and Finance are notified.
    const title = `Payment for order ${orderId} cleared`;
    await expect
      .poll(() => notices(buyerApi, "payment.cleared_buyer", orderId))
      .toHaveLength(1);
    expect(await notices(supApi, "payment.cleared_supplier", orderId)).toHaveLength(1);
    // Finance is told: the clearing Finance user's own notification centre (NTF-01) holds the notice.
    expect(
      (await notices(fin.page.request, "payment.cleared_finance", orderId)).filter((n) => n.title === title),
    ).toHaveLength(1);

    // WF-099: the Finance dashboard loads with live figures and the attention panel.
    await visit(fin.page, "/admin/finance");
    await expect(fin.page.getByTestId("dashboard-as-of")).toContainText("As of");
    await expect(fin.page.getByTestId("needs-attention")).toBeVisible();
    await checkPage(fin.page);

    // ---- 15. Both sides see the clearance ---------------------------------------------------------------------------
    // Buyer: the notice in the centre opens the order: Completed, payment Settled (the settlement was Paid).
    await openNotice(buyer, "/buyer/notifications", title, `/buyer/orders/${orderId}`);
    await expect(buyer.getByTestId("order-status")).toContainText("Completed");
    await expect(buyer.getByTestId("order-payment-status")).toContainText("Settled");
    await expect(buyer.getByTestId("order-confirm-delivery")).toHaveCount(0);
    await checkPage(buyer);
    const read = await notices(buyerApi, "payment.cleared_buyer", orderId);
    expect(read).toHaveLength(1);
    expect(read[0]!.readAt).not.toBeNull();
    await buyer.context().close();

    // Supplier: the notice opens its order (Completed, Settled); Finance & Settlements lists the payment as Settled.
    const sup = await userOn(browser, w.s.owner.email);
    await openNotice(sup, "/supplier/notifications", title, `/supplier/orders/${orderId}`);
    await expect(sup.getByTestId("order-status")).toContainText("Completed");
    await expect(sup.getByTestId("order-payment")).toContainText("Settled");
    await checkPage(sup);
    await visit(sup, "/supplier/finance?status=settled");
    const payments = sup.getByTestId("supplier-payments");
    await expect(payments.getByRole("link", { name: orderId }).first()).toBeAttached();
    await checkPage(sup);
    await sup.context().close();

    // WF-058: the Admin dashboard (Super Admin) reads live data: tiles mirror ADASH-01, and the cleared amount in range
    // includes this order's payment.
    const sa = await staffOn(browser, ["super_admin"], `J1 Admin ${w.tok.slice(0, 4)}`);
    const res = sa.page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/admin/dashboard" && r.request().method() === "GET",
    );
    await sa.page.goto("/admin");
    const dash = (await (await res).json()) as {
      masked: boolean;
      attention: Record<string, number>;
      clearance: { clearedUsd: { amountMinor: number } | null };
    };
    expect(dash.masked).toBe(false);
    expect(dash.clearance.clearedUsd!.amountMinor).toBeGreaterThanOrEqual(
      Number(st.payment.amountMinor),
    );
    await expect(sa.page.getByTestId("admin-dashboard")).toBeVisible();
    await expect(sa.page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 15_000 });
    await expect(
      sa.page
        .getByTestId("dash-attention")
        .locator("li")
        .filter({ hasText: "Payments pending clearance" })
        .getByTestId("kpi-value"),
    ).toHaveText(dash.attention.paymentsPendingClearance!.toLocaleString("en-US"));
    await checkPage(sa.page);
    await sa.page.context().close();
    await fin.page.context().close();
  });
});
