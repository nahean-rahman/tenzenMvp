// B-60 / BR-DISC-09 (approved D-31) behind FF_DISCOVERY_PERSONALIZATION: the search log (search_logs) and the WF-001
// popular-search chips of CATL-01. "Chips = the most frequent searches of the last 30 days (no user data kept)".
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as home } from "../../apps/web/src/app/api/v1/catalog/home/route";
import { GET as products } from "../../apps/web/src/app/api/v1/catalog/products/route";
import { GET as suppliers } from "../../apps/web/src/app/api/v1/catalog/suppliers/route";
import { GET as supplierProducts } from "../../apps/web/src/app/api/v1/catalog/suppliers/[supplierId]/products/route";
import { resetClock, setClock } from "../../apps/web/src/server/clock";
import { normaliseSearch, popularSearches, recordSearch } from "../../apps/web/src/server/services/search-log";
import { call, createBuyer, db, json } from "./_helpers";
import { withFlag } from "./_products";
import { category, guest, product, supplier, token } from "./_catalog";

afterAll(async () => db.$disconnect());

const T = token();
const ON = { FF_DISCOVERY_PERSONALIZATION: true };
const mine = (list: string[]) => list.filter((q) => q.includes(T));
const searchProducts = (qs: string) => call(products, `/api/v1/catalog/products?${qs}`, { jar: guest() });
const logged = () => db.searchLog.findMany({ where: { query: { contains: T } }, orderBy: { createdAt: "asc" } });

beforeAll(async () => {
  const cat = await category({ name: `Popular ${T}` });
  const s = await supplier({ legalName: `Popco ${T} Ltd` });
  for (const name of ["alpha", "beta", "gamma"]) await product(s.id, cat.id, { name: `${name} ${T}`, keywords: [T] });
});

describe("search log writes (CATL-02 / CATL-05)", () => {
  it("flag off: nothing is logged and CATL-01 has no chips", async () => {
    await withFlag("FF_DISCOVERY_PERSONALIZATION", false, async () => {
      expect((await searchProducts(`q=alpha+${T}`)).status).toBe(200);
      expect(await logged()).toEqual([]);
      const body = await json(await call(home, "/api/v1/catalog/home", { jar: guest() }));
      expect(body.popularSearches).toEqual([]);
      expect(await popularSearches({ FF_DISCOVERY_PERSONALIZATION: false })).toEqual([]);
    });
  });

  it("flag on: one normalised row per first-page search with words, holding no user data", async () => {
    const buyer = await createBuyer("poplog");
    await withFlag("FF_DISCOVERY_PERSONALIZATION", true, async () => {
      expect((await call(products, `/api/v1/catalog/products?q=${encodeURIComponent(`  ALPHA   ${T} `)}`, { jar: buyer.jar })).status).toBe(200);
      // Not new searches: later pages, no words, a supplier catalogue tab (CATL-07).
      expect((await searchProducts(`q=alpha+${T}&page=2`)).status).toBe(200);
      expect((await searchProducts(`page=1`)).status).toBe(200);
      expect((await searchProducts(`q=${encodeURIComponent("  !! ")}`)).status).toBe(200);
      const sup = await db.supplierCompany.findFirstOrThrow({ where: { legalName: `Popco ${T} Ltd` }, select: { publicId: true } });
      const tab = await call(supplierProducts, `/api/v1/catalog/suppliers/${sup.publicId}/products?q=alpha+${T}`, { jar: guest(), params: { supplierId: sup.publicId } });
      expect(tab.status).toBe(200);
      // CATL-05 logs with scope suppliers.
      expect((await call(suppliers, `/api/v1/catalog/suppliers?q=popco+${T}`, { jar: guest() })).status).toBe(200);
    });
    const rows = await logged();
    expect(rows.map((r) => [r.query, r.scope, r.resultCount])).toEqual([
      [`alpha ${T}`, "products", 1],
      [`popco ${T}`, "suppliers", 1],
    ]);
    // The table has no column that could hold a person, a session or a client.
    expect(Object.keys(rows[0]!).sort()).toEqual(["createdAt", "id", "query", "resultCount", "scope"]);
  });

  it("normalises like ADR-006 §3 and never throws into the search", async () => {
    expect(normaliseSearch("  Jute   BAGS! ")).toBe("jute bags");
    expect(normaliseSearch("   ")).toBeNull();
    expect(normaliseSearch(undefined)).toBeNull();
    expect((normaliseSearch("x".repeat(300)) ?? "").length).toBeLessThanOrEqual(100);
    await withFlag("FF_DISCOVERY_PERSONALIZATION", true, async () => {
      expect(await recordSearch({ q: `x ${T}`, page: 1, scope: "products", total: Number.NaN })).toBe(false);
    });
  });
});

describe("popular searches (WF-001 chips)", () => {
  it("most frequent product searches with results in the last 30 days, ties alphabetical, at most 4 on CATL-01", async () => {
    const at = new Date();
    const day = 86_400_000;
    const row = (query: string, n: number, over: { scope?: string; resultCount?: number; ageDays?: number } = {}) =>
      Array.from({ length: n }, () => ({
        query,
        scope: over.scope ?? "products",
        resultCount: over.resultCount ?? 3,
        createdAt: new Date(at.getTime() - (over.ageDays ?? 1) * day),
      }));
    await db.searchLog.createMany({
      data: [
        ...row(`beta ${T}`, 5),
        ...row(`gamma ${T}`, 3),
        ...row(`delta ${T}`, 3),
        ...row(`old ${T}`, 9, { ageDays: 31 }), // outside the 30-day window
        ...row(`empty ${T}`, 9, { resultCount: 0 }), // found nothing
        ...row(`supplierword ${T}`, 9, { scope: "suppliers" }), // chips link to product search
        ...row(`edge ${T}`, 2, { ageDays: 29.9 }),
      ],
    });
    setClock(at);
    try {
      expect(mine(await popularSearches(ON, 100))).toEqual([`beta ${T}`, `delta ${T}`, `gamma ${T}`, `edge ${T}`, `alpha ${T}`]);
      await withFlag("FF_DISCOVERY_PERSONALIZATION", true, async () => {
        const body = await json(await call(home, "/api/v1/catalog/home", { jar: guest() }));
        expect(body.popularSearches.length).toBeLessThanOrEqual(4);
        expect(body.popularSearches).toEqual(await popularSearches(ON));
      });
      // 31 days later only rows written since then count.
      setClock(new Date(at.getTime() + 31 * day));
      expect(mine(await popularSearches(ON, 100))).toEqual([]);
    } finally {
      resetClock();
    }
  });
});
