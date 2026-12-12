// ADR-006 §6 ranking boosts (BR-DISC-20, B-66, approved D-31) behind FF_SEARCH_RANKING_BOOSTS: score × (1 + 0.05
// Verified / 0.07 Verified Exporter / 0.10 Audited) × (1 + 0.1·e^(−age_days/90)). CATL-02 products, CATL-05 suppliers
// and SRCH-01 suggest. Flag off: text relevance only, ties newest first.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@tenzen/db";
import { GET as products } from "../../apps/web/src/app/api/v1/catalog/products/route";
import { GET as suppliers } from "../../apps/web/src/app/api/v1/catalog/suppliers/route";
import { GET as suggest } from "../../apps/web/src/app/api/v1/search/suggest/route";
import { boostFactor, rankSql, tsQuerySql } from "../../apps/web/src/server/services/search/sql";
import { buildSynonymIndex, parseQuery } from "../../apps/web/src/server/services/search/query";
import { call, db, json, type Json } from "./_helpers";
import { withFlag } from "./_products";
import { category, guest, product, supplier, token } from "./_catalog";

afterAll(async () => db.$disconnect());

const T = token();
const DAY = 86_400_000;
const ids: Record<string, string> = {};
const sup: Record<string, string> = {};
const pub: Record<string, string> = {};

beforeAll(async () => {
  const cat = await category({ name: `Boost ${T}` });
  const verified = await supplier({ level: "verified", legalName: `Boostco ${T} Verified Ltd` });
  const audited = await supplier({ level: "audited", legalName: `Boostco ${T} Audited Ltd` });
  sup.verified = verified.publicId;
  sup.audited = audited.publicId;
  // Same text, so the text score ties. Flag off: the newer one (verified) wins the tie-break. Flag on: audited is
  // 1.10 × (1 + 0.1·e^(−1/90)) ≈ 1.209 against verified 1.05 × 1.1 = 1.155.
  const mk = async (key: string, supplierId: string, name: string, ageDays: number) => {
    const r = await product(supplierId, cat.id, { name: `${name} ${T}`, publishedAt: new Date(Date.now() - ageDays * DAY) });
    ids[key] = r.id;
    pub[key] = r.publicId;
  };
  await mk("verifiedNew", verified.id, "Boost basket", 0);
  await mk("auditedOld", audited.id, "Boost basket", 1);
  // Freshness: same supplier, same text; a 1-year-old listing gets almost no freshness boost.
  await mk("fresh", verified.id, "Freshcheck", 2);
  await mk("stale", verified.id, "Freshcheck", 365);
});

const productIds = async (q: string) => {
  const body = await json(await call(products, `/api/v1/catalog/products?q=${encodeURIComponent(q)}&sort=relevance`, { jar: guest() }));
  return (body.items as { id: string }[]).map((i) => i.id);
};

describe("FF_SEARCH_RANKING_BOOSTS (ADR-006 §6, BR-DISC-20)", () => {
  it("flag off: text relevance only, equal scores newest first", async () => {
    await withFlag("FF_SEARCH_RANKING_BOOSTS", false, async () => {
      expect(await productIds(`boost basket ${T}`)).toEqual([pub.verifiedNew, pub.auditedOld]);
    });
  });

  it("flag on: the verification-level boost lifts the Audited supplier's listing above a newer Verified one", async () => {
    await withFlag("FF_SEARCH_RANKING_BOOSTS", true, async () => {
      expect(await productIds(`boost basket ${T}`)).toEqual([pub.auditedOld, pub.verifiedNew]);
    });
  });

  it("flag on: suggest (SRCH-01) uses the same boosted order", async () => {
    await withFlag("FF_SEARCH_RANKING_BOOSTS", true, async () => {
      const body = await json(await call(suggest, `/api/v1/search/suggest?q=${encodeURIComponent(`boost basket ${T}`)}&scope=products`, { jar: guest() }));
      expect((body.products as { id: string }[]).map((p) => p.id)).toEqual([pub.auditedOld, pub.verifiedNew]);
    });
  });

  it("flag on: supplier search (CATL-05) gets the level boost (suppliers have no listing age)", async () => {
    const order = async () => {
      const body = await json(await call(suppliers, `/api/v1/catalog/suppliers?q=${encodeURIComponent(`boostco ${T}`)}`, { jar: guest() }));
      return (body.items as Json[]).map((i) => i.id as string);
    };
    await withFlag("FF_SEARCH_RANKING_BOOSTS", true, async () => {
      expect((await order())[0]).toBe(sup.audited);
    });
  });

  it("the SQL factor equals the ADR-006 formula on real rows (level × freshness, age from the clock)", async () => {
    const parsed = parseQuery(`freshcheck ${T}`, buildSynonymIndex([]));
    const at = new Date();
    const rows = await db.$queryRaw<{ id: string; text: number; boosted: number; published_at: Date; level: string }[]>(Prisma.sql`
      WITH sq AS (SELECT ${tsQuerySql(parsed)} AS tsq)
      SELECT p.id::text AS id, p.published_at, s.verification_level::text AS level,
        ${rankSql(parsed, "p", "search_vector", ["name"])}::float8 AS text,
        ${rankSql(parsed, "p", "search_vector", ["name"], "sq.tsq", { supplier: "s", publishedAt: { row: "p", column: "published_at" }, now: at })}::float8 AS boosted
      FROM products p JOIN supplier_companies s ON s.id = p.supplier_id CROSS JOIN sq
      WHERE p.id = ANY(${[ids.fresh!, ids.stale!]}::uuid[])`);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.text).toBeGreaterThan(0);
      expect(r.boosted / r.text).toBeCloseTo(boostFactor(r.level as "verified", r.published_at, at), 6);
    }
    const fresh = rows.find((r) => r.id === ids.fresh)!;
    const stale = rows.find((r) => r.id === ids.stale)!;
    expect(fresh.text).toBeCloseTo(stale.text, 9);
    expect(fresh.boosted).toBeGreaterThan(stale.boosted);
    await withFlag("FF_SEARCH_RANKING_BOOSTS", true, async () => {
      expect(await productIds(`freshcheck ${T}`)).toEqual([pub.fresh, pub.stale]);
    });
  });
});
