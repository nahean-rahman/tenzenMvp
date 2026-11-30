// Security review M2 L-1: the public reads the review found outside the statement timeout now run through `timed()`
// (zero-result spellings, the category tree counts, HELP search), the spelling vocabulary is cached briefly (injectable
// clock), and concurrent category-count reads share one statement without keeping stale counts afterwards.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ sql: [] as string[] }));
vi.mock("../../apps/web/src/server/services/catalog/timed", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../apps/web/src/server/services/catalog/timed")>();
  return {
    timed: (sql: { sql: string }) => {
      spy.sql.push(sql.sql);
      return real.timed(sql as never);
    },
  };
});

const { Prisma } = await import("@tenzen/db");
const realTimed = (await vi.importActual<typeof import("../../apps/web/src/server/services/catalog/timed")>(
  "../../apps/web/src/server/services/catalog/timed",
)).timed;
const { catalogDeps } = await import("../../apps/web/src/server/services/catalog/deps");
const { parseQuery } = await import("../../apps/web/src/server/services/search/query");
const { SPELLING_VOCABULARY_TTL_MS, resetSpellingVocabulary, zeroResultSuggestions } = await import(
  "../../apps/web/src/server/services/catalog/product-search"
);
const { loadPublicCategoryTree } = await import("../../apps/web/src/server/services/catalog/categories");
const { loadVisibility } = await import("../../apps/web/src/server/catalog/visibility");
const { listHelpArticles } = await import("../../apps/web/src/server/services/help");
const { advanceClock, resetClock } = await import("../../apps/web/src/server/clock");
const { db } = await import("./_helpers");
const { category, product, supplier } = await import("./_catalog");

afterAll(async () => {
  resetClock();
  await db.$disconnect();
});
beforeEach(() => {
  spy.sql = [];
});

const word = () => `zq${randomUUID().replace(/[^a-z]/g, "").slice(0, 8)}x`;

describe("L-1 statement timeouts on public reads", () => {
  it("timed() applies the 2 s statement timeout to its statement only", async () => {
    const [row] = await realTimed<{ t: string }[]>(Prisma.sql`SELECT current_setting('statement_timeout') AS t`);
    expect(row!.t).toBe("2s");
    const [after] = await db.$queryRaw<{ t: string }[]>`SELECT current_setting('statement_timeout') AS t`;
    expect(after!.t).not.toBe("2s");
  });

  it("zero-result spellings run under timed() and reuse the keyword vocabulary until the TTL passes", async () => {
    resetSpellingVocabulary();
    const cat = await category();
    const s = await supplier({ level: "verified" });
    const first = word();
    await product(s.id, cat.id, { keywords: [first] });
    const deps = await catalogDeps();
    const typo = (w: string) => parseQuery(`${w.slice(0, -1)}q`, deps.synonyms);

    const a = await zeroResultSuggestions(typo(first), deps);
    expect(a.spellings).toContain(first);
    expect(spy.sql.some((q) => q.includes("unnest(p.keywords)"))).toBe(true);
    expect(spy.sql.some((q) => q.includes("similarity("))).toBe(true);

    // A keyword added now is not in the cached vocabulary; the keyword scan is not repeated.
    const second = word();
    await product(s.id, cat.id, { keywords: [second] });
    spy.sql = [];
    expect((await zeroResultSuggestions(typo(second), deps)).spellings).not.toContain(second);
    expect(spy.sql.some((q) => q.includes("unnest(p.keywords)"))).toBe(false);

    advanceClock(SPELLING_VOCABULARY_TTL_MS + 1000);
    try {
      expect((await zeroResultSuggestions(typo(second), deps)).spellings).toContain(second);
    } finally {
      resetClock();
    }
  });

  it("category tree counts run under timed(); concurrent reads share one statement, later reads see changes", async () => {
    const vis = await loadVisibility();
    const countSql = () => spy.sql.filter((q) => q.includes("GROUP BY p.category_id")).length;
    const [t1, t2, t3] = await Promise.all([
      loadPublicCategoryTree(vis),
      loadPublicCategoryTree(vis),
      loadPublicCategoryTree(vis),
    ]);
    expect(countSql()).toBe(1);
    expect([...t2.byId.values()].map((c) => c.count)).toEqual([...t1.byId.values()].map((c) => c.count));
    expect(t3.roots.length).toBe(t1.roots.length);

    // No cross-request cache: a new public product shows on the next read.
    const cat = await category();
    const s = await supplier({ level: "verified" });
    await product(s.id, cat.id);
    const next = await loadPublicCategoryTree(vis);
    expect(countSql()).toBe(2);
    expect(next.byId.get(cat.id)?.count).toBe(1);
  });

  it("HELP search runs under timed()", async () => {
    const slug = `help-${randomUUID().slice(0, 8)}`;
    const marker = word();
    await db.kbArticle.create({
      data: { slug, title: `Shipping ${marker}`, body: `Fictional answer ${marker}.`, category: "Orders", tags: [], status: "published", publishedAt: new Date() },
    });
    const out = await listHelpArticles({ q: marker, limit: 10 });
    expect(out.items.map((i) => i.slug)).toEqual([slug]);
    expect(spy.sql.some((q) => q.includes("FROM kb_articles"))).toBe(true);
  });
});
