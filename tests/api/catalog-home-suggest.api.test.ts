// CATL-01 home, SRCH-01 suggest, FX-01 rates, CAT-01 / CAT-02 counts and the sitemap source (T2-10), plus the
// BR-DISC-05 "one predicate everywhere" check: a supplier's product disappears from every public read when the
// supplier is suspended (BR-SUP-01) or Unverified (BR-VER-15), and comes back when it is active again.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as home } from "../../apps/web/src/app/api/v1/catalog/home/route";
import { GET as products } from "../../apps/web/src/app/api/v1/catalog/products/route";
import { GET as detail } from "../../apps/web/src/app/api/v1/catalog/products/[productId]/route";
import { GET as related } from "../../apps/web/src/app/api/v1/catalog/products/[productId]/related/route";
import { GET as suppliers } from "../../apps/web/src/app/api/v1/catalog/suppliers/route";
import { GET as supplierProfile } from "../../apps/web/src/app/api/v1/catalog/suppliers/[supplierId]/route";
import { GET as supplierProducts } from "../../apps/web/src/app/api/v1/catalog/suppliers/[supplierId]/products/route";
import { GET as suggest } from "../../apps/web/src/app/api/v1/search/suggest/route";
import { GET as fxRates } from "../../apps/web/src/app/api/v1/fx-rates/route";
import { GET as categories } from "../../apps/web/src/app/api/v1/categories/route";
import { GET as categoryDetail } from "../../apps/web/src/app/api/v1/categories/[categoryKey]/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { loadVisibility } from "../../apps/web/src/server/catalog/visibility";
import { resetFxCache } from "../../apps/web/src/server/catalog/fx";
import { loadPublicCategoryTree, loadPublicCategoryTreeWithoutCounts, resolveCategoryPath } from "../../apps/web/src/server/services/catalog/categories";
import { catalogDeps } from "../../apps/web/src/server/services/catalog/deps";
import { featuredProducts, sitemapEntries } from "../../apps/web/src/server/services/catalog/home";
import { popularSearches } from "../../apps/web/src/server/services/search-log";
import { call, createBuyer, db, json } from "./_helpers";
import { withFlag } from "./_products";
import { attachedFile, category, guest, product, supplier, token } from "./_catalog";

afterAll(async () => db.$disconnect());

const ROOT = resolve(import.meta.dirname, "..", "..");
const T = token();
const get = async (handler: typeof home, path: string, params: Record<string, string> = {}, jar = guest()) => {
  const res = await call(handler, path, { jar, params });
  return { res, body: await json(res) };
};

let root: Awaited<ReturnType<typeof category>>;
let leaf: Awaited<ReturnType<typeof category>>;
let sup: Awaited<ReturnType<typeof supplier>>;
let peer: Awaited<ReturnType<typeof supplier>>;
let item: Awaited<ReturnType<typeof product>>;
let peerItem: Awaited<ReturnType<typeof product>>;

beforeAll(async () => {
  root = await category({ name: `Zqroot ${T}`, position: 999 });
  leaf = await category({ parentId: root.id, name: `Zqleaf ${T}` });
  sup = await supplier({ legalName: `Kestrel ${T} Mills`, level: "verified", district: "Savar", mainProducts: [T] });
  peer = await supplier({ legalName: `Peer ${T} Exports`, level: "verified" });
  item = await product(sup.id, leaf.id, { name: `Kestrel jute ${T}`, keywords: [T], featured: true, publishedAt: new Date(Date.now() + 86_400_000) });
  peerItem = await product(peer.id, leaf.id, { name: `Peer jute ${T}`, keywords: [T] });
});

describe("FX-01", () => {
  it("returns one row per direction (the stored pair and its exact inverse)", async () => {
    await db.fxRate.create({ data: { base: "USD", quote: "BDT", rate: "110.00000000", effectiveAt: new Date("2000-06-01T00:00:00Z") } });
    resetFxCache();
    const { res, body } = await get(fxRates, "/api/v1/fx-rates");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const pairs = (body.items as { base: string; quote: string }[]).map((r) => `${r.base}>${r.quote}`);
    expect(pairs).toEqual(["BDT>USD", "USD>BDT"]);
    for (const r of body.items) expect(r).toMatchObject({ rate: expect.stringMatching(/^\d+\.\d+$/), effectiveAt: expect.any(String), source: expect.any(String) });
  });
});

describe("CATL-01 home", () => {
  it("sections from public data only; guests get recommended = launch order; chips from the search log (no chips while FF_DISCOVERY_PERSONALIZATION is off)", async () => {
    // Off branch kept on purpose: production keeps approved flags off (B-60 off → no chips).
    await withFlag("FF_DISCOVERY_PERSONALIZATION", false, async () => {
      const off = await get(home, "/api/v1/catalog/home");
      expect(off.body.popularSearches).toEqual([]);
      expect(off.body.recommendedCategories.map((c: { id: string }) => c.id)).toEqual(off.body.categories.map((c: { id: string }) => c.id));
    });
    const { res, body } = await get(home, "/api/v1/catalog/home");
    expect(res.status).toBe(200);
    expect(body.featuredProducts[0]).toMatchObject({ id: item.publicId, featured: true });
    expect(body.featuredProducts.length).toBeLessThanOrEqual(8);
    expect(body.verifiedSuppliers.length).toBeLessThanOrEqual(6);
    for (const s of body.verifiedSuppliers) expect(["verified", "verified_exporter", "audited"]).toContain(s.verificationLevel);
    // FF_DISCOVERY_PERSONALIZATION on (approved B-60, D-31): chips are the most frequent searches of the last 30 days
    // (content covered in popular-searches.api.test.ts); a guest has no sourcing categories, so the launch order stays.
    expect(body.popularSearches).toEqual(await popularSearches({ FF_DISCOVERY_PERSONALIZATION: true }));
    expect(body.recommendedCategories.map((c: { id: string }) => c.id)).toEqual(body.categories.map((c: { id: string }) => c.id));
    expect(body.sourcingHubs.map((h: { key: string }) => h.key)).toEqual(["dhaka", "gazipur", "narayanganj", "chattogram", "khulna", "savar"]);
    expect(body.sourcingHubs[5]).toMatchObject({ label: "Savar EPZ", filter: { district: "Savar" } });
    const rootNode = body.categories.find((c: { id: string }) => c.id === root.id);
    expect(rootNode).toMatchObject({ productCount: 2, children: [{ id: leaf.id, productCount: 2 }] });
    expect(body.stats).toMatchObject({ verifiedSuppliers: expect.any(Number), liveProducts: expect.any(Number), buyerCountries: expect.any(Number) });
  });

  it("featuredProducts (the BR-DISC-04 unavailable-page alternatives) equals CATL-01 featuredProducts and follows BR-DISC-05", async () => {
    const { body } = await get(home, "/api/v1/catalog/home");
    const alts = await featuredProducts(await catalogDeps());
    expect(alts.map((p) => p.id)).toEqual(body.featuredProducts.map((p: { id: string }) => p.id));
    expect(alts[0]).toMatchObject({ id: item.publicId, featured: true });
    expect((await featuredProducts(await catalogDeps(), 1)).length).toBeLessThanOrEqual(1);
    // A featured product of a suspended supplier is not an alternative.
    await db.supplierCompany.update({ where: { id: sup.id }, data: { status: "suspended" } });
    try {
      expect((await featuredProducts(await catalogDeps())).map((p) => p.id)).not.toContain(item.publicId);
    } finally {
      await db.supplierCompany.update({ where: { id: sup.id }, data: { status: "active" } });
    }
  });

  it("FF_DISCOVERY_PERSONALIZATION on: a signed-in buyer gets their sourcing categories first", async () => {
    const buyer = await createBuyer("home");
    await db.buyerCompany.update({ where: { id: buyer.company.id }, data: { sourcingCategories: [leaf.id] } });
    await withFlag("FF_DISCOVERY_PERSONALIZATION", true, async () => {
      const { body } = await get(home, "/api/v1/catalog/home", {}, buyer.jar);
      expect(body.recommendedCategories[0].id).toBe(root.id);
      // D-31 (B-60): chips now come from the search log; their content is covered in popular-searches.api.test.ts.
      expect(body.popularSearches).toEqual(await popularSearches({ FF_DISCOVERY_PERSONALIZATION: true }));
    });
  });
});

describe("SRCH-01 suggest", () => {
  it("groups products, suppliers, categories and terms; totals equal the CATL-02 / CATL-05 totals for the same q", async () => {
    const { res, body } = await get(suggest, `/api/v1/search/suggest?q=${T}&limit=5`);
    expect(res.status).toBe(200);
    expect(body.q).toBe(T);
    expect((body.products as { id: string }[]).map((p) => p.id).sort()).toEqual([item.publicId, peerItem.publicId].sort());
    expect(body.products[0]).toMatchObject({ category: { id: leaf.id }, supplierName: expect.any(String) });
    expect((body.suppliers as { id: string }[]).map((s) => s.id).sort()).toEqual([peer.publicId, sup.publicId].sort());
    expect((body.categories as { id: string }[]).map((c) => c.id)).toEqual(expect.arrayContaining([root.id, leaf.id]));
    const leafSug = body.categories.find((c: { id: string }) => c.id === leaf.id);
    expect(leafSug).toMatchObject({ path: [`Zqroot ${T}`, `Zqleaf ${T}`], productCount: 2 });
    const p = await get(products, `/api/v1/catalog/products?q=${T}&facets=false`);
    const s = await get(suppliers, `/api/v1/catalog/suppliers?q=${T}&facets=false`);
    expect(body.totals).toEqual({ products: p.body.total, suppliers: s.body.total });
    const scoped = await get(suggest, `/api/v1/search/suggest?q=${T}&scope=suppliers`);
    expect(scoped.body.products).toEqual([]);
    expect(scoped.body.suppliers.length).toBe(2);
  });

  it("prefix match on the last token; terms are completions; limit and scope validated (422)", async () => {
    const prefix = T.slice(0, T.length - 2);
    const { body } = await get(suggest, `/api/v1/search/suggest?q=${prefix}`);
    expect((body.products as { id: string }[]).map((p) => p.id)).toContain(item.publicId);
    expect(body.terms).toContain(T);
    for (const qs of ["", "q=", "q=a&limit=11", "q=a&scope=orders", `q=${"x".repeat(101)}`]) {
      expect((await get(suggest, `/api/v1/search/suggest?${qs}`)).res.status, qs).toBe(422);
    }
  });
});

describe("CAT-01 / CAT-02 counts use the visibility module", () => {
  it("counts only BR-DISC-05 public products of the subtree; children carry counts; hidden child absent", async () => {
    const hidden = await category({ parentId: root.id, visibility: "hidden" });
    await product(sup.id, hidden.id, { name: `Hidden ${T}` });
    const unv = await supplier({ level: "unverified" });
    await product(unv.id, leaf.id, { name: `Unverified ${T}` });
    await product(sup.id, leaf.id, { name: `Archived ${T}`, status: "archived" });
    const tree = await get(categories, "/api/v1/categories?depth=2");
    const node = tree.body.items.find((c: { id: string }) => c.id === root.id);
    expect(node).toMatchObject({ productCount: 2, children: [{ id: leaf.id, productCount: 2 }] });
    const d = await get(categoryDetail, `/api/v1/categories/${root.slug}`, { categoryKey: root.slug });
    expect(d.body).toMatchObject({ productCount: 2, children: [{ id: leaf.id, productCount: 2, children: [] }], path: [{ id: root.id }] });
    expect((await get(categoryDetail, `/api/v1/categories/${hidden.id}`, { categoryKey: hidden.id })).res.status).toBe(404);
  });
});

describe("perf S3: counts-free category tree for path resolution", () => {
  it("has the same nodes, paths and path resolutions as the counted tree, with every count 0", async () => {
    const ctx = await loadVisibility();
    const [counted, bare] = await Promise.all([loadPublicCategoryTree(ctx), loadPublicCategoryTreeWithoutCounts(ctx)]);
    expect([...bare.byId.keys()].sort()).toEqual([...counted.byId.keys()].sort());
    for (const [id, n] of bare.byId) {
      expect(n.path).toEqual(counted.byId.get(id)!.path);
      expect([n.count, n.ownCount]).toEqual([0, 0]);
    }
    expect(counted.byId.get(leaf.id)!.count).toBeGreaterThan(0);
    for (const args of [[root.slug, []], [root.slug, [leaf.slug]], [leaf.slug, []], ["no-such-category", []]] as [string, string[]][]) {
      const shape = (r: ReturnType<typeof resolveCategoryPath>) =>
        r.kind === "ok" ? { kind: r.kind, root: r.root.id, node: r.node.id, canonicalPath: r.canonicalPath } : r;
      expect(shape(resolveCategoryPath(bare, ...args))).toEqual(shape(resolveCategoryPath(counted, ...args)));
    }
  });
});

describe("BR-DISC-05: every public read goes through the one predicate", () => {
  const views = async () => {
    const [search, facets, supList, sug, pdp, rel, prof, cat, homeBody, cats] = await Promise.all([
      get(products, `/api/v1/catalog/products?q=${T}&facets=false`),
      get(products, `/api/v1/catalog/products?category=${root.id}`),
      get(suppliers, `/api/v1/catalog/suppliers?q=${T}`),
      get(suggest, `/api/v1/search/suggest?q=${T}`),
      get(detail, `/api/v1/catalog/products/${item.publicId}`, { productId: item.publicId }),
      get(related, `/api/v1/catalog/products/${peerItem.publicId}/related`, { productId: peerItem.publicId }),
      get(supplierProfile, `/api/v1/catalog/suppliers/${sup.publicId}`, { supplierId: sup.publicId }),
      get(supplierProducts, `/api/v1/catalog/suppliers/${sup.publicId}/products`, { supplierId: sup.publicId }),
      get(home, "/api/v1/catalog/home"),
      get(categories, "/api/v1/categories?depth=2"),
    ]);
    const ctx = await loadVisibility();
    const tree = await loadPublicCategoryTree(ctx);
    const sitemapProducts = (await sitemapEntries(ctx, tree, "product")).map((e) => e.id);
    const sitemapSuppliers = (await sitemapEntries(ctx, tree, "supplier")).map((e) => e.id);
    const ids = (b: { items?: { id: string }[] }) => (b.items ?? []).map((i) => i.id);
    return {
      inSearch: ids(search.body).includes(item.publicId),
      facetTotal: facets.body.total as number,
      facetSupplierTypeCount: (facets.body.facets.supplierType as { count: number }[]).reduce((a, v) => a + v.count, 0),
      inSupplierList: ids(supList.body).includes(sup.publicId),
      inSuggest: (sug.body.products as { id: string }[]).some((p) => p.id === item.publicId),
      supplierInSuggest: (sug.body.suppliers as { id: string }[]).some((p) => p.id === sup.publicId),
      pdpState: pdp.res.status === 200 ? pdp.body.state : pdp.res.status,
      inRelated: (rel.body.products as { id: string }[]).some((p) => p.id === item.publicId),
      profileStatus: prof.res.status === 200 ? prof.body.state : prof.res.status,
      catalogTotal: cat.res.status === 200 ? cat.body.total : cat.res.status,
      inHome: (homeBody.body.featuredProducts as { id: string }[]).some((p) => p.id === item.publicId),
      treeCount: cats.body.items.find((c: { id: string }) => c.id === root.id)?.productCount,
      inSitemap: sitemapProducts.includes(item.publicId),
      supplierInSitemap: sitemapSuppliers.includes(sup.publicId),
    };
  };

  it("suspended supplier: product absent from search, facets, suggest, related, home, tree counts and sitemap; PDP notice; profile 404", async () => {
    const before = await views();
    expect(before).toMatchObject({ inSearch: true, inSupplierList: true, inSuggest: true, supplierInSuggest: true, pdpState: "available", inRelated: true, profileStatus: "active", catalogTotal: 1, inHome: true, inSitemap: true, supplierInSitemap: true });
    await db.supplierCompany.update({ where: { id: sup.id }, data: { status: "suspended" } });
    const after = await views();
    expect(after).toMatchObject({
      inSearch: false,
      facetTotal: before.facetTotal - 1,
      facetSupplierTypeCount: before.facetSupplierTypeCount - 1,
      inSupplierList: false,
      inSuggest: false,
      supplierInSuggest: false,
      pdpState: "supplier_suspended",
      inRelated: false,
      profileStatus: 404,
      catalogTotal: 404,
      inHome: false,
      treeCount: before.treeCount - 1,
      inSitemap: false,
      supplierInSitemap: false,
    });
    await db.supplierCompany.update({ where: { id: sup.id }, data: { status: "active", verificationLevel: "unverified" } });
    const unverified = await views();
    expect(unverified).toMatchObject({
      inSearch: false,
      inSupplierList: false,
      inSuggest: false,
      // B-61 (a) approved (D-31, FF_UNVERIFIED_PRODUCT_PAGE on outside production): the page opens with the grey
      // notice but stays out of search, related lists and the sitemap. Off (production) it is 404 (catalog-detail).
      pdpState: "supplier_unverified",
      inRelated: false,
      profileStatus: "unverified",
      catalogTotal: 0,
      inHome: false,
      treeCount: before.treeCount - 1,
      inSitemap: false,
      supplierInSitemap: false,
    });
    await db.supplierCompany.update({ where: { id: sup.id }, data: { verificationLevel: "verified" } });
    expect(await views()).toMatchObject({ inSearch: true, pdpState: "available", inSitemap: true });
  });

  it("UPL-09 follows the same predicate: the product image is 404 while the supplier is suspended", async () => {
    const img = await attachedFile({ attachedType: "Product", attachedId: item.id, purpose: "product_image" });
    await db.productImage.create({ data: { productId: item.id, fileObjectId: img.id, url: `/api/v1/files/${img.id}`, position: 0 } });
    const thumb = async () =>
      ((await get(products, `/api/v1/catalog/products?q=${T}&facets=false`)).body.items as { id: string; thumbnailUrl: string | null }[]).find(
        (i) => i.id === item.publicId,
      )?.thumbnailUrl;
    expect(await thumb()).toMatch(new RegExp(`/api/v1/files/${img.id}$`));
    await db.supplierCompany.update({ where: { id: sup.id }, data: { status: "suspended" } });
    expect((await call(publicFile, `/api/v1/files/${img.id}`, { params: { uploadId: img.id }, jar: guest() })).status).toBe(404);
    await db.supplierCompany.update({ where: { id: sup.id }, data: { status: "active" } });
  });

  it("no public catalog service carries an inline copy of the predicate (ADR-006 §9: reviewers treat it as blocking)", () => {
    const dir = join(ROOT, "apps/web/src/server/services/catalog");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThan(5);
    for (const f of [...files.map((x) => join(dir, x)), join(ROOT, "apps/web/src/server/services/catalog-config.ts")]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/verification_level\s*<>\s*'unverified'/);
      expect(src, f).not.toMatch(/verificationLevel:\s*\{\s*not:\s*"unverified"/);
      expect(src, f).not.toMatch(/p\.status\s*=\s*'approved'/);
    }
    const uses = files.filter((x) => readFileSync(join(dir, x), "utf8").includes("catalog/visibility"));
    expect(uses.length).toBeGreaterThanOrEqual(5);
  });
});

describe("sitemap source", () => {
  it("keyset-chunks public products by id and lists public categories with their slug path", async () => {
    const ctx = await loadVisibility();
    const tree = await loadPublicCategoryTree(ctx);
    const first = await sitemapEntries(ctx, tree, "product", null, 1);
    expect(first).toHaveLength(1);
    const next = await sitemapEntries(ctx, tree, "product", first[0]!.cursor, 1);
    expect(next[0]?.cursor ?? "z").not.toBe(first[0]!.cursor);
    const cats = await sitemapEntries(ctx, tree, "category");
    expect(cats.find((c) => c.id === leaf.slug)).toMatchObject({ path: [root.slug, leaf.slug] });
  });
});
