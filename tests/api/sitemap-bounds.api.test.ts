// Security review M2 M-3: the sitemap routes never walk the catalogue on an attacker's request. Counts are one timed
// count(*); a chunk past the end is a 404 (cached 5 min) before any row is read; a chunk seeks its start with one
// bounded OFFSET; a query string redirects to the bare path without touching the database; each request spends one
// `public-read` unit (429 when spent).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as HomeModule from "../../apps/web/src/server/services/catalog/home";

const spy = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../apps/web/src/server/services/catalog/home", async (importOriginal) => {
  const real = await importOriginal<typeof HomeModule>();
  return {
    ...real,
    sitemapEntries: (...args: Parameters<typeof real.sitemapEntries>) => {
      spy.calls += 1;
      return real.sitemapEntries(...args);
    },
  };
});

const { GET: segment } = await import("../../apps/web/src/app/sitemaps/[file]/route");
const { GET: index } = await import("../../apps/web/src/app/sitemap.xml/route");
const sitemap = await import("../../apps/web/src/server/seo/sitemap");
const { RATE_CLASSES, consumeRate } = await import("../../apps/web/src/server/http/rate-limit");
const { loadVisibility, publicProductWhere } = await import("../../apps/web/src/server/catalog/visibility");
const { sitemapEntries } = await import("../../apps/web/src/server/services/catalog/home");
const { loadPublicCategoryTree } = await import("../../apps/web/src/server/services/catalog/categories");
const { advanceClock, resetClock } = await import("../../apps/web/src/server/clock");
const { db, freshIp, makeRequest } = await import("./_helpers");
const { category, product, supplier } = await import("./_catalog");

afterAll(async () => db.$disconnect());

const get = (path: string, ip = freshIp()) => {
  const file = path.startsWith("/sitemaps/") ? path.slice("/sitemaps/".length).split("?")[0]! : "";
  const req = makeRequest(path, { headers: { "x-forwarded-for": ip } });
  return file ? segment(req, { params: Promise.resolve({ file }) }) : index(req);
};

beforeAll(async () => {
  // At least three public products and suppliers so a small chunk size has several files.
  const cat = await category();
  for (let i = 0; i < 3; i++) {
    const s = await supplier({ level: "verified" });
    await product(s.id, cat.id);
  }
});

beforeEach(() => {
  sitemap.resetSitemapCounts();
  spy.calls = 0;
});

describe("M-3 sitemap bounds", () => {
  it("a chunk past the end is a cached 404 without reading a single catalogue row", async () => {
    for (const f of ["products-999999.xml", "suppliers-999999.xml", "products-1.xml"]) {
      spy.calls = 0;
      const res = await get(`/sitemaps/${f}`);
      expect(res.status, f).toBe(404);
      expect(res.headers.get("cache-control"), f).toBe("public, s-maxage=300");
      expect(spy.calls, f).toBe(0);
    }
    const unknown = await get("/sitemaps/users-0.xml");
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("cache-control")).toBe("public, s-maxage=300");
  });

  it("a query string redirects to the bare path (cacheable) and reads nothing", async () => {
    for (const path of ["/sitemaps/products-999999.xml?r=1", "/sitemaps/products-0.xml?x=y", "/sitemap.xml?r=2"]) {
      spy.calls = 0;
      const res = await get(path);
      expect(res.status, path).toBe(308);
      expect(res.headers.get("location"), path).toBe(path.split("?")[0]);
      expect(res.headers.get("cache-control"), path).toBe("public, s-maxage=3600");
      expect(spy.calls, path).toBe(0);
    }
  });

  it("the index lists one file per 10,000 URLs from count(*), without walking the tables", async () => {
    const res = await get("/sitemap.xml");
    expect(res.status).toBe(200);
    expect(spy.calls).toBe(0);
    const counts = await sitemap.sitemapCounts();
    const vis = await loadVisibility();
    expect(counts.product).toBe(await db.product.count({ where: publicProductWhere(vis) }));
    const xml = await res.text();
    const files = [...xml.matchAll(/\/sitemaps\/(products|suppliers)-(\d+)\.xml/g)].map((m) => `${m[1]}-${m[2]}`);
    expect(files.filter((f) => f.startsWith("products-"))).toHaveLength(sitemap.chunkCount(counts.product));
    expect(files.filter((f) => f.startsWith("suppliers-"))).toHaveLength(sitemap.chunkCount(counts.supplier));
  });

  it("counts are memoised briefly (injectable clock) and re-read after the TTL", async () => {
    const first = await sitemap.sitemapCounts();
    const s = await supplier({ level: "verified" });
    expect((await sitemap.sitemapCounts()).supplier).toBe(first.supplier);
    advanceClock(sitemap.SITEMAP_COUNT_TTL_MS + 1000);
    try {
      expect((await sitemap.sitemapCounts()).supplier).toBe(first.supplier + 1);
    } finally {
      resetClock();
      await db.supplierCompany.update({ where: { id: s.id }, data: { status: "suspended" } });
    }
  });

  it("chunks seek their start: every chunk of a small size, concatenated, is the id-ordered public list", async () => {
    const vis = await loadVisibility();
    const tree = await loadPublicCategoryTree(vis);
    for (const kind of ["product", "supplier"] as const) {
      const all: string[] = [];
      let after: string | null = null;
      for (;;) {
        const rows = await sitemapEntries(vis, tree, kind, after, 5000);
        all.push(...rows.map((r) => r.id));
        if (rows.length < 5000) break;
        after = rows[rows.length - 1]!.cursor;
      }
      expect(all.length).toBeGreaterThanOrEqual(3);
      const size = 2;
      const chunks: string[] = [];
      for (let c = 0; ; c++) {
        const rows = await sitemap.chunkOf(kind, c, size);
        if (rows === null) {
          expect(c).toBe(Math.ceil(all.length / size));
          break;
        }
        expect(rows.length, `${kind} chunk ${c}`).toBeLessThanOrEqual(size);
        chunks.push(...rows.map((r) => r.id));
      }
      expect(chunks).toEqual(all);
    }
  });

  it("each request spends one public-read unit of the client; a spent budget is 429 and not cached", async () => {
    const ip = freshIp();
    for (let i = 0; i < RATE_CLASSES["public-read"].max; i++) await consumeRate("public-read", `ip:${ip}`);
    for (const path of ["/sitemap.xml", "/sitemaps/static.xml", "/sitemaps/products-0.xml"]) {
      const res = await get(path, ip);
      expect(res.status, path).toBe(429);
      expect(res.headers.get("cache-control"), path).toBe("no-store");
      expect(Number(res.headers.get("retry-after")), path).toBeGreaterThan(0);
    }
    const ok = await get("/sitemaps/products-0.xml");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("public, s-maxage=3600");
  });
});
