// T5-07: pure M5 domain helpers — clearance predicate (ADR-011 item 2, CTO D2), SLA indicator (BR-TKT-03, ADR-011
// item 8), machine findings M1/M2/M5/M7/M9/M11 (scope §5), the two-person threshold (BR-FIN-04, B-15) and custom-role
// grants (BR-ADM-04, D12).
import { describe, expect, it } from "vitest";
import { clearanceState, isClearanceEligible } from "./clearance";
import { slaState } from "./sla";
import {
  DISPUTE_OPEN_STATUSES,
  FORCE_STATUS_REFUSED_SOURCES,
  InvalidTransitionError,
  TransitionActorError,
  assertForcedOrderStatus,
  assertTransitionBy,
  canTransition,
  disputeMachine,
  forceStatusTargets,
  orderMachine,
  paymentMachine,
  requiresSecondApproval,
  settlementMachine,
  ticketMachine,
} from "./status-machines";
import {
  CUSTOM_ROLE_ASSIGNABLE_KEYS,
  can,
  isCustomRoleAssignableKey,
  type Principal,
} from "./permissions";

const AT = new Date("2026-12-04T10:00:00.000Z");
const ms = (d: Date, delta: number) => new Date(d.getTime() + delta);

describe("clearanceState (CTO D2: pending_clearance ∧ eligible_at ≤ now ∧ no open dispute ∧ not on hold)", () => {
  const pending = { status: "pending_clearance", clearanceEligibleAt: AT };
  it("eligible exactly at clearance_eligible_at, not 1 ms before", () => {
    expect(clearanceState(pending, { hasOpenDispute: false }, AT)).toEqual({
      eligible: true,
      eligibleAt: AT.toISOString(),
      blockedBy: null,
    });
    expect(clearanceState(pending, { hasOpenDispute: false }, ms(AT, -1))).toMatchObject({
      eligible: false,
      blockedBy: "not_yet",
    });
    expect(isClearanceEligible(pending, { hasOpenDispute: false }, ms(AT, 1))).toBe(true);
  });
  it("an open dispute blocks; a hold blocks (dispute hold reads as dispute)", () => {
    expect(clearanceState(pending, { hasOpenDispute: true }, AT).blockedBy).toBe("dispute");
    expect(
      clearanceState(
        { status: "on_hold", clearanceEligibleAt: AT, holdSource: "finance" },
        { hasOpenDispute: false },
        AT,
      ).blockedBy,
    ).toBe("hold");
    expect(
      clearanceState(
        { status: "on_hold", clearanceEligibleAt: AT, holdSource: "dispute" },
        { hasOpenDispute: true },
        AT,
      ).blockedBy,
    ).toBe("dispute");
  });
  it("other statuses are not_pending; no confirmation yet is not_yet with a null date", () => {
    for (const status of [
      "awaiting",
      "received",
      "cleared",
      "settled",
      "refunded",
      "partially_refunded",
    ])
      expect(
        clearanceState({ status, clearanceEligibleAt: null }, { hasOpenDispute: false }, AT)
          .blockedBy,
        status,
      ).toBe("not_pending");
    expect(
      clearanceState(
        { status: "pending_clearance", clearanceEligibleAt: null },
        { hasOpenDispute: false },
        AT,
      ),
    ).toEqual({
      eligible: false,
      eligibleAt: null,
      blockedBy: "not_yet",
    });
  });
});

describe("slaState (BR-TKT-03)", () => {
  const start = new Date("2026-12-04T00:00:00.000Z");
  const due = new Date("2026-12-04T08:00:00.000Z"); // 8 h target
  it("on track, at risk at ≤ 25 % left, breached after due", () => {
    expect(
      slaState({ status: "assigned", startedAt: start, dueAt: due }, ms(start, 5 * 3_600_000))
        .indicator,
    ).toBe("on_track");
    expect(
      slaState({ status: "assigned", startedAt: start, dueAt: due }, ms(start, 6 * 3_600_000))
        .indicator,
    ).toBe("at_risk");
    expect(
      slaState({ status: "assigned", startedAt: start, dueAt: due }, ms(start, 6 * 3_600_000 - 1))
        .indicator,
    ).toBe("on_track");
    expect(slaState({ status: "open", startedAt: start, dueAt: due }, due).indicator).toBe(
      "at_risk",
    );
    const late = slaState({ status: "open", startedAt: start, dueAt: due }, ms(due, 60_000));
    expect(late).toEqual({ indicator: "breached", remainingSeconds: -60 });
  });
  it("paused while Pending (remaining frozen at the pause), stopped once Resolved / Closed", () => {
    const paused = slaState(
      { status: "pending", startedAt: start, dueAt: due, pausedAt: ms(start, 2 * 3_600_000) },
      ms(due, 3_600_000),
    );
    expect(paused).toEqual({ indicator: "paused", remainingSeconds: 6 * 3600 });
    for (const status of ["resolved", "closed"])
      expect(slaState({ status, startedAt: start, dueAt: due }, ms(due, 1)).indicator).toBe(
        "stopped",
      );
  });
});

describe("scope §5 machine findings", () => {
  it("M1: staff resume is approved; party resume only with FF_DISPUTE_PARTY_RESUME", () => {
    expect(() =>
      assertTransitionBy(
        disputeMachine,
        "waiting_info",
        "investigating",
        "resume",
        "admin.disputes.manage",
      ),
    ).not.toThrow();
    expect(() =>
      assertTransitionBy(
        disputeMachine,
        "waiting_info",
        "investigating",
        "resume",
        "buyer.disputes.manage",
      ),
    ).toThrow(TransitionActorError);
    expect(() =>
      assertTransitionBy(
        disputeMachine,
        "waiting_info",
        "investigating",
        "party_resume",
        "buyer.disputes.manage",
      ),
    ).toThrow(InvalidTransitionError);
    expect(() =>
      assertTransitionBy(
        disputeMachine,
        "waiting_info",
        "investigating",
        "party_resume",
        "supplier.disputes.respond",
        { FF_DISPUTE_PARTY_RESUME: true },
      ),
    ).not.toThrow();
  });
  it("M2: appeal only with FF_DISPUTE_APPEAL; M3: staff and system close Resolved", () => {
    expect(canTransition(disputeMachine, "resolved", "investigating", "appeal")).toBe(false);
    expect(
      canTransition(disputeMachine, "resolved", "investigating", "appeal", {
        FF_DISPUTE_APPEAL: true,
      }),
    ).toBe(true);
    expect(() =>
      assertTransitionBy(disputeMachine, "resolved", "closed", "close", "system"),
    ).not.toThrow();
    expect([...DISPUTE_OPEN_STATUSES]).toEqual(["open", "investigating", "waiting_info"]);
  });
  it("M5: hold from received / pending_clearance only; release back to either", () => {
    for (const from of ["received", "pending_clearance"] as const) {
      expect(canTransition(paymentMachine, from, "on_hold", "hold")).toBe(true);
      expect(canTransition(paymentMachine, "on_hold", from, "release")).toBe(true);
    }
    for (const from of ["awaiting", "cleared", "settled", "on_hold"] as const)
      expect(canTransition(paymentMachine, from, "on_hold", "hold")).toBe(false);
    expect(canTransition(paymentMachine, "pending_clearance", "cleared", "clear")).toBe(true);
    expect(canTransition(paymentMachine, "cleared", "settled", "settlement_paid")).toBe(true);
  });
  it("CRON-06 (BR-PAY-09, B-14): `system` may clear the payment and the order only with FF_AUTO_CLEAR on", () => {
    // Flag off (default): Finance only; the system actor is refused (403), the move itself stays legal.
    for (const flags of [undefined, { FF_AUTO_CLEAR: false }]) {
      expect(() => assertTransitionBy(paymentMachine, "pending_clearance", "cleared", "clear", "system", flags)).toThrow(TransitionActorError);
      expect(() => assertTransitionBy(orderMachine, "delivered", "payment_cleared", "clear_payment", "system", flags)).toThrow(TransitionActorError);
      expect(() => assertTransitionBy(paymentMachine, "pending_clearance", "cleared", "clear", "admin.finance.clear", flags)).not.toThrow();
    }
    // Flag on: the system actor is accepted on both rows; Finance still is; other keys still are not.
    const on = { FF_AUTO_CLEAR: true };
    expect(assertTransitionBy(paymentMachine, "pending_clearance", "cleared", "clear", "system", on).actors).toEqual(["system"]);
    expect(assertTransitionBy(orderMachine, "delivered", "payment_cleared", "clear_payment", "system", on).actors).toEqual(["system"]);
    expect(assertTransitionBy(orderMachine, "delivered", "payment_cleared", "clear_payment", "admin.finance.clear", on).actors).toEqual(["admin.finance.clear"]);
    expect(() => assertTransitionBy(paymentMachine, "pending_clearance", "cleared", "clear", "admin.finance.settle", on)).toThrow(TransitionActorError);
    // The flag adds no new move: system still cannot clear from anywhere but Pending Clearance.
    expect(() => assertTransitionBy(paymentMachine, "received", "cleared", "clear", "system", on)).toThrow(InvalidTransitionError);
  });
  it("M7: approve is the single status row Scheduled → Processing; threshold strictly above 5,000,000 USD minor", () => {
    expect(canTransition(settlementMachine, "scheduled", "processing", "approve")).toBe(true);
    expect(requiresSecondApproval(5_000_000n)).toBe(false);
    expect(requiresSecondApproval(5_000_001n)).toBe(true);
    expect(requiresSecondApproval(5_000_001)).toBe(true);
  });
  it("M9: merge closes the source ticket (support.tickets.manage) from open, assigned or pending", () => {
    for (const from of ["open", "assigned", "pending"] as const)
      expect(() =>
        assertTransitionBy(ticketMachine, from, "closed", "merge", "support.tickets.manage"),
      ).not.toThrow();
    expect(canTransition(ticketMachine, "resolved", "closed", "merge")).toBe(false);
    expect(() =>
      assertTransitionBy(ticketMachine, "open", "closed", "merge", "support.tickets.work"),
    ).toThrow(TransitionActorError);
  });
  it("M11 / C5-4: force status never reaches nor leaves Payment Cleared / Completed", () => {
    expect(() => assertForcedOrderStatus("delivered", "payment_cleared")).toThrow(
      InvalidTransitionError,
    );
    expect(() => assertForcedOrderStatus("delivered", "completed")).toThrow(InvalidTransitionError);
    for (const from of FORCE_STATUS_REFUSED_SOURCES) {
      expect(() => assertForcedOrderStatus(from, "delivered")).toThrow(InvalidTransitionError);
      expect(forceStatusTargets(from)).toEqual([]);
    }
    expect(() => assertForcedOrderStatus("delivered", "in_transit")).not.toThrow();
  });
});

describe("custom roles (BR-ADM-04, ADR-011 item 11)", () => {
  const staff = (extra: Partial<Principal> = {}): Principal => ({
    userId: "u1",
    staffRoles: ["support"],
    memberships: [],
    twoFactorVerified: true,
    ...extra,
  });
  it("assignable keys are staff keys without impersonation or console access", () => {
    expect(isCustomRoleAssignableKey("admin.finance.view")).toBe(true);
    for (const k of [
      "admin.users.impersonate",
      "console.admin.access",
      "admin.staff.manage",
      "admin.settings.roles",
      "admin.settings.security",
      "admin.users.reset_access",
      "buyer.orders.view",
      "account.profile.manage",
      "nope",
    ])
      expect(isCustomRoleAssignableKey(k), k).toBe(false);
    expect(CUSTOM_ROLE_ASSIGNABLE_KEYS.length).toBeGreaterThan(40);
  });
  it("a custom grant adds a staff key only for a 2FA-verified staff principal, never while impersonating", () => {
    expect(can(staff(), "admin.finance.view")).toBe(false);
    expect(can(staff({ customPermissions: ["admin.finance.view"] }), "admin.finance.view")).toBe(
      true,
    );
    expect(
      can(
        staff({ customPermissions: ["admin.finance.view"], twoFactorVerified: false }),
        "admin.finance.view",
      ),
    ).toBe(false);
    expect(
      can(
        staff({ staffRoles: [], customPermissions: ["admin.finance.view"] }),
        "admin.finance.view",
      ),
    ).toBe(false);
    expect(
      can(
        staff({ customPermissions: ["admin.finance.view"], impersonation: { readOnly: true } }),
        "admin.finance.clear",
      ),
    ).toBe(false);
    // A refused key in the stored list never grants.
    expect(
      can(
        staff({ staffRoles: ["finance"], customPermissions: ["admin.users.impersonate"] }),
        "admin.users.impersonate",
      ),
    ).toBe(false);
  });
});
