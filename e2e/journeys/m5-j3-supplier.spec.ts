// T5-26: journey J3 (supplier), M5 steps 11 (second half) – 13 (docs/reviews/M5/scope.md §10; GOALS J3; CLAUDE.md
// "Settlements over $50,000 need a second Finance approval"; BR-PAY-03, BR-FIN-03/04/05, BR-NOT-09, ADR-011 item 5;
// PAY-05, STL-02/04/05, SFIN-01…04). Earlier steps are re-run through the real M4 API (a large order, > $50,000,
// placed, accepted, processed, shipped, In Transit, delivery confirmed by the buyer), then:
//   the supplier follows the clearance in Finance & Settlements (WF-053): Pending clearance with the eligibility date;
//   +3 days (controllable clock, ./m5-helpers.ts);
//   11b. Finance clears it (WF-071) → the supplier's notice opens the order, the payment reads Cleared;
//   12. a Finance user creates the settlement through the UI (WF-071 Create Settlement): it is over $50,000, so it
//       needs two DIFFERENT Finance approvals (the same user twice is refused, 409 second_approver_required); a second
//       Finance user approves from the settlements list (WF-102) → Processing → Mark Paid with the bank reference →
//       Paid, the payment Settled; the supplier, the buyer and Finance are notified;
//   13. the supplier follows it: Scheduled → Processing → Paid on its settlement record, the notice opens it with the
//       reference and the bank's last four digits, Payment History (WF-054) lists it and the order shows Settled;
//   the audit timeline (WF-074) holds every settlement step with its actor.
// Local and remote (T6-16): fixtures and "+3 days" through the test-support API when TEST_SUPPORT_SECRET is set, the
// run's database otherwise (./trade.ts); every check reads the product API. The two approvers are two Finance fixtures.
// 375 / 768 / 1280.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { formatDate } from "@tenzen/shared";
import { releaseStaffFixtures } from "../auth/staff-api";
import {
  auditOf,
  checkPage,
  clearanceClock,
  confirmDeliveryApi,
  inTransitOrder,
  notices,
  openNotice,
  orderState,
  qaWidthsOnly,
  ref,
  shown,
  staffOn,
  tradeWorld,
  userOn,
  visit,
  write,
} from "./m5-helpers";
import {
  NEEDS_TRADE_HARNESS,
  TRADE_RUNNABLE,
  apiAs,
  auditRows,
  getJson,
  recordFullReceipt,
  releaseTrade,
  staffApi,
} from "./trade";

test.beforeEach(() => {
  test.skip(!TRADE_RUNNABLE, NEEDS_TRADE_HARNESS);
  qaWidthsOnly();
});
// Trade namespaces first (their rows reference the staff fixtures), then the staff namespaces.
test.afterEach(releaseTrade);
test.afterAll(releaseStaffFixtures);

/** STL-03 (Finance / Super Admin): the settlement with its items and approvers. */
type Settlement = {
  id: string;
  status: string;
  requiresSecondApproval: boolean;
  gross: { amountMinor: number } | null;
  bankLast4: string | null;
  payoutReference?: string | null;
  firstApprovedBy: { id: string | null } | null;
  secondApprovedBy: { id: string | null } | null;
  items: { paymentId: string | null }[];
};
const settlement = (reader: APIRequestContext, id: string) =>
  getJson<Settlement>(reader, `/api/v1/admin/finance/settlements/${id}`);

const OPS = "/admin/finance?tab=operations";
const usd = (minor: bigint) =>
  `$${(Number(minor) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function supplierSettlement(page: Page, id: string) {
  await visit(page, `/supplier/finance/settlements/${id}`);
  const d = page.getByTestId("supplier-settlement-detail");
  await expect(d).toBeVisible();
  return d;
}

test.describe("@J3 supplier journey: clearance → settlement → paid", () => {
  test("@J3 @WF-053 @WF-054 @WF-071 @WF-102 @WF-074 supplier follows clearance; Finance clears, settles over $50,000 with two approvers, marks it paid; supplier sees the payout", async ({
    browser,
  }) => {
    test.setTimeout(480_000);
    const w = await tradeWorld("j3");
    // Reads through AORD-02 / PAY-09 / STL-01/03 / AUD-01 as a Super Admin (amounts unmasked).
    const reader = (await staffApi("super_admin", "j3-reader")).api;
    // 40,000 bags: the order (and its payment) is over $50,000.
    const { orderId } = await inTransitOrder(w, 40_000);
    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS): Pending Clearance needs the full amount received AND the delivery
    // confirmed, so Finance records the buyer's payment (PAY-03) first.
    expect((await recordFullReceipt(orderId)).status).toBe("received");
    await confirmDeliveryApi(w, orderId);
    let st = await orderState(reader, orderId);
    expect(st.status).toBe("delivered");
    expect(st.payment.status).toBe("pending_clearance");
    const amount = st.payment.amountMinor;
    expect(amount).toBeGreaterThan(5_000_000n);
    const supApi = await apiAs(w.s.owner.email);
    const buyerApi = await apiAs(w.b.owner.email);
    expect(await notices(supApi, "order.delivery_confirmed_supplier", orderId)).toHaveLength(1);

    // ---- The supplier follows the clearance (WF-053) ------------------------------------------------------------------
    const sup = await userOn(browser, w.s.owner.email);
    await visit(sup, "/supplier/finance");
    const fin = sup.getByTestId("supplier-finance");
    await expect(fin).toContainText(
      "Tenzen records clearance 3 days after the buyer confirms delivery",
    );
    await expect(sup.getByTestId("supplier-bank")).toContainText("•••• 4417");
    const tiles = sup.getByRole("list", { name: "Finance summary" });
    const pendingTile = tiles.getByRole("link", { name: /^Pending clearance/ });
    await expect(pendingTile.getByTestId("kpi-value")).toHaveText("1");
    await expect(pendingTile).toContainText(usd(amount));
    await pendingTile.click();
    await expect(sup).toHaveURL(/\/supplier\/finance\?status=pending_clearance$/);
    await expect(sup.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
    await expect(
      sup.getByTestId("supplier-payments").getByRole("link", { name: orderId }).first(),
    ).toBeAttached();
    await checkPage(sup);
    await visit(sup, `/supplier/orders/${orderId}`);
    await expect(sup.getByTestId("order-payment")).toContainText("Pending Clearance");
    await expect(sup.getByTestId("order-payment")).toContainText(
      formatDate(st.payment.clearanceEligibleAt!),
    );

    // ---- +3 days; 11b. Finance clears it -------------------------------------------------------------------------------
    await clearanceClock(w, orderId, 3);
    const fin1 = await staffOn(browser, ["finance"], `J3 Finance One ${w.tok.slice(0, 4)}`);
    await visit(fin1.page, `${OPS}&view=eligible`);
    await fin1.page.getByTestId("clearance-search").fill(orderId);
    await fin1.page.getByTestId("clearance-search-submit").click();
    await expect(fin1.page.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
    await shown(fin1.page.getByTestId(`clear-${orderId}`)).click();
    await expect(fin1.page.getByRole("dialog")).toContainText(usd(amount));
    await fin1.page.getByTestId("clear-dialog-confirm").click();
    await expect(fin1.page.getByText("Payment cleared", { exact: true }).first()).toBeVisible();
    // B-12 (FF_COMPLETE_ON_SETTLEMENT, approved D-31): the order stays Payment Cleared until its settlement is Paid.
    st = await orderState(reader, orderId);
    expect([st.status, st.payment.status]).toEqual(["payment_cleared", "cleared"]);

    // The supplier's notice opens its order: Cleared.
    const cleared = `Payment for order ${orderId} cleared`;
    await expect
      .poll(() => notices(supApi, "payment.cleared_supplier", orderId))
      .toHaveLength(1);
    await openNotice(sup, "/supplier/notifications", cleared, `/supplier/orders/${orderId}`);
    await expect(sup.getByTestId("order-payment")).toContainText("Cleared");
    await expect(sup.getByTestId("order-status")).toContainText("Payment Cleared");

    // ---- 12. Create the settlement (WF-071): over $50,000 → two approvals ---------------------------------------------
    await visit(fin1.page, OPS);
    await fin1.page.getByTestId("create-settlement").click();
    const create = fin1.page.getByTestId("create-settlement-dialog");
    await expect(create.getByTestId("candidates-loading")).toHaveCount(0);
    const group = create.getByTestId("settlement-group");
    if ((await group.count()) > 0)
      await group.getByRole("radio", { name: new RegExp(`${w.tok}.*USD`) }).click();
    await expect(create.getByTestId(`settlement-payment-${orderId}`)).toBeVisible();
    await expect(create.getByTestId("settlement-gross")).toContainText(usd(amount));
    await expect(create).toContainText("two different Finance users must approve it");
    await checkPage(fin1.page);
    await fin1.page.getByTestId("create-settlement-dialog-confirm").click();
    await expect(
      fin1.page
        .getByText("It is over $50,000, so two Finance approvals are needed.", { exact: true })
        .first(),
    ).toBeVisible();
    // STL-01 by supplier: the supplier's one settlement.
    const list = await getJson<{ items: { id: string }[] }>(
      reader,
      `/api/v1/admin/finance/settlements?supplierId=${w.s.companyId}&limit=100`,
    );
    expect(list.items).toHaveLength(1);
    const s = { publicId: list.items[0]!.id, ...(await settlement(reader, list.items[0]!.id)) };
    expect(s).toMatchObject({
      status: "scheduled",
      requiresSecondApproval: true,
      gross: { amountMinor: Number(amount) },
      bankLast4: "4417",
    });
    expect(s.items.map((i) => i.paymentId)).toEqual([st.payment.id]);

    // The supplier sees it Scheduled.
    let d = await supplierSettlement(sup, s.publicId);
    await expect(d).toContainText("Scheduled");
    await expect(d).toContainText(
      "Finance has recorded this settlement and will approve it for payout.",
    );
    await expect(sup.getByTestId("supplier-settlement-net")).toContainText(usd(amount));
    await expect(d.getByRole("link", { name: orderId }).first()).toHaveAttribute(
      "href",
      `/supplier/orders/${orderId}`,
    );
    await checkPage(sup);

    // First approval (fin1): still Scheduled; the same user again is refused.
    const detail = `/admin/finance/settlements/${s.publicId}`;
    await visit(fin1.page, detail);
    await expect(fin1.page.getByText("Two Finance approvals needed")).toBeVisible();
    await fin1.page.getByTestId("settlement-approve").click();
    await fin1.page.getByTestId("approve-dialog-confirm").click();
    await expect(
      fin1.page.getByText("First approval recorded", { exact: true }).first(),
    ).toBeVisible();
    await expect(fin1.page.getByText("1 of 2 approvals", { exact: true }).first()).toBeVisible();
    await expect(fin1.page.getByTestId("settlement-approve")).toHaveCount(0);
    await checkPage(fin1.page);
    const twice = await write(
      fin1.page,
      "POST",
      `/api/v1/admin/finance/settlements/${s.publicId}/approve`,
    );
    expect([twice.status, twice.reason]).toEqual([409, "second_approver_required"]);
    expect((await settlement(reader, s.publicId)).status).toBe("scheduled");

    // Second approval by another Finance user from the settlements list (WF-102) → Processing.
    const fin2 = await staffOn(browser, ["finance"], `J3 Finance Two ${w.tok.slice(0, 4)}`);
    await visit(fin2.page, "/admin/finance/settlements?awaiting=1");
    await fin2.page.getByTestId("settlement-search").fill(s.publicId);
    await fin2.page.getByTestId("settlement-search-submit").click();
    await expect(fin2.page.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
    await expect(shown(fin2.page.getByTestId(`approve-${s.publicId}`))).toHaveText(
      "Second Approval",
    );
    await checkPage(fin2.page);
    await shown(fin2.page.getByTestId(`approve-${s.publicId}`)).click();
    await fin2.page.getByTestId("approve-dialog-confirm").click();
    await expect(
      fin2.page.getByText(`${s.publicId} approved`, { exact: true }).first(),
    ).toBeVisible();
    let row = await settlement(reader, s.publicId);
    expect(row).toMatchObject({
      status: "processing",
      firstApprovedBy: { id: fin1.user.id },
      secondApprovedBy: { id: fin2.user.id },
    });

    // The supplier sees Processing.
    d = await supplierSettlement(sup, s.publicId);
    await expect(d).toContainText("Processing");
    await expect(d).toContainText("The payout is being sent to your bank.");

    // Mark Paid (fin2, on the record) with the bank reference → Paid, the payment Settled.
    await visit(fin2.page, detail);
    await expect(fin2.page.getByText("Both approvals recorded")).toBeVisible();
    await fin2.page.getByTestId("settlement-mark-paid").click();
    await fin2.page.getByTestId("mark-paid-dialog-confirm").click();
    await expect(fin2.page.getByRole("dialog")).toContainText(
      "Enter the bank's payout reference (at least 3 characters).",
    );
    const reference = ref(`BEFTN-${w.tok.slice(0, 4).toUpperCase()}`);
    await fin2.page.getByTestId("mark-paid-dialog-reference").fill(reference);
    await fin2.page.getByTestId("mark-paid-dialog-confirm").click();
    await expect(
      fin2.page.getByText(`${s.publicId} marked paid`, { exact: true }).first(),
    ).toBeVisible();
    await checkPage(fin2.page);
    row = await settlement(reader, s.publicId);
    expect([row.status, row.payoutReference]).toEqual(["paid", reference]);
    // B-12: marking the settlement Paid completes the order.
    st = await orderState(reader, orderId);
    expect(st.payment.status).toBe("settled");
    expect(st.status).toBe("completed");
    expect(st.events.indexOf("status_changed:payment_cleared")).toBeLessThan(
      st.events.indexOf("status_changed:completed"),
    );

    // BR-NOT-09 / BR-FIN-06: supplier, buyer and Finance notified.
    const paidTitle = `Settlement ${s.publicId} paid`;
    await expect
      .poll(() => notices(supApi, "settlement.paid_supplier", s.publicId))
      .toHaveLength(1);
    expect(await notices(buyerApi, "settlement.paid_buyer", orderId)).toHaveLength(1);
    // Finance is told: both approvers' notification centres (NTF-01) hold the notice.
    for (const f of [fin1, fin2])
      expect(
        (await notices(f.page.request, "settlement.paid_finance", s.publicId)).filter(
          (n) => n.title === paidTitle,
        ),
      ).toHaveLength(1);

    // ---- 13. The supplier follows it to Paid ---------------------------------------------------------------------------
    await openNotice(
      sup,
      "/supplier/notifications",
      paidTitle,
      `/supplier/finance/settlements/${s.publicId}`,
    );
    d = sup.getByTestId("supplier-settlement-detail");
    await expect(d).toContainText("Paid");
    await expect(d).toContainText("The payout was sent to your bank.");
    await expect(d).toContainText(reference);
    await expect(d).toContainText("•••• 4417");
    await expect(sup.getByTestId("supplier-settlement-net")).toContainText(usd(amount));
    await checkPage(sup);
    await visit(sup, "/supplier/finance/payouts");
    await expect(sup.getByTestId("supplier-payouts")).toContainText("No payout requests needed");
    await expect(sup.getByTestId("supplier-payment-history")).toContainText(s.publicId);
    await checkPage(sup);
    await visit(sup, "/supplier/finance");
    const settledTile = sup
      .getByRole("list", { name: "Finance summary" })
      .getByRole("link", { name: /^Settled this year/ });
    await expect(settledTile.getByTestId("kpi-value")).toHaveText("1");
    await expect(settledTile).toContainText(usd(amount));
    await expect(sup.getByTestId("supplier-recent-settlements")).toContainText(s.publicId);
    await visit(sup, `/supplier/orders/${orderId}`);
    await expect(sup.getByTestId("order-payment")).toContainText("Settled");
    await expect(sup.getByTestId("order-status")).toContainText("Completed");
    await sup.context().close();

    // The buyer is told the payment was settled to the supplier.
    const buyer = await userOn(browser, w.b.owner.email);
    await openNotice(
      buyer,
      "/buyer/notifications",
      `Payment for order ${orderId} settled to the supplier`,
      `/buyer/orders/${orderId}`,
    );
    await expect(buyer.getByTestId("order-payment-status")).toContainText("Settled");
    await buyer.context().close();

    // ---- Audit (WF-074): every settlement step, with its actor ---------------------------------------------------------
    const sa = await staffOn(browser, ["super_admin"], `J3 Admin ${w.tok.slice(0, 4)}`);
    const rows = await auditRows(reader, { entityId: s.publicId });
    expect(rows.map((r) => r.action)).toEqual([
      "settlement.created",
      "settlement.first_approved",
      "settlement.approved",
      "settlement.paid",
    ]);
    expect(rows.map((r) => r.actorId)).toEqual([
      fin1.user.id,
      fin1.user.id,
      fin2.user.id,
      fin2.user.id,
    ]);
    expect(await auditOf(reader, "Payment", st.payment.id)).toEqual(
      expect.arrayContaining(["payment.pending_clearance", "payment.cleared", "payment.settled"]),
    );
    await visit(sa.page, `/admin/audit?type=Settlement&entity=${s.publicId}&range=all`);
    await expect(sa.page.getByTestId("audit-logs")).toBeVisible();
    await expect(sa.page.getByLabel("Loading the audit log")).toHaveCount(0, { timeout: 15_000 });
    await expect(sa.page.getByTestId("audit-timeline-heading")).toContainText(s.publicId);
    await expect(sa.page.getByTestId("audit-row-open").filter({ visible: true })).toHaveCount(4);
    await checkPage(sa.page);
    for (const p of [sa.page, fin1.page, fin2.page]) await p.context().close();
  });
});
