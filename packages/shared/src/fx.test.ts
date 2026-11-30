import { describe, expect, it } from "vitest";
import { FxRateMissingError, FxTable, priceRangeMatches, type FxRateRow } from "./fx";

// D-07, BR-GEN-04, BR-DISC-01, FX-01: display conversion, exact and shared by server and client.
const row = (
  rate: string,
  effectiveAt: string,
  base: "USD" | "BDT" = "USD",
  quote: "USD" | "BDT" = "BDT",
): FxRateRow => ({
  base,
  quote,
  rate,
  effectiveAt,
  source: "manual",
});
const fx = new FxTable([
  row("122.20000000", "2026-11-20T00:00:00.000Z"),
  row("122.50000000", "2026-11-27T00:00:00.000Z"),
]);

describe("FxTable (FX-01, D-07)", () => {
  it("uses the latest effective rate per pair and derives the inverse direction", () => {
    expect(fx.rate("USD", "BDT")?.rate).toBe("122.50000000");
    const inv = fx.rate("BDT", "USD")!;
    expect(inv.rate).toBe("0.00816327"); // 1 / 122.5 to 8 places
    expect(inv.effectiveAt).toBe("2026-11-27T00:00:00.000Z");
    expect(fx.list().map((r) => `${r.base}:${r.quote}`)).toEqual(["BDT:USD", "USD:BDT"]);
    expect(fx.rate("USD", "USD")).toBeNull();
  });

  it("keeps a stored inverse row instead of deriving one", () => {
    const t = new FxTable([
      row("122.5", "2026-11-27T00:00:00Z"),
      row("0.0082", "2026-11-27T00:00:00Z", "BDT", "USD"),
    ]);
    expect(t.rate("BDT", "USD")?.rate).toBe("0.0082");
  });

  it("converts minor units exactly, rounding half away from zero", () => {
    expect(fx.convert(100n, "USD", "BDT")).toBe(12250n); // $1.00 → BDT 122.50
    expect(fx.convert(1n, "USD", "BDT")).toBe(123n); // 1.225 → 1.23 (122.5 → 123)
    expect(fx.convert(12250n, "BDT", "USD")).toBe(100n);
    expect(fx.convert(61n, "BDT", "USD")).toBe(0n); // 0.498 → 0
    expect(fx.convert(62n, "BDT", "USD")).toBe(1n); // 0.506 → 1
    expect(fx.convert(999n, "USD", "USD")).toBe(999n);
    expect(fx.convert(123456789012345n, "USD", "BDT")).toBe(15123456654012263n);
  });

  it("throws FxRateMissingError without a rate", () => {
    const empty = new FxTable([]);
    expect(() => empty.convert(1n, "USD", "BDT")).toThrow(FxRateMissingError);
    expect(empty.has("USD", "BDT")).toBe(false);
    expect(empty.has("USD", "USD")).toBe(true);
  });

  it("DisplayPrice: converted flag, rate used, and the stored currency when no rate exists", () => {
    expect(fx.displayPrice({ currency: "USD", minMinor: 250n, maxMinor: 400n }, "BDT")).toEqual({
      currency: "BDT",
      min: { amountMinor: 30625n, currency: "BDT" },
      max: { amountMinor: 49000n, currency: "BDT" },
      converted: true,
      fxRate: "122.50000000",
      fxEffectiveAt: "2026-11-27T00:00:00.000Z",
    });
    expect(
      fx.displayPrice({ currency: "BDT", minMinor: 30625n, maxMinor: null }, "BDT"),
    ).toMatchObject({
      converted: false,
      fxRate: null,
      max: null,
    });
    expect(
      new FxTable([]).displayPrice({ currency: "BDT", minMinor: 5n, maxMinor: 5n }, "USD"),
    ).toMatchObject({
      currency: "BDT",
      converted: false,
    });
  });

  it("BR-DISC-01: storedBounds is exact for the display rounding (exhaustive over small amounts)", () => {
    for (const [display, stored] of [
      ["USD", "BDT"],
      ["BDT", "USD"],
    ] as const) {
      for (const m of [0n, 1n, 2n, 50n, 99n, 100n, 101n, 12249n, 12250n, 12251n]) {
        const b = fx.storedBounds({ min: m, max: m }, display, stored);
        // Same exhaustive check as before, but mismatches are collected and asserted once: 1.2M expect() calls
        // exceeded the 5 s timeout on the CI runner (run 46535614528) while passing locally.
        const mismatches: string[] = [];
        for (let x = 0n; x < 30000n; x += 1n) {
          const y = fx.convert(x, stored, display);
          if (x >= b.min! !== y >= m) mismatches.push(`min ${display}<-${stored} m=${m} x=${x}`);
          if (x <= b.max! !== y <= m) mismatches.push(`max ${display}<-${stored} m=${m} x=${x}`);
          if (mismatches.length >= 10) break;
        }
        expect(mismatches).toEqual([]);
      }
    }
    expect(fx.storedBounds({ min: null, max: 10n }, "USD", "USD")).toEqual({ min: null, max: 10n });
  });

  it("priceRangeMatches: overlap in the display currency; unpriced products never match a set filter", () => {
    const bdtTote = { currency: "BDT" as const, minMinor: 24500n, maxMinor: 36750n }; // $2.00–$3.00
    expect(priceRangeMatches(fx, bdtTote, { min: 250n, max: 260n }, "USD")).toBe(true);
    expect(priceRangeMatches(fx, bdtTote, { min: 301n }, "USD")).toBe(false);
    expect(priceRangeMatches(fx, bdtTote, { max: 199n }, "USD")).toBe(false);
    expect(
      priceRangeMatches(
        fx,
        { currency: "USD", minMinor: 500n, maxMinor: null },
        { min: 500n, max: 500n },
        "USD",
      ),
    ).toBe(true);
    expect(
      priceRangeMatches(
        fx,
        { currency: "USD", minMinor: null, maxMinor: null },
        { min: 0n },
        "USD",
      ),
    ).toBe(false);
    expect(
      priceRangeMatches(fx, { currency: "USD", minMinor: null, maxMinor: null }, {}, "USD"),
    ).toBe(true);
  });
});
