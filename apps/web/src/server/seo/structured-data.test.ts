// ADR-007 §6 JSON-LD builders (BR-MKT-06): Product with AggregateOffer from the public range and no rating / review,
// BreadcrumbList positions, Tenzen Organization without unconfirmed contacts (D-18), supplier Organization without
// phone / email (BR-ACC-10). Moved here from components/product/product-view.test.ts with the builders (T2-26).
import { describe, expect, it } from "vitest";
import {
  breadcrumbJsonLd,
  minorToDecimal,
  productJsonLd,
  supplierOrganizationJsonLd,
  tenzenOrganizationJsonLd,
} from "./structured-data";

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
  it("a description with markup becomes plain text and an empty one is left out", () => {
    const ld = productJsonLd(
      { ...base, description: "<p>  </p>", priceMin: null, priceMax: null },
      "u",
      [],
    );
    expect(ld).not.toHaveProperty("description");
    expect(ld).not.toHaveProperty("image");
  });
  it("the JSON round-trips (what <JsonLd> serialises parses back)", () => {
    const ld = productJsonLd({ ...base, name: "</script><b>x" }, "u", []);
    const json = JSON.stringify(ld).replace(/</g, "\\u003c");
    expect(json).not.toContain("<");
    expect(JSON.parse(json)).toEqual(ld);
  });
});

describe("Organization", () => {
  it("Tenzen: name and URL, logo only when given, never contactPoint / address / sameAs (D-18)", () => {
    const ld = tenzenOrganizationJsonLd({ url: "https://staging.example.test/" });
    expect(ld).toEqual({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Tenzen.shop",
      url: "https://staging.example.test/",
    });
    expect(tenzenOrganizationJsonLd({ url: "u", logo: "https://x/logo.svg" })).toHaveProperty(
      "logo",
      "https://x/logo.svg",
    );
    expect(JSON.stringify(ld)).not.toMatch(/contactPoint|sameAs|address|telephone|email/);
  });
  it("supplier: locality + country address only, never phone or email (BR-ACC-10)", () => {
    const ld = supplierOrganizationJsonLd({
      name: "Rupsha Jute Mills (fictional)",
      url: "https://staging.example.test/s/rupsha-SUP-1001",
      logo: "https://staging.example.test/api/v1/files/x",
      locality: "Khulna",
    });
    expect(ld).toEqual({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Rupsha Jute Mills (fictional)",
      url: "https://staging.example.test/s/rupsha-SUP-1001",
      logo: "https://staging.example.test/api/v1/files/x",
      address: { "@type": "PostalAddress", addressLocality: "Khulna", addressCountry: "BD" },
    });
    const bare = supplierOrganizationJsonLd({ name: "A", url: "u", logo: null, locality: null });
    expect(bare).not.toHaveProperty("address");
    expect(bare).not.toHaveProperty("logo");
    expect(JSON.stringify(ld)).not.toMatch(/telephone|email|aggregateRating|review/);
  });
  it("supplier aggregateRating only with a rating (BR-ORD-26, FF_SUPPLIER_REVIEWS on and count > 0); no single reviews", () => {
    const s = { name: "A", url: "https://staging.example.test/s/a-SUP-1001", locality: "Khulna" };
    expect(supplierOrganizationJsonLd({ ...s, rating: null })).not.toHaveProperty("aggregateRating");
    expect(supplierOrganizationJsonLd({ ...s, rating: { average: 4, count: 0 } })).not.toHaveProperty("aggregateRating");
    const ld = supplierOrganizationJsonLd({ ...s, rating: { average: 4.3, count: 12 } });
    expect(ld.aggregateRating).toEqual({
      "@type": "AggregateRating",
      ratingValue: "4.3",
      reviewCount: 12,
      bestRating: "5",
      worstRating: "1",
    });
    expect(supplierOrganizationJsonLd({ ...s, rating: { average: 5, count: 1 } }).aggregateRating).toMatchObject({ ratingValue: "5.0" });
    expect(JSON.stringify(ld)).not.toMatch(/"review"|trust/i);
  });
});
