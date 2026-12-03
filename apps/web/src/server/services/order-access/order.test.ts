// order-access/order.ts (ADR-010 item 9): who reads an order (scope §7 role × side), the D6 cart Draft, the list
// builders, and the write gates (BR-IMP-02 impersonation, BR-SUP-04 with the B-25 / B-90 flags off and on).
import { describe, expect, it } from "vitest";
import {
  BUYER_ROLES,
  STAFF_ROLES,
  SUPPLIER_ROLES,
  type Principal,
} from "@tenzen/shared";
import { ApiError } from "../../http/errors";
import {
  assertOrderWriteAllowed,
  assertSupplierOrderWriteAllowed,
  buyerOrdersWhere,
  orderReadVia,
  assertNotSelfOrder,
  isSelfOrder,
  staffOrderScopeSql,
  staffOrdersWhere,
  supplierOrderWriteAllowed,
  supplierOrdersWhere,
  supplierSuspendedFlag,
} from "./order";

const principal = (over: Partial<Principal>): { principal: Principal } => ({
  principal: { userId: "u1", staffRoles: [], memberships: [], twoFactorVerified: true, ...over } as Principal,
});
const supplier = (companyId: string, role: string) =>
  principal({ memberships: [{ companyKind: "supplier", companyId, role }] as Principal["memberships"] });
const buyer = (companyId: string, role: string) =>
  principal({ memberships: [{ companyKind: "buyer", companyId, role }] as Principal["memberships"] });
const staff = (role: string, twoFactorVerified = true) => principal({ staffRoles: [role] as Principal["staffRoles"], twoFactorVerified });
const order = (over: Partial<{ status: string; inquiryId: string | null; deletedAt: Date | null }> = {}) => ({
  buyerCompanyId: "buy-A",
  supplierId: "sup-A",
  status: "accepted",
  inquiryId: null,
  deletedAt: null,
  ...over,
});

describe("orderReadVia", () => {
  it("every buyer role of the buyer company reads (buyer.orders.view); another buyer company never", () => {
    for (const role of BUYER_ROLES) expect(orderReadVia(buyer("buy-A", role), order()), role).toBe("buyer");
    expect(orderReadVia(buyer("buy-B", "owner"), order())).toBeNull();
  });

  it("every supplier role of the order's supplier reads (supplier.orders.view); another supplier never", () => {
    for (const role of SUPPLIER_ROLES) expect(orderReadVia(supplier("sup-A", role), order()), role).toBe("supplier");
    expect(orderReadVia(supplier("sup-B", "owner"), order())).toBeNull();
  });

  it("all seven staff roles read with 2FA (admin.orders.view); none without 2FA", () => {
    for (const role of STAFF_ROLES) {
      expect(orderReadVia(staff(role), order()), role).toBe("staff");
      expect(orderReadVia(staff(role, false), order()), `${role} no 2FA`).toBeNull();
    }
  });

  it("D6: a buyer's cart Draft is buyer-only; D7: a Convert-to-order Draft is also the supplier's", () => {
    const cart = order({ status: "draft" });
    expect(orderReadVia(buyer("buy-A", "viewer"), cart)).toBe("buyer");
    expect(orderReadVia(supplier("sup-A", "owner"), cart)).toBeNull();
    const converted = order({ status: "draft", inquiryId: "inq-1" });
    expect(orderReadVia(supplier("sup-A", "sales"), converted)).toBe("supplier");
    // R-3 (CTO ruling): staff never see a buyer's cart Draft (a private cart); a converted Draft stays visible.
    for (const role of ["super_admin", "operations", "support"]) {
      expect(orderReadVia(staff(role), cart), role).toBeNull();
      expect(orderReadVia(staff(role), converted), role).toBe("staff");
    }
  });

  it("a soft-deleted order is unreadable for everyone", () => {
    const gone = order({ status: "draft", deletedAt: new Date() });
    expect(orderReadVia(buyer("buy-A", "owner"), gone)).toBeNull();
    expect(orderReadVia(staff("super_admin"), gone)).toBeNull();
  });

  it("a read-only impersonation overlay keeps the viewed user's view keys and gains no staff key", () => {
    const viewAs = principal({
      memberships: [{ companyKind: "buyer", companyId: "buy-A", role: "viewer" }] as Principal["memberships"],
      impersonation: { readOnly: true },
    });
    expect(orderReadVia(viewAs, order())).toBe("buyer");
    expect(orderReadVia(viewAs, { ...order(), buyerCompanyId: "buy-B" })).toBeNull();
  });

  it("list builders encode the same rules", () => {
    expect(buyerOrdersWhere("buy-A")).toEqual({ buyerCompanyId: "buy-A", deletedAt: null });
    expect(supplierOrdersWhere("sup-A")).toEqual({
      supplierId: "sup-A",
      deletedAt: null,
      OR: [{ status: { not: "draft" } }, { inquiryId: { not: null } }],
    });
    expect(staffOrdersWhere()).toEqual({ deletedAt: null, OR: [{ status: { not: "draft" } }, { inquiryId: { not: null } }] });
    // The raw-SQL form used by the AORD-01 monitor and AORD-03 lifecycle counts is the same rule.
    expect(staffOrderScopeSql("o").sql).toBe("o.deleted_at IS NULL AND NOT (o.status = 'draft' AND o.inquiry_id IS NULL)");
    expect(staffOrderScopeSql(null).sql).toBe("deleted_at IS NULL AND NOT (status = 'draft' AND inquiry_id IS NULL)");
  });
});

describe("write gates", () => {
  const expectApiError = (fn: () => void, status: number, reason: string) => {
    try {
      fn();
      expect.unreachable("expected an ApiError");
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).status).toBe(status);
      expect((e as ApiError).details?.reason).toBe(reason);
    }
  };

  it("BR-IMP-02: every write during impersonation is 403 impersonation_read_only", () => {
    expect(() => assertOrderWriteAllowed({ impersonation: null })).not.toThrow();
    expectApiError(() => assertOrderWriteAllowed({ impersonation: { id: "imp" } }), 403, "impersonation_read_only");
    const active = { status: "accepted", supplierStatus: "active" };
    expect(supplierOrderWriteAllowed({ impersonation: { id: "imp" } }, active, {})).toBe(false);
    expectApiError(() => assertSupplierOrderWriteAllowed({ impersonation: { id: "imp" } }, active, {}), 403, "impersonation_read_only");
  });

  it("BR-SUP-04 with B-25 and B-90 off: a suspended supplier's writes all continue, accept included", () => {
    for (const status of ["pending_supplier_acceptance", "accepted", "processing", "in_transit"]) {
      const o = { status, supplierStatus: "suspended" };
      expect(supplierOrderWriteAllowed({}, o, {}, "accept"), status).toBe(true);
      expect(supplierOrderWriteAllowed({}, o, {}, "write"), status).toBe(true);
    }
    expect(supplierSuspendedFlag("suspended")).toBe(true);
    expect(supplierSuspendedFlag("active")).toBe(false);
  });

  it("FF_SUSPENDED_SUPPLIER_ORDERS on (BR-SUP-07): accept is 409 supplier_suspended; other writes continue; active suppliers unaffected", () => {
    const flags = { FF_SUSPENDED_SUPPLIER_ORDERS: true };
    const pending = { status: "pending_supplier_acceptance", supplierStatus: "suspended" };
    expect(supplierOrderWriteAllowed({}, pending, flags, "accept")).toBe(false);
    expectApiError(() => assertSupplierOrderWriteAllowed({}, pending, flags, "accept"), 409, "supplier_suspended");
    expect(supplierOrderWriteAllowed({}, { status: "processing", supplierStatus: "suspended" }, flags, "write")).toBe(true);
    expect(supplierOrderWriteAllowed({}, { ...pending, supplierStatus: "active" }, flags, "accept")).toBe(true);
  });

  it("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS on (BR-SUP-06): only orders from Accepted onward are writable", () => {
    const flags = { FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS: true };
    const at = (status: string, onHoldFromStatus: string | null = null) => ({ status, onHoldFromStatus, supplierStatus: "suspended" });
    expect(supplierOrderWriteAllowed({}, at("draft"), flags)).toBe(false);
    expect(supplierOrderWriteAllowed({}, at("pending_supplier_acceptance"), flags, "accept")).toBe(false);
    for (const s of ["accepted", "processing", "ready_for_shipment", "shipped", "in_transit", "delivered"]) {
      expect(supplierOrderWriteAllowed({}, at(s), flags), s).toBe(true);
    }
    expect(supplierOrderWriteAllowed({}, at("on_hold", "processing"), flags)).toBe(true);
    expect(supplierOrderWriteAllowed({}, at("on_hold", "pending_supplier_acceptance"), flags)).toBe(false);
  });
});

describe("self-orders (BR-ORD-38 proposed, B-95; FF_BLOCK_SELF_ORDERS)", () => {
  const both = { memberships: [{ companyKind: "buyer" as const, companyId: "buy-A" }, { companyKind: "supplier" as const, companyId: "sup-A" }] };
  it("a user in both the buyer and the supplier company of the order is a self-order; other pairs are not", () => {
    expect(isSelfOrder(both, "buy-A", "sup-A")).toBe(true);
    expect(isSelfOrder(both, "buy-A", "sup-B")).toBe(false);
    expect(isSelfOrder(both, "buy-B", "sup-A")).toBe(false);
    expect(isSelfOrder({ memberships: [{ companyKind: "buyer", companyId: "buy-A" }] }, "buy-A", "sup-A")).toBe(false);
  });
  it("refused with 403 self_order only while the flag is on", () => {
    expect(() => assertNotSelfOrder(both, "buy-A", "sup-A", {})).not.toThrow();
    try {
      assertNotSelfOrder(both, "buy-A", "sup-A", { FF_BLOCK_SELF_ORDERS: true });
      expect.unreachable("expected 403");
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).status).toBe(403);
      expect((e as ApiError).details?.reason).toBe("self_order");
    }
    expect(() => assertNotSelfOrder(both, "buy-A", "sup-B", { FF_BLOCK_SELF_ORDERS: true })).not.toThrow();
  });
});
