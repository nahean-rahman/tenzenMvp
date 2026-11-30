// Catalog DTO → discovery card props (WF-001 / WF-002): URLs, converted display price, units, export market labels,
// metrics "—" while FF_SUPPLIER_METRICS is off (null), and category paths.
import { describe, expect, it } from "vitest";
import {
  categoryHref,
  productCardProps,
  supplierCardProps,
  unitLabel,
  type ProductCardDto,
  type SupplierCardDto,
} from "./catalog-view";

const supplierRef = {
  id: "SUP-1001",
  slug: "rupsha-jute-mills",
  name: "Rupsha Jute Mills",
  logoUrl: null,
  companyType: "manufacturer_exporter",
  verificationLevel: "verified_exporter",
  division: "Khulna",
  district: "Khulna",
  yearsInBusiness: 12,
  metrics: null,
} as unknown as ProductCardDto["supplier"];

const product = {
  id: "PRD-5101",
  slug: "natural-jute-shopping-bag",
  name: "Natural Jute Shopping Bag",
  category: { id: "c1", slug: "jute-bags", name: "Jute Bags" },
  thumbnailUrl: "/api/v1/files/abc",
  priceType: "range",
  priceMin: { amountMinor: 120, currency: "USD" },
  priceMax: { amountMinor: 165, currency: "USD" },
  displayPrice: {
    currency: "BDT",
    min: { amountMinor: 14340, currency: "BDT" },
    max: { amountMinor: 19718, currency: "BDT" },
    converted: true,
    fxRate: "119.5",
    fxEffectiveAt: null,
  },
  unit: "pc",
  moq: 1000,
  availability: "made_to_order",
  leadTimeDays: 30,
  featured: true,
  certifications: ["OEKO-TEX"],
  exportMarkets: ["US", "EU"],
  incoterms: ["FOB"],
  keySpecs: [{ name: "Size", value: "40 × 35 cm" }],
  supplier: supplierRef,
  publishedAt: null,
} as unknown as ProductCardDto;

describe("productCardProps", () => {
  it("links to /p/:slug-:id (no supplier link inside the card, see catalog-view.ts)", () => {
    const p = productCardProps(product);
    expect(p.href).toBe("/p/natural-jute-shopping-bag-PRD-5101");
    expect(p.supplier.href).toBeUndefined();
    expect(p.supplier.location).toBe("Khulna");
    expect(p.supplier.verificationLevel).toBe("verified_exporter");
  });
  it("shows the converted display price as approximate, per singular unit", () => {
    const p = productCardProps(product);
    expect(p.price).toEqual({
      minMinor: 14340,
      maxMinor: 19718,
      currency: "BDT",
      unit: "Piece",
      approx: true,
    });
    expect(p.moq).toEqual({ quantity: 1000, unit: { one: "Piece", other: "Pieces" } });
    expect(p.leadTime).toEqual({ maxDays: 30 });
  });
  it("labels export markets and maps key specs", () => {
    const p = productCardProps(product);
    expect(p.exportMarkets).toEqual(["USA", "EU"]);
    expect(p.specs).toEqual([{ label: "Size", value: "40 × 35 cm" }]);
  });
  it("is 'Price on request' (null) when there is no public price", () => {
    const p = productCardProps({
      ...product,
      displayPrice: { ...product.displayPrice, min: null, max: null },
    } as ProductCardDto);
    expect(p.price).toBeNull();
  });
});

describe("supplierCardProps", () => {
  const card = {
    ...supplierRef,
    legalName: "Rupsha Jute Mills Ltd.",
    coverUrl: null,
    area: null,
    establishedYear: 2014,
    employeeRange: "201-500",
    mainCategories: [{ id: "c", slug: "jute-products", name: "Jute Products" }],
    exportMarkets: ["UK"],
    certifications: [],
    productThumbnails: [
      { id: "PRD-1", slug: "a", name: "A", thumbnailUrl: "/api/v1/files/x" },
      { id: "PRD-2", slug: "b", name: "B", thumbnailUrl: null },
    ],
    publicProductCount: 3,
  } as unknown as SupplierCardDto;

  it("shows metrics as null ('—') while FF_SUPPLIER_METRICS is off", () => {
    const s = supplierCardProps(card);
    expect(s.responseRate).toBeNull();
    expect(s.responseTime).toBeNull();
  });
  it("formats type, place, categories, markets and served thumbnails only", () => {
    const s = supplierCardProps(card);
    expect(s.href).toBe("/s/rupsha-jute-mills-SUP-1001");
    expect(s.supplierType).toBe("Manufacturer & Exporter");
    expect(s.location).toBe("Khulna, Bangladesh");
    expect(s.mainCategories).toEqual(["Jute Products"]);
    expect(s.exportMarkets).toEqual(["UK"]);
    expect(s.products).toEqual([{ src: "/api/v1/files/x", alt: "A" }]);
  });
  it("shows metrics when the flag is on", () => {
    const s = supplierCardProps({
      ...card,
      metrics: { responseRate: 92.4, avgResponseHours: 11.6, onTimeRate: null },
    } as SupplierCardDto);
    expect(s.responseRate).toBe("92%");
    expect(s.responseTime).toBe("≤ 12h");
  });
});

describe("helpers", () => {
  it("builds /c/:category/:sub? from a category path", () => {
    expect(categoryHref([{ slug: "jute-products" }])).toBe("/c/jute-products");
    expect(categoryHref([{ slug: "jute-products" }, { slug: "jute-bags" }])).toBe(
      "/c/jute-products/jute-bags",
    );
  });
  it("labels known units and passes unknown ones through", () => {
    expect(unitLabel("pc")).toEqual({ one: "Piece", other: "Pieces" });
    expect(unitLabel("bale")).toBe("bale");
  });
});
