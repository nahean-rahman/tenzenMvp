// SAVE-01..03 saved products and suppliers (WF-012, save heart on WF-005/006/009) and RECV-01/02 recently viewed
// (BR-DISC-03; guest merge BR-DISC-19 behind FF_GUEST_RECENTLY_VIEWED, B-63). Permission `account.saved.manage`
// (buyer owner / manager / viewer; supplier-only and staff 403); own rows only and non-public items never returned
// (BR-DISC-02 / BR-DISC-05); audit rows on writes (BR-GEN-07; B-65 open).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as listSaved, POST as save } from "../../apps/web/src/app/api/v1/me/saved-items/route";
import { DELETE as unsave } from "../../apps/web/src/app/api/v1/me/saved-items/[savedItemId]/route";
import { GET as listRecent, POST as record } from "../../apps/web/src/app/api/v1/me/recently-viewed/route";
import { GET as productCards } from "../../apps/web/src/app/api/v1/catalog/product-cards/route";
import { resetFxCache } from "../../apps/web/src/server/catalog/fx";
import { Jar, call, createBuyer, createSupplier, db, json } from "./_helpers";
import { buyerTeam } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";
import { makeCategory } from "./_supplier";
import { product, supplierCo } from "./_discovery";

afterAll(async () => db.$disconnect());

const S = "/api/v1/me/saved-items";
const R = "/api/v1/me/recently-viewed";

const saveIt = (jar: Jar | undefined, itemType: string, itemId: string) => call(save, S, { jar, body: { itemType, itemId } });
const unsaveIt = (jar: Jar | undefined, id: string) => call(unsave, `${S}/${id}`, { jar, method: "DELETE", params: { savedItemId: id } });
const recordView = (jar: Jar | undefined, body: unknown) => call(record, R, { jar, body });
const ids = (body: unknown) => (body as { items: { itemId: string }[] }).items.map((i) => i.itemId);

describe("SAVE-02 save", () => {
  it("owner, manager and viewer save products and suppliers (201, no audit row per BR-GEN-23); a repeat is 200 with the same row", async () => {
    const { owner, manager, viewer } = await buyerTeam();
    const p = await product();
    const s = await supplierCo();
    for (const m of [owner, manager, viewer]) {
      const res = await saveIt(m.jar, "product", p.publicId);
      expect(res.status).toBe(201);
      const body = await json(res);
      expect(body).toMatchObject({ itemType: "product", itemId: p.publicId, product: { id: p.publicId, name: p.name }, supplier: null });
      // BR-GEN-23 (B-65, approved D-31): per-user discovery state, no audit row.
      expect(await db.auditLog.count({ where: { entityId: body.id } })).toBe(0);
      expect(await db.savedItem.findUniqueOrThrow({ where: { id: body.id } })).toMatchObject({ userId: m.id, itemType: "product" });
      const again = await saveIt(m.jar, "product", p.publicId);
      expect(again.status).toBe(200);
      expect((await json(again)).id).toBe(body.id);
      expect(await db.auditLog.count({ where: { entityId: body.id } })).toBe(0);
      const sup = await json(await saveIt(m.jar, "supplier", s.publicId));
      expect(sup).toMatchObject({ itemType: "supplier", itemId: s.publicId, product: null, supplier: { id: s.publicId, verificationLevel: "verified" } });
      expect(sup.supplier).not.toHaveProperty("contactEmail");
    }
    expect(await db.savedItem.count({ where: { itemId: p.id } })).toBe(3);
  });

  it("422 for non-public items (pending, archived, deleted, suspended / unverified / deleted supplier, hidden category), unknown ids and a prefix that does not match the type", async () => {
    const b = await createBuyer("save-422");
    const hidden = await makeCategory({ visibility: "hidden" });
    const underHidden = await makeCategory({ parentId: hidden.id });
    const cases = [
      await product({ state: "pending" }),
      await product({ state: "archived" }),
      await product({ state: "deleted" }),
      await product({ supplierId: (await supplierCo("suspended")).id }),
      await product({ supplierId: (await supplierCo("unverified")).id }),
      await product({ categoryId: underHidden.id }),
    ];
    for (const p of cases) {
      const res = await saveIt(b.jar, "product", p.publicId);
      expect(res.status, p.name).toBe(422);
      expect((await json(res)).error.details.issues[0]).toMatchObject({ path: "itemId", code: "unavailable" });
    }
    for (const state of ["suspended", "unverified", "deleted"] as const) {
      const s = await supplierCo(state);
      expect((await saveIt(b.jar, "supplier", s.publicId)).status, state).toBe(422);
    }
    expect((await saveIt(b.jar, "product", "PRD-99999999")).status).toBe(422);
    const p = await product();
    const mismatch = await saveIt(b.jar, "supplier", p.publicId);
    expect(mismatch.status).toBe(422);
    expect((await json(mismatch)).error.details.issues[0].code).toBe("type_mismatch");
    for (const body of [{}, { itemType: "rfq", itemId: "RFQ-1234" }, { itemType: "product", itemId: "PRD-1" }, { itemType: "product", itemId: p.publicId, x: 1 }]) {
      expect((await call(save, S, { jar: b.jar, body })).status, JSON.stringify(body)).toBe(422);
    }
    expect(await db.savedItem.count({ where: { userId: b.id } })).toBe(0);
  });
});

describe("SAVE-01 list", () => {
  it("own items of the type, newest first, non-public ones hidden (row kept, reappears), counts of visible items, cursor pages", async () => {
    const b = await createBuyer("save-list");
    const other = await createBuyer("save-list-other");
    const supplier = await supplierCo();
    const [p1, p2, p3] = [await product({ supplierId: supplier.id }), await product(), await product()];
    const s1 = await supplierCo();
    for (const p of [p1, p2, p3]) expect((await saveIt(b.jar, "product", p.publicId)).status).toBe(201);
    await saveIt(b.jar, "supplier", s1.publicId);
    await saveIt(other.jar, "product", p1.publicId);

    let body = await json(await call(listSaved, `${S}?itemType=product`, { jar: b.jar }));
    expect(ids(body)).toEqual([p3.publicId, p2.publicId, p1.publicId]);
    expect(body.counts).toEqual({ products: 3, suppliers: 1 });
    expect(body.items[0].product).toMatchObject({ id: p3.publicId, displayPrice: { currency: "USD" }, supplier: { verificationLevel: "verified" } });

    // p2 archived, p1's supplier suspended: both disappear; rows stay.
    await db.product.update({ where: { id: p2.id }, data: { status: "archived", archivedAt: new Date() } });
    await db.supplierCompany.update({ where: { id: supplier.id }, data: { status: "suspended" } });
    body = await json(await call(listSaved, `${S}?itemType=product`, { jar: b.jar }));
    expect(ids(body)).toEqual([p3.publicId]);
    expect(body.counts.products).toBe(1);
    expect(await db.savedItem.count({ where: { userId: b.id, itemType: "product" } })).toBe(3);
    await db.supplierCompany.update({ where: { id: supplier.id }, data: { status: "active" } });
    body = await json(await call(listSaved, `${S}?itemType=product&limit=1`, { jar: b.jar }));
    expect(ids(body)).toEqual([p3.publicId]);
    const page2 = await json(await call(listSaved, `${S}?itemType=product&limit=1&cursor=${body.nextCursor}`, { jar: b.jar }));
    expect(ids(page2)).toEqual([p1.publicId]);
    expect(page2.nextCursor).toBeNull();

    const sups = await json(await call(listSaved, `${S}?itemType=supplier`, { jar: b.jar }));
    expect(ids(sups)).toEqual([s1.publicId]);
    expect(sups.items[0].supplier).toMatchObject({ id: s1.publicId, publicProductCount: 0 });
  });

  it("itemIds returns only the matching saved, visible items (heart state) and ignores pagination", async () => {
    const b = await createBuyer("save-hearts");
    const [p1, p2, p3] = [await product(), await product(), await product()];
    await saveIt(b.jar, "product", p1.publicId);
    await saveIt(b.jar, "product", p2.publicId);
    await db.product.update({ where: { id: p2.id }, data: { deletedAt: new Date() } });
    const qs = [p1, p2, p3].map((p) => `itemIds=${p.publicId}`).join("&");
    const body = await json(await call(listSaved, `${S}?itemType=product&${qs}&limit=1`, { jar: b.jar }));
    expect(ids(body)).toEqual([p1.publicId]);
    expect(body.nextCursor).toBeNull();
  });

  it("display currency converts card prices with FX-01 (BR-DISC-01)", async () => {
    const b = await createBuyer("save-fx");
    const rate = await db.fxRate.create({ data: { base: "USD", quote: "BDT", rate: "120.00000000", effectiveAt: new Date(Date.now() - 60_000), source: "test" } });
    resetFxCache();
    try {
      const p = await product({ priceMinMinor: 1000n });
      await saveIt(b.jar, "product", p.publicId);
      const body = await json(await call(listSaved, `${S}?itemType=product&currency=BDT`, { jar: b.jar }));
      expect(body.items[0].product.displayPrice).toMatchObject({ currency: "BDT", converted: true, fxRate: "120.00000000" });
      expect(body.items[0].product.displayPrice.min).toEqual({ amountMinor: 120000, currency: "BDT" });
      expect(body.items[0].product.priceMin).toEqual({ amountMinor: 1000, currency: "USD" });
    } finally {
      await db.fxRate.delete({ where: { id: rate.id } });
      resetFxCache();
    }
  });

  it("sort=price_asc orders by lowest price (display currency) with unpriced products last; recent is the default (WF-012, review R-3)", async () => {
    const b = await createBuyer("save-sort");
    const rate = await db.fxRate.create({ data: { base: "USD", quote: "BDT", rate: "120.00000000", effectiveAt: new Date(Date.now() - 60_000), source: "test" } });
    resetFxCache();
    try {
      const cheap = await product({ priceMinMinor: 500n });
      const unpriced = await product();
      await db.product.update({ where: { id: unpriced.id }, data: { priceMinMinor: null, priceMaxMinor: null } });
      const dear = await product({ priceMinMinor: 9000n });
      // 1,200.00 BDT at 120 BDT/USD = 10.00 USD: between 5.00 and 90.00 USD in either display currency.
      const bdt = await product({ priceMinMinor: 120000n, currency: "BDT" });
      for (const p of [cheap, unpriced, dear, bdt]) expect((await saveIt(b.jar, "product", p.publicId)).status).toBe(201);

      const recent = await json(await call(listSaved, `${S}?itemType=product`, { jar: b.jar }));
      expect(ids(recent)).toEqual([bdt.publicId, dear.publicId, unpriced.publicId, cheap.publicId]);
      const byPrice = await json(await call(listSaved, `${S}?itemType=product&sort=price_asc`, { jar: b.jar }));
      expect(ids(byPrice)).toEqual([cheap.publicId, bdt.publicId, dear.publicId, unpriced.publicId]);
      expect(byPrice.counts.products).toBe(4);
      const inBdt = await json(await call(listSaved, `${S}?itemType=product&sort=price_asc&currency=BDT`, { jar: b.jar }));
      expect(ids(inBdt)).toEqual([cheap.publicId, bdt.publicId, dear.publicId, unpriced.publicId]);

      // Cursor pages keep the price order.
      const p1 = await json(await call(listSaved, `${S}?itemType=product&sort=price_asc&limit=3`, { jar: b.jar }));
      expect(ids(p1)).toEqual([cheap.publicId, bdt.publicId, dear.publicId]);
      const p2 = await json(await call(listSaved, `${S}?itemType=product&sort=price_asc&limit=3&cursor=${p1.nextCursor}`, { jar: b.jar }));
      expect(ids(p2)).toEqual([unpriced.publicId]);
      expect(p2.nextCursor).toBeNull();

      // Price sort is for products only; unknown sorts are 422.
      expect((await call(listSaved, `${S}?itemType=supplier&sort=price_asc`, { jar: b.jar })).status).toBe(422);
      expect((await call(listSaved, `${S}?itemType=product&sort=price_desc`, { jar: b.jar })).status).toBe(422);
    } finally {
      await db.fxRate.delete({ where: { id: rate.id } });
      resetFxCache();
    }
  });

  it("422 for bad parameters, including ids of the other type", async () => {
    const b = await createBuyer("save-list-422");
    for (const qs of ["", "itemType=rfq", "itemType=product&itemIds=SUP-1001", "itemType=product&itemIds=nope", "itemType=product&limit=0", "itemType=product&cursor=bad", "itemType=product&currency=EUR"]) {
      expect((await call(listSaved, `${S}?${qs}`, { jar: b.jar })).status, qs).toBe(422);
    }
  });
});

describe("SAVE-03 unsave", () => {
  it("removes own saved item without an audit row (BR-GEN-23; also when the item is no longer public); again → 404", async () => {
    const b = await createBuyer("unsave");
    const p = await product();
    const saved = await json(await saveIt(b.jar, "product", p.publicId));
    await db.product.update({ where: { id: p.id }, data: { status: "archived", archivedAt: new Date() } });
    expect((await unsaveIt(b.jar, saved.id)).status).toBe(204);
    expect(await db.savedItem.count({ where: { id: saved.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: saved.id } })).toBe(0);
    expect((await unsaveIt(b.jar, saved.id)).status).toBe(404);
  });

  it("another buyer's saved item, an rfq saved item, an unknown or malformed id is 404 (IDOR)", async () => {
    const owner = await createBuyer("unsave-owner");
    const intruder = await buyerTeam();
    const p = await product();
    const saved = await json(await saveIt(owner.jar, "product", p.publicId));
    for (const m of [intruder.owner, intruder.viewer]) expect((await unsaveIt(m.jar, saved.id)).status).toBe(404);
    expect(await db.savedItem.count({ where: { id: saved.id } })).toBe(1);
    // Other users' rows are not listed either.
    expect(ids(await json(await call(listSaved, `${S}?itemType=product`, { jar: intruder.owner.jar })))).toEqual([]);
    const rfq = await db.savedItem.create({ data: { userId: owner.id, itemType: "rfq", itemId: randomUUID() } });
    expect((await unsaveIt(owner.jar, rfq.id)).status).toBe(404);
    expect((await unsaveIt(owner.jar, randomUUID())).status).toBe(404);
    expect((await unsaveIt(owner.jar, "nope")).status).toBe(404);
  });
});

describe("RECV-02 record a view", () => {
  it("upserts (user, product) with viewed_at = now and writes no audit row (BR-GEN-23)", async () => {
    const { viewer } = await buyerTeam();
    const p = await product();
    expect((await recordView(viewer.jar, { productId: p.publicId })).status).toBe(204);
    const first = await db.recentView.findUniqueOrThrow({ where: { userId_productId: { userId: viewer.id, productId: p.id } } });
    expect((await recordView(viewer.jar, { productId: p.publicId })).status).toBe(204);
    const second = await db.recentView.findUniqueOrThrow({ where: { userId_productId: { userId: viewer.id, productId: p.id } } });
    expect(second.id).toBe(first.id);
    expect(second.viewedAt.getTime()).toBeGreaterThanOrEqual(first.viewedAt.getTime());
    expect(await db.auditLog.count({ where: { entityId: first.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { actorId: viewer.id, action: "recent_view.recorded" } })).toBe(0);
  });

  it("422 `unavailable` for non-public products and unknown ids; nothing recorded", async () => {
    const b = await createBuyer("recv-422");
    for (const p of [await product({ state: "pending" }), await product({ supplierId: (await supplierCo("suspended")).id }), await product({ supplierId: (await supplierCo("unverified")).id })]) {
      const res = await recordView(b.jar, { productId: p.publicId });
      expect(res.status).toBe(422);
      expect((await json(res)).error.details.issues[0]).toMatchObject({ path: "productId", code: "unavailable" });
    }
    expect((await recordView(b.jar, { productId: "PRD-99999998" })).status).toBe(422);
    for (const body of [{}, { productId: "SUP-1001" }, { productId: "PRD-1", x: 1 }]) {
      expect((await recordView(b.jar, body)).status, JSON.stringify(body)).toBe(422);
    }
    expect(await db.recentView.count({ where: { userId: b.id } })).toBe(0);
  });

  it("FF_GUEST_RECENTLY_VIEWED off: the `items` merge is 422", async () => {
    // Off branch kept on purpose: the flag is approved (B-63 (b), D-31) and on outside production, but production
    // keeps it off, where no guest views exist to merge.
    await withFlag("FF_GUEST_RECENTLY_VIEWED", false, async () => {
      const b = await createBuyer("recv-merge-off");
      const p = await product();
      const res = await recordView(b.jar, { items: [{ productId: p.publicId, viewedAt: new Date(Date.now() - 60_000).toISOString() }] });
      expect(res.status).toBe(422);
      expect((await json(res)).error.details.issues[0]).toMatchObject({ path: "items", code: "flag_off" });
      expect(await db.recentView.count({ where: { userId: b.id } })).toBe(0);
    });
  });

  it("FF_GUEST_RECENTLY_VIEWED on: merges up to 10 browser views keeping the later time, skipping non-public products; future times and 11 items are 422", async () => {
    const b = await createBuyer("recv-merge-on");
    const [a, c] = [await product(), await product()];
    const gone = await product({ state: "archived" });
    await withFlag("FF_GUEST_RECENTLY_VIEWED", true, async () => {
      expect((await recordView(b.jar, { productId: a.publicId })).status).toBe(204);
      const stored = await db.recentView.findUniqueOrThrow({ where: { userId_productId: { userId: b.id, productId: a.id } } });
      const older = new Date(stored.viewedAt.getTime() - 3_600_000).toISOString();
      const cAt = new Date(Date.now() - 7_200_000).toISOString();
      const res = await recordView(b.jar, {
        items: [
          { productId: a.publicId, viewedAt: older },
          { productId: c.publicId, viewedAt: new Date(Date.now() - 9_000_000).toISOString() },
          { productId: c.publicId, viewedAt: cAt },
          { productId: gone.publicId, viewedAt: cAt },
        ],
      });
      expect(res.status).toBe(204);
      const rows = await db.recentView.findMany({ where: { userId: b.id } });
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.productId === a.id)!.viewedAt.getTime()).toBe(stored.viewedAt.getTime());
      expect(rows.find((r) => r.productId === c.id)!.viewedAt.toISOString()).toBe(cAt);
      const future = await recordView(b.jar, { items: [{ productId: a.publicId, viewedAt: new Date(Date.now() + 3_600_000).toISOString() }] });
      expect(future.status).toBe(422);
      expect((await json(future)).error.details.issues[0].path).toBe("items.0.viewedAt");
      const eleven = Array.from({ length: 11 }, () => ({ productId: a.publicId, viewedAt: older }));
      expect((await recordView(b.jar, { items: eleven })).status).toBe(422);
    });
  });
});

describe("RECV-01 list", () => {
  it("own views newest first, non-public products skipped (row kept), cursor pages; another user's views never listed", async () => {
    const b = await createBuyer("recv-list");
    const other = await createBuyer("recv-list-other");
    const ps = [await product(), await product(), await product()];
    const base = Date.now() - 10 * 3_600_000;
    for (const [i, p] of ps.entries()) {
      await db.recentView.create({ data: { userId: b.id, productId: p.id, viewedAt: new Date(base + i * 3_600_000) } });
    }
    await db.recentView.create({ data: { userId: other.id, productId: ps[0]!.id } });
    let body = await json(await call(listRecent, R, { jar: b.jar }));
    expect(body.items.map((i: { productId: string }) => i.productId)).toEqual([ps[2]!.publicId, ps[1]!.publicId, ps[0]!.publicId]);
    expect(body.items[0]).toMatchObject({ product: { id: ps[2]!.publicId }, viewedAt: new Date(base + 2 * 3_600_000).toISOString() });
    await db.product.update({ where: { id: ps[1]!.id }, data: { status: "pending_review" } });
    body = await json(await call(listRecent, `${R}?limit=1`, { jar: b.jar }));
    expect(body.items.map((i: { productId: string }) => i.productId)).toEqual([ps[2]!.publicId]);
    const p2 = await json(await call(listRecent, `${R}?limit=1&cursor=${body.nextCursor}`, { jar: b.jar }));
    expect(p2.items.map((i: { productId: string }) => i.productId)).toEqual([ps[0]!.publicId]);
    expect(p2.nextCursor).toBeNull();
    expect(await db.recentView.count({ where: { userId: b.id } })).toBe(3);
    expect((await json(await call(listRecent, R, { jar: other.jar }))).items).toHaveLength(1);
  });

  it("422 for bad parameters", async () => {
    const b = await createBuyer("recv-list-422");
    for (const qs of ["limit=0", "limit=101", "cursor=bad", "currency=EUR"]) {
      expect((await call(listRecent, `${R}?${qs}`, { jar: b.jar })).status, qs).toBe(422);
    }
  });
});

describe("SAVE-01..03 and RECV-01/02 authorization", () => {
  it("401 for guests, 403 for supplier-only and staff accounts, on every operation", async () => {
    const owner = await createBuyer("sr-authz");
    const p = await product();
    const saved = await json(await saveIt(owner.jar, "product", p.publicId));
    const supplier = await createSupplier("sr-supplier");
    const staffer = await staffWith2fa(["super_admin"]);
    const ops = (jar: Jar | undefined) => [
      call(listSaved, `${S}?itemType=product`, { jar }),
      saveIt(jar, "product", p.publicId),
      unsaveIt(jar, saved.id),
      call(listRecent, R, { jar }),
      recordView(jar, { productId: p.publicId }),
    ];
    for (const res of await Promise.all(ops(undefined))) expect(res.status).toBe(401);
    for (const jar of [supplier.jar, staffer.jar]) {
      for (const res of await Promise.all(ops(jar))) expect(res.status).toBe(403);
    }
    expect(await db.savedItem.count({ where: { id: saved.id } })).toBe(1);
  });
});

describe("CATL-12 guest strip cards (BR-DISC-19, FF_GUEST_RECENTLY_VIEWED)", () => {
  const P = "/api/v1/catalog/product-cards";
  const cardsFor = (qs: string, jar: Jar = new Jar()) => call(productCards, `${P}?${qs}`, { jar });

  it("flag off: 404 for everyone (the endpoint does not exist)", async () => {
    // Off branch kept on purpose: approved (B-63 (b), D-31) and on outside production; production keeps it off.
    await withFlag("FF_GUEST_RECENTLY_VIEWED", false, async () => {
      const p = await product();
      const res = await cardsFor(`ids=${p.publicId}`);
      expect(res.status).toBe(404);
    });
  });

  it("flag on: public cards for a guest in the order given; unknown and non-public ids are left out; no write", async () => {
    const [a, c] = [await product(), await product()];
    const gone = await product({ state: "archived" });
    const hidden = await product({ supplierId: (await supplierCo("suspended")).id });
    const views = await db.recentView.count();
    await withFlag("FF_GUEST_RECENTLY_VIEWED", true, async () => {
      const res = await cardsFor([c, gone, a, hidden].map((p) => `ids=${p.publicId}`).join("&") + "&ids=PRD-99999999&currency=BDT");
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body.items.map((i: { id: string }) => i.id)).toEqual([c.publicId, a.publicId]);
      expect(body.items[0]).toMatchObject({ id: c.publicId, name: c.name });
    });
    expect(await db.recentView.count()).toBe(views);
  });

  it("flag on: 422 for more than 10 ids, a repeated id, a non-PRD id or no ids", async () => {
    await withFlag("FF_GUEST_RECENTLY_VIEWED", true, async () => {
      const eleven = Array.from({ length: 11 }, (_, i) => `ids=PRD-${7000 + i}`).join("&");
      expect((await cardsFor(eleven)).status).toBe(422);
      expect((await cardsFor("ids=PRD-7000&ids=PRD-7000")).status).toBe(422);
      expect((await cardsFor("ids=SUP-7000")).status).toBe(422);
      expect((await cardsFor("")).status).toBe(422);
      expect((await cardsFor(Array.from({ length: 10 }, (_, i) => `ids=PRD-${7000 + i}`).join("&"))).status).toBe(200);
    });
  });
});
