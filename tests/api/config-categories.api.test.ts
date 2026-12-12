// CFG-01 (public config) and CAT-01 (category tree from the database).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as config } from "../../apps/web/src/app/api/v1/config/route";
import { GET as categories } from "../../apps/web/src/app/api/v1/categories/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, db, json } from "./_helpers";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

describe("CFG-01 public config", () => {
  it("returns limits, currencies, D-10 flags on (test env), proposed flags off, FX display rates", async () => {
    await db.fxRate.create({
      data: { id: randomUUID(), base: "USD", quote: "BDT", rate: "122.50000000", effectiveAt: new Date("2026-11-27T00:00:00Z") },
    });
    const res = await call(config, "/api/v1/config");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("s-maxage=60");
    const c = await json(res);
    expect(c).toMatchObject({
      appEnv: "test",
      maintenance: { enabled: false, message: null, until: null },
      languages: ["en"],
      currencies: ["USD", "BDT"],
      defaultCurrency: "USD",
      staffIdleTimeoutSeconds: 1800,
      // FF_AUTH_POLICY on (approved B-24, D-31): 10-character passwords, 15-minute codes. The flag-off library
      // defaults (8 / 5, what production reports) are covered in auth-policy.api.test.ts.
      auth: { passwordMinLength: 10, otpExpiryMinutes: 15 },
    });
    expect(c.features.FF_KB_EDITOR).toBe(true);
    expect(c.features.FF_SAVED_LISTS).toBe(false);
    expect(c.uploadLimits.find((l: { purpose: string }) => l.purpose === "verification_document")).toEqual({
      purpose: "verification_document",
      contentTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
      maxBytes: 20971520,
    });
    expect(c.fxRates).toContainEqual({ base: "USD", quote: "BDT", rate: "122.50000000", effectiveAt: "2026-11-27T00:00:00.000Z" });
  });

  it("an override row turns a D-10 flag off", async () => {
    // The seed may already hold a row for this flag (shared test database): restore it afterwards.
    const before = await db.featureFlag.findUnique({ where: { key: "FF_COLLECTIONS" } });
    await db.featureFlag.upsert({
      where: { key: "FF_COLLECTIONS" },
      create: { id: randomUUID(), key: "FF_COLLECTIONS", enabled: false },
      update: { enabled: false },
    });
    try {
      resetFlagCache();
      const c = await json(await call(config, "/api/v1/config"));
      expect(c.features.FF_COLLECTIONS).toBe(false);
    } finally {
      if (before) await db.featureFlag.update({ where: { key: "FF_COLLECTIONS" }, data: { enabled: before.enabled } });
      else await db.featureFlag.delete({ where: { key: "FF_COLLECTIONS" } });
    }
  });
});

describe("CAT-01 category tree", () => {
  it("returns visible, active categories with subtree product counts, to the requested depth", async () => {
    const id = () => randomUUID();
    const root = await db.category.create({ data: { id: id(), name: "Test Root", slug: `t-root-${id()}`, position: 0 } });
    const child = await db.category.create({ data: { id: id(), name: "Test Child", slug: `t-child-${id()}`, parentId: root.id } });
    const grand = await db.category.create({ data: { id: id(), name: "Test Grand", slug: `t-grand-${id()}`, parentId: child.id } });
    await db.category.create({ data: { id: id(), name: "Hidden", slug: `t-hidden-${id()}`, parentId: root.id, visibility: "hidden" } });
    // BR-DISC-05 (M2, D11a): counts take only listable suppliers (active and above Unverified), so the counted
    // supplier is Verified; an Unverified supplier's approved product must not count.
    const sup = await db.supplierCompany.create({
      data: { id: id(), legalName: "Cat Test Ltd (fictional)", slug: `cat-${id()}`, companyType: "manufacturer", status: "active", verificationLevel: "verified" },
    });
    const unverified = await db.supplierCompany.create({
      data: { id: id(), legalName: "Cat Unverified Ltd (fictional)", slug: `cat-${id()}`, companyType: "manufacturer", status: "active" },
    });
    const product = (categoryId: string, status: "approved" | "draft") =>
      db.product.create({
        data: { id: id(), supplierId: sup.id, categoryId, name: "Fictional bag", slug: `p-${id()}`, moq: 100, unit: "pcs", status },
      });
    await product(grand.id, "approved");
    await product(child.id, "approved");
    await product(child.id, "draft");
    await db.product.create({
      data: { id: id(), supplierId: unverified.id, categoryId: child.id, name: "Fictional mat", slug: `p-${id()}`, moq: 100, unit: "pcs", status: "approved" },
    });

    const d1 = await json(await call(categories, "/api/v1/categories?depth=1"));
    const r1 = d1.items.find((c: { id: string }) => c.id === root.id);
    expect(r1).toMatchObject({ name: "Test Root", productCount: 2, children: [] });

    const d3 = await json(await call(categories, "/api/v1/categories?depth=3"));
    const r3 = d3.items.find((c: { id: string }) => c.id === root.id);
    expect(r3.children.map((c: { name: string }) => c.name)).toEqual(["Test Child"]);
    expect(r3.children[0]).toMatchObject({ productCount: 2, children: [{ name: "Test Grand", productCount: 1, children: [] }] });
    expect((await call(categories, "/api/v1/categories?depth=9")).status).toBe(422);
  });
});
