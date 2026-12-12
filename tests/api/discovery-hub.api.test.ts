// D-10 discovery hub: CATL-10 list collections, CATL-08 collection (WF-010, FF_COLLECTIONS, BR-DISC-15) and CATL-09
// featured and trending suppliers (WF-011, FF_FEATURED_SUPPLIERS_HUB, BR-DISC-16). Proposed rules (B-62); flags on
// outside production. Every list passes the BR-DISC-05 predicate: suspended, unverified, deleted, non-approved and
// hidden-category records never appear.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as listCollections } from "../../apps/web/src/app/api/v1/catalog/collections/route";
import { GET as getCollection } from "../../apps/web/src/app/api/v1/catalog/collections/[slug]/route";
import { GET as hub } from "../../apps/web/src/app/api/v1/catalog/featured-suppliers/route";
import { call, createBuyer, db, json } from "./_helpers";
import { withFlag } from "./_products";
import { makeCategory } from "./_supplier";
import { product, supplierCo } from "./_discovery";

afterAll(async () => db.$disconnect());

const C = "/api/v1/catalog/collections";
const H = "/api/v1/catalog/featured-suppliers";
const DAY = 86_400_000;

async function collection(over: { status?: "draft" | "published" | "archived"; position?: number; startsAt?: Date | null; endsAt?: Date | null; productIds?: string[]; bannerUrl?: string } = {}) {
  const slug = `col-${randomUUID().slice(0, 8)}`;
  const c = await db.collection.create({
    data: {
      slug,
      title: `Collection ${slug}`,
      description: "Fictional test collection.",
      bannerUrl: over.bannerUrl ?? "/sample/jute-products.svg",
      status: over.status ?? "published",
      position: over.position ?? 1000,
      startsAt: over.startsAt ?? null,
      endsAt: over.endsAt ?? null,
    },
  });
  for (const [i, productId] of (over.productIds ?? []).entries()) {
    await db.collectionItem.create({ data: { collectionId: c.id, productId, position: i } });
  }
  return c;
}

const getOne = (slug: string, qs = "") => call(getCollection, `${C}/${slug}${qs}`, { params: { slug } });

describe("CATL-10 list collections", () => {
  it("published, in-window collections with public items, by position then title, public item counts; no-store", async () => {
    const p1 = await product();
    const p2 = await product();
    const hidden = await product({ state: "pending" });
    const a = await collection({ position: 1001, productIds: [p1.id, hidden.id] });
    const b = await collection({ position: 1000, productIds: [p1.id, p2.id] });
    const draft = await collection({ status: "draft", productIds: [p1.id] });
    const archived = await collection({ status: "archived", productIds: [p1.id] });
    const future = await collection({ startsAt: new Date(Date.now() + DAY), productIds: [p1.id] });
    const ended = await collection({ endsAt: new Date(Date.now() - 1000), productIds: [p1.id] });
    const inWindow = await collection({ position: 1002, startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + DAY), productIds: [p2.id] });
    const empty = await collection({ productIds: [hidden.id] });

    const res = await call(listCollections, C);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const items = (await json(res)).items as { slug: string; productCount: number }[];
    const slugs = items.map((i) => i.slug);
    const mine = slugs.filter((s) => [a.slug, b.slug, inWindow.slug].includes(s));
    expect(mine).toEqual([b.slug, a.slug, inWindow.slug]);
    for (const c of [draft, archived, future, ended, empty]) expect(slugs).not.toContain(c.slug);
    expect(items.find((i) => i.slug === a.slug)).toMatchObject({ title: a.title, productCount: 1, bannerUrl: "/sample/jute-products.svg", startsAt: null, endsAt: null });
    expect(items.find((i) => i.slug === b.slug)!.productCount).toBe(2);
  });

  it("FF_COLLECTIONS off: 404", async () => {
    await withFlag("FF_COLLECTIONS", false, async () => {
      const res = await call(listCollections, C);
      expect(res.status).toBe(404);
      expect((await json(res)).error.code).toBe("NOT_FOUND");
    });
  });
});

describe("CATL-08 collection", () => {
  it("serves public products in position order (non-public skipped, not gaps), numbered pages, and up to 4 other collections", async () => {
    const supplier = await supplierCo();
    const suspended = await supplierCo("suspended");
    const unverified = await supplierCo("unverified");
    const hiddenCat = await makeCategory({ visibility: "hidden" });
    const visible = [await product({ supplierId: supplier.id }), await product(), await product()];
    const blocked = [
      await product({ supplierId: suspended.id }),
      await product({ supplierId: unverified.id }),
      await product({ state: "archived" }),
      await product({ state: "deleted" }),
      await product({ categoryId: hiddenCat.id }),
    ];
    const c = await collection({ productIds: [visible[0]!.id, blocked[0]!.id, visible[1]!.id, ...blocked.slice(1).map((p) => p.id), visible[2]!.id] });
    const other = await collection({ position: -1, productIds: [visible[0]!.id] });

    const res = await getOne(c.slug);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json(res);
    expect(body).toMatchObject({ slug: c.slug, title: c.title, productCount: 3, page: 1, pageSize: 24, total: 3, totalPages: 1 });
    expect(body.items.map((p: { id: string }) => p.id)).toEqual(visible.map((p) => p.publicId));
    expect(body.items[0]).toMatchObject({ supplier: { id: supplier.publicId }, displayPrice: { currency: "USD" } });
    expect(body.more.length).toBeLessThanOrEqual(4);
    expect(body.more.map((m: { slug: string }) => m.slug)).toContain(other.slug);
    expect(body.more.map((m: { slug: string }) => m.slug)).not.toContain(c.slug);

    const p2 = await json(await getOne(c.slug, "?page=2&pageSize=2"));
    expect(p2).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    expect(p2.items.map((p: { id: string }) => p.id)).toEqual([visible[2]!.publicId]);
    const past = await json(await getOne(c.slug, "?page=9&pageSize=2"));
    expect(past).toMatchObject({ items: [], total: 3 });

    // Suspending the supplier removes its product on the next request (BR-SUP-01).
    await db.supplierCompany.update({ where: { id: supplier.id }, data: { status: "suspended" } });
    expect((await json(await getOne(c.slug))).items.map((p: { id: string }) => p.id)).toEqual([visible[1]!.publicId, visible[2]!.publicId]);
  });

  it("404 for draft, archived, out-of-window, unknown and malformed slugs; a served collection without public items is an empty page", async () => {
    const p = await product();
    for (const over of [{ status: "draft" as const }, { status: "archived" as const }, { startsAt: new Date(Date.now() + DAY) }, { endsAt: new Date(Date.now() - DAY) }]) {
      const c = await collection({ ...over, productIds: [p.id] });
      expect((await getOne(c.slug)).status, JSON.stringify(over)).toBe(404);
    }
    expect((await getOne("no-such-collection")).status).toBe(404);
    expect((await getOne("Bad Slug")).status).toBe(404);
    const empty = await collection({ productIds: [(await product({ state: "pending" })).id] });
    expect(await json(await getOne(empty.slug))).toMatchObject({ items: [], total: 0, productCount: 0, totalPages: 0 });
  });

  it("422 for bad page parameters; FF_COLLECTIONS off → 404", async () => {
    const c = await collection({ productIds: [(await product()).id] });
    for (const qs of ["?page=0", "?page=101", "?pageSize=49", "?currency=EUR"]) {
      expect((await getOne(c.slug, qs)).status, qs).toBe(422);
    }
    await withFlag("FF_COLLECTIONS", false, async () => {
      expect((await getOne(c.slug)).status).toBe(404);
    });
  });
});

describe("CATL-09 featured and trending suppliers", () => {
  async function inquiries(supplierId: string, daysAgo: number[]) {
    const buyer = await createBuyer("hub-inq");
    for (const d of daysAgo) {
      await db.inquiry.create({
        data: { buyerCompanyId: buyer.company.id, supplierId, createdById: buyer.id, createdAt: new Date(Date.now() - d * DAY) },
      });
    }
  }

  it("featured: public featured suppliers by position then newest featured; trending: inquiries in 30 days with the change vs the previous 30", async () => {
    const cat = await makeCategory();
    const inCat = async (state: Parameters<typeof supplierCo>[0], over: Parameters<typeof supplierCo>[1] = {}) => {
      const s = await supplierCo(state, over);
      await product({ supplierId: s.id, categoryId: cat.id });
      return s;
    };
    const f2 = await inCat("listable", { featured: true, featuredPosition: 2 });
    const f1 = await inCat("listable", { featured: true, featuredPosition: 1 });
    const fNoPosOld = await inCat("listable", { featured: true, featuredAt: new Date(Date.now() - 5 * DAY) });
    const fNoPosNew = await inCat("listable", { featured: true, featuredAt: new Date(Date.now() - DAY) });
    const fSuspended = await inCat("suspended", { featured: true, featuredPosition: 1 });
    const fUnverified = await inCat("unverified", { featured: true, featuredPosition: 1 });
    const notFeatured = await inCat("listable");
    const elsewhere = await supplierCo("listable", { featured: true, featuredPosition: 1 });

    const hot = await inCat("listable");
    const rising = await inCat("listable");
    const fresh = await inCat("listable");
    const quiet = await inCat("listable");
    const suspendedHot = await inCat("suspended");
    await inquiries(hot.id, [1, 2, 3, 4, 40, 45]);
    await inquiries(rising.id, [1, 2, 50]);
    await inquiries(fresh.id, [5]);
    await inquiries(quiet.id, [35, 40]);
    await inquiries(suspendedHot.id, [1, 1, 1, 1, 1, 1, 1]);
    await inquiries(elsewhere.id, [1, 1, 1, 1, 1, 1, 1, 1]);

    const res = await call(hub, `${H}?category=${cat.slug}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json(res);
    expect(body.featured.map((s: { id: string }) => s.id)).toEqual([f1.publicId, f2.publicId, fNoPosNew.publicId, fNoPosOld.publicId]);
    for (const s of [fSuspended, fUnverified, notFeatured, elsewhere]) {
      expect(body.featured.map((x: { id: string }) => x.id)).not.toContain(s.publicId);
    }
    // FF_SUPPLIER_METRICS on (approved B-23, D-31): the metric fields exist, null until CRON-11 computes them.
    expect(body.featured[0]).toMatchObject({
      verificationLevel: "verified",
      publicProductCount: 1,
      metrics: { responseRate: null, avgResponseHours: null, onTimeRate: null },
    });
    expect(body.trending).toEqual([
      expect.objectContaining({ supplier: expect.objectContaining({ id: hot.publicId }), inquiries30d: 4, inquiriesPrevious30d: 2, trendPercent: 100 }),
      expect.objectContaining({ supplier: expect.objectContaining({ id: rising.publicId }), inquiries30d: 2, inquiriesPrevious30d: 1, trendPercent: 100 }),
      expect.objectContaining({ supplier: expect.objectContaining({ id: fresh.publicId }), inquiries30d: 1, inquiriesPrevious30d: 0, trendPercent: null }),
    ]);

    const limited = await json(await call(hub, `${H}?category=${cat.id}&limit=1`));
    expect(limited.featured.map((s: { id: string }) => s.id)).toEqual([f1.publicId]);
    expect(limited.trending).toHaveLength(1);
  });

  it("trending is empty until inquiries exist (WF-011 empty state)", async () => {
    const cat = await makeCategory();
    const s = await supplierCo("listable", { featured: true });
    await product({ supplierId: s.id, categoryId: cat.id });
    const body = await json(await call(hub, `${H}?category=${cat.slug}`));
    expect(body.trending).toEqual([]);
    expect(body.featured.map((x: { id: string }) => x.id)).toEqual([s.publicId]);
  });

  it("422 for an unknown or hidden category and a bad limit; FF_FEATURED_SUPPLIERS_HUB off → 404", async () => {
    const hidden = await makeCategory({ visibility: "hidden" });
    for (const qs of ["category=no-such-cat", `category=${hidden.slug}`, "limit=0", "limit=25"]) {
      expect((await call(hub, `${H}?${qs}`)).status, qs).toBe(422);
    }
    expect((await call(hub, H)).status).toBe(200);
    await withFlag("FF_FEATURED_SUPPLIERS_HUB", false, async () => {
      expect((await call(hub, H)).status).toBe(404);
    });
  });
});
