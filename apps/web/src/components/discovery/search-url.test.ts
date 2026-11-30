import { describe, expect, it } from "vitest";
import type { CatalogProductsQuery, CatalogSuppliersQuery } from "@tenzen/shared";
import {
  categoryGroup,
  chipLabelsFor,
  productSorts,
  storedSearchQuery,
  supplierSorts,
} from "./search-filters";
import {
  Q_MAX,
  rawQ,
  searchCanonicalPath,
  searchQuery,
  searchType,
  searchView,
} from "./search-url";

describe("search URL state (WF-003 / WF-004)", () => {
  it("type and view default to products and grid; unknown values fall back", () => {
    expect(searchType({})).toBe("products");
    expect(searchType({ type: "suppliers" })).toBe("suppliers");
    expect(searchType({ type: "rfqs" })).toBe("products");
    expect(searchView({})).toBe("grid");
    expect(searchView({ view: "list" })).toBe("list");
    expect(searchView({ view: ["list", "grid"] })).toBe("list");
    expect(searchView({ view: "table" })).toBe("grid");
  });

  it("q is trimmed with inner whitespace collapsed", () => {
    expect(rawQ({ q: "  jute   bag " })).toBe("jute bag");
    expect(rawQ({})).toBe("");
  });

  it("ADR-007 §4 canonical: /search?q=<normalised>&type=<type>, empty q dropped", () => {
    expect(searchCanonicalPath("  Jute  BAG ", "products")).toBe(
      "/search?q=jute+bag&type=products",
    );
    expect(searchCanonicalPath("", "suppliers")).toBe("/search?type=suppliers");
    expect(searchCanonicalPath("x".repeat(150), "products")).toBe(
      `/search?q=${"x".repeat(Q_MAX)}&type=products`,
    );
  });

  it("keeps only the active type's parameters and cuts q to 100 characters", () => {
    const sp = {
      q: "y".repeat(120),
      type: "products",
      view: "list",
      verification: ["verified", "audited"],
      priceMin: "100",
      currency: "BDT",
      yearsInBusiness: "10+",
      page: "2",
      utm_source: "mail",
      category: "",
    };
    expect(searchQuery(sp, "products")).toEqual({
      q: "y".repeat(100),
      verification: ["verified", "audited"],
      priceMin: "100",
      currency: "BDT",
      page: "2",
    });
    expect(searchQuery(sp, "suppliers")).toEqual({
      q: "y".repeat(100),
      verification: ["verified", "audited"],
      yearsInBusiness: "10+",
      page: "2",
    });
  });
});

describe("search filters", () => {
  it("category is one choice: the selected node first, then its children indented", () => {
    const [g] = categoryGroup(
      [
        {
          id: "1",
          slug: "jute-bags",
          name: "Jute Bags",
          count: 4,
          selected: false,
          children: [{ id: "2", slug: "totes", name: "Totes", count: 2, selected: false }],
        },
      ],
      { slug: "jute", name: "Jute" },
      "categories",
    );
    expect(g).toMatchObject({ kind: "radio", param: "category", anyLabel: "All categories" });
    expect(g && "options" in g ? g.options : []).toEqual([
      { value: "jute", label: "Jute" },
      { value: "jute-bags", label: "Jute Bags", count: 4, depth: 1 },
      { value: "totes", label: "Totes", count: 2, depth: 2 },
    ]);
    expect(categoryGroup([], null, "categories")).toEqual([]);
  });

  it("chip labels use facet labels, the category name and formatted ranges", () => {
    const labels = chipLabelsFor(
      {
        verification: [{ value: "audited", label: "Audited Factory", count: 1, selected: true }],
        leadTime: [{ value: "30", label: "Up to 30 days", count: 3, selected: true }],
        priceRange: { min: null, max: null },
      },
      { priceMin: "120", priceMax: "250000", moqMin: "500" },
      { slug: "jute", name: "Jute" },
      "BDT",
    );
    expect(labels["verification=audited"]).toBe("Audited Factory");
    expect(labels["leadTimeMax=30"]).toBe("Up to 30 days");
    expect(labels["category=jute"]).toBe("Jute");
    expect(labels.price).toMatch(/^Price: .*1\.20 – .*2,500\.00$/);
    expect(labels.moq).toBe("MOQ: from 500");
  });

  it("sorts: Best match only with search words; response rate only with FF_SUPPLIER_METRICS", () => {
    expect(productSorts(false, false).map((s) => s.value)).toEqual([
      "newest",
      "price_asc",
      "price_desc",
      "moq_asc",
    ]);
    expect(productSorts(true, true).map((s) => s.value)).toEqual([
      "relevance",
      "newest",
      "price_asc",
      "price_desc",
      "moq_asc",
      "response_rate_desc",
    ]);
    expect(supplierSorts(false).map((s) => s.value)).not.toContain("response_rate_desc");
  });

  it("stored search query (SAVE-05) drops paging and facets and turns minor units into numbers", () => {
    const q = {
      q: "jute bag",
      category: "jute",
      verification: ["verified"],
      priceMin: 120n,
      leadTimeMax: 30,
      sort: "price_asc",
      page: 3,
      pageSize: 24,
      facets: true,
    } as unknown as CatalogProductsQuery;
    expect(storedSearchQuery("products", q)).toEqual({
      type: "products",
      q: "jute bag",
      category: "jute",
      verification: ["verified"],
      priceMin: 120,
      leadTimeMax: 30,
      sort: "price_asc",
    });
    const s = { q: "rupsha", page: 1, pageSize: 24, facets: true } as CatalogSuppliersQuery;
    expect(storedSearchQuery("suppliers", s)).toEqual({ type: "suppliers", q: "rupsha" });
  });
});
