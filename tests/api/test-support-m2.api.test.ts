// TSUP-03 / TSUP-04 M2 discovery fixtures (T2-28 / T2-30 remote runs): supplier_catalog, supplier_suspended,
// supplier_unverified_active and buyer_team. Same guard as every TSUP endpoint (404 unless APP_ENV test|staging and the
// secret header matches); namespaced `ns-…` records only; products carry stored BR-PRD-04 images served by UPL-09;
// the public surfaces see each fixture in its documented state; TSUP-04 removes every record and stored file again.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { productImageDimensionIssue } from "@tenzen/shared";
import { POST as createFixture } from "../../apps/web/src/app/api/test-support/fixtures/route";
import { POST as resetFixtures } from "../../apps/web/src/app/api/test-support/fixtures/reset/route";
import { GET as searchProducts } from "../../apps/web/src/app/api/v1/catalog/products/route";
import { GET as productDetail } from "../../apps/web/src/app/api/v1/catalog/products/[productId]/route";
import { GET as supplierProfile } from "../../apps/web/src/app/api/v1/catalog/suppliers/[supplierId]/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { POST as sendInquiry } from "../../apps/web/src/app/api/v1/buyer/inquiries/route";
import { POST as saveItem } from "../../apps/web/src/app/api/v1/me/saved-items/route";
import { POST as recordView } from "../../apps/web/src/app/api/v1/me/recently-viewed/route";
import { resetEnvCache } from "../../apps/web/src/env";
import { fixtureSearchTerm } from "../../apps/web/src/server/services/test-support";
import { driverByName } from "../../apps/web/src/server/storage";
import { call, createBuyer, db, json, signIn, type Jar } from "./_helpers";
import { category, guest } from "./_catalog";
import { sharp } from "./_images";
import { withFlag } from "./_products";

const SECRET = "test-support-secret-for-api-tests-only-0123456789";
const H = (secret: string | null = SECRET): Record<string, string> => (secret === null ? {} : { "x-test-support-secret": secret });
const ns = () => `ns-m2-${randomUUID().slice(0, 8)}`;
const PASSWORD = "Fixture-Horse-42!";
const MESSAGE = "Please share your best price for 2,000 pieces (fictional).";

type Fx = {
  users: { id: string; email: string; role: string; name: string; companyId: string | null }[];
  companies: { id: string; kind: string; status: string | null; slug: string | null; profilePath: string | null; verificationLevel: string | null }[];
  products: { id: string; supplierId: string; name: string; slug: string; path: string; category: { slug: string }; imageUploadIds: string[]; pendingRevisionName: string | null; expectedState: string }[];
  searchTerm: string | null;
};

const mk = (body: Record<string, unknown>, headers = H()) => call(createFixture, "/api/test-support/fixtures", { headers, body: { password: PASSWORD, ...body } });
const create = async (body: Record<string, unknown>): Promise<Fx> => {
  const r = await mk(body);
  const b = await json(r);
  expect(r.status, JSON.stringify(b)).toBe(201);
  return b as Fx;
};
const reset = async (namespace: string) => json(await call(resetFixtures, "/api/test-support/fixtures/reset", { headers: H(), body: { namespace } }));
const pdp = (id: string) => call(productDetail, `/api/v1/catalog/products/${id}`, { jar: guest(), params: { productId: id } });
const profile = (id: string) => call(supplierProfile, `/api/v1/catalog/suppliers/${id}`, { jar: guest(), params: { supplierId: id } });
const file = (id: string) => call(publicFile, `/api/v1/files/${id}`, { jar: guest(), params: { uploadId: id } });
const search = async (q: string) => {
  const r = await call(searchProducts, `/api/v1/catalog/products?q=${encodeURIComponent(q)}`, { jar: guest() });
  expect(r.status).toBe(200);
  return ((await json(r)).items as { id: string }[]).map((i) => i.id);
};

let previous: string | undefined;
let catSlug: string;
beforeAll(async () => {
  previous = process.env.TEST_SUPPORT_SECRET;
  process.env.TEST_SUPPORT_SECRET = SECRET;
  resetEnvCache();
  catSlug = (await category({ name: `TSUP leaf ${randomUUID().slice(0, 6)}` })).slug;
});
afterEach(() => resetEnvCache());
afterAll(async () => {
  if (previous === undefined) delete process.env.TEST_SUPPORT_SECRET;
  else process.env.TEST_SUPPORT_SECRET = previous;
  resetEnvCache();
  await db.$disconnect();
});

describe("guard and input rules for the M2 fixtures", () => {
  it("404 (never 401/403) without, or with a wrong, secret, and outside test/staging; nothing is written", async () => {
    const n = ns();
    for (const fixture of ["supplier_catalog", "supplier_suspended", "supplier_unverified_active", "buyer_team"]) {
      for (const headers of [H(null), H("wrong"), H(`${SECRET}x`)]) {
        const r = await mk({ fixture, namespace: n, categorySlug: fixture === "buyer_team" ? undefined : catSlug }, headers);
        expect(r.status).toBe(404);
        expect((await json(r)).error.code).toBe("NOT_FOUND");
      }
    }
    const appEnv = process.env.APP_ENV;
    try {
      // Production is covered by the guard test in test-support.api.test.ts (the env refuses to load with the secret set).
      process.env.APP_ENV = "development";
      resetEnvCache();
      const r = await mk({ fixture: "supplier_catalog", namespace: n, categorySlug: catSlug });
      expect(r.status).toBe(404);
    } finally {
      process.env.APP_ENV = appEnv;
      resetEnvCache();
    }
    expect(await db.user.count({ where: { email: { endsWith: `.${n}@example.test` } } })).toBe(0);
  });

  it("namespace and option rules: ns- only, productCount on supplier_catalog only (1..6), categorySlug on product fixtures only and must exist", async () => {
    const n = ns();
    const bad = [
      { fixture: "supplier_catalog", namespace: "admin", categorySlug: catSlug },
      { fixture: "supplier_catalog", namespace: "run-1", categorySlug: catSlug },
      { fixture: "supplier_catalog", namespace: n, productCount: 0, categorySlug: catSlug },
      { fixture: "supplier_catalog", namespace: n, productCount: 7, categorySlug: catSlug },
      { fixture: "supplier_suspended", namespace: n, productCount: 2, categorySlug: catSlug },
      { fixture: "buyer_team", namespace: n, categorySlug: catSlug },
      { fixture: "supplier_catalog", namespace: n, categorySlug: "Not A Slug" },
    ];
    for (const body of bad) expect((await mk(body)).status, JSON.stringify(body)).toBe(422);
    const unknown = await mk({ fixture: "supplier_catalog", namespace: n, categorySlug: `no-such-${randomUUID().slice(0, 8)}` });
    expect(unknown.status).toBe(422);
    expect((await json(unknown)).error.details.issues[0]).toMatchObject({ path: "categorySlug", code: "not_found" });
    expect(await db.user.count({ where: { email: { endsWith: `.${n}@example.test` } } })).toBe(0);
  });
});

describe("TSUP-03 M2 fixtures", () => {
  it("supplier_catalog: verified active supplier with N approved public products, each with 3 stored BR-PRD-04 images", async () => {
    const n = ns();
    const fx = await create({ fixture: "supplier_catalog", namespace: n, productCount: 4, categorySlug: catSlug });
    try {
      // M6 (T6-03 contract): every user also carries its display name and company public id.
      expect(fx.users).toEqual([
        { id: expect.any(String), email: `catalog-owner.${n}@example.test`, role: "owner", name: expect.any(String), companyId: fx.companies[0]!.id },
      ]);
      const sup = fx.companies[0]!;
      expect(sup).toMatchObject({ kind: "supplier", status: "active", verificationLevel: "verified", id: expect.stringMatching(/^SUP-/) });
      expect(sup.profilePath).toBe(`/s/${sup.slug}-${sup.id}`);
      expect(fx.searchTerm).toBe(fixtureSearchTerm(n));
      expect(fx.products).toHaveLength(4);
      for (const p of fx.products) {
        expect(p).toMatchObject({ supplierId: sup.id, category: { slug: catSlug }, expectedState: "available" });
        expect(p.path).toBe(`/p/${p.slug}-${p.id}`);
        expect(p.name).toContain("[TEST]");
        expect(p.name).toContain(fx.searchTerm);
        expect(p.imageUploadIds).toHaveLength(3);
      }
      // Only the last product has a pending revision; the public page keeps the live row (BR-PRD-03).
      expect(fx.products.map((p) => p.pendingRevisionName !== null)).toEqual([false, false, false, true]);

      // Images: served publicly by UPL-09 and each meets BR-PRD-04.
      for (const id of fx.products[0]!.imageUploadIds) {
        const r = await file(id);
        expect(r.status).toBe(200);
        const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
        expect(productImageDimensionIssue(meta.width!, meta.height!)).toBeNull();
      }
      const rows = await db.fileObject.findMany({ where: { id: { in: fx.products.flatMap((p) => p.imageUploadIds) } } });
      expect(rows).toHaveLength(12);
      expect(rows.every((f) => f.visibility === "public" && f.status === "attached" && f.purpose === "product_image" && f.attachedType === "Product")).toBe(true);

      // Search (BR-DISC-05) finds exactly the catalog products; the PDP is `available`; the profile is reachable.
      expect((await search(fx.searchTerm!)).sort()).toEqual(fx.products.map((p) => p.id).sort());
      const last = fx.products[3]!;
      const d = await pdp(last.id);
      expect(d.status).toBe(200);
      const body = await json(d);
      expect(body.state).toBe("available");
      expect(JSON.stringify(body)).toContain(last.name);
      expect(JSON.stringify(body)).not.toContain(last.pendingRevisionName!);
      expect((await profile(sup.id)).status).toBe(200);

      // A second catalog in the same namespace is a conflict, not a duplicate.
      const again = await mk({ fixture: "supplier_catalog", namespace: n, categorySlug: catSlug });
      expect(again.status).toBe(409);
      expect((await json(again)).error.details.reason).toBe("already_exists");
      expect(await db.product.count({ where: { supplier: { publicId: sup.id } } })).toBe(4);
    } finally {
      await reset(n);
    }
  });

  it("default category is an active public leaf; default product count is 3", async () => {
    const n = ns();
    const fx = await create({ fixture: "supplier_catalog", namespace: n });
    try {
      expect(fx.products).toHaveLength(3);
      const c = await db.category.findUniqueOrThrow({ where: { slug: fx.products[0]!.category.slug }, include: { children: true } });
      expect(c).toMatchObject({ status: "active", visibility: "public" });
      expect(c.children).toHaveLength(0);
    } finally {
      await reset(n);
    }
  });

  it("supplier_suspended: suspended-notice PDP, profile 404, images and search hidden", async () => {
    const n = ns();
    const fx = await create({ fixture: "supplier_suspended", namespace: n, categorySlug: catSlug });
    try {
      expect(fx.users[0]!.email).toBe(`suspended-owner.${n}@example.test`);
      expect(fx.companies[0]).toMatchObject({ status: "suspended", verificationLevel: "verified" });
      const p = fx.products[0]!;
      expect(fx.products).toHaveLength(1);
      expect(p.expectedState).toBe("supplier_suspended");
      const d = await pdp(p.id);
      expect(d.status).toBe(200);
      expect(await json(d)).toMatchObject({ state: "supplier_suspended", notice: "supplier_suspended" });
      expect((await profile(fx.companies[0]!.id)).status).toBe(404);
      expect((await file(p.imageUploadIds[0]!)).status).toBe(404);
      expect(await search(fx.searchTerm!)).toEqual([]);
    } finally {
      await reset(n);
    }
  });

  it("supplier_unverified_active: product 404 with FF_UNVERIFIED_PRODUCT_PAGE off, unverified notice with it on; never listed", async () => {
    const n = ns();
    const fx = await create({ fixture: "supplier_unverified_active", namespace: n, categorySlug: catSlug });
    try {
      expect(fx.users[0]!.email).toBe(`unverified-owner.${n}@example.test`);
      expect(fx.companies[0]).toMatchObject({ status: "active", verificationLevel: "unverified" });
      const p = fx.products[0]!;
      expect(p.expectedState).toBe("unavailable_or_unverified_notice");
      await withFlag("FF_UNVERIFIED_PRODUCT_PAGE", false, async () => {
        expect((await pdp(p.id)).status).toBe(404);
      });
      await withFlag("FF_UNVERIFIED_PRODUCT_PAGE", true, async () => {
        const d = await pdp(p.id);
        expect(d.status).toBe(200);
        expect((await json(d)).state).toBe("supplier_unverified");
      });
      expect(await search(fx.searchTerm!)).toEqual([]);
      expect((await file(p.imageUploadIds[0]!)).status).toBe(404);
    } finally {
      await reset(n);
    }
  });

  it("buyer_team: owner, manager and viewer of one buyer company; owner/manager send INQ-01, viewer is refused", async () => {
    const n = ns();
    const team = await create({ fixture: "buyer_team", namespace: n });
    const cat = await create({ fixture: "supplier_catalog", namespace: n, productCount: 1, categorySlug: catSlug });
    try {
      expect(team.users.map((u) => [u.email, u.role])).toEqual(
        ["owner", "manager", "viewer"].map((r) => [`buyer-team-${r}.${n}@example.test`, r]),
      );
      expect(team.companies).toEqual([expect.objectContaining({ kind: "buyer", id: expect.stringMatching(/^BUY-/) })]);
      expect(team.products).toEqual([]);
      expect(team.searchTerm).toBeNull();
      const members = await db.membership.findMany({ where: { userId: { in: team.users.map((u) => u.id) } }, select: { buyerCompanyId: true } });
      expect(new Set(members.map((m) => m.buyerCompanyId)).size).toBe(1);

      const jarOf = async (role: string): Promise<Jar> => {
        const s = await signIn(team.users.find((u) => u.role === role)!.email, PASSWORD);
        expect(s.res.status).toBe(200);
        return s.jar;
      };
      const body = { supplierId: cat.companies[0]!.id, productId: cat.products[0]!.id, message: MESSAGE };
      const manager = await call(sendInquiry, "/api/v1/buyer/inquiries", { jar: await jarOf("manager"), body });
      expect(manager.status).toBe(201);
      expect((await json(manager)).status).toBe("sent");
      const viewer = await call(sendInquiry, "/api/v1/buyer/inquiries", { jar: await jarOf("viewer"), body });
      expect(viewer.status).toBe(403);
    } finally {
      await reset(n);
    }
  });
});

describe("TSUP-04 reset of M2 fixtures", () => {
  it("removes products, images, revisions, uploads and their stored files, inquiries, saved items and recent views; other namespaces and non-fixture users are untouched", async () => {
    const n = ns();
    const other = ns();
    const team = await create({ fixture: "buyer_team", namespace: n });
    const cat = await create({ fixture: "supplier_catalog", namespace: n, productCount: 2, categorySlug: catSlug });
    const susp = await create({ fixture: "supplier_suspended", namespace: n, categorySlug: catSlug });
    const unv = await create({ fixture: "supplier_unverified_active", namespace: n, categorySlug: catSlug });
    const keep = await create({ fixture: "supplier_catalog", namespace: other, productCount: 1, categorySlug: catSlug });
    try {
      const all = [...cat.products, ...susp.products, ...unv.products];
      const productIds = (await db.product.findMany({ where: { publicId: { in: all.map((p) => p.id) } }, select: { id: true } })).map((p) => p.id);
      expect(productIds).toHaveLength(4);
      const uploadIds = all.flatMap((p) => p.imageUploadIds);
      const refs = (await db.fileObject.findMany({ where: { id: { in: uploadIds } } })).map((f) => ({ id: f.id, storageKey: f.storageKey, access: "public" as const }));
      const local = driverByName("local");
      for (const ref of refs) expect(await local.read(ref)).not.toBeNull();

      // Activity a QA run leaves behind: an inquiry from the fixture buyer, and a non-fixture buyer that saved and
      // viewed a fixture product (records outside the namespace pointing at it).
      const owner = await signIn(team.users[0]!.email, PASSWORD);
      const inq = await call(sendInquiry, "/api/v1/buyer/inquiries", {
        jar: owner.jar,
        body: { supplierId: cat.companies[0]!.id, productId: cat.products[0]!.id, message: MESSAGE },
      });
      expect(inq.status).toBe(201);
      const outsider = await createBuyer("tsup-outsider");
      expect((await call(saveItem, "/api/v1/me/saved-items", { jar: outsider.jar, body: { itemType: "product", itemId: cat.products[0]!.id } })).status).toBe(201);
      expect((await call(saveItem, "/api/v1/me/saved-items", { jar: owner.jar, body: { itemType: "product", itemId: cat.products[1]!.id } })).status).toBe(201);
      expect((await call(recordView, "/api/v1/me/recently-viewed", { jar: outsider.jar, body: { productId: cat.products[0]!.id } })).status).toBe(204);

      const r = await reset(n);
      // Contract (T6-03): `deleted` counts per table, snake_case table names.
      expect(r.deleted).toMatchObject({
        users: 3 + 1 + 1 + 1,
        supplier_companies: 3,
        buyer_companies: 1,
        products: 4,
        product_images: 12,
        product_revisions: 4 + 1,
        inquiries: 1,
        messages: 1,
        saved_items: 2,
        recent_views: 1,
      });
      expect(r.deleted.file_objects).toBeGreaterThanOrEqual(12);
      expect(await db.product.count({ where: { id: { in: productIds } } })).toBe(0);
      expect(await db.fileObject.count({ where: { id: { in: uploadIds } } })).toBe(0);
      for (const ref of refs) expect(await local.read(ref)).toBeNull();
      expect(await db.user.count({ where: { email: { endsWith: `.${n}@example.test` } } })).toBe(0);
      expect(await db.savedItem.count({ where: { itemId: { in: productIds } } })).toBe(0);
      // Outside the namespace: the non-fixture buyer and the other namespace's fixture stay.
      expect(await db.user.count({ where: { id: outsider.id } })).toBe(1);
      expect(await db.product.count({ where: { publicId: keep.products[0]!.id } })).toBe(1);
      expect((await file(keep.products[0]!.imageUploadIds[0]!)).status).toBe(200);
      expect(await db.auditLog.count({ where: { action: "test_support.fixture_created", metadata: { path: ["namespace"], equals: n } } })).toBe(4);
    } finally {
      await reset(n);
      await reset(other);
    }
    const otherKept = await db.user.count({ where: { email: { endsWith: `.${other}@example.test` } } });
    expect(otherKept).toBe(0);
  });
});
