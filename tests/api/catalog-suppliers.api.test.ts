// CATL-05 supplier discovery (T2-10; ADR-006; spec 04 §4; BR-DISC-05, BR-VER-15, BR-SUP-01, BR-ACC-10, BR-DISC-18,
// B-23). Fixtures carry a random token; assertions filter on it so other files' rows never count.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as suppliers } from "../../apps/web/src/app/api/v1/catalog/suppliers/route";
import { now } from "../../apps/web/src/server/clock";
import { call, db, json, type Json } from "./_helpers";
import { withFlag } from "./_products";
import { category, guest, product, supplier, token } from "./_catalog";

afterAll(async () => db.$disconnect());

const T = token();
let root: Awaited<ReturnType<typeof category>>;
let leaf: Awaited<ReturnType<typeof category>>;
const S: Record<string, Awaited<ReturnType<typeof supplier>>> = {};
const year = now().getUTCFullYear();

const search = async (qs: string) => {
  const res = await call(suppliers, `/api/v1/catalog/suppliers?${qs}`, { jar: guest() });
  return { res, body: await json(res) };
};
const names = (b: Json) => (b.items as { legalName: string }[]).map((i) => i.legalName.replace(` ${T}`, ""));

beforeAll(async () => {
  root = await category({ name: `Root ${T}` });
  leaf = await category({ parentId: root.id, name: `Leaf ${T}` });
  const mk = async (key: string, over: Parameters<typeof supplier>[0]) => {
    S[key] = await supplier({ legalName: `${key} ${T}`, mainProducts: [T], ...over });
  };
  await mk("Alpha Jute", { level: "audited", companyType: "manufacturer", division: "Khulna", district: "Khulna", establishedYear: year - 12, employeeRange: "201-500", exportMarkets: ["EU", "UK"], certifications: ["GOTS"], mainCategories: [leaf.id] });
  await mk("Bravo Knit", { level: "verified", companyType: "trader", division: "Dhaka", district: "Gazipur", area: "Tongi", establishedYear: year - 4, employeeRange: "51-200", exportMarkets: ["US"], brandName: "Bravo Brand" });
  await mk("Charlie Leather", { level: "verified_exporter", companyType: "buying_house", division: "Dhaka", district: "Savar", establishedYear: year - 2, exportMarkets: ["JP"] });
  await mk("Suspended Co", { status: "suspended" });
  await mk("Unverified Co", { level: "unverified" });
  await mk("Pending Co", { status: "pending", level: "unverified" });
  await mk("Deleted Co", { deletedAt: new Date() });
  // Bravo has a public product in the leaf; Charlie only a draft there.
  await product(S["Bravo Knit"]!.id, leaf.id, { name: `Bravo tee ${T}` });
  await product(S["Charlie Leather"]!.id, leaf.id, { name: `Charlie draft ${T}`, status: "draft" });
});

describe("CATL-05 supplier discovery", () => {
  it("lists listable suppliers only (never suspended, unverified, pending or deleted), name A→Z without q, no contact details", async () => {
    const { res, body } = await search(`q=${T}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(names(body).sort()).toEqual(["Alpha Jute", "Bravo Knit", "Charlie Leather"]);
    expect(body.total).toBe(3);
    const text = JSON.stringify(body);
    for (const secret of ["+8801700000000", "contact.", "Rahim Fictional", "website"]) expect(text).not.toContain(secret);
    const card = body.items.find((i: { legalName: string }) => i.legalName.startsWith("Bravo"));
    expect(card).toMatchObject({ name: "Bravo Brand", verificationLevel: "verified", companyType: "trader", area: "Tongi", yearsInBusiness: 4, publicProductCount: 1 });
    // FF_SUPPLIER_METRICS on (approved B-23, D-31): the metric fields exist, null until CRON-11 computes them.
    expect(card.metrics).toEqual({ responseRate: null, avgResponseHours: null, onTimeRate: null });
    expect(card.productThumbnails).toEqual([expect.objectContaining({ name: `Bravo tee ${T}` })]);
  });

  it("filters: verification, type, division, district, area, category (main or public product), markets, certifications, years, employees", async () => {
    const q = `q=${T}`;
    expect(names((await search(`${q}&verification=audited`)).body)).toEqual(["Alpha Jute"]);
    // FF_SUPPLIER_TYPE_BUCKETS on (B-63 (a) approved, D-31): Trader = trader + buying_house.
    expect(names((await search(`${q}&supplierType=trader`)).body).sort()).toEqual(["Bravo Knit", "Charlie Leather"]);
    // Off (production keeps approved flags off): the stored type only.
    await withFlag("FF_SUPPLIER_TYPE_BUCKETS", false, async () => {
      expect(names((await search(`${q}&supplierType=trader`)).body)).toEqual(["Bravo Knit"]);
    });
    expect(names((await search(`${q}&division=Khulna`)).body)).toEqual(["Alpha Jute"]);
    expect(names((await search(`${q}&district=Savar`)).body)).toEqual(["Charlie Leather"]);
    expect(names((await search(`${q}&area=Tongi`)).body)).toEqual(["Bravo Knit"]);
    expect(names((await search(`${q}&category=${root.slug}`)).body).sort()).toEqual(["Alpha Jute", "Bravo Knit"]);
    expect(names((await search(`${q}&exportMarkets=UK`)).body)).toEqual(["Alpha Jute"]);
    expect(names((await search(`${q}&certifications=GOTS`)).body)).toEqual(["Alpha Jute"]);
    expect(names((await search(`${q}&yearsInBusiness=10%2B`)).body)).toEqual(["Alpha Jute"]);
    expect(names((await search(`${q}&yearsInBusiness=3-5`)).body)).toEqual(["Bravo Knit"]);
    expect(names((await search(`${q}&yearsInBusiness=1-3`)).body)).toEqual(["Charlie Leather"]);
    expect(names((await search(`${q}&employeeRange=201-500`)).body)).toEqual(["Alpha Jute"]);
  });

  it("sorts: years_desc (oldest first); disjunctive facets with labels; category facet counts each supplier once", async () => {
    expect(names((await search(`q=${T}&sort=years_desc`)).body)).toEqual(["Alpha Jute", "Bravo Knit", "Charlie Leather"]);
    const f = (await search(`q=${T}&verification=audited`)).body.facets;
    expect(f.verification).toEqual([
      { value: "verified", label: "Verified", count: 1, selected: false },
      { value: "verified_exporter", label: "Verified Exporter", count: 1, selected: false },
      { value: "audited", label: "Audited Factory", count: 1, selected: true },
    ]);
    expect(f.yearsInBusiness).toEqual([{ value: "10+", label: "10+ years", count: 1, selected: false }]);
    const all = (await search(`q=${T}`)).body.facets;
    const rootNode = all.categories.find((c: { id: string }) => c.id === root.id);
    expect(rootNode).toMatchObject({ count: 2, children: [{ id: leaf.id, count: 2 }] });
  });

  it("numbered pages and past-the-end pages", async () => {
    const p = await search(`q=${T}&pageSize=2&page=2&facets=false`);
    expect(p.body).toMatchObject({ total: 3, totalPages: 2, page: 2 });
    expect(p.body.items).toHaveLength(1);
    expect((await search(`q=${T}&pageSize=2&page=5&facets=false`)).body).toMatchObject({ items: [], total: 3 });
  });

  it("q matches brand name with a typo (trigram) and main products (FTS)", async () => {
    expect(names((await search(`q=${encodeURIComponent("bravo brnad")}`)).body)).toContain("Bravo Knit");
  });

  it("422: flag-gated sort / responseRateMin / exporter bucket while off; invalid values", async () => {
    // supplierType=buying_house: with FF_SUPPLIER_TYPE_BUCKETS on (B-63 (a), D-31) only the three buckets are valid.
    for (const qs of ["supplierType=buying_house", "responseRateMin=80", "yearsInBusiness=2-4", "employeeRange=7", "page=0"]) {
      expect((await search(qs)).res.status, qs).toBe(422);
    }
    // Off (production keeps approved flags off, B-23): no metrics, so the response-rate sort and filter are 422.
    await withFlag("FF_SUPPLIER_METRICS", false, async () => {
      for (const qs of ["sort=response_rate_desc", "responseRateMin=90"]) expect((await search(qs)).res.status, qs).toBe(422);
      const off = (await search(`q=${T}`)).body.items.find((i: { legalName: string }) => i.legalName.startsWith("Bravo"));
      expect(off.metrics).toBeNull();
    });
    // Off (production keeps approved flags off): the `exporter` bucket does not exist.
    await withFlag("FF_SUPPLIER_TYPE_BUCKETS", false, async () => {
      expect((await search("supplierType=exporter")).res.status).toBe(422);
    });
  });

  it("FF_SUPPLIER_METRICS on (approved B-23, D-31): responseRateMin=90 and response_rate_desc apply", async () => {
    await db.supplierCompany.update({ where: { id: S["Alpha Jute"]!.id }, data: { responseRate: "95.00" } });
    await db.supplierCompany.update({ where: { id: S["Bravo Knit"]!.id }, data: { responseRate: "80.00" } });
    expect(names((await search(`q=${T}&responseRateMin=90`)).body)).toEqual(["Alpha Jute"]);
    expect(names((await search(`q=${T}&sort=response_rate_desc`)).body)).toEqual(["Alpha Jute", "Bravo Knit", "Charlie Leather"]);
    const alpha = (await search(`q=${T}`)).body.items.find((i: { legalName: string }) => i.legalName.startsWith("Alpha"));
    expect(alpha.metrics).toEqual({ responseRate: 95, avgResponseHours: null, onTimeRate: null });
  });

  it("FF_SUPPLIER_TYPE_BUCKETS on: exporter bucket = manufacturer_exporter or level ≥ verified_exporter", async () => {
    await withFlag("FF_SUPPLIER_TYPE_BUCKETS", true, async () => {
      expect(names((await search(`q=${T}&supplierType=exporter`)).body).sort()).toEqual(["Alpha Jute", "Charlie Leather"]);
      expect(names((await search(`q=${T}&supplierType=trader`)).body).sort()).toEqual(["Bravo Knit", "Charlie Leather"]);
    });
  });
});
