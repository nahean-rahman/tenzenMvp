// trade-access/quotation.ts (ADR-009 item 1, `quotation_attachment` row): who reads a quotation.
import { describe, expect, it } from "vitest";
import type { Principal } from "@tenzen/shared";
import { buyerQuotationsWhere, canReadQuotation, supplierQuotationsWhere } from "./quotation";

const principal = (over: Partial<Principal>): { principal: Principal } => ({
  principal: { userId: "u1", staffRoles: [], memberships: [], twoFactorVerified: true, ...over } as Principal,
});
const supplier = (companyId: string, role: string) =>
  principal({ memberships: [{ companyKind: "supplier", companyId, role }] as Principal["memberships"] });
const buyer = (companyId: string, role: string) =>
  principal({ memberships: [{ companyKind: "buyer", companyId, role }] as Principal["memberships"] });
const q = (status: string) => ({ supplierId: "sup-A", buyerCompanyId: "buy-A", status });

describe("canReadQuotation", () => {
  it("the quoting supplier's view roles read every status; logistics never; other suppliers never", () => {
    for (const role of ["owner", "manager", "sales", "finance", "viewer"]) {
      expect(canReadQuotation(supplier("sup-A", role), q("draft")), role).toBe("supplier");
    }
    expect(canReadQuotation(supplier("sup-A", "logistics"), q("submitted"))).toBeNull();
    expect(canReadQuotation(supplier("sup-B", "owner"), q("submitted"))).toBeNull();
  });

  it("the addressed buyer reads every status except draft (BR-QT-09); another buyer never", () => {
    expect(canReadQuotation(buyer("buy-A", "viewer"), q("draft"))).toBeNull();
    for (const s of ["submitted", "revision_requested", "revised", "accepted", "rejected", "not_selected", "expired", "withdrawn"]) {
      expect(canReadQuotation(buyer("buy-A", "viewer"), q(s)), s).toBe("buyer");
    }
    expect(canReadQuotation(buyer("buy-B", "owner"), q("submitted"))).toBeNull();
  });

  it("staff with admin.trade.view read; staff without it (finance) and staff without 2FA do not", () => {
    expect(canReadQuotation(principal({ staffRoles: ["support"] }), q("draft"))).toBe("staff");
    expect(canReadQuotation(principal({ staffRoles: ["finance"] }), q("submitted"))).toBeNull();
    expect(canReadQuotation(principal({ staffRoles: ["support"], twoFactorVerified: false }), q("submitted"))).toBeNull();
  });

  it("list builders: head rows only; buyers never get drafts", () => {
    expect(supplierQuotationsWhere("sup-A")).toEqual({ supplierId: "sup-A", parentQuotationId: null });
    expect(buyerQuotationsWhere("buy-A")).toEqual({ buyerCompanyId: "buy-A", parentQuotationId: null, status: { not: "draft" } });
  });
});
