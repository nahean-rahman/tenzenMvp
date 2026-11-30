import { describe, expect, it } from "vitest";
import {
  breadcrumbJsonLd,
  minorToDecimal,
  parseSlugId,
  productJsonLd,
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

describe("structured data (ADR-007 §6)", () => {
  const base = {
    id: "PRD-5201",
    name: "Natural Jute Shopping Bag",
    description: "<p>Laminated <strong>jute</strong> bag</p>",
    category: { name: "Jute Bags" },
    availability: "made_to_order",
    priceMin: { amountMinor: 120, currency: "USD" },
    priceMax: { amountMinor: 165, currency: "USD" },
  };
  it("Product with AggregateOffer from the public range, no rating or review", () => {
    const ld = productJsonLd(base, "https://staging.example.test/p/jute-PRD-5201", [
      "https://staging.example.test/i.png",
    ]);
    expect(ld).toEqual({
      "@context": "https://schema.org",
      "@type": "Product",
      name: "Natural Jute Shopping Bag",
      description: "Laminated jute bag",
      image: ["https://staging.example.test/i.png"],
      sku: "PRD-5201",
      category: "Jute Bags",
      url: "https://staging.example.test/p/jute-PRD-5201",
      offers: {
        "@type": "AggregateOffer",
        priceCurrency: "USD",
        lowPrice: "1.20",
        highPrice: "1.65",
        availability: "https://schema.org/MadeToOrder",
        url: "https://staging.example.test/p/jute-PRD-5201",
      },
    });
    expect(JSON.stringify(ld)).not.toMatch(/aggregateRating|review/);
  });
  it("omits offers without a public price and handles a fixed BDT price", () => {
    expect(productJsonLd({ ...base, priceMin: null, priceMax: null }, "u", [])).not.toHaveProperty(
      "offers",
    );
    const bdt = productJsonLd(
      {
        ...base,
        availability: "in_stock",
        priceMin: { amountMinor: 450000, currency: "BDT" },
        priceMax: null,
      },
      "u",
      [],
    );
    expect(bdt.offers).toMatchObject({
      priceCurrency: "BDT",
      lowPrice: "4500.00",
      highPrice: "4500.00",
      availability: "https://schema.org/InStock",
    });
  });
  it("BreadcrumbList positions", () => {
    expect(
      breadcrumbJsonLd([
        { name: "Home", url: "a" },
        { name: "Jute", url: "b" },
      ]),
    ).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: "a" },
        { "@type": "ListItem", position: 2, name: "Jute", item: "b" },
      ],
    });
  });
  it("minorToDecimal", () => {
    expect(minorToDecimal(5, "USD")).toBe("0.05");
    expect(minorToDecimal(123456n, "BDT")).toBe("1234.56");
  });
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
