import { describe, expect, it } from "vitest";
import {
  EXPORT_MARKETS,
  EXPORT_MARKET_OPTIONS,
  exportMarketLabel,
  exportMarketSchema,
  normalizeExportMarkets,
  parseExportMarket,
} from "./export-markets";
import {
  productInputSchema,
  supplierCompanyBasicsSchema,
  supplierCompanyUpdateSchema,
} from "./schemas/m1";

// CTO decision D10 (M2 scope): export markets are the spec 04 §2 regions, stored as region codes.
describe("EXPORT_MARKETS (D10)", () => {
  it("lists the seven spec 04 §2 regions in spec order with their labels", () => {
    expect(EXPORT_MARKETS.map((m) => [m.code, m.label])).toEqual([
      ["US", "USA"],
      ["EU", "EU"],
      ["UK", "UK"],
      ["CA", "Canada"],
      ["JP", "Japan"],
      ["AU", "Australia"],
      ["ME", "Middle East"],
    ]);
    expect(EXPORT_MARKET_OPTIONS[6]).toEqual({ value: "ME", label: "Middle East" });
    expect(exportMarketLabel("CA")).toBe("Canada");
    expect(exportMarketLabel("XX")).toBe("XX");
  });

  it("the schema accepts region codes only (not ISO countries such as DE or GB)", () => {
    for (const code of ["US", "EU", "UK", "CA", "JP", "AU", "ME"])
      expect(exportMarketSchema.safeParse(code).success).toBe(true);
    for (const bad of ["DE", "GB", "USA", "us", "Middle East", ""])
      expect(exportMarketSchema.safeParse(bad).success).toBe(false);
  });

  it("parses codes, spec labels and long forms case-insensitively; other countries are null", () => {
    expect(parseExportMarket("us")).toBe("US");
    expect(parseExportMarket(" USA ")).toBe("US");
    expect(parseExportMarket("middle  east")).toBe("ME");
    expect(parseExportMarket("Canada")).toBe("CA");
    expect(parseExportMarket("United Kingdom")).toBe("UK");
    expect(parseExportMarket("European Union")).toBe("EU");
    expect(parseExportMarket("DE")).toBeNull();
    expect(parseExportMarket("India")).toBeNull();
  });

  it("normalizes to unique codes in spec order", () => {
    expect(normalizeExportMarkets(["ME", "US", "ME", "EU"])).toEqual(["US", "EU", "ME"]);
    expect(normalizeExportMarkets([])).toEqual([]);
  });

  it("M1 supplier and product schemas use the region list (max 7)", () => {
    const basics = {
      companyType: "manufacturer",
      legalName: "Fictional Exports Ltd",
      address: { division: "Dhaka", district: "Gazipur" },
      contactPerson: { name: "Test Person", phone: "+8801700000000", email: "t@example.test" },
      mainCategoryIds: ["0190f0e0-0000-7000-8000-000000000001"],
    };
    expect(
      supplierCompanyBasicsSchema.safeParse({ ...basics, exportMarkets: ["US", "EU"] }).success,
    ).toBe(true);
    expect(
      supplierCompanyBasicsSchema.safeParse({ ...basics, exportMarkets: ["DE"] }).success,
    ).toBe(false);
    expect(
      supplierCompanyUpdateSchema.safeParse({ version: 1, exportMarkets: ["JP"] }).success,
    ).toBe(true);
    expect(
      supplierCompanyUpdateSchema.safeParse({ version: 1, exportMarkets: ["JP", "IN"] }).success,
    ).toBe(false);
    expect(
      productInputSchema.safeParse({
        name: "Jute tote",
        categoryId: basics.mainCategoryIds[0],
        exportMarkets: ["UK"],
      }).success,
    ).toBe(true);
    expect(
      productInputSchema.safeParse({
        name: "Jute tote",
        categoryId: basics.mainCategoryIds[0],
        exportMarkets: ["GB"],
      }).success,
    ).toBe(false);
    expect(
      productInputSchema.safeParse({
        name: "x",
        categoryId: basics.mainCategoryIds[0],
        exportMarkets: Array(8).fill("US"),
      }).success,
    ).toBe(false);
  });
});
