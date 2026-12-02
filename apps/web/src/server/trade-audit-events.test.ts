// T3-09 / ADR-008 item 2: the server's TRANSITION_AUDIT_EVENTS for the trade machines are wired to the shared contract
// names (schemas/m3.ts, x-audit-event) and the canonical entity types (TRADE_AUDIT_ENTITY_TYPES, Prisma model names).
import { describe, expect, it } from "vitest";
import {
  INQUIRY_TRANSITION_AUDIT_EVENTS,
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
