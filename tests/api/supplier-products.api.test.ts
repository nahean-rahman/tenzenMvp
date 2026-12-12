// PRD-01..11 supplier products (T1-13; WF-038..041). Real route handlers, real Postgres, no mocks.
// Covers per endpoint: success, 422, 401, 403 (wrong role / buyer), 404 for another tenant's product (IDOR),
// 409 stale_version / invalid transition, and the flagged behaviour (FF_UNVERIFIED_SUPPLIER_LISTING).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listProducts, POST as createProduct } from "../../apps/web/src/app/api/v1/supplier/products/route";
import {
  DELETE as deleteProduct,
  GET as getProduct,
  PATCH as patchProduct,
} from "../../apps/web/src/app/api/v1/supplier/products/[productId]/route";
import { POST as submitProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/submit/route";
import { POST as archiveProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/archive/route";
import { POST as unarchiveProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/unarchive/route";
import { POST as duplicateProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/duplicate/route";
import { GET as productHistory } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/history/route";
import { POST as bulkProducts } from "../../apps/web/src/app/api/v1/supplier/products/bulk/route";
import { call, createBuyer, db, json, type Json } from "./_helpers";
import { makeCategory, memberOf } from "./_supplier";
import { categoryWithAttributes, completeProductBody, productUpload, verifiedSupplier, withFlag } from "./_products";

afterAll(async () => db.$disconnect());

type Sup = Awaited<ReturnType<typeof verifiedSupplier>>;
let A: Sup;
let B: Sup;
let manager: Awaited<ReturnType<typeof memberOf>>;
let sales: Awaited<ReturnType<typeof memberOf>>;
let viewer: Awaited<ReturnType<typeof memberOf>>;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;

const P = "/api/v1/supplier/products";
const at = (id: string, suffix = "") => `${P}/${id}${suffix}`;

beforeAll(async () => {
  A = await verifiedSupplier({ certifications: ["GOTS"] });
  B = await verifiedSupplier();
  manager = await memberOf(A.company.id, "manager");
  sales = await memberOf(A.company.id, "sales");
  viewer = await memberOf(A.company.id, "viewer");
  category = await categoryWithAttributes();
});

async function draft(jar = A.owner.jar, body: Json = { name: "Draft Tee", categoryId: category.id }) {
  const res = await call(createProduct, P, { jar, body });
  expect(res.status).toBe(201);
  return json(res);
}

async function completeDraft(sup: Sup = A) {
  return draft(sup.owner.jar, await completeProductBody(sup.owner.id, sup.company.id, category.id));
}

describe("PRD-02 create draft", () => {
  it("creates a draft (version 1), sanitises the description and writes product.created", async () => {
    const res = await call(createProduct, P, {
      jar: sales.jar,
      body: {
        name: "Linen Shirt",
        categoryId: category.id,
        description: '<p onclick="x()">Hi<script>alert(1)</script></p>',
        certifications: ["GOTS"],
      },
    });
    expect(res.status).toBe(201);
    const p = await json(res);
    expect(p.id).toMatch(/^PRD-\d{4,}$/);
    expect(p).toMatchObject({ status: "draft", version: 1, name: "Linen Shirt", moq: null, unit: null, supplierId: A.company.publicId });
    expect(p.description).not.toContain("script");
    expect(p.description).not.toContain("onclick");
    expect(p.category).toMatchObject({ id: category.id, path: [category.name] });
    expect(p.allowedActions).toEqual(expect.arrayContaining(["edit", "submit", "duplicate"]));
    expect(p.allowedActions).not.toContain("delete"); // sales lacks supplier.products.manage
    const audit = await db.auditLog.findFirst({ where: { action: "product.created", entityPublicId: p.id } });
    expect(audit?.actorRole).toBe("supplier:sales");
  });

  it("stores customSpecs in products.custom_specs and a draft's missing MOQ / unit as NULL (no reserved attribute keys)", async () => {
    const specs = [{ name: "GSM", value: "180" }];
    const p = await draft(A.owner.jar, { name: "Spec Tee", categoryId: category.id, customSpecs: specs });
    expect(p).toMatchObject({ moq: null, unit: null, customSpecs: specs });
    const row = await db.product.findUniqueOrThrow({ where: { publicId: p.id } });
    expect(row).toMatchObject({ moq: null, unit: null, customSpecs: specs });
    expect(Object.keys(row.attributes as object).filter((k) => k.startsWith("$"))).toEqual([]);
    // The database refuses a submitted product without MOQ / unit (products_moq_unit_ck).
    await expect(db.product.update({ where: { id: row.id }, data: { status: "pending_review" } })).rejects.toThrow();
  });

  it("replays with the same Idempotency-Key", async () => {
    const key = `prd02-${Date.now()}`;
    const body = { name: "Idem Tee", categoryId: category.id };
    const first = await call(createProduct, P, { jar: A.owner.jar, body, headers: { "idempotency-key": key } });
    const again = await call(createProduct, P, { jar: A.owner.jar, body, headers: { "idempotency-key": key } });
    expect(first.status).toBe(201);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect((await json(again)).id).toBe((await json(first)).id);
  });

  it("422: missing category, archived category, unknown attribute, foreign certification, another tenant's upload", async () => {
    expect((await call(createProduct, P, { jar: A.owner.jar, body: { name: "No Category" } })).status).toBe(422);
    const archived = await makeCategory({ status: "archived" });
    const r1 = await call(createProduct, P, { jar: A.owner.jar, body: { name: "Old Cat", categoryId: archived.id } });
    expect(r1.status).toBe(422);
    expect((await json(r1)).error.details.issues[0].path).toBe("categoryId");
    const r2 = await call(createProduct, P, { jar: A.owner.jar, body: { name: "Attr", categoryId: category.id, attributes: { colour: "red" } } });
    expect((await json(r2)).error.details.issues[0].code).toBe("unknown_attribute");
    const r3 = await call(createProduct, P, { jar: A.owner.jar, body: { name: "Cert", categoryId: category.id, certifications: ["OEKO-TEX"] } });
    expect((await json(r3)).error.details.issues[0].code).toBe("not_company_certification");
    const foreign = await productUpload(B.owner.id, B.company.id);
    const r4 = await call(createProduct, P, { jar: A.owner.jar, body: { name: "Foreign", categoryId: category.id, images: [{ uploadId: foreign.id }] } });
    expect(r4.status).toBe(422);
    expect((await json(r4)).error.details.issues[0].code).toBe("invalid_upload");
    const r5 = await call(createProduct, P, {
      jar: A.owner.jar,
      body: { name: "Price", categoryId: category.id, priceMin: { amountMinor: 500, currency: "USD" }, priceMax: { amountMinor: 100, currency: "USD" } },
    });
    expect((await json(r5)).error.details.issues[0].code).toBe("invalid_range");
  });

  it("401 without a session, 403 for viewer and buyer", async () => {
    const body = { name: "X Tee", categoryId: category.id };
    expect((await call(createProduct, P, { body })).status).toBe(401);
    expect((await call(createProduct, P, { jar: viewer.jar, body })).status).toBe(403);
    const buyer = await createBuyer("prd-buyer");
    expect((await call(createProduct, P, { jar: buyer.jar, body })).status).toBe(403);
  });
});

describe("PRD-01 list and PRD-03 detail", () => {
  it("lists only my company's products with status counts; viewer may read", async () => {
    const mine = await draft();
    const theirs = await draft(B.owner.jar);
    const res = await call(listProducts, `${P}?limit=100`, { jar: viewer.jar });
    expect(res.status).toBe(200);
    const page = await json(res);
    const ids = page.items.map((i: Json) => i.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(theirs.id);
    expect(page.counts.all).toBeGreaterThanOrEqual(page.counts.draft);
    expect(page.counts.draft).toBeGreaterThan(0);
    const filtered = await json(await call(listProducts, `${P}?status=archived`, { jar: A.owner.jar }));
    expect(filtered.items.every((i: Json) => i.status === "archived")).toBe(true);
  });

  it("422 bad query, 401 without session, 403 for a buyer", async () => {
    expect((await call(listProducts, `${P}?status=live`, { jar: A.owner.jar })).status).toBe(422);
    expect((await call(listProducts, `${P}?cursor=bad`, { jar: A.owner.jar })).status).toBe(422);
    expect((await call(listProducts, P)).status).toBe(401);
    const buyer = await createBuyer("prd-list-buyer");
    expect((await call(listProducts, P, { jar: buyer.jar })).status).toBe(403);
  });

  it("PRD-03: 200 for my product, 404 for another tenant's (IDOR) and malformed ids", async () => {
    const mine = await draft();
    expect((await call(getProduct, at(mine.id), { jar: viewer.jar, params: { productId: mine.id } })).status).toBe(200);
    const r = await call(getProduct, at(mine.id), { jar: B.owner.jar, params: { productId: mine.id } });
    expect(r.status).toBe(404);
    expect((await call(getProduct, at("nope"), { jar: A.owner.jar, params: { productId: "nope" } })).status).toBe(404);
    expect((await call(getProduct, at(mine.id), { params: { productId: mine.id } })).status).toBe(401);
  });
});

describe("PRD-04 edit", () => {
  it("edits a draft and bumps the version; a stale version is 409 stale_version", async () => {
    const p = await draft();
    const res = await call(patchProduct, at(p.id), {
      method: "PATCH",
      jar: manager.jar,
      params: { productId: p.id },
      body: { version: 1, moq: 100, unit: "pieces", attributes: { fabric: "cotton" } },
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ version: 2, moq: 100, unit: "pieces", attributes: { fabric: "cotton" } });
    const stale = await call(patchProduct, at(p.id), { method: "PATCH", jar: A.owner.jar, params: { productId: p.id }, body: { version: 1, name: "Late" } });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 2 });
    expect(await db.auditLog.count({ where: { action: "product.updated", entityPublicId: p.id } })).toBe(1);
  });

  it("422 invalid attribute value / missing version, 403 viewer, 404 other tenant", async () => {
    const p = await draft();
    const bad = await call(patchProduct, at(p.id), { method: "PATCH", jar: A.owner.jar, params: { productId: p.id }, body: { version: 1, attributes: { fabric: "silk" } } });
    expect(bad.status).toBe(422);
    expect((await call(patchProduct, at(p.id), { method: "PATCH", jar: A.owner.jar, params: { productId: p.id }, body: { name: "No Version" } })).status).toBe(422);
    expect((await call(patchProduct, at(p.id), { method: "PATCH", jar: viewer.jar, params: { productId: p.id }, body: { version: 1, name: "Viewer" } })).status).toBe(403);
    expect((await call(patchProduct, at(p.id), { method: "PATCH", jar: B.owner.jar, params: { productId: p.id }, body: { version: 1, name: "IDOR" } })).status).toBe(404);
  });
});

describe("PRD-05 submit", () => {
  it("422 lists every missing field on an incomplete draft", async () => {
    const p = await draft();
    const res = await call(submitProduct, at(p.id, "/submit"), { jar: A.owner.jar, params: { productId: p.id } });
    expect(res.status).toBe(422);
    const paths = (await json(res)).error.details.issues.map((i: Json) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["description", "images", "attributes.fabric", "moq", "unit", "leadTimeDays"]));
  });

  it("submits a complete draft to pending_review (audit product.submitted); a repeat is 409", async () => {
    const p = await completeDraft();
    const res = await call(submitProduct, at(p.id, "/submit"), { jar: sales.jar, params: { productId: p.id } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ status: "pending_review", version: 2 });
    expect(body.allowedActions).not.toContain("edit");
    expect(await db.auditLog.count({ where: { action: "product.submitted", entityPublicId: p.id } })).toBe(1);
    const again = await call(submitProduct, at(p.id, "/submit"), { jar: A.owner.jar, params: { productId: p.id } });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("invalid_state_transition");
    // pending_review is locked for edits
    const locked = await call(patchProduct, at(p.id), { method: "PATCH", jar: A.owner.jar, params: { productId: p.id }, body: { version: 2, name: "Locked" } });
    expect(locked.status).toBe(409);
    expect((await json(locked)).error.details.reason).toBe("locked");
  });

  it("BR-PRD-17: an unverified supplier gets 403 supplier_not_verified unless FF_UNVERIFIED_SUPPLIER_LISTING is on", async () => {
    const U = await verifiedSupplier({ level: "unverified" });
    const p = await completeDraft(U);
    // Off branch, kept for production (approved flags stay off there, D-31): level ≥ Verified is required.
    await withFlag("FF_UNVERIFIED_SUPPLIER_LISTING", false, async () => {
      const denied = await call(submitProduct, at(p.id, "/submit"), { jar: U.owner.jar, params: { productId: p.id } });
      expect(denied.status).toBe(403);
      expect((await json(denied)).error.details.reason).toBe("supplier_not_verified");
    });
    // On (B-09 approved, the default outside production): an unverified supplier submits for moderation.
    const ok = await call(submitProduct, at(p.id, "/submit"), { jar: U.owner.jar, params: { productId: p.id } });
    expect(ok.status).toBe(200);
    expect((await json(ok)).status).toBe("pending_review");
  });

  it("401, 403 viewer, 404 other tenant", async () => {
    const p = await completeDraft();
    expect((await call(submitProduct, at(p.id, "/submit"), { params: { productId: p.id } })).status).toBe(401);
    expect((await call(submitProduct, at(p.id, "/submit"), { jar: viewer.jar, params: { productId: p.id } })).status).toBe(403);
    expect((await call(submitProduct, at(p.id, "/submit"), { jar: B.owner.jar, params: { productId: p.id } })).status).toBe(404);
  });
});

describe("PRD-06 archive / PRD-07 unarchive", () => {
  it("owner archives a draft and unarchives it back to draft; illegal moves are 409", async () => {
    const p = await draft();
    const res = await call(archiveProduct, at(p.id, "/archive"), { jar: A.owner.jar, params: { productId: p.id }, body: { reason: "Seasonal item" } });
    expect(res.status).toBe(200);
    expect((await json(res)).status).toBe("archived");
    const row = await db.product.findFirstOrThrow({ where: { publicId: p.id } });
    expect(row.archivedFromStatus).toBe("draft");
    expect((await call(archiveProduct, at(p.id, "/archive"), { jar: A.owner.jar, params: { productId: p.id } })).status).toBe(409);
    const back = await call(unarchiveProduct, at(p.id, "/unarchive"), { jar: manager.jar, params: { productId: p.id } });
    expect(back.status).toBe(200);
    expect((await json(back)).status).toBe("draft");
    expect((await call(unarchiveProduct, at(p.id, "/unarchive"), { jar: manager.jar, params: { productId: p.id } })).status).toBe(409);
    expect(await db.auditLog.count({ where: { entityPublicId: p.id, action: { in: ["product.archived", "product.unarchived"] } } })).toBe(2);
  });

  it("FF_PRODUCT_LIFECYCLE_EXT on (B-39): archived from Approved with an active category → Approved; otherwise Draft", async () => {
    await withFlag("FF_PRODUCT_LIFECYCLE_EXT", true, async () => {
      const approvedThenArchived = async (cat = category) => {
        const p = await draft(A.owner.jar, await completeProductBody(A.owner.id, A.company.id, cat.id));
        await db.product.update({ where: { publicId: p.id }, data: { status: "approved", publishedAt: new Date() } });
        const r = await call(archiveProduct, at(p.id, "/archive"), { jar: A.owner.jar, params: { productId: p.id }, body: { reason: "Seasonal item" } });
        expect(r.status).toBe(200);
        return p;
      };
      const live = await approvedThenArchived();
      const back = await call(unarchiveProduct, at(live.id, "/unarchive"), { jar: manager.jar, params: { productId: live.id } });
      expect(back.status).toBe(200);
      expect((await json(back)).status).toBe("approved");
      const row = await db.product.findFirstOrThrow({ where: { publicId: live.id } });
      expect(row.publishedAt).not.toBeNull();
      expect(row.archivedFromStatus).toBeNull();

      // Category archived meanwhile: back to Draft for re-moderation.
      const otherCat = await categoryWithAttributes();
      const stale = await approvedThenArchived(otherCat);
      await db.category.update({ where: { id: otherCat.id }, data: { status: "archived", archivedAt: new Date() } });
      const toDraft = await call(unarchiveProduct, at(stale.id, "/unarchive"), { jar: manager.jar, params: { productId: stale.id } });
      expect((await json(toDraft)).status).toBe("draft");

      // Archived from Draft: back to Draft.
      const d = await draft();
      await call(archiveProduct, at(d.id, "/archive"), { jar: A.owner.jar, params: { productId: d.id }, body: { reason: "Seasonal item" } });
      expect((await json(await call(unarchiveProduct, at(d.id, "/unarchive"), { jar: manager.jar, params: { productId: d.id } }))).status).toBe("draft");
    });
  });

  it("a product waiting for review cannot be archived (409)", async () => {
    const p = await completeDraft();
    await call(submitProduct, at(p.id, "/submit"), { jar: A.owner.jar, params: { productId: p.id } });
    const res = await call(archiveProduct, at(p.id, "/archive"), { jar: A.owner.jar, params: { productId: p.id } });
    expect(res.status).toBe(409);
  });

  it("422 short reason, 401, 403 sales (manage key), 404 other tenant", async () => {
    const p = await draft();
    expect((await call(archiveProduct, at(p.id, "/archive"), { jar: A.owner.jar, params: { productId: p.id }, body: { reason: "x" } })).status).toBe(422);
    expect((await call(archiveProduct, at(p.id, "/archive"), { params: { productId: p.id } })).status).toBe(401);
    expect((await call(archiveProduct, at(p.id, "/archive"), { jar: sales.jar, params: { productId: p.id } })).status).toBe(403);
    expect((await call(archiveProduct, at(p.id, "/archive"), { jar: B.owner.jar, params: { productId: p.id } })).status).toBe(404);
    expect((await call(unarchiveProduct, at(p.id, "/unarchive"), { jar: sales.jar, params: { productId: p.id } })).status).toBe(403);
    expect((await call(unarchiveProduct, at(p.id, "/unarchive"), { jar: B.owner.jar, params: { productId: p.id } })).status).toBe(404);
  });
});

describe("PRD-08 delete", () => {
  it("deletes a draft (204, then 404); a non-draft is 409; sales 403; other tenant 404", async () => {
    const p = await draft();
    expect((await call(deleteProduct, at(p.id), { method: "DELETE", jar: sales.jar, params: { productId: p.id } })).status).toBe(403);
    expect((await call(deleteProduct, at(p.id), { method: "DELETE", jar: B.owner.jar, params: { productId: p.id } })).status).toBe(404);
    expect((await call(deleteProduct, at(p.id), { method: "DELETE", params: { productId: p.id } })).status).toBe(401);
    expect((await call(deleteProduct, at(p.id), { method: "DELETE", jar: A.owner.jar, params: { productId: p.id } })).status).toBe(204);
    expect((await call(getProduct, at(p.id), { jar: A.owner.jar, params: { productId: p.id } })).status).toBe(404);
    expect(await db.auditLog.count({ where: { action: "product.deleted", entityPublicId: p.id } })).toBe(1);
    const q = await draft();
    await call(archiveProduct, at(q.id, "/archive"), { jar: A.owner.jar, params: { productId: q.id } });
    const res = await call(deleteProduct, at(q.id), { method: "DELETE", jar: A.owner.jar, params: { productId: q.id } });
    expect(res.status).toBe(409);
  });
});

describe("PRD-09 duplicate and PRD-10 history", () => {
  it("duplicates into a new draft with a new PRD- id; 404 other tenant; 403 viewer", async () => {
    const p = await completeDraft();
    const res = await call(duplicateProduct, at(p.id, "/duplicate"), { jar: sales.jar, params: { productId: p.id } });
    expect(res.status).toBe(201);
    const copy = await json(res);
    expect(copy.id).not.toBe(p.id);
    expect(copy).toMatchObject({ status: "draft", version: 1 });
    expect(copy.images).toHaveLength(3);
    expect((await call(duplicateProduct, at(p.id, "/duplicate"), { jar: B.owner.jar, params: { productId: p.id } })).status).toBe(404);
    expect((await call(duplicateProduct, at(p.id, "/duplicate"), { jar: viewer.jar, params: { productId: p.id } })).status).toBe(403);
    expect((await call(duplicateProduct, at(p.id, "/duplicate"), { params: { productId: p.id } })).status).toBe(401);
  });

  it("history lists created and submitted, newest first; 404 other tenant; 422 bad limit", async () => {
    const p = await completeDraft();
    await call(submitProduct, at(p.id, "/submit"), { jar: A.owner.jar, params: { productId: p.id } });
    const res = await call(productHistory, at(p.id, "/history"), { jar: viewer.jar, params: { productId: p.id } });
    expect(res.status).toBe(200);
    const h = await json(res);
    expect(h.items.map((e: Json) => e.type)).toEqual(["submitted", "created"]);
    expect(h.items[0].actor.kind).toBe("user");
    expect((await call(productHistory, at(p.id, "/history"), { jar: B.owner.jar, params: { productId: p.id } })).status).toBe(404);
    expect((await call(productHistory, at(p.id, "/history?limit=0"), { jar: A.owner.jar, params: { productId: p.id } })).status).toBe(422);
    expect((await call(productHistory, at(p.id, "/history"), { params: { productId: p.id } })).status).toBe(401);
  });
});

describe("PRD-11 bulk", () => {
  it("archives each own product and reports another tenant's id as NOT_FOUND", async () => {
    const a1 = await draft();
    const a2 = await draft();
    const foreign = await draft(B.owner.jar);
    const res = await call(bulkProducts, `${P}/bulk`, { jar: manager.jar, body: { action: "archive", productIds: [a1.id, a2.id, foreign.id] } });
    expect(res.status).toBe(200);
    const { results } = await json(res);
    expect(results).toEqual([
      { id: a1.id, ok: true, error: null },
      { id: a2.id, ok: true, error: null },
      { id: foreign.id, ok: false, error: expect.objectContaining({ code: "NOT_FOUND" }) },
    ]);
    expect((await db.product.findFirstOrThrow({ where: { publicId: foreign.id } })).status).toBe("draft");
  });

  it("bulk submit reports 422 per item; 422 empty list; 403 sales; 401", async () => {
    const incomplete = await draft();
    const complete = await completeDraft();
    const res = await call(bulkProducts, `${P}/bulk`, { jar: A.owner.jar, body: { action: "submit", productIds: [incomplete.id, complete.id] } });
    const { results } = await json(res);
    expect(results[0]).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
    expect(results[1]).toMatchObject({ ok: true });
    expect((await call(bulkProducts, `${P}/bulk`, { jar: A.owner.jar, body: { action: "submit", productIds: [] } })).status).toBe(422);
    expect((await call(bulkProducts, `${P}/bulk`, { jar: sales.jar, body: { action: "archive", productIds: [complete.id] } })).status).toBe(403);
    expect((await call(bulkProducts, `${P}/bulk`, { body: { action: "archive", productIds: [complete.id] } })).status).toBe(401);
  });
});
