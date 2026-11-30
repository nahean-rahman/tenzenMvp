import { describe, expect, it } from "vitest";
import {
  isCanonicalSegment,
  parseSlugId,
  productMetaText,
  productPath,
  tierRows,
} from "./product-view";

describe("parseSlugId (ADR-007 §4: the PRD- id is authoritative)", () => {
  it("splits slug and id", () => {
    expect(parseSlugId("natural-jute-shopping-bag-PRD-5201")).toEqual({
      slug: "natural-jute-shopping-bag",
      id: "PRD-5201",
    });
    expect(parseSlugId("PRD-5201")).toEqual({ slug: "", id: "PRD-5201" });
    expect(parseSlugId("a-b-c-PRD-1")).toEqual({ slug: "a-b-c", id: "PRD-1" });
  });
  it("rejects anything without a PRD- id", () => {
    for (const bad of [
      "jute-bag",
      "jute-bag-SUP-1001",
      "jute-PRD-",
      "jute-PRD-12x",
      "%E0%A4%A",
      "PRD-1234567890123",
    ]) {
      expect(parseSlugId(bad)).toBeNull();
    }
  });
  it("matches the PRD- prefix in any case and returns it upper-case (SEO-13)", () => {
    expect(parseSlugId("jute-bag-prd-5201")).toEqual({ slug: "jute-bag", id: "PRD-5201" });
    expect(parseSlugId("Prd-5201")).toEqual({ slug: "", id: "PRD-5201" });
  });
  it("isCanonicalSegment accepts only the exact canonical spelling", () => {
    const c = { slug: "jute-bag", id: "PRD-5201" };
    expect(isCanonicalSegment("jute-bag-PRD-5201", c)).toBe(true);
    expect(isCanonicalSegment("jute-bag-prd-5201", c)).toBe(false);
    expect(isCanonicalSegment("other-PRD-5201", c)).toBe(false);
    expect(isCanonicalSegment("PRD-5201", c)).toBe(false);
    expect(isCanonicalSegment("%E0%A4%A", c)).toBe(false);
  });
  it("productPath is the canonical URL", () => {
    expect(productPath({ slug: "jute-bag", id: "PRD-5201" })).toBe("/p/jute-bag-PRD-5201");
  });
});

describe("tierRows", () => {
  it("sorts and derives inclusive upper bounds", () => {
    expect(
      tierRows([
        { minQty: 10000, unitPriceMinor: 120 },
        { minQty: 1000, unitPriceMinor: 165 },
        { minQty: 5000, unitPriceMinor: 145 },
      ]),
    ).toEqual([
      { minQty: 1000, maxQty: 4999, unitPriceMinor: 165 },
      { minQty: 5000, maxQty: 9999, unitPriceMinor: 145 },
      { minQty: 10000, maxQty: null, unitPriceMinor: 120 },
    ]);
    expect(tierRows([{ minQty: 0, unitPriceMinor: 1 }])).toEqual([]);
  });
});

describe("productMetaText", () => {
  it("meta text is plain, with a factual fallback", () => {
    expect(
      productMetaText({
        name: "Bag",
        description: "<p>Hi <em>there</em></p>",
        supplierName: "Rupsha",
      }),
    ).toBe("Hi there");
    expect(productMetaText({ name: "Bag", description: null, supplierName: "Rupsha" })).toContain(
      "Bag from Rupsha",
    );
  });
});
