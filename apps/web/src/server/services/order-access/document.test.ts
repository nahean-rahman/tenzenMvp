// order-access/document.ts and message.ts (ADR-010 item 9): pure parts. The DB resolution and UPL-05 binding are
// covered by tests/api/order-access.api.test.ts.
import { describe, expect, it } from "vitest";
import type { Principal } from "@tenzen/shared";
import { currentDocumentIds, orderDocumentsWhere } from "./document";
import { orderMessageReadVia, orderThreadMessagesWhere } from "./message";

const principal = (over: Partial<Principal>): { principal: Principal } => ({
  principal: { userId: "u1", staffRoles: [], memberships: [], twoFactorVerified: true, ...over } as Principal,
});
const member = (companyKind: "buyer" | "supplier", companyId: string, role: string) =>
  principal({ memberships: [{ companyKind, companyId, role }] as Principal["memberships"] });

describe("order documents", () => {
  it("lists the order's and its shipments' live documents", () => {
    expect(orderDocumentsWhere("o1", [])).toEqual({ deletedAt: null, OR: [{ ownerType: "order", ownerId: "o1" }] });
    expect(orderDocumentsWhere("o1", ["s1"])).toEqual({
      deletedAt: null,
      OR: [{ ownerType: "order", ownerId: "o1" }, { ownerType: "shipment", ownerId: { in: ["s1"] } }],
    });
  });

  it("B-85 off: current = not superseded by a listed document", () => {
    const ids = currentDocumentIds([
      { id: "a1", supersedesId: null },
      { id: "a2", supersedesId: "a1" },
      { id: "b1", supersedesId: null },
    ]);
    expect([...ids].sort()).toEqual(["a2", "b1"]);
  });
});

describe("orderMessageReadVia", () => {
  const order = { id: "o1", buyerCompanyId: "buy-A", supplierId: "sup-A", status: "processing", inquiryId: null, deletedAt: null };
  const msg = (over: Partial<{ threadType: string; threadId: string; isInternal: boolean; deletedAt: Date | null }> = {}) => ({
    threadType: "order",
    threadId: "o1",
    isInternal: false,
    deletedAt: null,
    ...over,
  });

  it("both parties and staff with admin.orders.view read; other companies never", () => {
    expect(orderMessageReadVia(member("buyer", "buy-A", "viewer"), order, msg())).toBe("buyer");
    expect(orderMessageReadVia(member("supplier", "sup-A", "logistics"), order, msg())).toBe("supplier");
    expect(orderMessageReadVia(principal({ staffRoles: ["support"] }), order, msg())).toBe("staff");
    expect(orderMessageReadVia(member("buyer", "buy-B", "owner"), order, msg())).toBeNull();
  });

  it("other threads, another order's thread, deleted and internal rows are nobody's", () => {
    const buyer = member("buyer", "buy-A", "owner");
    expect(orderMessageReadVia(buyer, order, msg({ threadType: "inquiry" }))).toBeNull();
    expect(orderMessageReadVia(buyer, order, msg({ threadId: "o2" }))).toBeNull();
    expect(orderMessageReadVia(buyer, order, msg({ deletedAt: new Date() }))).toBeNull();
    expect(orderMessageReadVia(member("supplier", "sup-A", "owner"), order, msg({ isInternal: true }))).toBeNull();
    expect(orderThreadMessagesWhere("o1")).toEqual({ threadType: "order", threadId: "o1", deletedAt: null, isInternal: false });
  });
});
