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
  categoryMachine,
  effectiveInvitationStatus,
  invitationMachine,
  productMachine,
  productRevisionMachine,
  moderationAppealMachine,
  flagHitMachine,
  productImportMachine,
  verificationCaseMachine,
  effectiveQuotationStatus,
  effectiveRfqStatus,
  isQuotationPastValidity,
  QUOTATION_OPEN,
  RFQ_LIVE,
  type MachineFlags,
  type OrderStatus,
  type StatusMachine,
  ORDER_ACCEPTANCE_DAYS,
  ORDER_AUTO_CONFIRM_DAYS,
  ORDER_CLEARANCE_DAYS,
  ORDER_LIFECYCLE,
  ORDER_STEP_ACTIONS,
  SHIPMENT_STATUSES,
  TransitionActorError,
  addOrderDays,
  assertTransitionBy,
  autoConfirmDueAt,
  effectiveOrderStatus,
  orderLifecycleIndex,
  orderStatusForShipment,
  orderStatusForShipments,
  orderStepsTo,
  paymentMachine,
  rowEnabled,
  shipmentMachine,
} from "./status-machines";
import type { FlagKey } from "./feature-flags";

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
  // ADR-008 item 2: the inquiry's Sent → Awaiting Supplier step is the proposed B-05 automation (FF_INQUIRY_STATUS_AUTOMATION),
  // so the full CLAUDE.md chain is legal with that flag on; the approved path skips it (Sent → Replied, asserted below).
  const chainFlags = { FF_INQUIRY_STATUS_AUTOMATION: true } as const;
  it.each(chains)("%s happy path", (_n, m, chain) => {
    for (let i = 1; i < chain.length; i++) {
      expect(canTransition(m, chain[i - 1]!, chain[i]!, undefined, chainFlags), `${chain[i - 1]} → ${chain[i]}`).toBe(true);
    }
  });
  it("inquiry approved path without the B-05 automation: Sent → Replied → Quoted → Closed", () => {
    const chain = ["sent", "replied", "quoted", "closed"] as const;
    for (let i = 1; i < chain.length; i++) expect(canTransition(inquiryMachine, chain[i - 1]!, chain[i]!)).toBe(true);
    expect(canTransition(inquiryMachine, "sent", "awaiting_supplier")).toBe(false);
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
    // Security M4 L-3 (T4-43): the M5 clearance statuses are refused until M5 Finance clearance exists.
    expect(() => assertForcedOrderStatus("processing", "completed")).toThrow(InvalidTransitionError);
    expect(() => assertForcedOrderStatus("delivered", "payment_cleared")).toThrow(InvalidTransitionError);
    expect(() => assertForcedOrderStatus("processing", "delivered")).not.toThrow();
    expect(() => assertForcedOrderStatus("cancelled", "pending_supplier_acceptance")).not.toThrow();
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

// M1 machines (scope §3, WORKFLOWS "Product moderation", "Verification case and documents").
describe("M1 supply-side machines", () => {
  it("verification case follows spec 08 §G (statuses exactly, approved → in_review on a legal change)", () => {
    expect([...verificationCaseMachine.states]).toEqual([
      "not_started",
      "submitted",
      "in_review",
      "info_requested",
      "resubmitted",
      "approved",
      "rejected",
      "escalated",
    ]);
    for (const [from, to, action] of [
      ["not_started", "submitted", "submit"],
      ["submitted", "in_review", "start_review"],
      ["resubmitted", "in_review", "start_review"],
      ["in_review", "info_requested", "request_info"],
      ["info_requested", "resubmitted", "resubmit"],
      ["in_review", "approved", "approve"],
      ["in_review", "rejected", "reject"],
      ["info_requested", "escalated", "escalate"],
      ["escalated", "approved", "approve"],
      ["approved", "in_review", "legal_field_changed"],
      ["not_started", "in_review", "legal_field_changed"],
      ["in_review", "approved", "reject_re_review"],
      ["escalated", "approved", "reject_re_review"],
    ] as const)
      expect(canTransition(verificationCaseMachine, from, to, action), `${from}→${to}`).toBe(true);
    expect(canTransition(verificationCaseMachine, "not_started", "approved")).toBe(false);
    expect(canTransition(verificationCaseMachine, "submitted", "approved")).toBe(false);
    expect(nextStatuses(verificationCaseMachine, "rejected")).toEqual([]);
    expect(canTransition(verificationCaseMachine, "rejected", "in_review", "legal_field_changed")).toBe(false);
    expect(canTransition(verificationCaseMachine, "submitted", "approved", "reject_re_review")).toBe(false);
  });

  it("product moderation follows spec 08 §F, including the D-10 appeal", () => {
    expect([...productMachine.states]).toEqual([
      "draft",
      "pending_review",
      "approved",
      "rejected",
      "changes_requested",
      "archived",
    ]);
    expect(canTransition(productMachine, "rejected", "pending_review", "appeal")).toBe(true);
    expect(canTransition(productMachine, "changes_requested", "pending_review", "appeal")).toBe(false);
    expect(canTransition(productMachine, "pending_review", "archived")).toBe(false);
    expect(canTransition(productMachine, "archived", "draft", "unarchive")).toBe(true);
    // archived → approved exists only as the flagged BR-PRD-14 move (FF_PRODUCT_LIFECYCLE_EXT); plain unarchive is Draft.
    expect(canTransition(productMachine, "archived", "approved", "unarchive")).toBe(false);
    expect(canTransition(productMachine, "archived", "approved", "unarchive_live")).toBe(true);
  });

  it("product revisions, appeals, flag hits and imports (T1-13..T1-15)", () => {
    expect(canTransition(productRevisionMachine, "draft", "pending_review", "submit")).toBe(true);
    expect(canTransition(productRevisionMachine, "rejected", "draft", "edit")).toBe(true);
    expect(canTransition(productRevisionMachine, "pending_review", "draft")).toBe(false);
    expect(nextStatuses(productRevisionMachine, "approved")).toEqual([]);
    expect(canTransition(moderationAppealMachine, "submitted", "approved", "overturn")).toBe(true);
    expect(canTransition(moderationAppealMachine, "rejected", "approved")).toBe(false);
    expect(nextStatuses(flagHitMachine, "open").sort()).toEqual(["actioned", "dismissed"]);
    expect(nextStatuses(flagHitMachine, "dismissed")).toEqual([]);
    expect(canTransition(productImportMachine, "validated", "completed", "commit")).toBe(true);
    expect(canTransition(productImportMachine, "completed", "validated")).toBe(false);
  });

  it("category archive/merge is one-way and invitations are single-use", () => {
    expect(canTransition(categoryMachine, "active", "archived", "merge")).toBe(true);
    expect(canTransition(categoryMachine, "archived", "active")).toBe(false);
    expect(canTransition(invitationMachine, "expired", "pending", "resend")).toBe(true);
    expect(nextStatuses(invitationMachine, "accepted")).toEqual([]);
    expect(nextStatuses(invitationMachine, "revoked")).toEqual([]);
    const at = new Date("2026-11-29T00:00:00Z");
    expect(effectiveInvitationStatus("pending", new Date("2026-11-28T23:59:59Z"), at)).toBe("expired");
    expect(effectiveInvitationStatus("pending", new Date("2026-11-30T00:00:00Z"), at)).toBe("pending");
    expect(effectiveInvitationStatus("accepted", new Date("2026-11-01T00:00:00Z"), at)).toBe("accepted");
  });
});

// ADR-008 item 2 (T3-09): the trade machines match docs/WORKFLOWS.md row by row, flagged (proposed) rows count only with
// their flag on, and the effective-expiry helpers implement BR-QT-13 / BR-RFQ-05.
describe("M3 trade machines (ADR-008 item 2)", () => {
  type Row = [from: string, to: string, action: string, actors: string[], flag?: FlagKey];
  const INQ_OPEN = ["sent", "awaiting_supplier", "replied", "quoted"];
  const RFQ_LIVE = ["published", "quotes_received", "shortlisted"];
  const QT_OPEN = ["submitted", "revision_requested", "revised"];
  const expand = (rows: [string | string[], string, string, string[], FlagKey?][]): Row[] =>
    rows.flatMap(([from, to, action, actors, flag]) =>
      (Array.isArray(from) ? from : [from]).map((f): Row => (flag ? [f, to, action, actors, flag] : [f, to, action, actors])),
    );
  const expected: [string, StatusMachine<string>, Row[]][] = [
    [
      "inquiry",
      inquiryMachine as StatusMachine<string>,
      expand([
        ["sent", "awaiting_supplier", "supplier_opened", ["system"], "FF_INQUIRY_STATUS_AUTOMATION"],
        [["sent", "awaiting_supplier"], "replied", "supplier_reply", ["supplier.inquiries.write"]],
        ["replied", "awaiting_supplier", "buyer_message", ["buyer.inquiries.write"], "FF_INQUIRY_STATUS_AUTOMATION"],
        [["sent", "awaiting_supplier", "replied"], "quoted", "quotation_sent", ["supplier.quotations.write"]],
        [INQ_OPEN, "converted_rfq", "convert_to_rfq", ["buyer.inquiries.write"]],
        [INQ_OPEN, "converted_order", "convert_to_order", ["supplier.inquiries.write"]],
        ["quoted", "converted_order", "quotation_accepted", ["system"], "FF_INQUIRY_STATUS_AUTOMATION"],
        [INQ_OPEN, "closed", "close", ["buyer.inquiries.write", "supplier.inquiries.write"]],
        [INQ_OPEN, "closed", "close_held", ["admin.trade.manage"], "FF_TRADE_HOLD"],
        // BR-INQ-18 (proposed, B-94; T4-43): a converted Draft that ended returns the inquiry to its open status.
        ...INQ_OPEN.map((to): [string, string, string, string[], FlagKey] => ["converted_order", to, "draft_ended", ["system"], "FF_INQUIRY_REOPEN_ON_DRAFT_END"]),
      ]),
    ],
    [
      "rfq",
      rfqMachine as StatusMachine<string>,
      expand([
        ["draft", "published", "publish", ["buyer.rfqs.write"]],
        ["published", "quotes_received", "first_quotation", ["system"]],
        ["quotes_received", "shortlisted", "shortlist", ["buyer.quotations.respond"]],
        ["shortlisted", "quotes_received", "unshortlist", ["buyer.quotations.respond"], "FF_QUOTATION_REASON_CODES"],
        [["quotes_received", "shortlisted"], "awarded", "award", ["buyer.quotations.accept"]],
        ["awarded", "closed", "close", ["buyer.rfqs.write"]],
        ["awarded", "closed", "order_accepted", ["system"], "FF_RFQ_CLOSE_RULES"],
        [RFQ_LIVE, "cancelled", "cancel", ["buyer.rfqs.write"]],
        [RFQ_LIVE, "cancelled", "close_before_award", ["buyer.rfqs.write"], "FF_RFQ_CLOSE_RULES"],
        [RFQ_LIVE, "expired", "expire", ["system"]],
        [RFQ_LIVE, "removed", "remove", ["admin.trade.manage"]],
      ]),
    ],
    [
      "quotation",
      quotationMachine as StatusMachine<string>,
      expand([
        ["draft", "submitted", "submit", ["supplier.quotations.write"]],
        [["submitted", "revised"], "revision_requested", "request_revision", ["buyer.quotations.respond"]],
        ["revision_requested", "revised", "submit_revision", ["supplier.quotations.write"]],
        [["submitted", "revised"], "accepted", "accept", ["buyer.quotations.accept"]],
        [QT_OPEN, "not_selected", "other_accepted", ["system"]],
        [QT_OPEN, "not_selected", "rfq_ended", ["system"], "FF_RFQ_CLOSE_RULES"],
        [QT_OPEN, "rejected", "reject", ["buyer.quotations.respond"]],
        [["submitted", "revised"], "withdrawn", "withdraw", ["supplier.quotations.write"]],
        [QT_OPEN, "withdrawn", "supplier_suspended", ["system"]],
        [QT_OPEN, "expired", "expire", ["system"]],
      ]),
    ],
  ];

  it.each(expected)("%s: the table is exactly the WORKFLOWS rows (no more, no fewer)", (_n, m, rows) => {
    const actual = m.transitions.map((t): Row => (t.flag ? [t.from, t.to, t.action, [...t.actors], t.flag] : [t.from, t.to, t.action, [...t.actors]]));
    expect(actual).toEqual(rows);
  });

  const all = expected.flatMap(([name, m, rows]) =>
    rows.map(([from, to, action, , flag]) => ({ name, m, from, to, action, flag })),
  );
  it.each(all)("$name $from → $to ($action): legal with its flag on; flagged rows absent with the flag off", ({ m, from, to, action, flag }) => {
    const on: MachineFlags = flag ? { [flag]: true } : {};
    expect(assertTransition(m, from, to, action, on).action).toBe(action);
    expect(canTransition(m, from, to, action, on)).toBe(true);
    if (flag) {
      const off: MachineFlags = { [flag]: false };
      expect(canTransition(m, from, to, action)).toBe(false);
      expect(canTransition(m, from, to, action, off)).toBe(false);
      let err: unknown;
      try {
        assertTransition(m, from, to, action, off);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(InvalidTransitionError);
      expect((err as InvalidTransitionError).reason).toBe("invalid_state_transition");
    } else {
      expect(canTransition(m, from, to, action)).toBe(true);
    }
  });

  it("a move that matches no row is 409 for every status pair not listed", () => {
    for (const [, m, rows] of expected) {
      for (const from of m.states)
        for (const to of m.states) {
          if (from === to) continue;
          const listed = rows.some((r) => r[0] === from && r[1] === to);
          const allOn = Object.fromEntries(rows.filter((r) => r[4]).map((r) => [r[4], true]));
          expect(canTransition(m, from, to, undefined, allOn), `${m.name} ${from} → ${to}`).toBe(listed);
        }
    }
  });

  it("BR-SUP-03: supplier suspension withdraws from Submitted, Revision Requested and Revised", () => {
    for (const s of QT_OPEN) expect(canTransition(quotationMachine, s as never, "withdrawn", "supplier_suspended")).toBe(true);
    expect(canTransition(quotationMachine, "draft", "withdrawn", "supplier_suspended")).toBe(false);
    // The supplier's own withdraw stays Submitted / Revised only (WORKFLOWS).
    expect(canTransition(quotationMachine, "revision_requested", "withdrawn", "withdraw")).toBe(false);
  });

  it("system → Converted to Order is split: supplier convert stays approved, the accept row is flagged", () => {
    for (const s of INQ_OPEN) {
      const t = assertTransition(inquiryMachine, s as never, "converted_order", "convert_to_order");
      expect(t.actors).toEqual(["supplier.inquiries.write"]);
    }
    expect(canTransition(inquiryMachine, "quoted", "converted_order", "quotation_accepted")).toBe(false);
    expect(canTransition(inquiryMachine, "replied", "converted_order", "quotation_accepted", { FF_INQUIRY_STATUS_AUTOMATION: true })).toBe(false);
  });

  it("Close before award is not a transition while FF_RFQ_CLOSE_RULES is off (ADR-008 item 3)", () => {
    for (const s of RFQ_LIVE) {
      expect(canTransition(rfqMachine, s as never, "closed")).toBe(false);
      expect(canTransition(rfqMachine, s as never, "cancelled", "close_before_award")).toBe(false);
      expect(canTransition(rfqMachine, s as never, "cancelled", "close_before_award", { FF_RFQ_CLOSE_RULES: true })).toBe(true);
    }
  });

  it("nextStatuses hides flagged rows while their flag is off", () => {
    expect(nextStatuses(rfqMachine, "shortlisted")).toEqual(["awarded", "cancelled", "expired", "removed"]);
    expect(nextStatuses(rfqMachine, "shortlisted", { FF_QUOTATION_REASON_CODES: true })).toContain("quotes_received");
    expect(nextStatuses(inquiryMachine, "sent")).not.toContain("awaiting_supplier");
  });

  it("InvalidTransitionError carries the effective status (ADR-008 item 6)", () => {
    const e = new InvalidTransitionError("quotation", "submitted", "accepted", "accept", "expired");
    expect(e.effectiveStatus).toBe("expired");
    expect(e.message).toContain("from expired");
  });
});

describe("effective expiry (ADR-008 item 6; BR-QT-13 proposed default B-77, BR-RFQ-05)", () => {
  const validUntil = new Date("2026-12-10T00:00:00.000Z"); // a DATE column as Prisma returns it
  it("a quotation is valid through the end of its valid_until UTC day and expired from 00:00 UTC the next day", () => {
    expect(isQuotationPastValidity(validUntil, new Date("2026-12-10T23:59:59.999Z"))).toBe(false);
    expect(isQuotationPastValidity(validUntil, new Date("2026-12-11T00:00:00.000Z"))).toBe(true);
    expect(isQuotationPastValidity(null, new Date("2030-01-01T00:00:00Z"))).toBe(false);
    for (const s of QUOTATION_OPEN) {
      expect(effectiveQuotationStatus(s, validUntil, new Date("2026-12-10T23:59:59.999Z"))).toBe(s);
      expect(effectiveQuotationStatus(s, validUntil, new Date("2026-12-11T00:00:00.000Z"))).toBe("expired");
    }
    for (const s of ["draft", "accepted", "rejected", "withdrawn", "not_selected"] as const) {
      expect(effectiveQuotationStatus(s, validUntil, new Date("2027-01-01T00:00:00Z"))).toBe(s);
    }
  });
  it("a live RFQ is expired from its deadline instant (deadline ≤ at)", () => {
    const deadline = new Date("2026-12-10T12:00:00.000Z");
    for (const s of RFQ_LIVE) {
      expect(effectiveRfqStatus(s, deadline, new Date("2026-12-10T11:59:59.999Z"))).toBe(s);
      expect(effectiveRfqStatus(s, deadline, deadline)).toBe("expired");
    }
    expect(effectiveRfqStatus("draft", deadline, new Date("2027-01-01T00:00:00Z"))).toBe("draft");
    expect(effectiveRfqStatus("awarded", deadline, new Date("2027-01-01T00:00:00Z"))).toBe("awarded");
    expect(effectiveRfqStatus("published", null, new Date("2027-01-01T00:00:00Z"))).toBe("published");
  });
});

// ---- M4 (ADR-010 item 2; CTO D1, D2, D4; scope §5 O1–O7, S1–S4, P1) ------------------------------------------------
describe("M4 order machines (ADR-010 item 2)", () => {
  const PI: MachineFlags = { FF_PAYMENT_INSTALMENTS: true };

  it("P1 / D1: Awaiting → Pending Clearance on delivery confirmation only while FF_PAYMENT_INSTALMENTS is off", () => {
    expect(canTransition(paymentMachine, "awaiting", "pending_clearance", "delivery_confirmed")).toBe(true);
    expect(canTransition(paymentMachine, "awaiting", "pending_clearance", "delivery_confirmed", {})).toBe(true);
    expect(canTransition(paymentMachine, "awaiting", "pending_clearance", "delivery_confirmed", PI)).toBe(false);
    expect(() => assertTransition(paymentMachine, "awaiting", "pending_clearance", "delivery_confirmed", PI)).toThrow(InvalidTransitionError);
    // "Full receipt first" (B-13): Received → Pending Clearance stays legal with the flag on and off.
    expect(canTransition(paymentMachine, "received", "pending_clearance", "delivery_confirmed")).toBe(true);
    expect(canTransition(paymentMachine, "received", "pending_clearance", "delivery_confirmed", PI)).toBe(true);
    expect(nextStatuses(paymentMachine, "awaiting")).toEqual(["received", "pending_clearance"]);
    expect(nextStatuses(paymentMachine, "awaiting", PI)).toEqual(["received"]);
    const row = assertTransition(paymentMachine, "awaiting", "pending_clearance", "delivery_confirmed");
    expect(row).toMatchObject({ actors: ["system"], unlessFlag: "FF_PAYMENT_INSTALMENTS" });
    expect(row.flag).toBeUndefined();
  });

  it("rowEnabled: `flag` rows need the flag on, `unlessFlag` rows need it off", () => {
    expect(rowEnabled({ from: "a", to: "b", action: "x", actors: ["system"], unlessFlag: "FF_PAYMENT_INSTALMENTS" })).toBe(true);
    expect(rowEnabled({ from: "a", to: "b", action: "x", actors: ["system"], unlessFlag: "FF_PAYMENT_INSTALMENTS" }, PI)).toBe(false);
    expect(rowEnabled({ from: "a", to: "b", action: "x", actors: ["system"], flag: "FF_PAYMENT_INSTALMENTS" })).toBe(false);
    expect(rowEnabled({ from: "a", to: "b", action: "x", actors: ["system"], flag: "FF_PAYMENT_INSTALMENTS" }, PI)).toBe(true);
  });

  it("S1 / D4: shipments enter in `ready` (and `preparing`, unused in M4); Delivered is terminal", () => {
    expect(shipmentMachine.initial).toEqual(["preparing", "ready"]);
    expect(shipmentMachine.terminal).toEqual(["delivered"]);
  });

  it("D2 shipment actors: supplier logistics records every step; Operations from In Transit on and Delivered from anywhere; system delivers", () => {
    const SW = "supplier.shipments.write";
    const AM = "admin.shipments.manage";
    for (const t of shipmentMachine.transitions) {
      expect(t.actors, `${t.from} → ${t.to}`).toContain(SW);
      expect(t.actors, `${t.from} → ${t.to}`).not.toContain("carrier");
    }
    for (const from of SHIPMENT_STATUSES.filter((s) => s !== "delivered")) {
      expect(assertTransitionBy(shipmentMachine, from, "delivered", "deliver", AM).action).toBe("deliver");
      expect(assertTransitionBy(shipmentMachine, from, "delivered", "deliver", "system").action).toBe("deliver");
    }
    expect(() => assertTransitionBy(shipmentMachine, "ready", "picked_up", "pick_up", AM)).toThrow(TransitionActorError);
    expect(assertTransitionBy(shipmentMachine, "departed", "in_transit", "in_transit", AM).to).toBe("in_transit");
    expect(() => assertTransitionBy(shipmentMachine, "ready", "picked_up", "pick_up", "system")).toThrow(TransitionActorError);
  });

  it("D2 order actors: sales may mark ready but not ship; Operations may ship (sign-off 1); no carrier actor", () => {
    expect(assertTransitionBy(orderMachine, "processing", "ready_for_shipment", "mark_ready", "supplier.orders.update").to).toBe("ready_for_shipment");
    expect(() => assertTransitionBy(orderMachine, "ready_for_shipment", "shipped", "ship", "supplier.orders.update")).toThrow(TransitionActorError);
    expect(assertTransitionBy(orderMachine, "ready_for_shipment", "shipped", "ship", "supplier.shipments.write").to).toBe("shipped");
    expect(assertTransitionBy(orderMachine, "ready_for_shipment", "shipped", "ship", "admin.shipments.manage").to).toBe("shipped");
    for (const [from, to, action] of [
      ["shipped", "in_transit", "in_transit"],
      ["in_transit", "delivered", "deliver"],
    ] as const) {
      expect(assertTransition(orderMachine, from, to, action).actors).toEqual(["supplier.shipments.write", "admin.shipments.manage"]);
    }
    expect(assertTransition(orderMachine, "in_transit", "delivered", "confirm_delivery").actors).toEqual(["buyer.orders.confirm_delivery"]);
    expect(() => assertTransitionBy(orderMachine, "in_transit", "delivered", "confirm_delivery", "supplier.shipments.write")).toThrow(TransitionActorError);
    expect(() => assertTransitionBy(orderMachine, "pending_supplier_acceptance", "accepted", "accept", "supplier.orders.update")).toThrow(TransitionActorError);
    expect(orderMachine.transitions.some((t) => t.actors.includes("carrier"))).toBe(false);
  });

  it("assertTransitionBy: an unknown move is 409 before the actor is looked at; the actor error says forbidden", () => {
    expect(() => assertTransitionBy(orderMachine, "pending_supplier_acceptance", "processing", "start_processing", "supplier.orders.update")).toThrow(
      InvalidTransitionError,
    );
    try {
      assertTransitionBy(orderMachine, "accepted", "processing", "start_processing", "buyer.orders.place");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TransitionActorError);
      expect((e as TransitionActorError).reason).toBe("forbidden");
    }
  });

  it("every order, shipment and payment row is legal for each of its actors and nobody else's key", () => {
    for (const m of [orderMachine, shipmentMachine, paymentMachine] as StatusMachine<string>[]) {
      for (const t of m.transitions) {
        const flags: MachineFlags = t.flag ? { [t.flag]: true } : {};
        for (const a of t.actors) expect(assertTransitionBy(m, t.from, t.to, t.action, a, flags)).toBe(t);
        expect(() => assertTransitionBy(m, t.from, t.to, t.action, "buyer.orders.view", flags)).toThrow(TransitionActorError);
      }
    }
  });

  it("ORDER_LIFECYCLE is the CLAUDE.md sequence; side states are outside it", () => {
    expect(ORDER_LIFECYCLE).toEqual([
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
    ]);
    for (const s of ["cancelled", "rejected", "on_hold"] as const) expect(orderLifecycleIndex(s)).toBe(-1);
  });

  it("S2 / BR-ORD-13: every shipment status maps to its order status (null for preparing and booked)", () => {
    const expected: Record<(typeof SHIPMENT_STATUSES)[number], string | null> = {
      preparing: null,
      ready: "ready_for_shipment",
      booked: null,
      picked_up: "shipped",
      at_origin_port: "shipped",
      departed: "shipped",
      in_transit: "in_transit",
      arrived: "in_transit",
      customs_cleared: "in_transit",
      out_for_delivery: "in_transit",
      delivered: "delivered",
    };
    expect(SHIPMENT_STATUSES).toHaveLength(11);
    for (const s of SHIPMENT_STATUSES) expect(orderStatusForShipment(s), s).toBe(expected[s]);
  });

  it("BR-SHP-12: several shipments → the least advanced one; one shipment → the single mapping", () => {
    for (const s of SHIPMENT_STATUSES) expect(orderStatusForShipments([s]), s).toBe(orderStatusForShipment(s));
    expect(orderStatusForShipments([])).toBeNull();
    expect(orderStatusForShipments(["picked_up", "ready"])).toBe("ready_for_shipment");
    expect(orderStatusForShipments(["picked_up", "departed"])).toBe("shipped");
    expect(orderStatusForShipments(["delivered", "in_transit"])).toBe("in_transit");
    expect(orderStatusForShipments(["delivered", "delivered"])).toBe("delivered");
    // A booked shipment (no counterpart) keeps the order at Ready for Shipment while the other one moves on.
    expect(orderStatusForShipments(["booked", "in_transit"])).toBe("ready_for_shipment");
    expect(orderStatusForShipments(["booked", "preparing"])).toBeNull();
  });

  it("S3: stepping goes through every intermediate status, each a legal row with its step action", () => {
    expect(orderStepsTo("ready_for_shipment", "delivered")).toEqual(["shipped", "in_transit", "delivered"]);
    expect(orderStepsTo("ready_for_shipment", "shipped")).toEqual(["shipped"]);
    expect(orderStepsTo("shipped", "shipped")).toEqual([]);
    expect(orderStepsTo("delivered", "in_transit")).toEqual([]); // behind (after a force status): unchanged
    expect(orderStepsTo("in_transit", null)).toEqual([]);
    for (const side of ["on_hold", "cancelled", "rejected"] as const) expect(orderStepsTo(side, "shipped")).toBeNull();
    let from: OrderStatus = "ready_for_shipment";
    for (const to of orderStepsTo("ready_for_shipment", "delivered")!) {
      expect(canTransition(orderMachine, from, to, ORDER_STEP_ACTIONS[to])).toBe(true);
      from = to;
    }
  });

  it("D12: an order waiting for the supplier is effectively cancelled from its deadline instant (≤ at); nothing else changes", () => {
    const deadline = new Date("2027-03-01T10:00:00.000Z");
    expect(effectiveOrderStatus("pending_supplier_acceptance", deadline, new Date("2027-03-01T09:59:59.999Z"))).toBe("pending_supplier_acceptance");
    expect(effectiveOrderStatus("pending_supplier_acceptance", deadline, deadline)).toBe("cancelled");
    expect(effectiveOrderStatus("accepted", deadline, new Date("2027-04-01T00:00:00Z"))).toBe("accepted");
    expect(effectiveOrderStatus("on_hold", deadline, new Date("2027-04-01T00:00:00Z"))).toBe("on_hold");
    expect(effectiveOrderStatus("pending_supplier_acceptance", null, new Date("2099-01-01T00:00:00Z"))).toBe("pending_supplier_acceptance");
  });

  it("autoConfirmDueAt is the stored due date while Delivered and unconfirmed; constants 5 / 7 / 3 days", () => {
    const due = new Date("2027-03-08T10:00:00.000Z");
    expect(autoConfirmDueAt({ status: "delivered", deliveryConfirmedAt: null, autoConfirmDueAt: due })).toBe(due);
    expect(autoConfirmDueAt({ status: "delivered", deliveryConfirmedAt: due, autoConfirmDueAt: due })).toBeNull();
    expect(autoConfirmDueAt({ status: "in_transit", deliveryConfirmedAt: null, autoConfirmDueAt: null })).toBeNull();
    expect([ORDER_ACCEPTANCE_DAYS, ORDER_AUTO_CONFIRM_DAYS, ORDER_CLEARANCE_DAYS]).toEqual([5, 7, 3]);
    expect(addOrderDays(new Date("2027-03-01T10:00:00.000Z"), 7).toISOString()).toBe("2027-03-08T10:00:00.000Z");
  });

  it("O5 release rows exist for every holdable status; O6 Draft has no hold and no system cancel", () => {
    expect(canTransition(orderMachine, "draft", "on_hold")).toBe(false);
    expect(assertTransition(orderMachine, "draft", "cancelled", "cancel").actors).not.toContain("system");
    for (const s of ["pending_supplier_acceptance", "accepted", "processing", "ready_for_shipment", "shipped", "in_transit", "delivered", "payment_cleared"] as const) {
      expect(canTransition(orderMachine, s, "on_hold", "hold")).toBe(true);
      expect(canTransition(orderMachine, "on_hold", s, "release")).toBe(true);
    }
  });
});
