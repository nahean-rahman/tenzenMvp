// order-access/shipment.ts (ADR-010 item 9): shipments are read through their order; standalone shipment endpoints
// also need the side's shipment view key (scope §7: `admin.shipments.view` is not held by Verification or Moderator).
import { describe, expect, it } from "vitest";
import { STAFF_ROLES, SUPPLIER_ROLES, type Principal } from "@tenzen/shared";
import { buyerShipmentsWhere, embeddedShipmentReadVia, shipmentReadVia, supplierShipmentsWhere } from "./shipment";

const principal = (over: Partial<Principal>): { principal: Principal } => ({
  principal: { userId: "u1", staffRoles: [], memberships: [], twoFactorVerified: true, ...over } as Principal,
});
const member = (companyKind: "buyer" | "supplier", companyId: string, role: string) =>
  principal({ memberships: [{ companyKind, companyId, role }] as Principal["memberships"] });
const order = { buyerCompanyId: "buy-A", supplierId: "sup-A", status: "shipped", inquiryId: null, deletedAt: null };

describe("shipmentReadVia", () => {
  it("buyer and supplier members of the order's companies read; other companies 404", () => {
    for (const role of ["owner", "manager", "viewer"]) expect(shipmentReadVia(member("buyer", "buy-A", role), order), role).toBe("buyer");
    for (const role of SUPPLIER_ROLES) expect(shipmentReadVia(member("supplier", "sup-A", role), order), role).toBe("supplier");
    expect(shipmentReadVia(member("buyer", "buy-B", "owner"), order)).toBeNull();
    expect(shipmentReadVia(member("supplier", "sup-B", "owner"), order)).toBeNull();
  });

  it("staff need admin.shipments.view on standalone endpoints; embedded summaries follow the order rule", () => {
    const expected: Record<string, boolean> = {
      super_admin: true,
      operations: true,
      finance: true,
      disputes: true,
      support: true,
      verification: false,
      moderator: false,
    };
    for (const role of STAFF_ROLES) {
      const p = principal({ staffRoles: [role] });
      expect(shipmentReadVia(p, order) !== null, role).toBe(expected[role]);
      expect(embeddedShipmentReadVia(p, order), `${role} embedded`).toBe("staff");
    }
  });

  it("list builders scope through the order", () => {
    expect(buyerShipmentsWhere("buy-A")).toEqual({ order: { buyerCompanyId: "buy-A", deletedAt: null } });
    expect(supplierShipmentsWhere("sup-A")).toMatchObject({ order: { supplierId: "sup-A", deletedAt: null } });
  });
});
