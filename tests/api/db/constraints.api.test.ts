import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@tenzen/db";
import { expectDbError, runSeed } from "./_helpers";

const db = getDb();

beforeAll(() => {
  runSeed();
}, 180_000);
afterAll(async () => {
  // Remove the rows this file created so exact seed counts in other files stay valid.
  const probe = await db.user.findUnique({ where: { email: "probe@example.test" } });
  if (probe) {
    await db.membership.deleteMany({ where: { userId: probe.id } });
    await db.user.delete({ where: { id: probe.id } });
  }
  await db.settlement.deleteMany({ where: { netUsdMinor: 6_000_000n } });
  await db.$disconnect();
});

describe("database constraints (rules live in the database, not only in the app)", () => {
  it("rejects an order whose total is not subtotal + shipping, and lower-case currencies", async () => {
    await expectDbError(
      db.$executeRaw`UPDATE orders SET total_minor = total_minor + 1 WHERE public_id = 'ORD-24018'`,
      /orders_money_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE orders SET currency = 'usd' WHERE public_id = 'ORD-24018'`,
      /orders_currency_fmt/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE order_items SET line_total_minor = 1 WHERE order_id = (SELECT id FROM orders WHERE public_id = 'ORD-24018')`,
      /order_items_money_ck/,
    );
  });

  it("keeps on_hold and on_hold_from_status in step", async () => {
    await expectDbError(
      db.$executeRaw`UPDATE orders SET status = 'on_hold' WHERE public_id = 'ORD-24011'`,
      /orders_on_hold_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE orders SET on_hold_from_status = 'processing' WHERE public_id = 'ORD-24011'`,
      /orders_on_hold_ck/,
    );
  });

  it("allows only one live order per quotation", async () => {
    const [o] = await db.$queryRaw<
      { id: string }[]
    >`SELECT id FROM orders WHERE public_id = 'ORD-24018'`;
    const o2 = await db.order.findUniqueOrThrow({ where: { id: o!.id } });
    await expectDbError(
      db.order.create({
        data: {
          buyerCompanyId: o2.buyerCompanyId,
          supplierId: o2.supplierId,
          quotationId: o2.quotationId,
          createdById: o2.createdById,
          subtotalMinor: 100n,
          totalMinor: 100n,
        },
      }),
      /orders_one_live_per_quotation/,
    );
  });

  it("enforces the two-person rule for settlements over USD 50,000", async () => {
    const sup = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: "SUP-1012" } });
    const [a, b] = await db.user.findMany({
      where: { email: { in: ["nusrat.jahan@example.test", "super.admin@example.test"] } },
      orderBy: { email: "asc" },
    });
    const base = {
      supplierId: sup.id,
      periodStart: new Date("2026-11-01"),
      periodEnd: new Date("2026-11-30"),
      grossMinor: 6_000_000n,
      feesMinor: 0n,
      netMinor: 6_000_000n,
      netUsdMinor: 6_000_000n,
    };
    // over the threshold without the flag
    await expectDbError(
      db.settlement.create({ data: { ...base, requiresSecondApproval: false } }),
      /settlements_second_approval_ck/,
    );
    // flag set but processing with a single approver
    await expectDbError(
      db.settlement.create({
        data: {
          ...base,
          requiresSecondApproval: true,
          status: "processing",
          firstApprovedById: a!.id,
        },
      }),
      /settlements_second_approval_ck/,
    );
    // same person approving twice
    await expectDbError(
      db.settlement.create({
        data: {
          ...base,
          requiresSecondApproval: true,
          firstApprovedById: a!.id,
          secondApprovedById: a!.id,
        },
      }),
      /settlements_second_approval_ck/,
    );
    // two distinct approvers are accepted; net must equal gross - fees
    await expectDbError(
      db.settlement.create({ data: { ...base, netMinor: 1n, requiresSecondApproval: true } }),
      /settlements_money_ck/,
    );
    const ok = await db.settlement.create({
      data: {
        ...base,
        requiresSecondApproval: true,
        status: "processing",
        firstApprovedById: a!.id,
        secondApprovedById: b!.id,
      },
    });
    expect(ok.publicId).toMatch(/^STL-\d{4,}$/);
  });

  it("keeps memberships consistent with their company kind and role set", async () => {
    const [u] = await db.user.findMany({ where: { email: "lena.fischer@example.test" } });
    const buyer = await db.buyerCompany.findUniqueOrThrow({ where: { publicId: "BUY-2002" } });
    const sup = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: "SUP-1002" } });
    const other = await db.user.create({
      data: { name: "Constraint Probe", email: "probe@example.test" },
    });
    // buyer companies have no "sales" role
    await expectDbError(
      db.membership.create({
        data: { userId: other.id, companyKind: "buyer", buyerCompanyId: buyer.id, role: "sales" },
      }),
      /memberships_kind_ck/,
    );
    // kind and company column must agree
    await expectDbError(
      db.membership.create({
        data: {
          userId: other.id,
          companyKind: "supplier",
          buyerCompanyId: buyer.id,
          role: "owner",
        },
      }),
      /memberships_kind_ck/,
    );
    // at most one membership per kind per user (B-29)
    await expectDbError(
      db.membership.create({
        data: { userId: u!.id, companyKind: "buyer", buyerCompanyId: buyer.id, role: "viewer" },
      }),
      /Unique constraint|unique/i,
    );
    const ok = await db.membership.create({
      data: { userId: other.id, companyKind: "supplier", supplierCompanyId: sup.id, role: "sales" },
    });
    expect(ok.role).toBe("sales");
  });

  it("enforces unique, lower-case e-mails and referential integrity", async () => {
    await expectDbError(
      db.user.create({ data: { name: "Dup", email: "emma.schneider@example.test" } }),
      /Unique constraint|unique/i,
    );
    await expectDbError(
      db.user.create({ data: { name: "Upper", email: "Upper.Case@example.test" } }),
      /users_email_lower_ck/,
    );
    await expectDbError(
      db.$executeRaw`DELETE FROM supplier_companies WHERE public_id = 'SUP-1001'`,
      /foreign key|violates/i,
    );
  });
});
