import { describe, expect, it } from "vitest";
import {
  activeTierIndex,
  enforceOrangeBudget,
  formatCount,
  formatLeadTime,
  formatPriceRange,
  formatQuantity,
  highlightParts,
  metricText,
  pageHref,
  parseRange,
  priceRangeSpoken,
  resultRange,
  tierQuantityLabel,
  visibleFacetOptions,
  wrapIndex,
} from "./discovery";

const pieces = { one: "Piece", other: "Pieces" };

describe("formatting", () => {
  it("groups counts and quantities with a singular/plural unit", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1240)).toBe("1,240");
    expect(formatCount(1234567)).toBe("1,234,567");
    expect(formatQuantity(1000, pieces)).toBe("1,000 Pieces");
    expect(formatQuantity(1, pieces)).toBe("1 Piece");
    expect(formatQuantity(5000, "Yards")).toBe("5,000 Yards");
  });

  it("formats a price range from minor units in the display currency", () => {
    expect(formatPriceRange({ minMinor: 120, maxMinor: 165, currency: "USD" })).toBe(
      "$1.20 – $1.65",
    );
    expect(formatPriceRange({ minMinor: 165, maxMinor: 120, currency: "USD" })).toBe(
      "$1.20 – $1.65",
    );
    expect(formatPriceRange({ minMinor: 3800, maxMinor: 3800, currency: "USD" })).toBe("$38.00");
    expect(formatPriceRange({ minMinor: 14500n, maxMinor: 19000n, currency: "BDT" })).toBe(
      "BDT 145.00 – BDT 190.00",
    );
  });

  it("speaks the price without symbols and marks converted prices as approximate", () => {
    expect(priceRangeSpoken({ minMinor: 120, maxMinor: 165, currency: "USD", unit: "Piece" })).toBe(
      "$1.20 to $1.65 per Piece",
    );
    expect(
      priceRangeSpoken({ minMinor: 85, maxMinor: 85, currency: "USD", unit: "Yard", approx: true }),
    ).toBe("About $0.85 per Yard");
  });

  it("formats lead times", () => {
    expect(formatLeadTime(25, 30)).toBe("25–30 days");
    expect(formatLeadTime(30, 25)).toBe("25–30 days");
    expect(formatLeadTime(15, 15)).toBe("15 days");
    expect(formatLeadTime(1, null)).toBe("1 day");
    expect(formatLeadTime(null, 15)).toBe("Up to 15 days");
    expect(formatLeadTime(null, null)).toBe("–");
  });

  it("shows an em dash for missing metrics (FF_SUPPLIER_METRICS off)", () => {
    expect(metricText(null)).toBe("—");
    expect(metricText(undefined)).toBe("—");
    expect(metricText("")).toBe("—");
    expect(metricText("96%")).toBe("96%");
    expect(metricText(0)).toBe("0");
  });
});

describe("price tiers", () => {
  const tiers = [
    { minQty: 5000, maxQty: 9999, unitPriceMinor: 145 },
    { minQty: 1000, maxQty: 4999, unitPriceMinor: 165 },
    { minQty: 10000, maxQty: null, unitPriceMinor: 120 },
  ];
  it("labels bounded, open-ended and single-quantity tiers", () => {
    expect(tierQuantityLabel(tiers[1]!, pieces)).toBe("1,000 – 4,999 Pieces");
    expect(tierQuantityLabel(tiers[2]!, pieces)).toBe("10,000+ Pieces");
    expect(tierQuantityLabel({ minQty: 1, maxQty: 1, unitPriceMinor: 1 }, pieces)).toBe("1 Piece");
  });
  it("finds the tier for a quantity, including the open-ended top tier", () => {
    expect(activeTierIndex(tiers, 1000)).toBe(1);
    expect(activeTierIndex(tiers, 4999)).toBe(1);
    expect(activeTierIndex(tiers, 5000)).toBe(0);
    expect(activeTierIndex(tiers, 250000)).toBe(2);
  });
  it("returns -1 below the first tier or without a usable quantity", () => {
    expect(activeTierIndex(tiers, 999)).toBe(-1);
    expect(activeTierIndex(tiers, 0)).toBe(-1);
    expect(activeTierIndex(tiers, null)).toBe(-1);
    expect(activeTierIndex(tiers, Number.NaN)).toBe(-1);
    expect(activeTierIndex([], 100)).toBe(-1);
  });
  it("prefers the most specific tier when ranges overlap", () => {
    expect(
      activeTierIndex(
        [
          { minQty: 1, maxQty: null, unitPriceMinor: 2 },
          { minQty: 100, maxQty: null, unitPriceMinor: 1 },
        ],
        150,
      ),
    ).toBe(1);
  });
});

describe("pageHref (ADR-007 crawlable pagination)", () => {
  it("drops page=1 so page one matches the canonical bare path", () => {
    expect(pageHref("/c/jute", {}, 1)).toBe("/c/jute");
    expect(pageHref("/c/jute", "page=4", 1)).toBe("/c/jute");
  });
  it("keeps other params in order and puts page last", () => {
    expect(pageHref("/search", "q=jute+bag&page=2&sort=newest", 3)).toBe(
      "/search?q=jute+bag&sort=newest&page=3",
    );
    expect(pageHref("/suppliers", { cert: ["gots", "bsci"], q: "", division: undefined }, 2)).toBe(
      "/suppliers?cert=gots&cert=bsci&page=2",
    );
    expect(pageHref("/search", new URLSearchParams({ q: "tee" }), 2.7)).toBe(
      "/search?q=tee&page=2",
    );
  });
});

describe("resultRange", () => {
  it("computes the 1-based window and clamps the last page", () => {
    expect(resultRange(1, 24, 312)).toEqual({ from: 1, to: 24, total: 312 });
    expect(resultRange(13, 24, 312)).toEqual({ from: 289, to: 312, total: 312 });
    expect(resultRange(0, 24, 5)).toEqual({ from: 1, to: 5, total: 5 });
  });
  it("returns null for empty results or a page past the end", () => {
    expect(resultRange(1, 24, 0)).toBeNull();
    expect(resultRange(20, 24, 312)).toBeNull();
  });
});

describe("parseRange", () => {
  it("accepts empty bounds, whole numbers and grouped input", () => {
    expect(parseRange({ min: "", max: "" })).toEqual({ ok: true, min: null, max: null });
    expect(parseRange({ min: "1,000", max: " 5000 " })).toEqual({ ok: true, min: 1000, max: 5000 });
  });
  it("allows decimals only when asked (price)", () => {
    expect(parseRange({ min: "1.25", max: "" }, 2, "price")).toEqual({
      ok: true,
      min: 1.25,
      max: null,
    });
    const r = parseRange({ min: "1.255", max: "" }, 2, "price");
    expect(r).toEqual({
      ok: false,
      error: "Minimum price must be a number with up to 2 decimals.",
    });
    expect(parseRange({ min: "1.5", max: "" }, 0, "MOQ")).toEqual({
      ok: false,
      error: "Minimum MOQ must be a whole number.",
    });
  });
  it("rejects negatives, text and min > max with plain messages", () => {
    expect(parseRange({ min: "-1", max: "" }).ok).toBe(false);
    expect(parseRange({ min: "", max: "abc" }, 0, "MOQ")).toEqual({
      ok: false,
      error: "Maximum MOQ must be a whole number.",
    });
    expect(parseRange({ min: "10", max: "5" }, 0, "MOQ")).toEqual({
      ok: false,
      error: "Minimum MOQ can't be more than the maximum.",
    });
  });
});

describe("visibleFacetOptions", () => {
  const opts = ["a", "b", "c", "d", "e"].map((v, i) => ({ value: v, count: 10 - i }));
  it("shows everything when short or expanded", () => {
    expect(visibleFacetOptions(opts, [], 10, false).hidden).toBe(0);
    expect(visibleFacetOptions(opts, [], 2, true).shown).toHaveLength(5);
  });
  it("never hides a selected option behind Show more", () => {
    const r = visibleFacetOptions(opts, ["e"], 2, false);
    expect(r.shown.map((o) => o.value)).toEqual(["a", "b", "e"]);
    expect(r.hidden).toBe(2);
  });
});

describe("highlightParts", () => {
  it("flags the first case-insensitive match", () => {
    expect(highlightParts("Natural Jute Bag", "jute")).toEqual([
      { text: "Natural ", match: false },
      { text: "Jute", match: true },
      { text: " Bag", match: false },
    ]);
  });
  it("returns the label unchanged without a match or query", () => {
    expect(highlightParts("Denim", "")).toEqual([{ text: "Denim", match: false }]);
    expect(highlightParts("Denim", "jute")).toEqual([{ text: "Denim", match: false }]);
    expect(highlightParts("jute", "JUTE")).toEqual([{ text: "jute", match: true }]);
  });
});

describe("wrapIndex", () => {
  it("wraps both ways", () => {
    expect(wrapIndex(0, -1, 5)).toBe(4);
    expect(wrapIndex(4, 1, 5)).toBe(0);
    expect(wrapIndex(2, 0, 5)).toBe(2);
    expect(wrapIndex(3, 1, 0)).toBe(0);
  });
});

describe("enforceOrangeBudget (spec 02 §8)", () => {
  it("keeps the first primary and downgrades the rest to outline", () => {
    const r = enforceOrangeBudget([
      { variant: "outline" },
      { variant: "primary" },
      { variant: "primary" },
      {},
    ] as const);
    expect(r.variants).toEqual(["outline", "primary", "outline", "outline"]);
    expect(r.downgraded).toBe(1);
  });
  it("leaves a bar with no primary unchanged", () => {
    expect(enforceOrangeBudget([{ variant: "secondary" }, { variant: "ghost" }])).toEqual({
      variants: ["secondary", "ghost"],
      downgraded: 0,
    });
  });
});
