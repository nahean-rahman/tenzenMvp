// D-31 finance on the Admin console (approved defaults of docs/BLOCKERS.md):
// - B-18 FF_BANK_RECONCILIATION: WF-071 "Post Adjustment" (STL-12, ADJ-, reason required) and WF-102 "Import Bank
//   Statement" (STL-13) with a manual "Match" of a payout line to a Paid settlement (STL-15), which records the STL-08
//   reconciliation; the settlement then shows "Reconciled".
// - B-13 FF_PAYMENT_INSTALMENTS: "Add Instalment" in the payment drawer of WF-101 (PAY-10).
// - B-97 FF_REFUND_OUTCOMES: "Close Payment" of a cancelled order's payment from Finance Exceptions (PAY-11).
// - B-106: a second approval is offered only to a Finance user (Super Admin approves first).
// The flags are switched on here and the earlier rows restored afterwards (the server caches flags for 10 s, so pages
// are polled). Fixtures are fictional (finance-fixtures.ts).
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import {
  checkPage,
  db,
  finInvoice,
  finOrder,
  finPayment,
  finSettlement,
  finWorld,
  loaded,
  newPage,
  ready,
  shown,
  staffPage,
} from "./finance-fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

const FLAGS = ["FF_BANK_RECONCILIATION", "FF_PAYMENT_INSTALMENTS", "FF_REFUND_OUTCOMES"] as const;

async function withFlags(fn: () => Promise<void>) {
  const before = await db.featureFlag.findMany({ where: { key: { in: [...FLAGS] } } });
  for (const key of FLAGS) await db.featureFlag.upsert({ where: { key }, create: { key, enabled: true }, update: { enabled: true } });
  try {
    await fn();
  } finally {
    for (const key of FLAGS) {
      const b = before.find((r) => r.key === key);
      if (b) await db.featureFlag.update({ where: { key }, data: { enabled: b.enabled } });
      else await db.featureFlag.deleteMany({ where: { key } });
    }
  }
}

/** Reloads `path` until `testId` shows (flag cache). */
async function openWhen(page: Page, path: string, testId: string) {
  await expect(async () => {
    await page.goto(path);
    await ready(page);
    await expect(page.getByTestId(testId).first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await loaded(page);
}

test.describe("@WF-071 @WF-102 D-31 finance operations", () => {
  test("@WF-071 @WF-102 post an adjustment, import a statement, match a payout line, settlement reconciled", async ({ page }, info) => {
    test.skip(info.project.name !== "chromium-1280" && info.project.name !== "chromium-375", "checks 375 / 1280");
    test.setTimeout(180_000);
    await withFlags(async () => {
      const w = await finWorld();
      const o = await finOrder(w, "completed", { totalMinor: 1_860_000n });
      const p = await finPayment(o.id, "cleared", { amount: 1_860_000n });
      const s = await finSettlement(w, [{ id: p.id, orderId: o.id, amountMinor: 1_860_000n }], { status: "paid" });
      await staffPage(page, ["finance"], "d31-ops");

      // WF-071 Manual Adjustment: the reason is required.
      await openWhen(page, "/admin/finance?tab=operations", "adjustments");
      await page.getByTestId("post-adjustment").click();
      await page.getByTestId("adjustment-supplier").fill(w.supplier.publicId);
      await page.getByTestId("adjustment-amount").fill("450.00");
      await page.getByTestId("adjustment-dialog-confirm").click();
      await expect(page.getByTestId("adjustment-dialog")).toContainText("Give a reason");
      await page.getByTestId("adjustment-reason").fill("Freight reimbursement (fictional)");
      await page.getByTestId("adjustment-dialog-confirm").click();
      await expect(page.getByTestId("adjustment-dialog")).toHaveCount(0);
      const adj = await db.ledgerAdjustment.findFirstOrThrow({ where: { supplierId: w.supplier.id } });
      expect(adj).toMatchObject({ amountMinor: 45_000n, direction: "credit", reason: "Freight reimbursement (fictional)" });
      await expect(page.getByTestId("adjustments")).toContainText(adj.publicId);
      await checkPage(page, "operations with adjustments");

      // WF-102: import a statement and match the payout line by hand.
      await openWhen(page, "/admin/finance/settlements", "bank-reconciliation");
      const ref = `PAYOUT ${w.tok.slice(0, 6).toUpperCase()}`;
      await page.getByTestId("import-statement").click();
      await page.getByTestId("import-dialog-file").setInputFiles({
        name: "statement.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(`date,amount,currency,reference,description\n2026-11-24,-18600.00,USD,${ref},Payout (fictional)\n`),
      });
      await page.getByTestId("import-dialog-confirm").click();
      await expect(page.getByTestId("import-dialog")).toHaveCount(0);
      const line = await db.bankStatementLine.findFirstOrThrow({ where: { reference: ref } });
      const bank = page.getByTestId("bank-reconciliation");
      await expect(bank).toContainText(ref);
      await shown(page.getByTestId(`match-${line.id}`)).click();
      await page.getByTestId("match-dialog-settlement").fill(s.publicId);
      await page.getByTestId("match-dialog-confirm").click();
      await expect(page.getByTestId("match-dialog")).toHaveCount(0);
      expect((await db.bankStatementLine.findUniqueOrThrow({ where: { id: line.id } })).status).toBe("matched");
      await checkPage(page, "bank reconciliation");

      // The settlement is reconciled (STL-08 columns) and the list marks it.
      await page.goto(`/admin/finance/settlements/${s.publicId}`);
      await ready(page);
      await loaded(page);
      await expect(page.getByTestId("settlement-reconciled")).toContainText(ref);
      const row = await db.settlement.findUniqueOrThrow({ where: { id: s.id } });
      expect(row.reconcileReference).toBe(ref);
    });
  });

  test("@WF-071 @WF-101 Add Instalment splits an Awaiting payment; Close Payment closes a cancelled order's payment", async ({ page }, info) => {
    test.skip(info.project.name !== "chromium-1280", "one viewport");
    test.setTimeout(180_000);
    await withFlags(async () => {
      const w = await finWorld();
      const o = await finOrder(w, "processing", { totalMinor: 1_560_000n });
      const p = await finPayment(o.id, "awaiting", { amount: 1_560_000n, eligibleAt: null });
      const inv = await finInvoice(o.id, { amount: 1_560_000n });
      await staffPage(page, ["finance"], "d31-inst");

      await page.goto(`/admin/finance/invoices/${inv.publicId}`);
      await ready(page);
      await loaded(page);
      await page.getByTestId("invoice-payment-details").click();
      await expect(async () => {
        await expect(page.getByTestId("drawer-instalment")).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await page.getByTestId("drawer-instalment").click();
      await page.getByTestId("instalment-dialog-label").fill("Balance (70%)");
      await page.getByTestId("instalment-dialog-amount").fill("10920.00");
      await page.getByTestId("instalment-dialog-source").fill("Advance (30%)");
      await page.getByTestId("instalment-dialog-confirm").click();
      await expect(page.getByTestId("instalment-dialog")).toHaveCount(0);
      const rows = await db.payment.findMany({ where: { orderId: o.id }, orderBy: { createdAt: "asc" } });
      expect(rows.map((r) => [r.label, r.amountMinor, r.createdReason])).toEqual([
        ["Advance (30%)", 468_000n, "order_accepted"],
        ["Balance (70%)", 1_092_000n, "instalment"],
      ]);
      expect(rows[0]!.id).toBe(p.id);

      // Finance Exceptions: close the Awaiting payment of a cancelled order.
      const c = await finOrder(w, "cancelled");
      const cp = await finPayment(c.id, "awaiting", { eligibleAt: null });
      await page.goto(`/admin/finance/exceptions?kind=cancelled_order_payment`);
      await ready(page);
      await loaded(page);
      await shown(page.getByTestId(`exception-details-${c.publicId}`)).click();
      await expect(async () => {
        await expect(page.getByTestId("drawer-close-payment")).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await page.getByTestId("drawer-close-payment").click();
      await page.getByTestId("close-payment-reason").fill("Order cancelled before payment (fictional)");
      await page.getByTestId("close-payment-dialog-confirm").click();
      await expect(page.getByTestId("close-payment-dialog")).toHaveCount(0);
      await expect(page.getByTestId("drawer-closed")).toContainText("Order cancelled before payment");
      expect((await db.payment.findUniqueOrThrow({ where: { id: cp.id } })).closedAt).not.toBeNull();
    });
  });

  test("@WF-071 B-106: after a Super Admin's first approval only a Finance user is offered the second approval", async ({ page, browser }, info) => {
    test.skip(info.project.name !== "chromium-1280", "one viewport");
    test.setTimeout(150_000);
    const w = await finWorld();
    const o = await finOrder(w, "completed", { totalMinor: 5_000_100n });
    const p = await finPayment(o.id, "cleared", { amount: 5_000_100n });
    const s = await finSettlement(w, [{ id: p.id, orderId: o.id, amountMinor: 5_000_100n }]);
    const sa = await staffPage(page, ["super_admin"], "d31-sa");
    await db.settlement.update({ where: { id: s.id }, data: { firstApprovedById: sa.id, firstApprovedAt: new Date() } });
    const sa2Page = await newPage(browser);
    await staffPage(sa2Page, ["super_admin"], "d31-sa2");
    await sa2Page.goto(`/admin/finance/settlements/${s.publicId}`);
    await ready(sa2Page);
    await loaded(sa2Page);
    await expect(sa2Page.getByTestId("settlement-detail")).toBeVisible();
    await expect(sa2Page.getByTestId("settlement-approve")).toHaveCount(0);
    const finPage = await newPage(browser);
    await staffPage(finPage, ["finance"], "d31-fin");
    await finPage.goto(`/admin/finance/settlements/${s.publicId}`);
    await ready(finPage);
    await loaded(finPage);
    await expect(finPage.getByTestId("settlement-approve")).toHaveText("Give Second Approval");
    await finPage.getByTestId("settlement-approve").click();
    await finPage.getByTestId("approve-dialog-confirm").click();
    await expect(finPage.getByTestId("approve-dialog")).toHaveCount(0);
    expect((await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("processing");
    await sa2Page.context().close();
    await finPage.context().close();
  });
});
