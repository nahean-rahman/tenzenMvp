// trade-access/inquiry.ts (ADR-009 item 1): who may read an inquiry and each message of its thread. The SQL builders
// are exercised against the real database through INQ-02…06 in tests/api/buyer-inquiries.api.test.ts.
import type { Principal, StaffRole } from "@tenzen/shared";
import { describe, expect, it } from "vitest";
import {
  canReadInquiry,
  canReadInquiryMessage,
  messageVisibleTo,
  type InquiryAccessRow,
  type InquiryMessageAccessRow,
} from "./inquiry";

const inquiry = (over: Partial<InquiryAccessRow> = {}): InquiryAccessRow => ({
  buyerCompanyId: "buyer-a",
  supplierId: "sup-s",
  heldAt: null,
  deletedAt: null,
  ...over,
});
const message = (over: Partial<InquiryMessageAccessRow> = {}): InquiryMessageAccessRow => ({
  threadType: "inquiry",
  isInternal: false,
  heldAt: null,
  deletedAt: null,
  side: "supplier",
  ...over,
});
const as = (p: Partial<Principal>) => ({
  principal: { userId: "u", staffRoles: [], memberships: [], twoFactorVerified: true, ...p } as Principal,
});
const buyer = (role: "owner" | "manager" | "viewer", companyId = "buyer-a") =>
  as({ memberships: [{ companyKind: "buyer", companyId, role }] });
const supplier = (role: "owner" | "manager" | "sales" | "logistics" | "finance" | "viewer", companyId = "sup-s") =>
  as({ memberships: [{ companyKind: "supplier", companyId, role }] });
const staffer = (role: StaffRole, twoFactorVerified = true) => as({ staffRoles: [role], twoFactorVerified });
const held = new Date("2026-12-01T00:00:00Z");

describe("canReadInquiry", () => {
  it("buyer company members with buyer.inquiries.view; another buyer company never", () => {
    for (const r of ["owner", "manager", "viewer"] as const) expect(canReadInquiry(buyer(r), inquiry())).toBe(true);
    expect(canReadInquiry(buyer("owner", "buyer-b"), inquiry())).toBe(false);
  });

  it("supplier members with supplier.inquiries.view (Finance none); another supplier never; never while held", () => {
    for (const r of ["owner", "manager", "sales", "logistics", "viewer"] as const) expect(canReadInquiry(supplier(r), inquiry())).toBe(true);
    expect(canReadInquiry(supplier("finance"), inquiry())).toBe(false);
    expect(canReadInquiry(supplier("owner", "sup-t"), inquiry())).toBe(false);
    expect(canReadInquiry(supplier("owner"), inquiry({ heldAt: held }))).toBe(false);
    expect(canReadInquiry(buyer("viewer"), inquiry({ heldAt: held }))).toBe(true);
  });

  it("staff with admin.trade.view and 2FA (held included); Finance staff and staff without 2FA never", () => {
    expect(canReadInquiry(staffer("support"), inquiry({ heldAt: held }))).toBe(true);
    expect(canReadInquiry(staffer("operations"), inquiry())).toBe(true);
    expect(canReadInquiry(staffer("finance"), inquiry())).toBe(false);
    expect(canReadInquiry(staffer("support", false), inquiry())).toBe(false);
  });

  it("soft-deleted inquiries are invisible to everyone", () => {
    const gone = inquiry({ deletedAt: held });
    for (const c of [buyer("owner"), supplier("owner"), staffer("super_admin")]) expect(canReadInquiry(c, gone)).toBe(false);
  });
});

describe("canReadInquiryMessage", () => {
  it("internal notes: supplier team only (not the buyer, not staff) (BR-INQ-09)", () => {
    const note = message({ isInternal: true });
    expect(canReadInquiryMessage(supplier("logistics"), inquiry(), note)).toBe(true);
    expect(canReadInquiryMessage(buyer("owner"), inquiry(), note)).toBe(false);
    expect(canReadInquiryMessage(staffer("super_admin"), inquiry(), note)).toBe(false);
  });

  it("held message: the sender's side and staff only (ADR-008 §8)", () => {
    const fromSupplier = message({ heldAt: held, side: "supplier" });
    const fromBuyer = message({ heldAt: held, side: "buyer" });
    const fromLeaver = message({ heldAt: held, side: "unknown" });
    expect(canReadInquiryMessage(buyer("viewer"), inquiry(), fromSupplier)).toBe(false);
    expect(canReadInquiryMessage(supplier("sales"), inquiry(), fromSupplier)).toBe(true);
    expect(canReadInquiryMessage(buyer("viewer"), inquiry(), fromBuyer)).toBe(true);
    expect(canReadInquiryMessage(supplier("sales"), inquiry(), fromBuyer)).toBe(false);
    expect(canReadInquiryMessage(buyer("viewer"), inquiry(), fromLeaver)).toBe(false);
    expect(canReadInquiryMessage(supplier("sales"), inquiry(), fromLeaver)).toBe(false);
    expect(canReadInquiryMessage(staffer("support"), inquiry(), fromLeaver)).toBe(true);
  });

  it("other thread types, deleted messages and other companies are refused", () => {
    expect(canReadInquiryMessage(buyer("owner"), inquiry(), message({ threadType: "quotation" }))).toBe(false);
    expect(canReadInquiryMessage(buyer("owner"), inquiry(), message({ deletedAt: held }))).toBe(false);
    expect(canReadInquiryMessage(buyer("owner", "buyer-b"), inquiry(), message())).toBe(false);
    expect(canReadInquiryMessage(supplier("owner"), inquiry({ heldAt: held }), message({ side: "buyer" }))).toBe(false);
    expect(canReadInquiryMessage(buyer("owner"), inquiry(), message())).toBe(true);
  });

  it("messageVisibleTo encodes the same branches", () => {
    expect(messageVisibleTo("buyer", { isInternal: false, heldAt: null, side: "supplier" })).toBe(true);
    expect(messageVisibleTo("staff", { isInternal: true, heldAt: null, side: "supplier" })).toBe(false);
    expect(messageVisibleTo("supplier", { isInternal: true, heldAt: held, side: "supplier" })).toBe(true);
  });
});
