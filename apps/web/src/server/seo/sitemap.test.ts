// ADR-007 §7 sitemap builders: valid, escaped XML for the index and the urlsets, segment file names round-trip and
// reject anything else, 10,000-URL chunk counts, entry paths in the canonical page shapes (§4), and the static list
// (no private route, the featured hub only behind its flag, the /legal/* pages only once approved: SEO-17).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/env";
import { LEGAL_PATHS } from "@/components/content/legal-docs";
import { isPrivatePath } from "@/robots-noindex";
import {
  SITEMAP_CHUNK,
  chunkCount,
  entryPath,
  parseSegmentFile,
  segmentFile,
  sitemapIndexXml,
  staticPaths,
  urlsetXml,
  withPublicProducts,
  xmlEscape,
  type Segment,
} from "./sitemap";
import type { PublicCategory, PublicCategoryTree } from "../services/catalog/categories";

const saved = { ...process.env };
beforeEach(() => {
  process.env.APP_ENV = "test";
  process.env.APP_BASE_URL = "https://staging.example.test";
  resetEnvCache();
});
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe("XML", () => {
  it("escapes the five XML special characters", () => {
    expect(xmlEscape(`a&b<c>d"e'f`)).toBe("a&amp;b&lt;c&gt;d&quot;e&apos;f");
  });
  it("urlset with loc and optional lastmod, in the sitemap namespace", () => {
    const xml = urlsetXml([
      { loc: "https://staging.example.test/p/bag-PRD-5201", lastmod: "2026-11-24T10:00:00.000Z" },
      { loc: "https://staging.example.test/search?q=a&type=products" },
    ]);
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        "<url><loc>https://staging.example.test/p/bag-PRD-5201</loc><lastmod>2026-11-24T10:00:00.000Z</lastmod></url>\n" +
        "<url><loc>https://staging.example.test/search?q=a&amp;type=products</loc></url>\n" +
        "</urlset>\n",
    );
  });
  it("an empty urlset is still well formed", () => {
    expect(urlsetXml([])).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n',
    );
  });
  it("sitemap index lists <sitemap> entries", () => {
    const xml = sitemapIndexXml([{ loc: "https://staging.example.test/sitemaps/static.xml" }]);
    expect(xml).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain(
      "<sitemap><loc>https://staging.example.test/sitemaps/static.xml</loc></sitemap>",
    );
    expect(xml.trimEnd().endsWith("</sitemapindex>")).toBe(true);
  });
});

describe("segment files", () => {
  it("round-trips every segment kind", () => {
    const all: Segment[] = [
      { kind: "static" },
      { kind: "categories" },
      { kind: "help" },
      { kind: "collections" },
      { kind: "products", chunk: 0 },
      { kind: "products", chunk: 12 },
      { kind: "suppliers", chunk: 3 },
    ];
    for (const s of all) expect(parseSegmentFile(segmentFile(s))).toEqual(s);
    expect(segmentFile({ kind: "products", chunk: 2 })).toBe("products-2.xml");
  });
  it("rejects anything else", () => {
    for (const f of [
      "",
      "static",
      "products.xml",
      "products-01.xml",
      "products--1.xml",
      "products-1234567.xml",
      "categories-0.xml",
      "../static.xml",
      "static.xml.gz",
      "users-0.xml",
    ]) {
      expect(parseSegmentFile(f), f).toBeNull();
    }
  });
  it("chunks at 10,000 URLs with at least one file", () => {
    expect(SITEMAP_CHUNK).toBe(10_000);
    expect(chunkCount(0)).toBe(1);
    expect(chunkCount(1)).toBe(1);
    expect(chunkCount(10_000)).toBe(1);
    expect(chunkCount(10_001)).toBe(2);
    expect(chunkCount(50_000)).toBe(5);
  });
});

describe("entry paths (ADR-007 §4 canonical shapes)", () => {
  const base = { lastModified: "2026-11-24T00:00:00.000Z", cursor: "x" };
  it("product, supplier and category", () => {
    expect(entryPath({ ...base, kind: "product", id: "PRD-5201", slug: "jute-bag" })).toBe(
      "/p/jute-bag-PRD-5201",
    );
    expect(entryPath({ ...base, kind: "supplier", id: "SUP-1001", slug: "rupsha-jute" })).toBe(
      "/s/rupsha-jute-SUP-1001",
    );
    expect(entryPath({ ...base, kind: "category", id: "jute", slug: "jute", path: ["jute"] })).toBe(
      "/c/jute",
    );
    expect(
      entryPath({
        ...base,
        kind: "category",
        id: "jute-bags",
        slug: "jute-bags",
        path: ["jute-products", "jute-bags"],
      }),
    ).toBe("/c/jute-products/jute-bags");
  });
});

describe("categories segment (SEO-05)", () => {
  it("leaves out public categories whose subtree has no public product", () => {
    const node = (id: string, count: number) =>
      ({ id, slug: id, count }) as unknown as PublicCategory;
    const tree: PublicCategoryTree = {
      roots: [],
      byId: new Map([
        ["c-full", node("c-full", 3)],
        ["c-empty", node("c-empty", 0)],
      ]),
      bySlug: new Map(),
    };
    const entry = (cursor: string) => ({
      kind: "category" as const,
      id: cursor,
      slug: cursor,
      path: [cursor],
      lastModified: "2026-11-24T00:00:00.000Z",
      cursor,
    });
    const kept = withPublicProducts([entry("c-full"), entry("c-empty"), entry("c-gone")], tree);
    expect(kept.map((e) => e.cursor)).toEqual(["c-full"]);
  });
});

describe("static paths", () => {
  it("lists the public info pages and never a private route", () => {
    const off = staticPaths({ featuredHub: false, legalApproved: true });
    for (const p of [
      "/",
      "/about",
      "/contact",
      "/how-it-works",
      "/trade-assurance",
      "/sell",
      "/help",
    ]) {
      expect(off).toContain(p);
    }
    expect(off).toContain("/legal/terms");
    expect(off).not.toContain("/suppliers/featured");
    expect(off.some((p) => isPrivatePath(p))).toBe(false);
    expect(new Set(off).size).toBe(off.length);
  });
  it("adds the featured hub only while its flag is on", () => {
    expect(staticPaths({ featuredHub: true, legalApproved: false })).toContain("/suppliers/featured");
  });
  it("leaves every /legal/* page out until the legal texts are approved (SEO-17)", () => {
    const draft = staticPaths({ featuredHub: false, legalApproved: false });
    expect(draft.filter((p) => p.startsWith("/legal/"))).toEqual([]);
    expect(draft).toContain("/about");
    const approved = staticPaths({ featuredHub: false, legalApproved: true });
    expect(approved.filter((p) => p.startsWith("/legal/"))).toEqual([...LEGAL_PATHS]);
    expect(approved).toEqual(expect.arrayContaining(["/legal/terms", "/legal/privacy", "/legal/verification-criteria"]));
  });
});
