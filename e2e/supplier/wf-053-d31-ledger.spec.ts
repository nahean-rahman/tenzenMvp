// D-31 B-18 (BR-FIN-19 approved): the WF-053 ledger on `/supplier/finance` (SFIN-06), shown while
// FF_BANK_RECONCILIATION is on: Date | Reference | Description | Debit | Credit | Balance, newest first, with the running
// balance. A Paid settlement is a credit, its platform fee line (FF_PLATFORM_FEE on, 0 % in V1) a $0.00 debit, and an
// ADJ- adjustment Finance posted carries its reason. The test switches both flags on and restores the earlier flag rows
// afterwards (the server reads flags with a 10 s cache, so the page is polled). Fixtures are fictional
// (e2e/admin/finance-fixtures.ts).
import { expect, test } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { checkPage, db, finOrder, finPayment, finSettlement, finWorld, loaded, ready, userPage } from "../admin/finance-fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

const FLAGS = ["FF_BANK_RECONCILIATION", "FF_PLATFORM_FEE"] as const;

test.describe("@WF-053 supplier ledger (B-18)", () => {
  test("@WF-053 ledger rows: a paid settlement credit, a 0% fee line and an ADJ- adjustment with the running balance; hidden for Sales", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "chromium-1280" && info.project.name !== "chromium-375", "ledger checks 375 / 1280");
    test.setTimeout(150_000);
    const before = await db.featureFlag.findMany({ where: { key: { in: [...FLAGS] } } });
    for (const key of FLAGS) await db.featureFlag.upsert({ where: { key }, create: { key, enabled: true }, update: { enabled: true } });
    try {
      const w = await finWorld();
      const o = await finOrder(w, "completed", { totalMinor: 500_000n });
      const p = await finPayment(o.id, "cleared", { amount: 500_000n });
      const s = await finSettlement(w, [{ id: p.id, orderId: o.id, amountMinor: 500_000n }], { status: "paid" });
      const adj = await db.ledgerAdjustment.create({
        data: {
          supplierId: w.supplier.id,
          direction: "credit",
          amountMinor: 45_000n,
          currency: "USD",
          reason: "Freight reimbursement (fictional)",
        },
      });

      await userPage(page, w.supplier.members.finance.email);
      const ledger = page.getByTestId("supplier-ledger");
      await expect(async () => {
        await page.goto("/supplier/finance");
        await ready(page);
        await expect(ledger).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await loaded(page);
      await expect(ledger.getByRole("heading", { name: "Ledger" })).toBeVisible();

      const rows = ledger.getByTestId("ledger-row").filter({ visible: true });
      await expect(rows).toHaveCount(3);
      await expect(rows.nth(0)).toHaveAttribute("data-reference", adj.publicId);
      await expect(rows.nth(1)).toHaveAttribute("data-kind", "fee");
      await expect(rows.nth(2)).toHaveAttribute("data-kind", "settlement");
      await expect(rows.nth(2)).toHaveAttribute("data-reference", s.publicId);
      await expect(ledger).toContainText("Manual adjustment — Freight reimbursement (fictional)");
      await expect(ledger).toContainText("Platform commission 0%");
      await expect(ledger).toContainText(`Settlement — ${o.publicId} payment cleared`);
      const balances = ledger.getByTestId("ledger-balance").filter({ visible: true });
      await expect(balances.nth(0)).toContainText("$5,450.00");
      await expect(balances.nth(2)).toContainText("$5,000.00");
      await checkPage(page, "supplier ledger");

      // Sales has no finance access at all (BR-FIN-20).
      const sales = await page.context().browser()!.newContext({ baseURL: test.info().project.use.baseURL });
      const sp = await sales.newPage();
      await userPage(sp, w.supplier.members.sales.email);
      await sp.goto("/supplier/finance");
      await ready(sp);
      await expect(sp.getByTestId("supplier-ledger")).toHaveCount(0);
      await sales.close();
    } finally {
      for (const key of FLAGS) {
        const b = before.find((r) => r.key === key);
        if (b) await db.featureFlag.update({ where: { key }, data: { enabled: b.enabled } });
        else await db.featureFlag.deleteMany({ where: { key } });
      }
    }
  });
});
