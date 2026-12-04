// T1-17: the read-only impersonation overlay in can() (BR-IMP-02) and the user status machine used by AUSR-03/04/10.
import { describe, expect, it } from "vitest";
import { can, isReadOnlyKey, type Principal } from "./permissions";
import { InvalidTransitionError, assertTransition, canTransition, userStatusMachine } from "./status-machines";

const supplierOwner: Principal = {
  userId: "u1",
  staffRoles: [],
  memberships: [{ companyKind: "supplier", companyId: "c1", role: "owner" }],
  twoFactorVerified: true,
};

describe("impersonation overlay grants reads only (BR-IMP-02)", () => {
  it("keeps *.view keys and the ME-01 key; drops every other key the target holds", () => {
    const viewAs: Principal = { ...supplierOwner, impersonation: { readOnly: true } };
    expect(can(supplierOwner, "supplier.company.edit")).toBe(true);
    expect(can(viewAs, "supplier.company.edit")).toBe(false);
    expect(can(viewAs, "supplier.team.manage")).toBe(false);
    // CTO D13 (T5-28): the notification and own-ticket keys are READ keys during view-as (NTF-01, NPREF-01, RTKT-01/03);
    // their writes are refused by route() for every mutating method.
    expect(can(viewAs, "account.notifications.manage")).toBe(true);
    expect(isReadOnlyKey("support.tickets.own")).toBe(true);
    expect(can(viewAs, "supplier.company.view")).toBe(true);
    expect(can(viewAs, "supplier.company.view", { supplierCompanyId: "c1" })).toBe(true);
    // Ownership still applies to reads: another company's resource is not visible.
    expect(can(viewAs, "supplier.company.view", { supplierCompanyId: "c2" })).toBe(false);
    expect(can(viewAs, "account.profile.manage")).toBe(true);
    expect(isReadOnlyKey("public.catalog.view")).toBe(true);
    expect(isReadOnlyKey("supplier.products.manage")).toBe(false);
    // T5-13: the buyer dispute key is the DSP-03/04 read key (no buyer.disputes.view exists); writes stay refused by
    // route() and assertWriteAllowed. Ownership still applies.
    expect(isReadOnlyKey("buyer.disputes.manage")).toBe(true);
    expect(isReadOnlyKey("supplier.disputes.respond")).toBe(false);
    expect(isReadOnlyKey("supplier.disputes.open")).toBe(false);
  });
});

describe("user status machine (AUSR-03/04/10)", () => {
  it("suspend/reactivate and staff deactivate/reactivate; repeats are illegal", () => {
    expect(canTransition(userStatusMachine, "active", "suspended")).toBe(true);
    expect(canTransition(userStatusMachine, "suspended", "active")).toBe(true);
    expect(canTransition(userStatusMachine, "active", "deactivated")).toBe(true);
    expect(canTransition(userStatusMachine, "suspended", "deactivated")).toBe(true);
    expect(canTransition(userStatusMachine, "deactivated", "active")).toBe(true);
    expect(() => assertTransition(userStatusMachine, "suspended", "suspended", "suspend")).toThrow(InvalidTransitionError);
    expect(() => assertTransition(userStatusMachine, "pending_email", "suspended", "suspend")).toThrow(InvalidTransitionError);
    expect(() => assertTransition(userStatusMachine, "deactivated", "suspended", "suspend")).toThrow(InvalidTransitionError);
  });
});
