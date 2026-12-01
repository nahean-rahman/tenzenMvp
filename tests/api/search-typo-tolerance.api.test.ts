// ADR-006 §5 typo tolerance (BR-GEN-17) against the REAL seed: CATL-02 products, CATL-05 suppliers and SRCH-01
// suggest find seeded "Jute", "Cotton" and "Leather" rows for common one-letter typos (doubled, missing or extra
// letter), which pg_trgm's default word_similarity_threshold 0.6 missed ("jutte" vs "Jute" scores 4/7 ≈ 0.571).
// Short queries keep the stricter 0.6 so "cat" / "bag" do not explode into "Carton" / "Basket" noise.
// Other files' fixtures share this database, so assertions only look at seeded public IDs (PRD-5xxx/6xxx, SUP-10xx).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as products } from "../../apps/web/src/app/api/v1/catalog/products/route";
import { GET as suppliers } from "../../apps/web/src/app/api/v1/catalog/suppliers/route";
import { GET as suggest } from "../../apps/web/src/app/api/v1/search/suggest/route";
import { resetSynonymCache } from "../../apps/web/src/server/services/search/query";
import { PRODUCTS } from "../../packages/db/seed/data/products";
import { M2_PRODUCTS } from "../../packages/db/seed/data/discovery";
import { call, db, json, type Json } from "./_helpers";
import { category, guest, product, supplier } from "./_catalog";
import { runSeed } from "./db/_helpers";

afterAll(async () => db.$disconnect());

const SEEDED_PRODUCT_IDS = new Set([...PRODUCTS, ...M2_PRODUCTS].map((p) => p.id));
let seededSupplierIds: Set<string>;

beforeAll(async () => {
  runSeed(); // the real seed into this run's database (idempotent)
  resetSynonymCache();
  const rows = await db.supplierCompany.findMany({ where: { publicId: { in: [...new Set([...PRODUCTS, ...M2_PRODUCTS].map((p) => p.supplier))] } }, select: { publicId: true } });
  seededSupplierIds = new Set(rows.map((r) => r.publicId));
}, 180_000);

type Item = { id: string; name: string };
type SupplierItem = { id: string; legalName: string };

/** Every page of a CATL-02 / CATL-05 search (other files' fixtures may push seeded rows past page 1). */
async function allPages<T>(handler: typeof products, path: string, q: string): Promise<{ items: T[]; first: Json }> {
  const items: T[] = [];
  let first: Json | undefined;
  for (let page = 1; page <= 20; page++) {
    const res = await call(handler, `${path}?q=${encodeURIComponent(q)}&pageSize=48&page=${page}&facets=false`, { jar: guest() });
    expect(res.status).toBe(200);
    const body = await json(res);
    first ??= body;
    items.push(...(body.items as T[]));
    if (page >= body.totalPages) break;
  }
  return { items, first: first! };
}

const seededProducts = async (q: string) =>
  (await allPages<Item>(products, "/api/v1/catalog/products", q)).items.filter((i) => SEEDED_PRODUCT_IDS.has(i.id));
const seededSuppliers = async (q: string) =>
  (await allPages<SupplierItem>(suppliers, "/api/v1/catalog/suppliers", q)).items.filter((i) => seededSupplierIds.has(i.id));
const ids = (items: { id: string }[]) => items.map((i) => i.id).sort();

describe("ADR-006 §5 typo tolerance on the seeded catalog (CATL-02)", () => {
  it.each([
    ["jutte", "jute"],
    ["jutee", "jute"],
    ["cottn", "cotton"],
    ["leathr", "leather"],
    ["lether", "leather"],
  ])("%s finds every seeded product whose name contains %s", async (typo, word) => {
    const correct = await seededProducts(word);
    const named = correct.filter((i) => new RegExp(`\\b${word}\\b`, "i").test(i.name));
    expect(named.length, `seeded products named "${word}"`).toBeGreaterThanOrEqual(2);
    const found = await seededProducts(typo);
    expect(ids(found)).toEqual(expect.arrayContaining(ids(named)));
    // No noise: the typo never returns a seeded product that the correct spelling would not.
    expect(ids(correct)).toEqual(expect.arrayContaining(ids(found)));
  });

  it("the typo query is echoed normalised and the trigram threshold does not leak to later statements on the pool", async () => {
    const { first } = await allPages<Item>(products, "/api/v1/catalog/products", "  JUTTE ");
    expect(first.query.q).toBe("jutte");
    expect(first.total).toBeGreaterThan(0);
    // set_config(..., true) is transaction-local: a plain statement afterwards sees pg_trgm's default again.
    const [row] = await db.$queryRaw<{ t: string }[]>`SELECT current_setting('pg_trgm.word_similarity_threshold', true) AS t`;
    expect(row?.t ?? "0.6").toBe("0.6");
  });

  it("short and unrelated queries do not explode into noise", async () => {
    // 3-character queries keep 0.6: "cat" must not pull in Carton / Card, "bag" must not pull in Basket.
    for (const i of await seededProducts("cat")) expect(i.name).not.toMatch(/carton|card/i);
    for (const i of await seededProducts("bag")) expect(i.name).not.toMatch(/basket/i);
    // Gibberish and two-character queries find nothing seeded.
    expect(await seededProducts("xqzv")).toEqual([]);
    expect(await seededProducts("qz")).toEqual([]);
    // A real but unrelated 4+ letter word does not match jute / cotton / leather names.
    for (const i of await seededProducts("bolts")) expect(i.name).not.toMatch(/jute|cotton|leather/i);
  });
});

describe("ADR-006 §5 typo tolerance on seeded suppliers (CATL-05)", () => {
  it("jutte finds Rupsha Jute Mills; lether finds Padma Leather Crafts", async () => {
    const jute = await seededSuppliers("jutte");
    expect(jute.map((s) => s.legalName)).toContain("Rupsha Jute Mills Ltd.");
    for (const s of jute) expect(s.legalName).toMatch(/jute/i);
    const leather = await seededSuppliers("lether");
    expect(leather.map((s) => s.legalName)).toContain("Padma Leather Crafts");
  });
});

describe("ADR-006 §5 typo tolerance in SRCH-01 suggest", () => {
  it("jutte suggests seeded jute products and the jute supplier; totals equal CATL-02 / CATL-05", async () => {
    const res = await call(suggest, `/api/v1/search/suggest?q=jutte&limit=10`, { jar: guest() });
    expect(res.status).toBe(200);
    const body = await json(res);
    const p = (body.products as Item[]).filter((i) => SEEDED_PRODUCT_IDS.has(i.id));
    const s = (body.suppliers as SupplierItem[]).filter((i) => seededSupplierIds.has(i.id));
    expect(p.length).toBeGreaterThan(0);
    for (const i of p) expect(i.name).toMatch(/jute/i);
    expect(s.map((i) => i.id)).toContain("SUP-1001");
    const cp = await call(products, `/api/v1/catalog/products?q=jutte&facets=false`, { jar: guest() });
    const cs = await call(suppliers, `/api/v1/catalog/suppliers?q=jutte&facets=false`, { jar: guest() });
    expect(body.totals).toEqual({ products: (await json(cp)).total, suppliers: (await json(cs)).total });
  });
});

describe("ADR-006 §5 multi-word typo stays precise (WF-003 'hesian sack')", () => {
  it("finds the Hessian Sack, not the jute tote or the cotton polo of the same supplier; one exact word cannot carry an unrelated one", async () => {
    const letters = "bcdfghjkmnpqrstvwxz";
    const tok = `zq${Array.from({ length: 8 }, () => letters[Math.floor(Math.random() * letters.length)]).join("")}`;
    const district = `E2E ${tok}`;
    const cat = await category({ name: `Typo ${tok}` });
    const sup = await supplier({ legalName: `${tok} main Exports Ltd (fictional)`, district, division: "Khulna" });
    const mk = (name: string, description: string) => product(sup.id, cat.id, { name: `${tok} ${name} (fictional)`, description });
    const [tote, sack, polo] = [
      await mk("Natural Jute Tote", "Laminated jute tote with cotton handles."),
      await mk("Hessian Sack", "Heavy hessian sack for grain."),
      await mk("Cotton Polo", "Pique cotton polo shirt."),
    ];
    const find = async (q: string) => {
      const res = await call(products, `/api/v1/catalog/products?${new URLSearchParams({ q, district })}`, { jar: guest() });
      expect(res.status).toBe(200);
      return ((await json(res)).items as Item[]).map((i) => i.id).sort();
    };
    expect(await find("hesian sack")).toEqual([sack.publicId]);
    // Every word must match on its own: the exact token alone must not carry "hessian" (whole-query word similarity
    // of "<tok> hessian" vs "<tok> Cotton Polo" is ≈ 0.58). The tote is found through the seeded synonym jute.
    expect(await find(`${tok} hessian`)).toEqual([sack.publicId, tote.publicId].sort());
    expect(await find(`${tok} hesian`)).toContain(sack.publicId);
    // A typo next to the exact token: found by the per-word arm. (The whole-query arm at 0.6 may also admit the
    // token's other rows here, as the original ADR-006 rule did; that is what keeps "bravo brnad" working.)
    expect(await find(`${tok} cottn`)).toContain(polo.publicId);
    expect(await find(`${tok} of jutte`)).toEqual([tote.publicId]);
  });
});

describe("ADR-006 §5 every word must match, also in the whole-query arm (QA M2 B2 re-opened)", () => {
  const letters = "bcdfghjkmnpqrstvwxz";
  const token = (n: number) => Array.from({ length: n }, () => letters[Math.floor(Math.random() * letters.length)]).join("");

  it("a 16-letter exact token cannot carry an unrelated word: '<tok> hessian' never returns the token's Cotton Polo", async () => {
    const tok = `zq${token(14)}`; // 16 letters
    const district = `E2E ${tok}`;
    const cat = await category({ name: `Long ${tok}` });
    const sup = await supplier({ legalName: `${tok} main Exports Ltd (fictional)`, district, division: "Khulna" });
    const mk = (name: string, description: string) => product(sup.id, cat.id, { name: `${tok} ${name} (fictional)`, description });
    const [tote, sack, polo] = [
      await mk("Natural Jute Tote", "Laminated jute tote with cotton handles."),
      await mk("Hessian Sack", "Heavy hessian sack for grain."),
      await mk("Cotton Polo", "Pique cotton polo shirt."),
    ];
    // pg_trgm: the whole query scores 0.680 against the polo's name (above the 0.6 phrase threshold) while "hessian"
    // scores 0.000 there; the per-word floor (TRIGRAM_PHRASE_WORD_FLOOR 0.3) keeps the polo out.
    const { whole, word } = (await db.$queryRaw<{ whole: number; word: number }[]>`
      SELECT word_similarity(${`${tok} hessian`}, ${polo.name})::float8 AS whole, word_similarity('hessian', ${polo.name})::float8 AS word`)[0]!;
    expect(whole).toBeGreaterThanOrEqual(0.6);
    expect(word).toBeLessThan(0.3);
    const res = await call(products, `/api/v1/catalog/products?${new URLSearchParams({ q: `${tok} hessian`, district })}`, { jar: guest() });
    expect(res.status).toBe(200);
    const ids = ((await json(res)).items as Item[]).map((i) => i.id).sort();
    expect(ids).not.toContain(polo.publicId);
    // The sack directly and the tote through the seeded synonym (hessian = jute).
    expect(ids).toEqual([sack.publicId, tote.publicId].sort());
  });

  it("a transposed word anchored by an exact one still matches through the whole-query arm ('bravo brnad' → Bravo Brand)", async () => {
    const tok = `zq${token(14)}`;
    const district = `E2E ${tok}`;
    const cat = await category({ name: `Brand ${tok}` });
    const sup = await supplier({ legalName: `${tok} brand Exports Ltd (fictional)`, district, division: "Khulna" });
    const brand = await product(sup.id, cat.id, { name: "Bravo Brand Jute Tote (fictional)", description: "Branded tote." });
    const other = await product(sup.id, cat.id, { name: "Bravo Cotton Polo (fictional)", description: "Pique polo." });
    // pg_trgm: "brnad" is 0.333 against the name (below the per-word 0.5, above the 0.3 floor); the whole query 0.600.
    const { whole, word } = (await db.$queryRaw<{ whole: number; word: number }[]>`
      SELECT word_similarity('bravo brnad', ${brand.name})::float8 AS whole, word_similarity('brnad', ${brand.name})::float8 AS word`)[0]!;
    expect(whole).toBeGreaterThanOrEqual(0.6);
    expect(word).toBeGreaterThanOrEqual(0.3);
    expect(word).toBeLessThan(0.5);
    const res = await call(products, `/api/v1/catalog/products?${new URLSearchParams({ q: "bravo brnad", district })}`, { jar: guest() });
    expect(res.status).toBe(200);
    const ids = ((await json(res)).items as Item[]).map((i) => i.id);
    expect(ids).toContain(brand.publicId);
    // "Bravo Cotton Polo" is also returned, before and after the B2 fix: "brnad" shares only its "br" start with both
    // names (0.333 each), and the whole query clears 0.6 on "bravo". A transposition this short cannot tell them apart;
    // the floor only stops a word with nothing in common with the name (the "hessian" case above, 0.000).
    expect(ids).toEqual(expect.arrayContaining([brand.publicId, other.publicId]));
  });
});
