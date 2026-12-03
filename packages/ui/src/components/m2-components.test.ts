/**
 * Server-render checks for the M2 public discovery components (T2-07, T2-08). The unit project runs in node (no DOM),
 * so these assert static structure, text and ARIA; interaction is covered by e2e/design-system/discovery.spec.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardGrid, CategoryTile, ProductCard, SaveToggle, SupplierCard } from "./discovery-cards";
import {
  ActiveFilterChips,
  FacetFilterPanel,
  NoResultsState,
  ResultsSummary,
  ViewToggle,
} from "./discovery-filters";
import { HeroSearch, SearchBox, SectionHeader } from "./discovery-home";
import { Checkbox, Switch } from "./choice";
import { Pagination } from "./navigation";
import { ImageGallery, PriceTierTable, StickyActionBar, TrustPanel } from "./product-detail";

const noop = () => undefined;
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
const supplier = {
  name: "Rupsha Jute Mills",
  location: "Khulna",
  verificationLevel: "verified_exporter" as const,
};
const price = { minMinor: 120, maxMinor: 165, currency: "USD" as const, unit: "Piece" };

describe("ProductCard", () => {
  const grid = renderToStaticMarkup(
    h(ProductCard, {
      name: "Natural Jute Shopping Bag",
      href: "/p/natural-jute-shopping-bag-PRD-5101",
      category: "Jute",
      supplier,
      price,
      moq: { quantity: 1000, unit: { one: "Piece", other: "Pieces" } },
      image: { src: "/sample/jute-products.svg", alt: "Natural jute shopping bag" },
      primaryAction: { label: "Contact Supplier", onClick: noop },
      saveSlot: h(SaveToggle, {
        itemName: "Natural Jute Shopping Bag",
        saved: true,
        onToggle: noop,
      }),
    }),
  );
  it("is an article named by its title link, with one stretched link to the product", () => {
    expect(grid).toMatch(/^<article[^>]*aria-labelledby="[^"]+"/);
    expect(grid).toContain('href="/p/natural-jute-shopping-bag-PRD-5101"');
    expect(count(grid, /class="tz-card-link /g)).toBe(1);
  });
  it("shows the verification badge (BR-VER-14), price range, unit, MOQ and supplier", () => {
    expect(grid).toContain("Verified Exporter");
    expect(grid).toContain("$1.20 – $1.65");
    expect(grid).toContain("$1.20 to $1.65 per Piece");
    expect(grid).toContain("1,000 Pieces");
    expect(grid).toContain("Rupsha Jute Mills");
    expect(grid).toContain('alt="Natural jute shopping bag"');
  });
  it("describes the action by the product title and renders a pressed save toggle", () => {
    expect(grid).toMatch(/<button[^>]*aria-describedby="[^"]+"[^>]*>Contact Supplier<\/button>/);
    expect(grid).toContain('aria-label="Save Natural Jute Shopping Bag"');
    expect(grid).toContain('aria-pressed="true"');
  });
  it("underlines the supplier link so it is not marked by colour alone (WCAG 1.4.1)", () => {
    const html = renderToStaticMarkup(
      h(ProductCard, {
        name: "Natural Jute Shopping Bag",
        href: "/p/natural-jute-shopping-bag-PRD-5101",
        supplier: { ...supplier, href: "/s/rupsha-jute-mills-SUP-1001" },
        price,
      }),
    );
    expect(html).toMatch(/<a[^>]*href="\/s\/rupsha-jute-mills-SUP-1001"[^>]*>/);
    const link = html.match(/<a[^>]*href="\/s\/rupsha-jute-mills-SUP-1001"[^>]*>/)![0];
    expect(link).toMatch(/class="[^"]*\bunderline\b/);
    expect(link).toContain("z-10");
  });
  it("loads a priority card image eagerly with high fetch priority, others lazily (PERF B1/B2)", () => {
    const one = (priority: boolean) =>
      renderToStaticMarkup(
        h(ProductCard, {
          name: "Tote",
          href: "/p/tote-PRD-1",
          supplier,
          price,
          priority,
          image: { src: "/a.svg", alt: "Tote" },
        }),
      );
    expect(one(true)).toMatch(/<img[^>]*loading="eager"[^>]*fetchPriority="high"/i);
    expect(one(false)).toMatch(/<img[^>]*loading="lazy"/);
    expect(one(false)).not.toMatch(/fetchPriority/i);
    const cover = renderToStaticMarkup(
      h(SupplierCard, {
        name: "Ananta",
        href: "/s/a-SUP-1",
        verificationLevel: "verified",
        cover: { src: "/c.svg", alt: "" },
        priority: true,
      }),
    );
    expect(cover).toMatch(
      /data-testid="supplier-card-cover"[^>]*loading="eager"[^>]*fetchPriority="high"/i,
    );
  });
  it("puts the badge row under the image in narrow cards so the label is never clipped (UX-2)", () => {
    const row = grid.match(/<div data-testid="product-card-badges" class="([^"]+)"/);
    expect(row?.[1]).toContain("px-3");
    expect(row?.[1]).toContain("@[15rem]/card:absolute");
    expect(grid).toMatch(/^<article[^>]*class="[^"]*@container\/card/);
  });
  it("hides price and actions when unavailable (BR-DISC-04) and shows the notice", () => {
    const html = renderToStaticMarkup(
      h(ProductCard, {
        name: "Old Bag",
        href: "/p/old-bag-PRD-1",
        supplier,
        price,
        unavailable: true,
        primaryAction: { label: "Contact Supplier", onClick: noop },
      }),
    );
    expect(html).toContain("No longer available");
    expect(html).not.toContain("Contact Supplier");
    expect(html).not.toContain("$1.20");
  });
  it("shows no badge for an unverified supplier and 'Price on request' without a price", () => {
    const html = renderToStaticMarkup(
      h(ProductCard, {
        name: "X",
        href: "/p/x",
        supplier: { ...supplier, verificationLevel: "unverified" },
        price: null,
      }),
    );
    expect(html).not.toContain("Verified");
    expect(html).toContain("Price on request");
    expect(html).toContain("No image");
  });
  it("list variant adds product id, lead time, origin, certifications and export markets", () => {
    const html = renderToStaticMarkup(
      h(ProductCard, {
        variant: "list",
        name: "Hessian Jute Fabric Roll",
        href: "/p/h",
        productId: "PRD-5102",
        supplier,
        price: { ...price, approx: true },
        leadTime: { minDays: 20, maxDays: 25 },
        origin: "Khulna, BD",
        certifications: ["OEKO-TEX", "BSCI"],
        exportMarkets: ["EU", "USA"],
      }),
    );
    expect(html).toContain('data-variant="list"');
    expect(html).toContain("PRD-5102");
    expect(html).toContain("20–25 days");
    expect(html).toContain("Khulna, BD");
    expect(html).toMatch(/<ul aria-label="Certifications"/);
    expect(html).toContain("EU, USA");
    expect(html).toContain("About $1.20 to $1.65 per Piece");
  });
  it("primaryVariant outline-brand keeps repeated card actions inside the orange budget (M4 UX-9)", () => {
    const solid = "bg-brand-orange text-ink";
    const props = {
      name: "Jute Bag",
      href: "/p/jute-bag-PRD-1",
      supplier,
      price,
      primaryAction: { label: "Contact Supplier", onClick: noop },
    };
    expect(renderToStaticMarkup(h(ProductCard, props))).toContain(solid);
    for (const variant of ["grid", "list"] as const) {
      const html = renderToStaticMarkup(h(ProductCard, { ...props, variant, primaryVariant: "outline-brand" }));
      expect(html, variant).toContain("text-brand-orange-ink");
      expect(html, variant).not.toContain(solid);
    }
  });
});

describe("SupplierCard, CategoryTile, CardGrid", () => {
  it("supplier card shows metrics as em dash with sr text while metrics are off", () => {
    const html = renderToStaticMarkup(
      h(SupplierCard, {
        name: "Ananta Apparels",
        href: "/s/ananta-apparels-SUP-1002",
        supplierId: "SUP-1002",
        verificationLevel: "audited",
        supplierType: "Manufacturer",
        location: "Gazipur",
        years: 12,
        responseRate: null,
        responseTime: null,
        primaryAction: { label: "Send Inquiry", onClick: noop },
      }),
    );
    expect(html).toContain("Audited Factory");
    expect(html).toContain("SUP-1002");
    expect(html).toContain("Manufacturer · Gazipur · 12 yrs");
    expect(count(html, /—/g)).toBe(2);
    expect(html).toContain("(not available yet)");
  });
  it("supplier card inquiry is the orange outline, logo sits above the cover (UX-1, UX-3)", () => {
    const html = renderToStaticMarkup(
      h(SupplierCard, {
        name: "Ananta Apparels",
        href: "/s/ananta-apparels-SUP-1002",
        verificationLevel: "audited",
        cover: { src: "/sample/cover.svg", alt: "" },
        primaryAction: { label: "Send Inquiry", onClick: noop },
        secondaryAction: { label: "View Profile", href: "/s/ananta-apparels-SUP-1002" },
      }),
    );
    expect(html).not.toContain('data-variant="primary"');
    expect(html).toMatch(/data-variant="outline-brand"[^>]*>Send Inquiry</);
    expect(html).toMatch(/data-testid="supplier-card-logo" class="relative /);
  });
  it("category tile is one link with name and pluralised count", () => {
    const html = renderToStaticMarkup(
      h(CategoryTile, { name: "Jute", href: "/c/jute", productCount: 1240 }),
    );
    expect(html).toMatch(/^<a [^>]*href="\/c\/jute"/);
    expect(html).toContain("1,240 products");
    expect(
      renderToStaticMarkup(h(CategoryTile, { name: "J", href: "/c/j", productCount: 1 })),
    ).toContain("1 product<");
  });
  it("grid wraps each child in a list item and announces loading once", () => {
    const html = renderToStaticMarkup(
      h(CardGrid, { kind: "categories", label: "Categories" }, [
        h(CategoryTile, { key: "a", name: "A", href: "/c/a" }),
        h(CategoryTile, { key: "b", name: "B", href: "/c/b" }),
      ]),
    );
    expect(html).toContain('aria-label="Categories"');
    expect(count(html, /<li /g)).toBe(2);
    const loading = renderToStaticMarkup(
      h(CardGrid, { kind: "products", label: "Products", loading: true, loadingCount: 3 }),
    );
    expect(count(loading, /role="status"/g)).toBe(1);
    expect(loading).toContain("Loading products");
  });
});

describe("filters and results chrome", () => {
  it("facet panel renders collapsible groups, counts with sr nouns, and range inputs", () => {
    const html = renderToStaticMarkup(
      h(FacetFilterPanel, {
        onChange: noop,
        onClearAll: noop,
        activeCount: 2,
        countNoun: "products",
        groups: [
          {
            kind: "checkbox",
            id: "cert",
            label: "Certifications",
            selected: ["gots"],
            options: [
              { value: "gots", label: "GOTS", count: 12 },
              { value: "bsci", label: "BSCI", count: 1240 },
            ],
          },
          {
            kind: "range",
            id: "price",
            label: "Price",
            min: 1,
            max: null,
            prefix: "$",
            decimals: 2,
          },
          {
            kind: "radio",
            id: "lead",
            label: "Lead time",
            selected: null,
            options: [{ value: "15", label: "15 days or less" }],
          },
        ],
      }),
    );
    expect(count(html, /aria-expanded="true"/g)).toBe(3);
    expect(html).toContain("(12)");
    expect(html).toContain(", 1,240 products");
    expect(html).toContain("(1 selected)");
    expect(html).toContain("Clear All");
    expect(html).toContain('value="1"');
    expect(html).toContain("Apply Price");
  });
  it("active chips name their remove buttons", () => {
    const html = renderToStaticMarkup(
      h(ActiveFilterChips, {
        filters: [{ key: "cert:gots", label: "GOTS" }],
        onRemove: noop,
        onClearAll: noop,
      }),
    );
    expect(html).toContain('aria-label="Remove filter: GOTS"');
    expect(html).toContain('<ul aria-label="Active filters"');
  });
  it("with no filters the chips region stays focusable and says so (A11Y-01)", () => {
    const html = renderToStaticMarkup(
      h(ActiveFilterChips, { filters: [], onRemove: noop, onClearAll: noop, className: "sr-only" }),
    );
    expect(html).toMatch(/^<div tabindex="-1" class="[^"]*sr-only/);
    expect(html).toContain("No filters applied");
    expect(html).not.toContain("Clear All");
  });
  it("view toggle is a radio group with one checked option", () => {
    const html = renderToStaticMarkup(h(ViewToggle, { value: "list", onValueChange: noop }));
    expect(html).toContain('role="radiogroup" aria-label="View"');
    expect(count(html, /aria-checked="true"/g)).toBe(1);
    expect(html).toMatch(/aria-checked="true" aria-label="List" tabindex="0"/);
  });
  it("results summary and no-results state use plain text", () => {
    expect(
      renderToStaticMarkup(
        h(ResultsSummary, { page: 2, pageSize: 24, total: 312, noun: "products", query: "jute" }),
      ),
    ).toContain("Showing 25–48 of 312 products for “jute”");
    const empty = renderToStaticMarkup(
      h(NoResultsState, {
        query: "bamboo sofa",
        hasFilters: true,
        onClearFilters: noop,
        suggestions: [{ label: "cane chair", href: "/search?q=cane+chair" }],
      }),
    );
    expect(empty).toContain("No products match “bamboo sofa” with these filters");
    expect(empty).toContain("Clear Filters");
    expect(empty).toContain('href="/search?q=cane+chair"');
  });
  it("pagination link mode renders crawlable hrefs with aria-current and rel", () => {
    const html = renderToStaticMarkup(
      h(Pagination, {
        page: 2,
        pageCount: 9,
        hrefForPage: (n: number) => (n === 1 ? "/c/jute" : `/c/jute?page=${n}`),
      }),
    );
    expect(html).toContain('href="/c/jute?page=3" rel="next"');
    expect(html).toContain('href="/c/jute" rel="prev"');
    expect(html).toMatch(/<a href="\/c\/jute\?page=2" aria-label="Page 2" aria-current="page"/);
    expect(html).toContain('href="/c/jute?page=9"');
    expect(html).not.toContain("<button");
  });
});

describe("product detail components", () => {
  it("gallery shows the first image, position text and thumbnails", () => {
    const html = renderToStaticMarkup(
      h(ImageGallery, {
        label: "Natural Jute Shopping Bag images",
        images: [
          { id: "1", src: "/a.svg", alt: "Front" },
          { id: "2", src: "/b.svg", alt: "Side" },
        ],
      }),
    );
    expect(html).toContain('aria-label="Natural Jute Shopping Bag images"');
    expect(html).toContain('alt="Front"');
    expect(html).toContain("Image 1 of 2");
    expect(html).toContain('aria-label="Show image 2 of 2: Side"');
    expect(html).toContain('aria-label="Zoom image"');
    expect(renderToStaticMarkup(h(ImageGallery, { label: "x", images: [] }))).toContain(
      "No images yet",
    );
  });
  it("tier table sorts tiers and marks the active one in text", () => {
    const html = renderToStaticMarkup(
      h(PriceTierTable, {
        currency: "USD",
        unit: { one: "Piece", other: "Pieces" },
        incoterm: "FOB",
        quantity: 6000,
        tiers: [
          { minQty: 10000, maxQty: null, unitPriceMinor: 120 },
          { minQty: 1000, maxQty: 4999, unitPriceMinor: 165 },
          { minQty: 5000, maxQty: 9999, unitPriceMinor: 145 },
        ],
      }),
    );
    expect(html).toContain("Unit Price (FOB)");
    expect(html.indexOf("1,000 – 4,999")).toBeLessThan(html.indexOf("10,000+"));
    expect(count(html, /aria-current="true"/g)).toBe(1);
    expect(html).toMatch(/5,000 – 9,999 Pieces<span[^>]*>Your quantity/);
  });
  it("sticky bar keeps one primary action and names its region", () => {
    const html = renderToStaticMarkup(
      h(StickyActionBar, {
        position: "static",
        actions: [
          { id: "save", label: "Save product", iconOnly: true, pressed: false, icon: "♡" },
          { id: "inq", label: "Send Inquiry", variant: "primary" },
          { id: "quote", label: "Request Quote", variant: "primary" },
        ],
      }),
    );
    expect(html).toContain('role="region" aria-label="Product actions"');
    expect(count(html, /data-variant="primary"/g)).toBe(1);
    expect(html).toContain('aria-label="Save product"');
    expect(html).toContain('aria-pressed="false"');
  });
  it("trust panel shows badge, documents and timeline; unverified shows the grey notice", () => {
    const html = renderToStaticMarkup(
      h(TrustPanel, {
        supplierName: "Rupsha Jute Mills",
        verificationLevel: "verified_exporter",
        metrics: { responseRate: null },
        verifiedDocuments: ["Trade licence"],
        timeline: [
          {
            id: "1",
            action: "Documents verified",
            actor: "Verification team",
            at: "2026-01-08T00:00:00Z",
          },
        ],
      }),
    );
    expect(html).toContain("Trust &amp; Verification");
    expect(html).toContain("Verified Exporter");
    expect(html).toContain("Trade licence");
    expect(html).toContain('aria-label="Verification timeline"');
    expect(html).toContain("8 Jan 2026");
    const un = renderToStaticMarkup(
      h(TrustPanel, { supplierName: "Tangail Weavers Co-op", verificationLevel: "unverified" }),
    );
    expect(un).toContain('role="note"');
    expect(un).toContain("Tangail Weavers Co-op has not completed verification");
  });
});

describe("44 px choice rows on phones (A11Y-04, A11Y-05)", () => {
  it("checkbox and switch labels cover their row below md; links inside stay clickable", () => {
    for (const html of [
      renderToStaticMarkup(h(Checkbox, { label: "Email" })),
      renderToStaticMarkup(h(Switch, { label: "Alerts" })),
    ]) {
      expect(html).toMatch(/^<div class="relative flex [^"]*max-md:min-h-11/);
      expect(html).toMatch(/<label[^>]*class="[^"]*max-md:after:absolute max-md:after:inset-0/);
      expect(html).toContain("[&amp;_a]:z-10");
      // The control stays above the overlay, so it is still the direct click target.
      expect(html).toMatch(/<button[^>]*class="relative z-\[1\]/);
    }
  });
  it("segmented options are 44 px tall on phones", () => {
    const html = renderToStaticMarkup(h(ViewToggle, { value: "grid", onValueChange: noop }));
    expect(count(html, /max-md:min-h-11/g)).toBeGreaterThanOrEqual(2);
  });
});

describe("home components", () => {
  it("search box is a search landmark with a collapsed combobox", () => {
    const html = renderToStaticMarkup(
      h(SearchBox, { value: "", onValueChange: noop, onSubmit: noop, label: "Search products" }),
    );
    expect(html).toMatch(/<form role="search" aria-label="Search products"/);
    expect(html).toContain('role="combobox" aria-expanded="false"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).toMatch(/role="listbox"[^>]*hidden/);
  });
  it("hero renders the page h1, type switch and popular links", () => {
    const html = renderToStaticMarkup(
      h(HeroSearch, {
        headline: "Source directly from verified Bangladeshi manufacturers",
        searchType: "products",
        onSearchTypeChange: noop,
        search: { value: "", onValueChange: noop, onSubmit: noop },
        popular: [{ label: "Jute bags", href: "/search?q=jute+bags" }],
      }),
    );
    expect(count(html, /<h1 /g)).toBe(1);
    expect(html).toContain('aria-label="Search in"');
    expect(html).toContain('href="/search?q=jute+bags"');
  });
  it("section header action includes the section title for screen readers", () => {
    const html = renderToStaticMarkup(
      h(SectionHeader, {
        title: "Featured Products",
        action: { label: "View All", href: "/search" },
      }),
    );
    expect(html).toContain("<h2");
    expect(html).toMatch(/View All<span class="sr-only"> Featured Products<\/span>/);
  });
});
