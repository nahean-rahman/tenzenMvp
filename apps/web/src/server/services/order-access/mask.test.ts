// order-access/mask.ts (BR-FIN-11/12, B-28; ROLES "Masked (M) semantics"): payment amounts only with a finance key for
// the order; otherwise null with `masked: true`, never 0. The DTO matches components/schemas/OrderPayment.
import { describe, expect, it } from "vitest";
import { orderPaymentSchema, type Principal } from "@tenzen/shared";
import { mayViewOrderPaymentAmounts, maskedOrderAmount, orderPaymentDto } from "./mask";

const principal = (over: Partial<Principal>): { principal: Principal } => ({
  principal: { userId: "u1", staffRoles: [], memberships: [], twoFactorVerified: true, ...over } as Principal,
});
const member = (companyKind: "buyer" | "supplier", companyId: string, role: string) =>
  principal({ memberships: [{ companyKind, companyId, role }] as Principal["memberships"] });
const order = { buyerCompanyId: "buy-A", supplierId: "sup-A" };
const payment = {
  id: "0193a000-0000-7000-8000-000000000001",
  status: "awaiting",
  amountMinor: 1_250_000n,
  receivedAmountMinor: 0n,
  currency: "USD",
  receivedAt: null,
  clearanceEligibleAt: null,
  clearedAt: null,
  createdAt: new Date("2026-12-02T10:00:00Z"),
};

describe("mayViewOrderPaymentAmounts", () => {
  it("supplier: owner, manager, finance see amounts; sales, logistics, viewer are masked; another supplier never", () => {
    const expected = { owner: true, manager: true, finance: true, sales: false, logistics: false, viewer: false };
    for (const [role, sees] of Object.entries(expected)) {
      expect(mayViewOrderPaymentAmounts(member("supplier", "sup-A", role), order), role).toBe(sees);
    }
    expect(mayViewOrderPaymentAmounts(member("supplier", "sup-B", "owner"), order)).toBe(false);
  });

  it("buyer: every role of the order's buyer company holds buyer.finance.view; another buyer never", () => {
    for (const role of ["owner", "manager", "viewer"]) expect(mayViewOrderPaymentAmounts(member("buyer", "buy-A", role), order), role).toBe(true);
    expect(mayViewOrderPaymentAmounts(member("buyer", "buy-B", "owner"), order)).toBe(false);
  });

  it("staff: admin.finance.amounts.view (super_admin, finance, disputes) only", () => {
    const expected = { super_admin: true, finance: true, disputes: true, operations: false, support: false, verification: false, moderator: false };
    for (const [role, sees] of Object.entries(expected)) {
      expect(mayViewOrderPaymentAmounts(principal({ staffRoles: [role] as Principal["staffRoles"] }), order), role).toBe(sees);
    }
  });
});

describe("orderPaymentDto", () => {
  it("masked: amount and receivedAmount null with masked true (never 0); status still visible; schema-valid", () => {
    const dto = orderPaymentDto(member("supplier", "sup-A", "sales"), order, payment);
    expect(dto).toMatchObject({ status: "awaiting", amount: null, receivedAmount: null, masked: true });
    expect(orderPaymentSchema.parse(dto)).toBeTruthy();
    expect(JSON.stringify(dto)).not.toContain("1250000");
  });

  it("visible: amounts in minor units with the currency; schema-valid", () => {
    const dto = orderPaymentDto(member("supplier", "sup-A", "finance"), order, payment);
    expect(dto).toMatchObject({ amount: { amountMinor: 1_250_000, currency: "USD" }, receivedAmount: { amountMinor: 0, currency: "USD" }, masked: false });
    expect(orderPaymentSchema.parse(dto)).toBeTruthy();
  });

  it("maskedOrderAmount follows the same rule", () => {
    expect(maskedOrderAmount(principal({ staffRoles: ["operations"] }), order, 5n, "USD")).toEqual({ amount: null, masked: true });
    expect(maskedOrderAmount(principal({ staffRoles: ["finance"] }), order, 5n, "USD")).toEqual({ amount: { amountMinor: 5, currency: "USD" }, masked: false });
  });
});
