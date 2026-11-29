import { describe, expect, it } from "vitest";
import {
  InvalidTransitionError,
  MACHINES,
  assertForcedOrderStatus,
  assertTransition,
  canTransition,
  disputeMachine,
  nextStatuses,
  orderMachine,
  quotationMachine,
  rfqMachine,
  ticketMachine,
  inquiryMachine,
  type StatusMachine,
} from "./status-machines";

describe("status machines are well-formed", () => {
  it.each(Object.entries(MACHINES))("%s uses only its own states, no self loops", (_n, m) => {
    const sm = m as StatusMachine<string>;
    for (const t of sm.transitions) {
      expect(sm.states).toContain(t.from);
      expect(sm.states).toContain(t.to);
      expect(t.from).not.toBe(t.to);
      expect(t.actors.length).toBeGreaterThan(0);
    }
    for (const s of [...sm.initial, ...sm.terminal]) expect(sm.states).toContain(s);
  });

  it.each(Object.entries(MACHINES))("%s: terminal states have no way out", (_n, m) => {
    const sm = m as StatusMachine<string>;
    for (const s of sm.terminal) expect(nextStatuses(sm, s)).toEqual([]);
  });
});

// Fixed lifecycles from CLAUDE.md: every forward step must be legal.
describe("fixed lifecycles (CLAUDE.md)", () => {
  const chains: [string, StatusMachine<string>, string[]][] = [
    [
      "order",
      orderMachine as StatusMachine<string>,
      [
        "draft",
        "pending_supplier_acceptance",
        "accepted",
        "processing",
        "ready_for_shipment",
        "shipped",
        "in_transit",
        "delivered",
        "payment_cleared",
        "completed",
      ],
    ],
    ["inquiry", inquiryMachine as StatusMachine<string>, ["sent", "awaiting_supplier", "replied", "quoted", "closed"]],
    [
      "rfq",
      rfqMachine as StatusMachine<string>,
      ["draft", "published", "quotes_received", "shortlisted", "awarded", "closed"],
    ],
    [
      "quotation",
      quotationMachine as StatusMachine<string>,
      ["draft", "submitted", "revision_requested", "revised", "accepted"],
    ],
    [
      "dispute",
      disputeMachine as StatusMachine<string>,
      ["open", "investigating", "waiting_info", "investigating", "resolved", "closed"],
    ],
    ["ticket", ticketMachine as StatusMachine<string>, ["open", "assigned", "pending", "assigned", "resolved", "closed"]],
  ];
  it.each(chains)("%s happy path", (_n, m, chain) => {
    for (let i = 1; i < chain.length; i++) {
      expect(canTransition(m, chain[i - 1]!, chain[i]!), `${chain[i - 1]} → ${chain[i]}`).toBe(true);
    }
  });
});

describe("illegal transitions are rejected (→ 409)", () => {
  const illegal: [StatusMachine<string>, string, string][] = [
    [orderMachine as StatusMachine<string>, "draft", "accepted"],
    [orderMachine as StatusMachine<string>, "pending_supplier_acceptance", "processing"],
    [orderMachine as StatusMachine<string>, "completed", "processing"],
    [orderMachine as StatusMachine<string>, "cancelled", "pending_supplier_acceptance"],
    [orderMachine as StatusMachine<string>, "draft", "on_hold"],
    [orderMachine as StatusMachine<string>, "delivered", "completed"],
    [quotationMachine as StatusMachine<string>, "accepted", "withdrawn"],
    [quotationMachine as StatusMachine<string>, "draft", "accepted"],
    [rfqMachine as StatusMachine<string>, "draft", "awarded"],
    [rfqMachine as StatusMachine<string>, "closed", "published"],
    [disputeMachine as StatusMachine<string>, "open", "resolved"],
    [disputeMachine as StatusMachine<string>, "closed", "open"],
    [ticketMachine as StatusMachine<string>, "open", "resolved"],
    [inquiryMachine as StatusMachine<string>, "closed", "replied"],
  ];
  it.each(illegal)("%s: %s → %s", (m, from, to) => {
    expect(canTransition(m, from, to)).toBe(false);
    let err: unknown;
    try {
      assertTransition(m, from, to);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(InvalidTransitionError);
    expect((err as InvalidTransitionError).reason).toBe("invalid_state_transition");
  });

  it("checks the action when one is given", () => {
    expect(assertTransition(orderMachine, "in_transit", "delivered", "confirm_delivery").actors).toEqual([
      "buyer.orders.confirm_delivery",
    ]);
    expect(() => assertTransition(orderMachine, "in_transit", "delivered", "hold")).toThrow(
      InvalidTransitionError,
    );
  });

  it("on hold returns only to a holdable status; force change is separate", () => {
    expect(canTransition(orderMachine, "on_hold", "processing")).toBe(true);
    expect(canTransition(orderMachine, "on_hold", "completed")).toBe(false);
    expect(() => assertForcedOrderStatus("processing", "processing")).toThrow(InvalidTransitionError);
    expect(() => assertForcedOrderStatus("processing", "completed")).not.toThrow();
  });

  it("the 5-day auto-cancel is a system transition from Pending Supplier Acceptance only", () => {
    const t = assertTransition(orderMachine, "pending_supplier_acceptance", "cancelled", "cancel");
    expect(t.actors).toContain("system");
    expect(canTransition(orderMachine, "accepted", "cancelled", "cancel")).toBe(true);
    expect(
      assertTransition(orderMachine, "accepted", "cancelled", "cancel").actors,
    ).not.toContain("system");
  });
});
