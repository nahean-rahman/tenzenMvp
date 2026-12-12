// CATL-02 product search / listing (T2-10; ADR-006; BR-GEN-17, BR-DISC-01, BR-DISC-05, BR-SUP-01, BR-VER-15,
// BR-PRD-03, BR-CAT-06 off-behaviour, BR-DISC-18 / FF_SUPPLIER_TYPE_BUCKETS, B-23 / FF_SUPPLIER_METRICS).
// Every fixture carries a random token so totals and facets only count this file's rows.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as products } from "../../apps/web/src/app/api/v1/catalog/products/route";
import { resetSynonymCache } from "../../apps/web/src/server/services/search/query";
import { loadFxTable, resetFxCache } from "../../apps/web/src/server/catalog/fx";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { BROWSE_FACETS_TTL_MS, resetBrowseFacetCache } from "../../apps/web/src/server/services/catalog/product-search";
import { call, db, json, type Json } from "./_helpers";
import { withFlag } from "./_products";
import { category, guest, product, supplier, token } from "./_catalog";

afterAll(async () => db.$disconnect());

const T = token();
const SYN_A = `hsnx${randomUUID().slice(0, 6).replace(/[^a-z]/g, "k")}`;
const SYN_B = `jtvw${randomUUID().slice(0, 6).replace(/[^a-z]/g, "k")}`;
/** The shared keyword of every "jute" fixture: a random word with no synonym (the seed's hessian = jute must not apply). */
const JK = `jkxw${randomUUID().slice(0, 6).replace(/[^a-z]/g, "m")}`;
let root: Awaited<ReturnType<typeof category>>;
let leaf: Awaited<ReturnType<typeof category>>;
let hidden: Awaited<ReturnType<typeof category>>;
let underHidden: Awaited<ReturnType<typeof category>>;
let archived: Awaited<ReturnType<typeof category>>;
const ids: Record<string, string> = {};

const search = async (qs: string) => {
  const res = await call(products, `/api/v1/catalog/products?${qs}`, { jar: guest() });
  return { res, body: await json(res) };
};
const names = (b: Json) => (b.items as { name: string }[]).map((i) => i.name);

beforeAll(async () => {
  root = await category({ name: `Root ${T}` });
  leaf = await category({ parentId: root.id, name: `Leaf ${T}` });
  hidden = await category({ parentId: root.id, visibility: "hidden" });
  underHidden = await category({ parentId: hidden.id });
  archived = await category({ parentId: root.id, status: "archived" });

  const verified = await supplier({ level: "verified", division: "Dhaka", district: "Gazipur", companyType: "manufacturer" });
  const exporter = await supplier({ level: "verified_exporter", division: "Khulna", district: "Khulna", companyType: "trader" });
  const audited = await supplier({ level: "audited", division: "Chattogram", district: "Chattogram", companyType: "manufacturer_exporter" });
  const suspended = await supplier({ status: "suspended", level: "verified" });
  const unverified = await supplier({ status: "active", level: "unverified" });
  const pending = await supplier({ status: "pending", level: "unverified" });

  const day = 86_400_000;
  const mk = async (key: string, sup: string, cat: string, over: Parameters<typeof product>[2] = {}) => {
    ids[key] = (await product(sup, cat, { name: `${key} ${T}`, ...over })).id;
  };
  await mk("Jute tote bag", verified.id, leaf.id, {
    keywords: [JK, T], priceMin: 250n, priceMax: 400n, moq: 300, leadTimeDays: 14, certifications: ["GOTS"],
    exportMarkets: ["EU", "US"], incoterms: ["FOB"], stockType: "in_stock", publishedAt: new Date(Date.now() - 3 * day), featured: true,
  });
  await mk("Hessian sack", exporter.id, leaf.id, {
    keywords: [T], priceMin: 12000n, priceMax: 15000n, currency: "BDT", moq: 1000, leadTimeDays: 45, certifications: ["OEKO-TEX"],
    exportMarkets: ["UK"], incoterms: ["CIF", "FOB"], publishedAt: new Date(Date.now() - 2 * day),
  });
  await mk("Cotton tee shirt", audited.id, root.id, {
    keywords: ["t-shirt", T], priceMin: 500n, priceMax: 500n, priceType: "fixed", moq: 100, leadTimeDays: 30,
    exportMarkets: ["US"], incoterms: ["EXW"], publishedAt: new Date(Date.now() - 1 * day),
  });
  await mk("Unpriced rug", verified.id, leaf.id, { keywords: [T], priceMin: null, priceMax: null, moq: 50, leadTimeDays: null, publishedAt: new Date(Date.now() - 4 * day) });
  // Not public: each must stay out of items, totals and every facet.
  await mk("Suspended jute", suspended.id, leaf.id, { keywords: [JK, T] });
  await mk("Unverified jute", unverified.id, leaf.id, { keywords: [JK, T] });
  await mk("Pending supplier jute", pending.id, leaf.id, { keywords: [JK, T] });
  await mk("Draft jute", verified.id, leaf.id, { keywords: [JK, T], status: "draft" });
  await mk("Pending review jute", verified.id, leaf.id, { keywords: [JK, T], status: "pending_review" });
  await mk("Archived jute", verified.id, leaf.id, { keywords: [JK, T], status: "archived" });
  await mk("Deleted jute", verified.id, leaf.id, { keywords: [JK, T], deletedAt: new Date() });
  await mk("Hidden category jute", verified.id, hidden.id, { keywords: [JK, T] });
  await mk("Under hidden jute", verified.id, underHidden.id, { keywords: [JK, T] });
  await mk("Archived category jute", verified.id, archived.id, { keywords: [JK, T] });

  // BR-PRD-03: a pending revision of the public tote never changes what search shows.
  await db.productRevision.create({
    data: { productId: ids["Jute tote bag"]!, revisionNo: 1, status: "pending_review", snapshot: { name: `Revised name ${T}` } },
  });
  // BR-GEN-17 synonym pair (test-only terms that appear in no product name, so the seed list is untouched).
  await db.searchSynonym.create({ data: { term: SYN_A, synonyms: [SYN_B] } });
  await db.product.update({ where: { id: ids["Jute tote bag"]! }, data: { keywords: [JK, T, SYN_B] } });
  resetSynonymCache();
  // A display rate far in the past (any later rate, e.g. the seed's, supersedes it; assertions are rate-independent).
  await db.fxRate.create({ data: { base: "USD", quote: "BDT", rate: "120.00000000", effectiveAt: new Date("2001-01-01T00:00:00Z") } });
  resetFxCache();
});

describe("CATL-02 search and listing", () => {
  it("returns only BR-DISC-05 public products for the token, newest first without q, with page meta", async () => {
    const { res, body } = await search(`category=${root.id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("server-timing")).toMatch(/^app;dur=\d+(\.\d)?$/);
    expect(names(body)).toEqual([`Cotton tee shirt ${T}`, `Hessian sack ${T}`, `Jute tote bag ${T}`, `Unpriced rug ${T}`]);
    expect(body).toMatchObject({ page: 1, pageSize: 24, total: 4, totalPages: 1, query: { q: null, synonymsApplied: [] } });
    expect(body.suggestions).toBeUndefined();
  });

  it("full-text q matches name/keywords and never surfaces suspended, unverified, pending, draft, archived, deleted or hidden-category rows", async () => {
    const { body } = await search(`q=${JK.toUpperCase()}&category=${root.slug}`);
    expect(names(body)).toEqual([`Jute tote bag ${T}`]);
    expect(body.total).toBe(1);
    expect(body.query.q).toBe(JK);
    // The live (approved) name is shown, not the pending revision (BR-PRD-03).
    expect(JSON.stringify(body)).not.toContain(`Revised name ${T}`);
  });

  it("BR-GEN-17 synonyms expand at query time and are echoed in synonymsApplied", async () => {
    const { body } = await search(`q=${SYN_A}`);
    expect(names(body)).toEqual([`Jute tote bag ${T}`]);
    expect(body.query.synonymsApplied).toEqual([SYN_B]);
    // Symmetric: the synonym finds the same product and echoes the term.
    const back = await search(`q=${SYN_B}`);
    expect(names(back.body)).toEqual([`Jute tote bag ${T}`]);
    expect(back.body.query.synonymsApplied).toEqual([SYN_A]);
  });

  it("typo tolerance: a misspelt name matches by trigram word similarity", async () => {
    const { body } = await search(`q=${encodeURIComponent("hesian sack")}&category=${root.id}`);
    expect(names(body)).toContain(`Hessian sack ${T}`);
  });

  it("filters: verification, supplier type, division, district, availability, markets, certifications, lead time, incoterms, MOQ, featured", async () => {
    const c = `category=${root.id}`;
    expect(names((await search(`${c}&verification=audited`)).body)).toEqual([`Cotton tee shirt ${T}`]);
    expect(names((await search(`${c}&verification=audited&verification=verified_exporter`)).body)).toEqual([`Cotton tee shirt ${T}`, `Hessian sack ${T}`]);
    expect(names((await search(`${c}&supplierType=trader`)).body)).toEqual([`Hessian sack ${T}`]);
    expect(names((await search(`${c}&division=Khulna`)).body)).toEqual([`Hessian sack ${T}`]);
    expect(names((await search(`${c}&district=Chattogram`)).body)).toEqual([`Cotton tee shirt ${T}`]);
    expect(names((await search(`${c}&availability=in_stock`)).body)).toEqual([`Jute tote bag ${T}`]);
    expect(names((await search(`${c}&exportMarkets=UK`)).body)).toEqual([`Hessian sack ${T}`]);
    expect(names((await search(`${c}&certifications=GOTS`)).body)).toEqual([`Jute tote bag ${T}`]);
    expect(names((await search(`${c}&leadTimeMax=15`)).body)).toEqual([`Jute tote bag ${T}`]);
    expect(names((await search(`${c}&incoterms=CIF`)).body)).toEqual([`Hessian sack ${T}`]);
    expect(names((await search(`${c}&moqMin=200&moqMax=500`)).body)).toEqual([`Jute tote bag ${T}`]);
    expect(names((await search(`${c}&featured=true`)).body)).toEqual([`Jute tote bag ${T}`]);
    expect(names((await search(`category=${leaf.id}`)).body)).toEqual([`Hessian sack ${T}`, `Jute tote bag ${T}`, `Unpriced rug ${T}`]);
  });

  it("BR-DISC-01: price filter and price sort compare in the display currency with the FX-01 rate; unpriced rows excluded / last", async () => {
    // BDT 120.00 is about USD 1 at any plausible rate, so it is the cheapest; unpriced rows sort last both ways.
    const c = `category=${root.id}`;
    const asc = await search(`${c}&sort=price_asc`);
    expect(names(asc.body)).toEqual([`Hessian sack ${T}`, `Jute tote bag ${T}`, `Cotton tee shirt ${T}`, `Unpriced rug ${T}`]);
    const desc = await search(`${c}&sort=price_desc`);
    expect(names(desc.body)).toEqual([`Cotton tee shirt ${T}`, `Jute tote bag ${T}`, `Hessian sack ${T}`, `Unpriced rug ${T}`]);
    const fx = await loadFxTable();
    const sackUsd = Number(fx.convert(12000n, "BDT", "USD"));
    const sack = asc.body.items[0];
    expect(sack.displayPrice).toMatchObject({ currency: "USD", converted: true, min: { amountMinor: sackUsd, currency: "USD" } });
    expect(sack.priceMin).toEqual({ amountMinor: 12000, currency: "BDT" });
    // A USD bound converts into BDT for the stored BDT row (BR-DISC-01): [sackUsd, sackUsd] matches only the sack.
    expect(names((await search(`${c}&priceMin=${sackUsd}&priceMax=${sackUsd}&currency=USD`)).body)).toEqual([`Hessian sack ${T}`]);
    // In BDT display, the USD tote (250 cents) converts up; its BDT bound still matches.
    const toteBdt = Number(fx.convert(250n, "USD", "BDT"));
    expect(names((await search(`${c}&priceMin=${toteBdt}&priceMax=${toteBdt}&currency=BDT`)).body)).toEqual([`Jute tote bag ${T}`]);
    const usdRange = await search(`${c}&priceMin=200&priceMax=450&currency=USD`);
    expect(names(usdRange.body)).toEqual([`Jute tote bag ${T}`]);
    const anyPrice = await search(`${c}&priceMin=0`);
    expect(names(anyPrice.body)).not.toContain(`Unpriced rug ${T}`);
  });

  it("sorts: moq_asc and newest; relevance without q equals newest", async () => {
    const c = `category=${root.id}`;
    expect(names((await search(`${c}&sort=moq_asc`)).body)).toEqual([`Unpriced rug ${T}`, `Cotton tee shirt ${T}`, `Jute tote bag ${T}`, `Hessian sack ${T}`]);
    const newest = names((await search(`${c}&sort=newest`)).body);
    expect(names((await search(`${c}&sort=relevance`)).body)).toEqual(newest);
  });

  it("numbered pages: pageSize, page past the end answers empty items with the real total", async () => {
    const p1 = await search(`category=${root.id}&pageSize=3&page=1&facets=false`);
    expect(p1.body).toMatchObject({ total: 4, totalPages: 2, pageSize: 3 });
    expect(p1.body.items).toHaveLength(3);
    expect(p1.body.facets).toBeUndefined();
    const p2 = await search(`category=${root.id}&pageSize=3&page=2&facets=false`);
    expect(p2.body.items).toHaveLength(1);
    const past = await search(`category=${root.id}&pageSize=3&page=9&facets=false`);
    expect(past.body).toMatchObject({ items: [], total: 4, page: 9 });
    const pastFacets = await search(`category=${root.id}&pageSize=3&page=9`);
    expect(pastFacets.body).toMatchObject({ items: [], total: 4 });
  });

  it("disjunctive facets in one response: selected group keeps the other values' counts; zero counts omitted unless selected", async () => {
    const { body } = await search(`category=${root.id}&verification=audited`);
    const f = body.facets;
    expect(f.verification).toEqual([
      { value: "verified", label: "Verified", count: 2, selected: false },
      { value: "verified_exporter", label: "Verified Exporter", count: 1, selected: false },
      { value: "audited", label: "Audited Factory", count: 1, selected: true },
    ]);
    // Other groups apply the verification filter: only the audited tee is counted.
    expect(f.exportMarkets).toEqual([{ value: "US", label: "USA", count: 1, selected: false }]);
    expect(f.leadTime).toEqual([
      { value: "30", label: "Up to 30 days", count: 1, selected: false },
      { value: "60", label: "Up to 60 days", count: 1, selected: false },
    ]);
    expect(f.categories).toEqual([]); // the tee sits on the root itself, not in a child
    const all = (await search(`category=${root.id}&exportMarkets=JP`)).body.facets;
    expect(all.exportMarkets).toContainEqual({ value: "JP", label: "Japan", count: 0, selected: true });
    // Hidden / archived children are never facet nodes; the public leaf counts its 3 public products.
    const tree = (await search(`category=${root.id}`)).body.facets.categories;
    expect(tree).toEqual([{ id: leaf.id, slug: leaf.slug, name: leaf.name, count: 3, selected: false, children: [] }]);
    const fx = await loadFxTable();
    expect((await search(`category=${root.id}`)).body.facets.priceRange).toEqual({
      min: { amountMinor: Number(fx.convert(12000n, "BDT", "USD")), currency: "USD" },
      max: { amountMinor: 500, currency: "USD" },
    });
  });

  it("perf S2: with a category selected, every facet count equals the total of the same search filtered by that value", async () => {
    const c = `category=${root.id}`;
    const { body } = await search(c);
    const f = body.facets;
    expect(body.total).toBe(4);
    const groups: [string, string][] = [
      ["verification", "verification"],
      ["division", "division"],
      ["district", "district"],
      ["availability", "availability"],
      ["exportMarkets", "exportMarkets"],
      ["certifications", "certifications"],
      ["incoterms", "incoterms"],
      ["leadTime", "leadTimeMax"],
    ];
    let checked = 0;
    for (const [facet, param] of groups) {
      for (const v of f[facet] as { value: string; count: number }[]) {
        const filtered = await search(`${c}&${param}=${encodeURIComponent(v.value)}&facets=false`);
        expect(filtered.body.total, `${facet}=${v.value}`).toBe(v.count);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
    // Category nodes count their subtree exactly as a search scoped to that node does.
    for (const node of f.categories as { id: string; count: number }[]) {
      expect((await search(`category=${node.id}&facets=false`)).body.total).toBe(node.count);
    }
    // The leaf selected: its own facets count only its 3 public products.
    const leafFacets = (await search(`category=${leaf.id}`)).body.facets;
    expect((leafFacets.verification as { count: number }[]).reduce((n, v) => n + v.count, 0)).toBe(3);
  });

  it("perf S2: browse-all facets (no q, no filter) are reused for BROWSE_FACETS_TTL_MS while items and total stay live", async () => {
    resetBrowseFacetCache();
    try {
      const first = await search("pageSize=1");
      const before = first.body.facets.verification as { value: string; count: number }[];
      const sup = await supplier({ level: "audited" });
      const cat = await category({ name: `Browse ${T}` });
      await product(sup.id, cat.id, { name: `Browse cache ${T}`, keywords: [T] });
      const second = await search("pageSize=1");
      expect(second.body.total).toBe(first.body.total + 1);
      expect(second.body.facets.verification).toEqual(before);
      // A filtered search is never cached.
      expect((await search(`category=${cat.id}`)).body.facets.verification).toEqual([
        { value: "audited", label: "Audited Factory", count: 1, selected: false },
      ]);
      advanceClock(BROWSE_FACETS_TTL_MS + 1);
      const third = await search("pageSize=1");
      const audited = (v: { value: string; count: number }[]) => v.find((x) => x.value === "audited")?.count ?? 0;
      expect(audited(third.body.facets.verification)).toBe(audited(before) + 1);
    } finally {
      resetClock();
      resetBrowseFacetCache();
    }
  });

  it("zero results add suggestions (closest spellings and categories)", async () => {
    const { body } = await search(`q=qqvbnmzx${randomUUID().slice(0, 4).replace(/[^a-z]/g, "q")}`);
    expect(body.total).toBe(0);
    expect(body.suggestions).toMatchObject({ spellings: expect.any(Array), categories: expect.any(Array) });
  });

  it("422: hidden, archived, unknown category; bad page/pageSize; flag-gated values while their flags are off; ranges", async () => {
    for (const qs of [
      `category=${hidden.slug}`,
      `category=${underHidden.id}`,
      `category=${archived.id}`,
      `category=no-such-${randomUUID().slice(0, 6)}`,
      "page=0",
      "page=101",
      "pageSize=49",
      // FF_SUPPLIER_TYPE_BUCKETS on (B-63 (a) approved, D-31): only the three buckets; stored-only values are 422.
      "supplierType=buying_house",
      "moqMin=10&moqMax=5",
      "priceMin=10&priceMax=5",
      "verification=unverified",
      "exportMarkets=DE",
      "leadTimeMax=20",
      "verification=audited&verification=audited",
    ]) {
      const { res, body } = await search(qs);
      expect(res.status, qs).toBe(422);
      expect(body.error.code).toBe("VALIDATION_FAILED");
    }
    // Off (production keeps approved flags off): the four stored types only, so the `exporter` bucket is 422.
    await withFlag("FF_SUPPLIER_TYPE_BUCKETS", false, async () => {
      const { res, body } = await search("supplierType=exporter");
      expect(res.status).toBe(422);
      expect(body.error.code).toBe("VALIDATION_FAILED");
    });
    // Off (production keeps approved flags off, B-23): no metrics, so sorting by response rate is 422.
    await withFlag("FF_SUPPLIER_METRICS", false, async () => {
      const { res, body } = await search("sort=response_rate_desc");
      expect(res.status).toBe(422);
      expect(body.error.code).toBe("VALIDATION_FAILED");
    });
    const { body } = await search(`category=${hidden.slug}`);
    expect(body.error.details.issues[0]).toMatchObject({ path: "category", code: "unknown_category" });
  });

  it("FF_SUPPLIER_TYPE_BUCKETS on: buckets manufacturer / trader / exporter; stored-only values are 422", async () => {
    await withFlag("FF_SUPPLIER_TYPE_BUCKETS", true, async () => {
      const c = `category=${root.id}`;
      expect(names((await search(`${c}&supplierType=exporter`)).body)).toEqual([`Cotton tee shirt ${T}`, `Hessian sack ${T}`]);
      expect(names((await search(`${c}&supplierType=manufacturer`)).body)).toEqual([`Cotton tee shirt ${T}`, `Jute tote bag ${T}`, `Unpriced rug ${T}`]);
      expect((await search(`${c}&supplierType=buying_house`)).res.status).toBe(422);
      const f = (await search(c)).body.facets.supplierType;
      expect(f.map((v: { value: string }) => v.value)).toEqual(["manufacturer", "trader", "exporter"]);
    });
  });

  it("FF_SUPPLIER_METRICS on (approved B-23, D-31): response_rate_desc is accepted", async () => {
    expect((await search(`category=${root.id}&sort=response_rate_desc`)).res.status).toBe(200);
  });

  it("cards carry the contract fields (live version, supplier ref, display price; metrics fields, null until CRON-11 sets them)", async () => {
    const { body } = await search(`q=${JK}&category=${root.id}`);
    const card = body.items[0];
    expect(card).toMatchObject({
      name: `Jute tote bag ${T}`,
      category: { id: leaf.id, slug: leaf.slug, name: leaf.name },
      priceType: "range",
      priceMin: { amountMinor: 250, currency: "USD" },
      displayPrice: { currency: "USD", min: { amountMinor: 250, currency: "USD" }, converted: false },
      moq: 300,
      availability: "in_stock",
      featured: true,
      // FF_SUPPLIER_METRICS on (approved B-23, D-31): the metric fields exist, null while nothing has been computed.
      supplier: { verificationLevel: "verified", metrics: { responseRate: null, avgResponseHours: null, onTimeRate: null }, companyType: "manufacturer" },
    });
    expect(card.id).toMatch(/^PRD-\d+$/);
    expect(card.supplier.id).toMatch(/^SUP-\d+$/);
    // Off (production keeps approved flags off): metrics null, shown as "—".
    await withFlag("FF_SUPPLIER_METRICS", false, async () => {
      const off = await search(`q=${JK}&category=${root.id}`);
      expect(off.body.items[0].supplier.metrics).toBeNull();
    });
  });
});
