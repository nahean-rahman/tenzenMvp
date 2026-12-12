// T5-10 unit tests for the pure dispute rules: the BR-DSP-04 / BR-DSP-05 intake window per side and flag, and the
// admin action matrix (ADSP-02 `actions`, all false for view-only roles).
import { describe, expect, it } from "vitest";
import { ORDER_STATUSES, type Principal } from "@tenzen/shared";
import type { SessionContext } from "../../session";
import { adminActions } from "./dto";
import { disputeWindowOpen } from "./party";

describe("disputeWindowOpen (BR-DSP-04, BR-DSP-05)", () => {
  it("buyer: In Transit and Delivered only", () => {
    expect(ORDER_STATUSES.filter((s) => disputeWindowOpen("buyer", s, false))).toEqual(["in_transit", "delivered"]);
  });

  it("supplier (BR-DSP-17, B-104): Accepted through Payment Cleared, with the flag on or off", () => {
    const expected = ["accepted", "processing", "ready_for_shipment", "shipped", "in_transit", "delivered", "payment_cleared"];
    for (const extended of [false, true]) {
      expect(ORDER_STATUSES.filter((s) => disputeWindowOpen("supplier", s, extended)).sort()).toEqual([...expected].sort());
    }
  });

  it("FF_DISPUTE_WINDOW_EXTENDED: both sides Accepted through Payment Cleared", () => {
    const expected = ["accepted", "processing", "ready_for_shipment", "shipped", "in_transit", "delivered", "payment_cleared"];
    for (const side of ["buyer", "supplier"] as const) {
      expect(ORDER_STATUSES.filter((s) => disputeWindowOpen(side, s, true)).sort()).toEqual([...expected].sort());
    }
  });
});

const staff = (roles: Principal["staffRoles"]) =>
  ({ principal: { userId: "00000000-0000-4000-8000-000000000001", staffRoles: roles, memberships: [], twoFactorVerified: true } }) as unknown as SessionContext;

describe("adminActions (ADSP-02)", () => {
  it("view-only roles get every action false", () => {
    for (const role of ["operations", "finance", "support"] as const) {
      expect(Object.values(adminActions(staff([role]), { status: "investigating", escalatedAt: null })).every((v) => v === false), role).toBe(true);
    }
  });

  it("Disputes staff: actions follow the status", () => {
    const ctx = staff(["disputes"]);
    expect(adminActions(ctx, { status: "open", escalatedAt: null })).toEqual({
      assign: true, startInvestigation: true, requestInfo: false, resume: false, escalate: true, resolve: false, close: false, message: true, addEvidence: true,
    });
    expect(adminActions(ctx, { status: "waiting_info", escalatedAt: new Date() })).toMatchObject({ resume: true, resolve: true, escalate: false });
    expect(adminActions(ctx, { status: "resolved", escalatedAt: null })).toMatchObject({ close: true, message: true, addEvidence: false, assign: false, escalate: false });
    expect(Object.values(adminActions(ctx, { status: "closed", escalatedAt: null })).every((v) => v === false)).toBe(true);
  });
});
