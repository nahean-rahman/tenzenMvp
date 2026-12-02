// T3-16 unit tests: WF-067 signal list (held / escalated only with their flags) and the flag source of a hit.
import { describe, expect, it } from "vitest";
import { flagSource, tradeSignals } from "./admin-trade";

describe("tradeSignals", () => {
  const all = { unanswered: true, zeroQuotes: true, openFlagCount: 2, held: true, escalated: true };
  it("lists every applicable signal in the TradeSignal order; held and escalated need their flags", () => {
    expect(tradeSignals(all, {})).toEqual(["unanswered_48h", "zero_quotes_72h", "flagged"]);
    expect(tradeSignals(all, { FF_TRADE_HOLD: true })).toEqual(["unanswered_48h", "zero_quotes_72h", "flagged", "held"]);
    expect(tradeSignals(all, { FF_TRADE_HOLD: true, FF_TRADE_ESCALATION: true })).toContain("escalated");
  });
  it("no open flag → not flagged; nothing set → no signals", () => {
    expect(tradeSignals({ openFlagCount: 0, held: false, escalated: false }, { FF_TRADE_HOLD: true, FF_TRADE_ESCALATION: true })).toEqual([]);
  });
});

describe("flagSource", () => {
  it("rule hit, buyer report (INQ-10 details.source) or staff flag (ATRD-07)", () => {
    expect(flagSource({ ruleId: "r1", details: null })).toBe("rule");
    expect(flagSource({ ruleId: null, details: { source: "buyer_report" } })).toBe("buyer_report");
    expect(flagSource({ ruleId: null, details: { source: "staff" } })).toBe("staff");
    expect(flagSource({ ruleId: null, details: null })).toBe("staff");
  });
});
