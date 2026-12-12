// B-23 / BR-ORD-26 (approved D-31; FF_SUPPLIER_REVIEWS): supplier_reviews storage and the public rating.
// - Migration 20261212300000_d31_discovery_trust copies the M4 `order.reviewed` audit rows (first per order, rating
//   1-5 only, review id = audit id, author only when the user exists) and is idempotent (ON CONFLICT DO NOTHING).
// - CATL-05 supplier cards and CATL-06 profile carry `rating` { average (1 decimal), count }: null while the flag is
//   off or the supplier has no review. No trust score.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GET as suppliers } from "../../apps/web/src/app/api/v1/catalog/suppliers/route";
import { GET as profile } from "../../apps/web/src/app/api/v1/catalog/suppliers/[supplierId]/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { roundRating, supplierRatings } from "../../apps/web/src/server/services/catalog/ratings";
import { call, createUser, db, json, uniqueEmail, type Json } from "./_helpers";
import { makeBuyerCompany } from "./_buyer";
import { category, guest, product, supplier, token } from "./_catalog";
import { withFlag } from "./_products";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const T = token();
let sup: Awaited<ReturnType<typeof supplier>>;
let unrated: Awaited<ReturnType<typeof supplier>>;
let buyerCo: Awaited<ReturnType<typeof makeBuyerCompany>>;
let author: Awaited<ReturnType<typeof createUser>>;

async function completedOrder(supplierId: string) {
  return db.order.create({
    data: {
      buyerCompanyId: buyerCo.id,
      supplierId,
      createdById: author.id,
      status: "completed",
      subtotalMinor: 10_000n,
      totalMinor: 10_000n,
      completedAt: new Date(),
    },
  });
}

beforeAll(async () => {
  const cat = await category({ name: `Reviews ${T}` });
  sup = await supplier({ level: "verified", legalName: `Ratedco ${T} Ltd` });
  unrated = await supplier({ level: "verified", legalName: `Ratedco ${T} Unrated Ltd` });
  await product(sup.id, cat.id, { name: `Rated item ${T}` });
  await product(unrated.id, cat.id, { name: `Unrated item ${T}` });
  buyerCo = await makeBuyerCompany();
  author = await createUser({ email: uniqueEmail("review-author") });
  // Three reviews: 5, 4, 4 → average 4.333… → 4.3.
  for (const rating of [5, 4, 4]) {
    const o = await completedOrder(sup.id);
    await db.supplierReview.create({
      data: {
        orderId: o.id,
        supplierId: sup.id,
        buyerCompanyId: buyerCo.id,
        authorUserId: author.id,
        rating,
      },
    });
  }
});

const cardsFor = async () => {
  const body = await json(
    await call(suppliers, `/api/v1/catalog/suppliers?q=${encodeURIComponent(`ratedco ${T}`)}`, {
      jar: guest(),
    }),
  );
  return new Map((body.items as Json[]).map((i) => [i.id as string, i]));
};
const profileOf = async (publicId: string) =>
  json(
    await call(profile, `/api/v1/catalog/suppliers/${publicId}`, {
      jar: guest(),
      params: { supplierId: publicId },
    }),
  );

describe("public supplier rating (BR-ORD-26, FF_SUPPLIER_REVIEWS)", () => {
  it("flag off: cards and profile carry rating null", async () => {
    await withFlag("FF_SUPPLIER_REVIEWS", false, async () => {
      const cards = await cardsFor();
      expect(cards.get(sup.publicId)?.rating).toBeNull();
      expect((await profileOf(sup.publicId)).rating).toBeNull();
    });
  });

  it("flag on: average to one decimal and count; null without reviews; no trust score field", async () => {
    await withFlag("FF_SUPPLIER_REVIEWS", true, async () => {
      const cards = await cardsFor();
      expect(cards.get(sup.publicId)?.rating).toEqual({ average: 4.3, count: 3 });
      expect(cards.get(unrated.publicId)?.rating).toBeNull();
      const p = await profileOf(sup.publicId);
      expect(p.rating).toEqual({ average: 4.3, count: 3 });
      expect(JSON.stringify(p)).not.toMatch(/trustScore/i);
    });
  });

  it("supplierRatings is one grouped read and rounds half up", async () => {
    expect(roundRating(4.45)).toBe(4.5);
    expect(roundRating(4.449)).toBe(4.4);
    expect(roundRating(5)).toBe(5);
    expect(
      (await supplierRatings(db, [sup.id, unrated.id], { FF_SUPPLIER_REVIEWS: false })).size,
    ).toBe(0);
    const m = await supplierRatings(db, [sup.id, unrated.id], { FF_SUPPLIER_REVIEWS: true });
    expect([...m.keys()]).toEqual([sup.id]);
  });

  it("the table enforces 1-5 stars and one review per order", async () => {
    const o = await completedOrder(sup.id);
    const data = {
      orderId: o.id,
      supplierId: sup.id,
      buyerCompanyId: buyerCo.id,
      authorUserId: author.id,
    };
    await expect(db.supplierReview.create({ data: { ...data, rating: 6 } })).rejects.toThrow();
    await expect(db.supplierReview.create({ data: { ...data, rating: 0 } })).rejects.toThrow();
    await db.supplierReview.create({ data: { ...data, rating: 3 } });
    await expect(db.supplierReview.create({ data: { ...data, rating: 2 } })).rejects.toThrow();
    await db.supplierReview.delete({ where: { orderId: o.id } });
  });
});

describe("migration copies the M4 audit-row reviews (20261212300000_d31_discovery_trust)", () => {
  /** The migration's data statement, verbatim from the migration file. */
  const copySql = () => {
    const file = readFileSync(
      join(
        __dirname,
        "../../packages/db/prisma/migrations/20261212300000_d31_discovery_trust/migration.sql",
      ),
      "utf8",
    );
    const start = file.indexOf('INSERT INTO "supplier_reviews"');
    expect(start).toBeGreaterThan(0);
    return file.slice(start, file.indexOf(";", start) + 1);
  };

  it("first row per order, review id = audit id, ratings outside 1-5 skipped, missing author null, idempotent", async () => {
    const legacySup = await supplier({ level: "verified" });
    const [o1, o2, o3] = [
      await completedOrder(legacySup.id),
      await completedOrder(legacySup.id),
      await completedOrder(legacySup.id),
    ];
    const t0 = new Date(Date.now() - 60_000);
    const gone = randomUUID(); // an actor id with no users row (user hard-deleted)
    const row = (orderId: string, after: object, actorId: string | null, at: Date) => ({
      id: randomUUID(),
      actorId,
      action: "order.reviewed",
      entityType: "Order",
      entityId: orderId,
      after,
      createdAt: at,
    });
    const first = row(o1.id, { rating: 4, comment: "  Good packing (fictional)  " }, author.id, t0);
    const later = row(
      o1.id,
      { rating: 1, comment: "duplicate" },
      author.id,
      new Date(t0.getTime() + 1000),
    );
    const ghost = row(o2.id, { rating: 2, comment: "" }, gone, t0);
    const bad = row(o3.id, { rating: 9 }, author.id, t0);
    await db.auditLog.createMany({ data: [first, later, ghost, bad] });

    await db.$executeRawUnsafe(copySql());
    await db.$executeRawUnsafe(copySql()); // re-run: no duplicates, no error

    const copied = await db.supplierReview.findMany({
      where: { supplierId: legacySup.id },
      orderBy: { orderId: "asc" },
    });
    expect(copied).toHaveLength(2);
    const r1 = copied.find((r) => r.orderId === o1.id)!;
    expect(r1).toMatchObject({
      id: first.id,
      rating: 4,
      comment: "Good packing (fictional)",
      authorUserId: author.id,
      buyerCompanyId: buyerCo.id,
    });
    expect(r1.createdAt.getTime()).toBe(t0.getTime());
    const r2 = copied.find((r) => r.orderId === o2.id)!;
    expect(r2).toMatchObject({ id: ghost.id, rating: 2, comment: null, authorUserId: null });
    expect(copied.some((r) => r.orderId === o3.id)).toBe(false);
  });
});
