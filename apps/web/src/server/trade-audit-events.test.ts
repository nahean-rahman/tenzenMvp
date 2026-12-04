// T3-09 / ADR-008 item 2: the server's TRANSITION_AUDIT_EVENTS for the trade machines are wired to the shared contract
// names (schemas/m3.ts, x-audit-event) and the canonical entity types (TRADE_AUDIT_ENTITY_TYPES, Prisma model names).
import { describe, expect, it } from "vitest";
import {
  DISPUTE_AUDIT_EVENTS,
  FINANCE_AUDIT_EVENTS,
  ORDER_AUDIT_EVENTS,
  SUPPORT_AUDIT_EVENTS,
  UNREACHED_MACHINE_AUDIT_EVENTS,
  INQUIRY_TRANSITION_AUDIT_EVENTS,
  ORDER_TRANSITION_AUDIT_EVENTS,
  ORDER_WRITE_AUDIT_EVENTS,
  QUOTATION_TRANSITION_AUDIT_EVENTS,
  RFQ_TRANSITION_AUDIT_EVENTS,
  TRADE_AUDIT_ENTITY_TYPES,
  tradeAuditEntityType,
} from "@tenzen/shared";
import { TRANSITION_AUDIT_EVENTS } from "./audit";

const cases = [
  ["inquiry", INQUIRY_TRANSITION_AUDIT_EVENTS, TRADE_AUDIT_ENTITY_TYPES.inquiry],
  ["rfq", RFQ_TRANSITION_AUDIT_EVENTS, TRADE_AUDIT_ENTITY_TYPES.rfq],
  ["quotation", QUOTATION_TRANSITION_AUDIT_EVENTS, TRADE_AUDIT_ENTITY_TYPES.quotation],
] as const;

describe("trade transition audit events", () => {
  it.each(cases)("%s: every machine action has an event, every event is a contract name, and all are used", (name, events, type) => {
    const def = TRANSITION_AUDIT_EVENTS[name];
    expect(def.entityType).toBe(type);
    const mapped = def.events as Record<string, string>;
    const actions = new Set(def.machine.transitions.map((t) => t.action));
    expect(new Set(Object.keys(mapped))).toEqual(actions);
    for (const ev of Object.values(mapped)) {
      expect(events as readonly string[]).toContain(ev);
      expect(tradeAuditEntityType(ev as never)).toBe(type);
    }
    expect(new Set(Object.values(mapped))).toEqual(new Set(events));
  });
});

// T4-09 / ADR-010 item 2 (O7) and C5-2 (M5): order, shipment and payment moves are registered with contract names. The
// M4 names come from schemas/m4.ts ORDER_AUDIT_EVENTS; `order.payment_cleared` / `order.completed` now live on PAY-05
// (and STL-05 / CRON-06) in schemas/m5-finance.ts FINANCE_AUDIT_EVENTS; `shipment.ready` is the unreached machine row the
// contract lists in `info.x-machine-audit-events` (UNREACHED_MACHINE_AUDIT_EVENTS). The M4 `NOT_YET_IN_CONTRACT`
// exemption is gone: every name must now be a contract name.
describe("order transition audit events (ADR-010 item 2, C5-2)", () => {
  const CONTRACT_NAMES: readonly string[] = [...ORDER_AUDIT_EVENTS, ...FINANCE_AUDIT_EVENTS, ...UNREACHED_MACHINE_AUDIT_EVENTS];
  it.each([
    ["order", "Order"],
    ["shipment", "Shipment"],
    ["payment", "Payment"],
  ] as const)("%s: every machine action has an event and every event is a contract name", (name, type) => {
    const def = TRANSITION_AUDIT_EVENTS[name];
    expect(def.entityType).toBe(type);
    const mapped = def.events as Record<string, string>;
    expect(new Set(Object.keys(mapped))).toEqual(new Set(def.machine.transitions.map((t) => t.action)));
    for (const ev of Object.values(mapped)) expect(CONTRACT_NAMES, ev).toContain(ev);
  });
  it("C5-2: the M5 order names are written by PAY-05 (FINANCE_AUDIT_EVENTS); shipment.ready is the named unreached row", () => {
    expect(TRANSITION_AUDIT_EVENTS.order.events.clear_payment).toBe("order.payment_cleared");
    expect(TRANSITION_AUDIT_EVENTS.order.events.complete).toBe("order.completed");
    expect(FINANCE_AUDIT_EVENTS).toEqual(expect.arrayContaining(["order.payment_cleared", "order.completed"]));
    expect([...UNREACHED_MACHINE_AUDIT_EVENTS]).toEqual(["shipment.ready"]);
    expect(TRANSITION_AUDIT_EVENTS.shipment.events.mark_ready).toBe("shipment.ready");
  });
  it("payment: delivery confirmation stays payment.pending_clearance; creation is payment.created", () => {
    expect(TRANSITION_AUDIT_EVENTS.payment.events.delivery_confirmed).toBe("payment.pending_clearance");
    expect(ORDER_WRITE_AUDIT_EVENTS).toContain("payment.created");
    expect(ORDER_WRITE_AUDIT_EVENTS).toEqual(expect.arrayContaining(["order.delivery_confirmed", "order.auto_confirmed", "order.status_forced", "order.deadline_extended", "shipment.created"]));
  });
  it("every status the order and shipment machines reach has a contract name for M4 statuses", () => {
    const orderEvents = new Set(Object.values(TRANSITION_AUDIT_EVENTS.order.events as Record<string, string>));
    for (const ev of ORDER_TRANSITION_AUDIT_EVENTS.filter((e) => e.startsWith("order."))) expect(orderEvents).toContain(ev);
    const shipmentEvents = new Set(Object.values(TRANSITION_AUDIT_EVENTS.shipment.events as Record<string, string>));
    for (const ev of ORDER_TRANSITION_AUDIT_EVENTS.filter((e) => e.startsWith("shipment."))) expect(shipmentEvents).toContain(ev);
  });
});

// M5 (ADR-011 items 5 and 8, scope §5 M10): settlement, dispute and ticket moves map every machine action to a name an
// M5 operation lists in x-audit-event.
describe("M5 transition audit events (scope §5 M10)", () => {
  it.each([
    ["settlement", "Settlement", FINANCE_AUDIT_EVENTS],
    ["dispute", "Dispute", DISPUTE_AUDIT_EVENTS],
    ["ticket", "Ticket", SUPPORT_AUDIT_EVENTS],
  ] as const)("%s: every machine action has an event and every event is a contract name", (name, type, names) => {
    const def = TRANSITION_AUDIT_EVENTS[name];
    expect(def.entityType).toBe(type);
    const mapped = def.events as Record<string, string>;
    expect(new Set(Object.keys(mapped))).toEqual(new Set(def.machine.transitions.map((t) => t.action)));
    for (const ev of Object.values(mapped)) expect(names as readonly string[], ev).toContain(ev);
  });
});
