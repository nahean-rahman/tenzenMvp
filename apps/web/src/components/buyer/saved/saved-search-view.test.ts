import { describe, expect, it } from "vitest";
import {
  alertsAvailable,
  deepLinkedSearch,
  humanizeSlug,
  savedSearchChips,
  savedSearchHref,
  savedTab,
} from "./saved-search-view";

describe("savedSearchHref (WF-013 Run / Apply replays the stored query on /search)", () => {
  it("puts q and type first and repeats array values", () => {
    expect(
      savedSearchHref({
        type: "products",
        q: "jute shopping bag",
        verification: ["verified_exporter", "audited"],
        moqMax: 5000,
      }),
    ).toBe(
      "/search?q=jute+shopping+bag&type=products&verification=verified_exporter&verification=audited&moqMax=5000",
    );
  });

  it("keeps prices in minor units with their currency, lead time and sort", () => {
    expect(
      savedSearchHref({
        type: "products",
        category: "home-textiles",
        priceMax: 300,
        currency: "USD",
        leadTimeMax: 30,
        sort: "price_asc",
      }),
    ).toBe(
      "/search?type=products&category=home-textiles&priceMax=300&currency=USD&leadTimeMax=30&sort=price_asc",
    );
  });

  it("replays supplier searches as type=suppliers", () => {
    expect(savedSearchHref({ type: "suppliers", q: "knit", yearsInBusiness: ["10+"] })).toBe(
      "/search?q=knit&type=suppliers&yearsInBusiness=10%2B",
    );
  });
});

describe("savedSearchChips", () => {
  it("labels every stored filter in the search page's order", () => {
    const chips = savedSearchChips(
      {
        type: "products",
        q: "tee",
        category: "apparel",
        verification: ["verified_exporter"],
        moqMin: 100,
        moqMax: 2000,
        priceMax: 300,
        availability: ["in_stock"],
        exportMarkets: ["EU"],
        certifications: ["GOTS"],
        leadTimeMax: 30,
        incoterms: ["FOB"],
      },
      { apparel: "Apparel & Garments" },
    );
    expect(chips.map((c) => c.label)).toEqual([
      "Apparel & Garments",
      "Verified Exporter",
      "MOQ 100 – 2,000",
      "Price ≤ $3.00",
      "In stock",
      expect.any(String),
      "GOTS",
      "Lead time ≤ 30 days",
      "FOB",
    ]);
    expect(new Set(chips.map((c) => c.key)).size).toBe(chips.length);
  });

  it("does not chip the search words or the sort; unknown categories fall back to the slug words", () => {
    const chips = savedSearchChips(
      { type: "products", q: "bag", sort: "newest", category: "old-cat" },
      {},
    );
    expect(chips).toEqual([{ key: "category=old-cat", label: "Old cat" }]);
  });

  it("shows BDT prices in BDT", () => {
    const [chip] = savedSearchChips({ type: "products", priceMin: 15000, currency: "BDT" }, {});
    expect(chip?.label).toBe("Price ≥ BDT 150.00");
  });
});

describe("alertsAvailable (BR-DISC-17)", () => {
  it("is true only for product searches", () => {
    expect(alertsAvailable({ kind: "search", query: { type: "products" } })).toBe(true);
    expect(alertsAvailable({ kind: "search", query: { type: "suppliers" } })).toBe(false);
    expect(alertsAvailable({ kind: "filter_set", query: { type: "products" } })).toBe(false);
  });
});

describe("savedTab / deepLinkedSearch", () => {
  it("falls back to products for unknown tabs and for searches while the flag is off", () => {
    expect(savedTab(undefined, true)).toBe("products");
    expect(savedTab("suppliers", false)).toBe("suppliers");
    expect(savedTab("searches", true)).toBe("searches");
    expect(savedTab("searches", false)).toBe("products");
    expect(savedTab(["searches", "x"], true)).toBe("searches");
    expect(savedTab("nope", true)).toBe("products");
  });

  it("accepts only a uuid as the alert deep link", () => {
    expect(deepLinkedSearch("0F1E2D3C-4B5A-4978-8695-A4B3C2D1E0F9")).toBe(
      "0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9",
    );
    expect(deepLinkedSearch("not-an-id")).toBeNull();
    expect(deepLinkedSearch(undefined)).toBeNull();
  });

  it("humanizes slugs", () => {
    expect(humanizeSlug("home-textiles")).toBe("Home textiles");
  });
});
