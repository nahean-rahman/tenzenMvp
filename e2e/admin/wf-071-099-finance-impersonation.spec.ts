// View-as (impersonation) is read-only on finance (T5-20; CLAUDE.md "Impersonation is limited to Super Admin and
// Support, is read-only and is always audit-logged"; BR-IMP-01…04, BR-FIN-11, ADR-011 items 9–10, CTO D13; IMP-01…03,
// SFIN-01…04, INV-05…08, PAY-03/05/06, STL-02/04, FX-03). Support viewing as a supplier Owner sees WF-053 / WF-054 with
// every amount masked ("Amounts are hidden"), no export; viewing as a buyer Owner sees WF-028 with masked amounts. A
// Super Admin (who may see amounts) viewing as the supplier's Finance member sees the amounts but still cannot write:
// every finance write of the session (admin PAY / STL / INV / FX and the order's buyer and supplier writes) is 403
// `impersonation_read_only`, each refusal is audit-logged (`impersonation.write_refused`) and nothing changes. Every
// fixture is new and fictional (finance-fixtures.ts).
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import {
  api,
  checkPage,
  cleared,
  db,
  eligible,
  finInvoice,
  finSettlement,
  finWorld,
  open,
  staffPage,
} from "./finance-fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

async function viewAs(page: Page, targetUserId: string, workspaceKind: "buyer" | "supplier") {
  const r = await api(page, "POST", "/api/v1/admin/impersonation", {
    targetUserId,
    workspaceKind,
    reason: "Fictional QA: finance view-as read-only check (T5-20)",
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
}

const masked = (page: Page) => page.locator("[data-masked]").filter({ visible: true });

test.describe("@WF-053 @WF-054 @WF-028 @WF-071 view-as is read-only on finance", () => {
  test("@WF-053 @WF-054 Support viewing as a supplier Owner: amounts hidden everywhere, no export, writes refused", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await finWorld();
    const e = await eligible(w);
    const c = await cleared(w, { amount: 900_000n });
    const s = await finSettlement(
      w,
      [{ id: c.payment.id, orderId: c.order.id, amountMinor: 900_000n }],
      { status: "paid" },
    );
    const support = await staffPage(page, ["support"]);
    await viewAs(page, w.supplier.members.owner.id, "supplier");

    await open(page, "/supplier/finance");
    await expect(page.getByTestId("impersonation-banner")).toBeVisible();
    await expect(page.getByTestId("finance-masked")).toContainText("Amounts are hidden");
    await expect(page.getByTestId("supplier-finance")).toContainText("Amounts hidden");
    await expect(page.getByTestId("supplier-finance")).not.toContainText("$10,500.00");
    await expect(page.getByTestId("supplier-finance")).not.toContainText("$9,000.00");
    await expect(masked(page).first()).toBeVisible();
    await expect(page.getByTestId("supplier-finance-export")).toHaveCount(0);
    await checkPage(page, "masked supplier finance");
    const summary = await api(page, "GET", "/api/v1/supplier/finance/summary");
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({ pendingClearance: { masked: true, totals: null } });

    await open(page, `/supplier/finance/settlements/${s.publicId}`);
    await expect(page.getByTestId("supplier-settlement-detail")).toContainText(
      "Amounts are hidden",
    );
    await expect(page.getByTestId("supplier-settlement-net")).toContainText("Hidden");
    await expect(page.getByTestId("supplier-settlement-detail")).not.toContainText("$9,000.00");
    const sfin4 = await api(page, "GET", `/api/v1/supplier/finance/settlements/${s.publicId}`);
    expect(sfin4.body).toMatchObject({ masked: true, net: null, gross: null });
    await open(page, "/supplier/finance/payouts");
    await expect(page.getByTestId("supplier-payouts")).not.toContainText("$9,000.00");

    // Writes during the session: refused and audit-logged, nothing changes.
    const before = await db.auditLog.count({
      where: { action: "impersonation.write_refused", impersonatorId: support.id },
    });
    for (const [path, body] of [
      [`/api/v1/admin/finance/payments/${e.payment.id}/clear`, {}],
      [`/api/v1/admin/finance/payments/${e.payment.id}/hold`, { reason: "view-as attempt" }],
      [
        `/api/v1/buyer/orders/${e.order.publicId}/disputes`,
        { category: "damaged", description: "View-as write attempt (fictional)." },
      ],
    ] as const) {
      const r = await api(page, "POST", path, body);
      expect(r, path).toMatchObject({ status: 403, reason: "impersonation_read_only" });
    }
    const after = await db.auditLog.count({
      where: {
        action: "impersonation.write_refused",
        OR: [{ impersonatorId: support.id }, { actorId: support.id }],
      },
    });
    expect(after - before).toBeGreaterThanOrEqual(3);
    expect((await db.payment.findUniqueOrThrow({ where: { id: e.payment.id } })).status).toBe(
      "pending_clearance",
    );
    expect(await db.dispute.count({ where: { orderId: e.order.id } })).toBe(0);
    expect((await api(page, "DELETE", "/api/v1/admin/impersonation")).status).toBe(204);
  });

  test("@WF-028 Support viewing as a buyer Owner: invoice amounts hidden, PDF still readable, writes refused", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const w = await finWorld();
    const c = await cleared(w, { amount: 777_700n });
    const inv = await finInvoice(c.order.id, {
      number: `CI-${w.tok.slice(0, 6)}`,
      amount: 777_700n,
    });
    await staffPage(page, ["support"]);
    await viewAs(page, w.buyer.members.owner.id, "buyer");
    await open(page, "/buyer/invoices");
    await expect(page.getByTestId("impersonation-banner")).toBeVisible();
    const list = page.getByTestId("buyer-invoices");
    await expect(list).toContainText(`CI-${w.tok.slice(0, 6)}`);
    await expect(list).not.toContainText("$7,777.00");
    await expect(masked(page).first()).toBeVisible();
    await checkPage(page, "masked buyer invoices");
    const r = await api(page, "GET", "/api/v1/buyer/invoices");
    const item = (
      r.body as { items: { id: string; amount: unknown; masked: boolean }[] }
    ).items.find((i) => i.id === inv.publicId);
    expect(item).toMatchObject({ amount: null, masked: true });
    expect(
      await api(page, "POST", `/api/v1/buyer/orders/${c.order.publicId}/reorder`, {}),
    ).toMatchObject({ status: 403, reason: "impersonation_read_only" });
    expect((await api(page, "DELETE", "/api/v1/admin/impersonation")).status).toBe(204);
  });

  test("@WF-071 @WF-102 @WF-103 Super Admin viewing as supplier Finance sees amounts but every finance write is 403 impersonation_read_only", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await finWorld();
    const e = await eligible(w);
    const c = await cleared(w, { amount: 600_000n });
    const s = await finSettlement(w, [
      { id: c.payment.id, orderId: c.order.id, amountMinor: 600_000n },
    ]);
    const sa = await staffPage(page, ["super_admin"]);
    await viewAs(page, w.supplier.members.finance.id, "supplier");
    await open(page, "/supplier/finance");
    await expect(page.getByTestId("impersonation-banner")).toBeVisible();
    // D13: the impersonating Super Admin holds admin.finance.amounts.view, so amounts show.
    await expect(page.getByTestId("finance-masked")).toHaveCount(0);
    await expect(page.getByTestId("supplier-finance")).toContainText("$10,500.00");
    // Export is never offered during view-as.
    await expect(page.getByTestId("supplier-finance-export")).toHaveCount(0);

    const writes: [string, "POST" | "PUT", string, unknown][] = [
      ["PAY-05", "POST", `/api/v1/admin/finance/payments/${e.payment.id}/clear`, {}],
      [
        "PAY-03",
        "POST",
        `/api/v1/admin/finance/payments/${e.payment.id}/record-received`,
        { receivedAt: new Date().toISOString(), reference: "VIEW-AS" },
      ],
      [
        "PAY-06",
        "POST",
        `/api/v1/admin/finance/payments/${e.payment.id}/hold`,
        { reason: "view-as attempt" },
      ],
      [
        "STL-02",
        "POST",
        "/api/v1/admin/finance/settlements",
        { supplierId: w.supplier.publicId, paymentIds: [c.payment.id] },
      ],
      ["STL-04", "POST", `/api/v1/admin/finance/settlements/${s.publicId}/approve`, {}],
      [
        "INV-04",
        "POST",
        "/api/v1/admin/finance/invoices",
        {
          orderId: e.order.publicId,
          type: "commercial",
          number: "VIEW-AS-1",
          amountMinor: 100,
          currency: "USD",
          issuedAt: new Date().toISOString(),
        },
      ],
      ["FX-03", "PUT", "/api/v1/admin/settings/fx-rates/USD-BDT", { rate: "1.00" }],
    ];
    const failures: string[] = [];
    for (const [id, method, path, body] of writes) {
      const r = await api(page, method, path, body);
      if (r.status !== 403 || r.reason !== "impersonation_read_only")
        failures.push(`${id}: ${r.status} ${r.reason}`);
    }
    expect(failures).toEqual([]);
    const refused = await db.auditLog.count({
      where: {
        action: "impersonation.write_refused",
        OR: [{ impersonatorId: sa.id }, { actorId: sa.id }],
      },
    });
    expect(refused).toBeGreaterThanOrEqual(writes.length);
    const p = await db.payment.findUniqueOrThrow({ where: { id: e.payment.id } });
    expect(p.status).toBe("pending_clearance");
    expect(p.receivedReference).toBeNull();
    expect((await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).status).toBe(
      "scheduled",
    );
    expect(await db.settlement.count({ where: { supplierId: w.supplier.id } })).toBe(1);
    expect(await db.invoice.count({ where: { orderId: e.order.id } })).toBe(0);

    // After End Session the Super Admin's own writes work again (the refusal was the view-as, not the role).
    expect((await api(page, "DELETE", "/api/v1/admin/impersonation")).status).toBe(204);
    const ok = await api(page, "POST", `/api/v1/admin/finance/payments/${e.payment.id}/hold`, {
      reason: "Own session (fictional)",
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });

  test("@WF-071 Finance staff cannot start a view-as session (Super Admin and Support only)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const w = await finWorld();
    await staffPage(page, ["finance"]);
    const r = await api(page, "POST", "/api/v1/admin/impersonation", {
      targetUserId: w.supplier.members.owner.id,
      workspaceKind: "supplier",
      reason: "Fictional QA: not allowed for Finance",
    });
    expect(r).toMatchObject({ status: 403, reason: "missing_permission" });
  });
});
