import { describe, expect, it } from "vitest";
import {
  annualExportLabel,
  parseSupplierSlugId,
  keyFacts,
  profileLocation,
  profileTabOf,
  timelineEntries,
} from "./supplier-profile-view";

describe("parseSupplierSlugId", () => {
  it("splits /s/:slug-:id with the SUP- id authoritative", () => {
    expect(parseSupplierSlugId("rupsha-jute-mills-SUP-1001")).toEqual({
      slug: "rupsha-jute-mills",
      id: "SUP-1001",
    });
    expect(parseSupplierSlugId("SUP-1001")).toEqual({ slug: "", id: "SUP-1001" });
  });
  it("matches the SUP- prefix in any case and returns it upper-case (SEO-13)", () => {
    expect(parseSupplierSlugId("rupsha-jute-mills-sup-1001")).toEqual({
      slug: "rupsha-jute-mills",
      id: "SUP-1001",
    });
  });
  it("rejects segments without a SUP- id", () => {
    expect(parseSupplierSlugId("rupsha-jute-mills")).toBeNull();
    expect(parseSupplierSlugId("x-PRD-5101")).toBeNull();
    expect(parseSupplierSlugId("x-SUP-12")).toBeNull();
  });
});

describe("timelineEntries", () => {
  it("labels submitted / approved / level changes from decided cases, the last one current", () => {
    const e = timelineEntries([
      { at: "2026-01-03T00:00:00.000Z", event: "submitted", level: null },
      { at: "2026-01-08T00:00:00.000Z", event: "approved", level: "verified" },
      { at: "2026-01-12T00:00:00.000Z", event: "level_changed", level: "verified_exporter" },
    ]);
    expect(e.map((x) => x.action)).toEqual([
      "Documents submitted for verification",
      "Verified as Verified",
      "Level changed to Verified Exporter",
    ]);
    expect(e[0]!.actor).toBe("Supplier");
    expect(e[1]!.actor).toBe("Tenzen verification team");
    expect(e.map((x) => x.current ?? false)).toEqual([false, false, true]);
  });
  it("is empty without decided cases", () => {
    expect(timelineEntries([])).toEqual([]);
  });
});

describe("keyFacts", () => {
  const base = {
    establishedYear: 2004,
    yearsInBusiness: 22,
    employeeRange: "501-1000",
    annualExportRange: "1m-5m",
    exportMarkets: ["EU", "US"],
    mainProducts: ["Jute bags", "Hessian cloth"],
    factory: { factoryAreaSqft: 120000 },
    companyType: "manufacturer_exporter",
  };
  it("lists spec 04 §5 facts with labels", () => {
    expect(keyFacts(base)).toEqual([
      { label: "Business type", value: "Manufacturer & Exporter" },
      { label: "Established", value: "2004 (22 yrs)" },
      { label: "Employees", value: "501-1000" },
      { label: "Factory area", value: "120,000 sq ft" },
      { label: "Annual export value", value: "US$1M – 5M" },
      { label: "Main markets", value: "EU, USA" },
      { label: "Main products", value: "Jute bags, Hessian cloth" },
    ]);
  });
  it("leaves out facts without data", () => {
    expect(
      keyFacts({
        ...base,
        establishedYear: null,
        employeeRange: null,
        annualExportRange: null,
        exportMarkets: [],
        mainProducts: [],
        factory: { factoryAreaSqft: null },
        companyType: null,
      }),
    ).toEqual([]);
  });
});

describe("labels", () => {
  it("formats export ranges, location and the tab parameter", () => {
    expect(annualExportLabel("<100k")).toBe("Under US$100k");
    expect(annualExportLabel(null)).toBeNull();
    expect(profileLocation({ area: "Rupsha", district: "Khulna", division: "Khulna" })).toBe(
      "Rupsha, Khulna, Bangladesh",
    );
    expect(profileLocation({ area: null, district: null, division: "Dhaka" })).toBe(
      "Dhaka, Bangladesh",
    );
    expect(profileTabOf("documents")).toBe("documents");
    expect(profileTabOf("nope")).toBe("overview");
    expect(profileTabOf(undefined)).toBe("overview");
  });
});
