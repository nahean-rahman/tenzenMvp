// T3-09 / ADR-008 item 5: the lock-order bookkeeping and the timeout classifier of the trade-state module (pure parts;
// the database behaviour is in tests/api/trade-state.api.test.ts).
import { describe, expect, it } from "vitest";
import { TRADE_SIDE_EFFECTS, TradeLocks, isConcurrencyTimeout } from "./trade-state";
import { TRADE_NOTIFICATION_FLAGS, tradeNoticeEnabled } from "./trade-notify";

const A = "00000000-0000-7000-8000-00000000000a";
const B = "00000000-0000-7000-8000-00000000000b";
const C = "00000000-0000-7000-8000-00000000000c";

describe("TradeLocks: RFQ → quotations (ascending id) → inquiry", () => {
  it("accepts the global order and sorts ids", () => {
    const l = new TradeLocks();
    expect(l.plan("rfq", [A])).toEqual([A]);
    l.record("rfq", [], [A]);
    expect(l.plan("quotation", [C, A, B, A])).toEqual([A, B, C]);
    l.record("quotation", [], [A, B, C]);
    expect(l.plan("inquiry", [B])).toEqual([B]);
  });
  it("refuses a lower-ranked lock after a higher one", () => {
    const l = new TradeLocks();
    l.record("quotation", [], l.plan("quotation", [A]));
    expect(() => l.plan("rfq", [B])).toThrow(/lock order violation/);
    l.record("inquiry", [], l.plan("inquiry", [A]));
    expect(() => l.plan("quotation", [C])).toThrow(/lock order violation/);
  });
  it("refuses descending or repeated ids of one entity across calls", () => {
    const l = new TradeLocks();
    l.record("quotation", [], l.plan("quotation", [B]));
    expect(() => l.plan("quotation", [A])).toThrow(/ascend/);
    expect(() => l.plan("quotation", [B])).toThrow(/ascend/);
    expect(l.plan("quotation", [C])).toEqual([C]);
  });
  it("an empty call locks nothing and keeps the order open", () => {
    const l = new TradeLocks();
    l.record("inquiry", [], l.plan("inquiry", []));
    expect(l.plan("rfq", [A])).toEqual([A]);
  });
});

describe("TradeLocks: the six-entity order of ADR-010 item 3 (… → inquiry → order → shipment → payment)", () => {
  it("accepts RFQ → order → shipment → payment in one transaction", () => {
    const l = new TradeLocks();
    l.record("rfq", [], l.plan("rfq", [C]));
    l.record("order", [], l.plan("order", [B]));
    l.record("shipment", [], l.plan("shipment", [A]));
    expect(l.plan("payment", [C, A])).toEqual([A, C]);
  });
  it("refuses an order lock after a shipment or payment lock, and a trade lock after an order lock", () => {
    const l = new TradeLocks();
    l.record("payment", [], l.plan("payment", [A]));
    expect(() => l.plan("order", [B])).toThrow(/lock order violation.*order → shipment → payment/);
    const m = new TradeLocks();
    m.record("order", [], m.plan("order", [A]));
    expect(() => m.plan("rfq", [B])).toThrow(/lock order violation/);
    expect(() => m.plan("inquiry", [B])).toThrow(/lock order violation/);
  });
  it("order-state rows are held and returned by id", () => {
    const l = new TradeLocks();
    l.record("order", [{ id: A }], l.plan("order", [A]));
    expect(l.get("order", A)).toEqual({ id: A });
    expect(l.get("shipment", A)).toBeUndefined();
  });
});

describe("isConcurrencyTimeout", () => {
  it("recognises lock / statement timeouts and Prisma transaction timeouts anywhere in the cause chain", () => {
    expect(isConcurrencyTimeout({ code: "55P03" })).toBe(true);
    expect(isConcurrencyTimeout({ code: "P2010", meta: { code: "57014" } })).toBe(true);
    expect(isConcurrencyTimeout({ code: "P2028" })).toBe(true);
    expect(isConcurrencyTimeout(new Error("x", { cause: { originalCode: "55P03" } }))).toBe(true);
    expect(isConcurrencyTimeout(new Error("canceling statement due to lock timeout"))).toBe(true);
    expect(isConcurrencyTimeout(new Error("duplicate key"))).toBe(false);
    expect(isConcurrencyTimeout({ code: "P2002" })).toBe(false);
    expect(isConcurrencyTimeout(null)).toBe(false);
  });
});

describe("side-effect table and notice gates", () => {
  it("every side effect names a machine action; system moves on siblings skip rows time already ended", () => {
    expect(TRADE_SIDE_EFFECTS.siblingOnOtherAccepted).toMatchObject({ action: "other_accepted", skipWhenTimeEnded: true });
    expect(TRADE_SIDE_EFFECTS.rfqOnQuotationSubmitted).toMatchObject({ unchangedFrom: ["quotes_received", "shortlisted"] });
    expect("skipWhenTimeEnded" in TRADE_SIDE_EFFECTS.rfqOnQuotationSubmitted).toBe(false);
  });
  it("BR-NOT-20 needs FF_NOTIFY_TRADE_EVENTS, BR-NOT-21 needs FF_NOTIFY_INQUIRY_MESSAGES; 08 §L notices always", () => {
    expect(tradeNoticeEnabled("quotation.not_selected", {})).toBe(false);
    expect(tradeNoticeEnabled("quotation.not_selected", { FF_NOTIFY_TRADE_EVENTS: true })).toBe(true);
    expect(tradeNoticeEnabled("inquiry.buyer_message", { FF_NOTIFY_TRADE_EVENTS: true })).toBe(false);
    expect(tradeNoticeEnabled("inquiry.buyer_message", { FF_NOTIFY_INQUIRY_MESSAGES: true })).toBe(true);
    for (const t of ["inquiry.replied", "rfq.matching", "quotation.received", "quotation.accepted", "order.created_buyer", "rfq.expired_buyer"] as const) {
      expect(tradeNoticeEnabled(t, {})).toBe(true);
    }
    const gated = Object.entries(TRADE_NOTIFICATION_FLAGS).filter(([, f]) => f === "FF_NOTIFY_TRADE_EVENTS").map(([k]) => k);
    expect(gated.sort()).toEqual(
      [
        "inquiry.closed_buyer",
        "inquiry.closed_supplier",
        "quotation.expired_buyer",
        "quotation.expired_supplier",
        "quotation.not_selected",
        "quotation.withdrawn",
        "rfq.cancelled",
        "rfq.removed",
      ].sort(),
    );
  });
});
