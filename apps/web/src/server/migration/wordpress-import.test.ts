import { describe, expect, it } from "vitest";
import { normalizeDescription, productDescription, withSuffix, mapCategory, priceRange, selectProducts, selectSellers, slugify, stableId, toMinor, type WpExport, type WpProduct, type WpSeller } from "./wordpress-import";

const seller = (id: number, store: string, selling: string): WpSeller => ({
  id, email: `s${id}@example.test`, display_name: store, registered: "2025-11-14 05:17:32", enable_selling: selling,
  store_name: store, phone: null, address: null, banner: null, logo: null,
});
const product = (id: number, author: number, extra: Partial<WpProduct> = {}): WpProduct => ({
  id, author, name: `Product ${id}`, slug: `product-${id}`, type: "simple", sku: "", price: "620", regular_price: "620",
  description: "", short_description: "", categories: [], tags: [], images: [], attributes: [], variations: [],
  stock_status: "instock", date: null, ...extra,
});
const cats = [
  { id: 49, name: "RMG", slug: "rmg", parent: 0 },
  { id: 63, name: "T-Shirts", slug: "t-shirts", parent: 49 },
  { id: 52, name: "Dried Fish", slug: "dried-fish", parent: 0 },
  { id: 21, name: "Uncategorized", slug: "uncategorized", parent: 0 },
];

describe("wordpress import helpers", () => {
  it("imports sellers with products or selling enabled; skips spam and admin / Dokan system products", () => {
    const exp: WpExport = {
      currency: "BDT", categories: cats,
      sellers: [seller(1, "Real Mill", ""), seller(2, "Bushra Agro", "yes"), seller(3, "08s1rr", ""), seller(4, "Off", "no")],
      products: [product(10, 1), product(11, 99), product(12, 1, { name: "Reverse Withdrawal Payment" })],
    };
    const s = selectSellers(exp);
    expect(s.map((x) => x.id)).toEqual([1, 2]);
    expect(selectProducts(exp, s).map((p) => p.id)).toEqual([10]);
  });

  it("maps the most specific WordPress category and returns null when none maps", () => {
    expect(mapCategory(product(1, 1, { categories: [49, 63] }), cats)).toBe("t-shirts");
    expect(mapCategory(product(1, 1, { categories: [49] }), cats)).toBe("garments-textiles");
    expect(mapCategory(product(1, 1, { categories: [52] }), cats)).toBe("dried-fish");
    expect(mapCategory(product(1, 1, { categories: [21] }), cats)).toBeNull();
  });

  it("converts prices to minor units and spans variations", () => {
    expect(toMinor("620")).toBe(62000n);
    expect(toMinor("12.5")).toBe(1250n);
    expect(toMinor("0")).toBeNull();
    expect(toMinor("")).toBeNull();
    expect(priceRange(product(1, 1, { price: "500", variations: [{ price: "450" }, { price: "700" }] }))).toEqual({ min: 45000n, max: 70000n });
  });

  it("derives stable RFC 4122 ids and valid slugs", () => {
    expect(stableId("supplier:24")).toBe(stableId("supplier:24"));
    expect(stableId("supplier:24")).not.toBe(stableId("supplier:25"));
    expect(stableId("supplier:24")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(slugify("1 & 9 Apparel Creator Ltd")).toBe("1-and-9-apparel-creator-ltd");
    expect(slugify("M.S. JUTE INTERNATIONAL")).toBe("m-s-jute-international");
    const long = slugify("x".repeat(120));
    expect(long).toHaveLength(80);
    expect(withSuffix(long, "1628")).toHaveLength(80);
    expect(withSuffix(long, "1628")).not.toBe(long);
    expect(withSuffix(long, "1628").endsWith("-1628")).toBe(true);
  });

  it("flattens WordPress toggle wrappers: no empty bullets, paragraphs inside items unwrapped, loose text kept", () => {
    const html = "<ul><li><p><ul><li></li></ul></p><p><strong>Features:</strong></p><ul><li><p>Fresh</p></li><li><p>Bulk</p></li></ul></li></ul>\n\nPlain text here.";
    expect(normalizeDescription(html)).toBe("<p><strong>Features:</strong></p><ul><li>Fresh</li><li>Bulk</li></ul><p>Plain text here.</p>");
    expect(productDescription({ name: "X <y>", description: "", short_description: "" })).toBe("<p>X &lt;y&gt;</p>");
    expect(productDescription({ name: "X", description: "", short_description: "<p>Available sizes: One Size</p>\n" })).toBe("<p>Available sizes: One Size</p>");
  });
});
