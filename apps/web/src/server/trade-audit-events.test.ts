// T3-09 / ADR-008 item 2: the server's TRANSITION_AUDIT_EVENTS for the trade machines are wired to the shared contract
// names (schemas/m3.ts, x-audit-event) and the canonical entity types (TRADE_AUDIT_ENTITY_TYPES, Prisma model names).
import { describe, expect, it } from "vitest";
import {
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

// T4-09 / ADR-010 item 2 (O7): order, shipment and payment moves are registered with the M4 contract names
// (schemas/m4.ts ORDER_AUDIT_EVENTS). The order machine's M5 moves (clear_payment, complete) and the unreached
// shipment `preparing → ready` row carry the names ADR-010 lists; M5 adds them to the contract with their endpoints.
describe("order transition audit events (ADR-010 item 2)", () => {
  const NOT_YET_IN_CONTRACT = ["order.payment_cleared", "order.completed", "shipment.ready"];
  it.each([
    ["order", "Order"],
    ["shipment", "Shipment"],
  ] as const)("%s: every machine action has an event and every event is a contract name (or a named M5 one)", (name, type) => {
    const def = TRANSITION_AUDIT_EVENTS[name];
    expect(def.entityType).toBe(type);
    const mapped = def.events as Record<string, string>;
    expect(new Set(Object.keys(mapped))).toEqual(new Set(def.machine.transitions.map((t) => t.action)));
    for (const ev of Object.values(mapped)) {
      if (NOT_YET_IN_CONTRACT.includes(ev)) continue;
      expect(ORDER_TRANSITION_AUDIT_EVENTS as readonly string[], ev).toContain(ev);
    }
  });
  it("payment: only the M4 move (delivery confirmation → payment.pending_clearance); creation is payment.created", () => {
    expect(TRANSITION_AUDIT_EVENTS.payment.entityType).toBe("Payment");
    expect(TRANSITION_AUDIT_EVENTS.payment.events).toEqual({ delivery_confirmed: "payment.pending_clearance" });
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
