// T1-14 (D-10 flags, ON in test like staging): PRD-12..15 CSV import (FF_PRODUCT_CSV_IMPORT), PRD-16 / MOD-08 /
// MOD-09 moderation appeals (FF_MODERATION_APPEALS), HS-01..07 HS code mapping (FF_HS_CODE_MAPPING).
// Per endpoint: success, 422, 401, 403, 404 other tenant / unknown, 409, and 404 while the flag is off.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as createProduct } from "../../apps/web/src/app/api/v1/supplier/products/route";
import { GET as getProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/route";
import { POST as submitProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/submit/route";
import { POST as appealProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/appeals/route";
import { POST as createImport } from "../../apps/web/src/app/api/v1/supplier/product-imports/route";
import { GET as getImport } from "../../apps/web/src/app/api/v1/supplier/product-imports/[importId]/route";
import { POST as commitImport } from "../../apps/web/src/app/api/v1/supplier/product-imports/[importId]/commit/route";
import { GET as importTemplate } from "../../apps/web/src/app/api/v1/supplier/product-import-template/route";
import { GET as queue } from "../../apps/web/src/app/api/v1/admin/moderation/queue/route";
import { POST as approve } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/approve/route";
import { POST as reject } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/reject/route";
import { GET as listAppeals } from "../../apps/web/src/app/api/v1/admin/moderation/appeals/route";
import { POST as decideAppeal } from "../../apps/web/src/app/api/v1/admin/moderation/appeals/[appealId]/decide/route";
import { GET as searchHs } from "../../apps/web/src/app/api/v1/hs-codes/route";
import { GET as listHs, POST as createHs } from "../../apps/web/src/app/api/v1/admin/hs-codes/route";
import { DELETE as deleteHs, PATCH as patchHs } from "../../apps/web/src/app/api/v1/admin/hs-codes/[hsCodeId]/route";
import { POST as importHs } from "../../apps/web/src/app/api/v1/admin/hs-codes/import/route";
import { PUT as mapHs } from "../../apps/web/src/app/api/v1/admin/categories/[categoryId]/hs-codes/route";
import { localDriver } from "../../apps/web/src/server/storage";
import { refOf } from "../../apps/web/src/server/services/uploads";
import { call, db, json, type Json } from "./_helpers";
import { makeCategory, memberOf, sha256 } from "./_supplier";
import { categoryWithAttributes, completeProductBody, productUpload, staff, staffWithout2fa, verifiedSupplier, withFlag } from "./_products";

afterAll(async () => db.$disconnect());

type Sup = Awaited<ReturnType<typeof verifiedSupplier>>;
let A: Sup;
let B: Sup;
let sales: Awaited<ReturnType<typeof memberOf>>;
let moderator: Awaited<ReturnType<typeof staff>>;
let support: Awaited<ReturnType<typeof staff>>;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;

beforeAll(async () => {
  A = await verifiedSupplier();
  B = await verifiedSupplier();
  sales = await memberOf(A.company.id, "sales");
  category = await categoryWithAttributes();
  [moderator, support] = await Promise.all([staff("moderator"), staff("support")]);
});

async function csvUpload(ownerId: string, companyId: string, text: string) {
  const id = randomUUID();
  const f = await db.fileObject.create({
    data: {
      id,
      storageKey: `private/product_import_csv/${id}.csv`,
      driver: "local",
      visibility: "private",
      mime: "text/csv",
      sizeBytes: Buffer.byteLength(text),
      sha256: sha256(text),
      originalName: "products.csv",
      purpose: "product_import_csv",
      status: "ready",
      ownerId,
      companyKind: "supplier",
      companyId,
    },
  });
  await localDriver.write(refOf(f), new TextEncoder().encode(text));
  return f;
}

const CSV = [
  "name,sku,moq,unit,price_min,price_max,currency,price_type,attr:fabric,attr:gsm,incoterms",
  'Basic Tee,SKU-1,100,pieces,2.50,4.00,USD,range,cotton,160,"FOB;CIF"',
  "Polo Shirt,SKU-2,abc,pieces,,,,,,,",
  "Hoodie,SKU-3,50,pieces,,,,,silk,,",
  ',SKU-4,10,pieces,,,,,,,',
  "Track Pants,SKU-5,200,pieces,5,3,USD,range,polyester,,",
  "Cap,SKU-6,300,pieces,1.20,,USD,fixed,,,XYZ",
].join("\r\n");

/** Three fresh product_image uploads of the owner, as an `images` cell (one as a file link). */
async function imageCell(ownerId: string, companyId: string) {
  const ups = await Promise.all([1, 2, 3].map(() => productUpload(ownerId, companyId)));
  return [ups[0]!.id, ups[1]!.id, `https://staging.example/api/v1/files/${ups[2]!.id}`].join(";");
}

/**
 * BR-PRD-18: row 1 passes the full submit validation; row 2 is a valid draft but incomplete for submit (no images,
 * description or lead time); row 3 lacks the required `fabric` attribute; row 4 reuses row 1's images; row 5 has a
 * malformed image token. An unknown column gives a warning.
 */
async function submitCsv(ownerId: string, companyId: string) {
  const img = await imageCell(ownerId, companyId);
  const img3 = await imageCell(ownerId, companyId);
  return [
    "name,sku,description,images,moq,unit,lead_time_days,price_min,price_max,currency,price_type,attr:fabric,attr:gsm,incoterms,colour",
    `Basic Tee,SKU-1,Soft cotton tee,"${img}",100,pieces,30,2.50,4.00,USD,range,cotton,160,"FOB;CIF",red`,
    "Draft Only Tee,SKU-2,,,100,pieces,,2.50,,USD,fixed,cotton,,,",
    `Plain Polo,SKU-3,Polo,"${img3}",100,pieces,30,2.50,,USD,fixed,,,,`,
    `Copy Tee,SKU-4,Copy,"${img}",100,pieces,30,2.50,,USD,fixed,cotton,,,`,
    "Bad Image Tee,SKU-5,Tee,not-an-id,100,pieces,30,2.50,,USD,fixed,cotton,,,",
  ].join("\r\n");
}

describe("PRD-15 template", () => {
  const T = "/api/v1/supplier/product-import-template";
  it("returns a CSV header with base and attribute columns; 422 without category; 403 sales; 401", async () => {
    const res = await call(importTemplate, `${T}?categoryId=${category.id}`, { jar: A.owner.jar });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const text = await res.text();
    expect(text.split("\r\n")[0]).toContain("name,sku,description");
    expect(text).toContain("attr:fabric");
    expect((await call(importTemplate, T, { jar: A.owner.jar })).status).toBe(422);
    const archived = await makeCategory({ status: "archived" });
    expect((await call(importTemplate, `${T}?categoryId=${archived.id}`, { jar: A.owner.jar })).status).toBe(422);
    expect((await call(importTemplate, `${T}?categoryId=${category.id}`, { jar: sales.jar })).status).toBe(403);
    expect((await call(importTemplate, `${T}?categoryId=${category.id}`)).status).toBe(401);
  });

  it("is 404 while FF_PRODUCT_CSV_IMPORT is off", async () => {
    await withFlag("FF_PRODUCT_CSV_IMPORT", false, async () => {
      expect((await call(importTemplate, `${T}?categoryId=${category.id}`, { jar: A.owner.jar })).status).toBe(404);
    });
  });
});

describe("PRD-12..14 CSV import", () => {
  const I = "/api/v1/supplier/product-imports";
  let importId: string;

  it("validates row by row: invalid rows reported (202)", async () => {
    const f = await csvUpload(A.owner.id, A.company.id, CSV);
    const res = await call(createImport, I, { jar: A.owner.jar, body: { uploadId: f.id, categoryId: category.id } });
    expect(res.status).toBe(202);
    const imp = await json(res);
    importId = imp.id;
    // Row 1 is a valid draft but not complete enough to submit (BR-PRD-18), so no row is importable.
    expect(imp).toMatchObject({ status: "failed", rowsTotal: 6, rowsValid: 0, rowsInvalid: 6, createdProductIds: [] });
    expect(imp.errors.filter((e: Json) => e.row === 1).map((e: Json) => e.field)).toEqual(
      expect.arrayContaining(["description", "images", "lead_time_days"]),
    );
    const byRow = new Map(imp.errors.map((e: Json) => [e.row, e]));
    expect(byRow.get(2)).toMatchObject({ field: "moq" });
    expect(byRow.get(3)).toMatchObject({ field: "attr:fabric" });
    expect(byRow.get(4)).toMatchObject({ field: "name" });
    expect(byRow.get(5)).toMatchObject({ field: "price_max" });
    expect(byRow.get(6)).toMatchObject({ field: "incoterms" });
    expect(await db.auditLog.count({ where: { action: "product_import.created", entityId: imp.id } })).toBe(1);
    // The upload is used once.
    const reuse = await call(createImport, I, { jar: A.owner.jar, body: { uploadId: f.id, categoryId: category.id } });
    expect(reuse.status).toBe(422);
  });

  it("PRD-13 reads my import; another tenant gets 404; malformed id 404", async () => {
    expect((await call(getImport, `${I}/${importId}`, { jar: A.owner.jar, params: { importId } })).status).toBe(200);
    expect((await call(getImport, `${I}/${importId}`, { jar: B.owner.jar, params: { importId } })).status).toBe(404);
    expect((await call(getImport, `${I}/x`, { jar: A.owner.jar, params: { importId: "x" } })).status).toBe(404);
    expect((await call(getImport, `${I}/${importId}`, { jar: sales.jar, params: { importId } })).status).toBe(403);
    expect((await call(getImport, `${I}/${importId}`, { params: { importId } })).status).toBe(401);
  });

  it("BR-PRD-18: rows failing the full submit validation are reported with the product name; warnings listed", async () => {
    const f = await csvUpload(A.owner.id, A.company.id, await submitCsv(A.owner.id, A.company.id));
    const res = await call(createImport, I, { jar: A.owner.jar, body: { uploadId: f.id, categoryId: category.id } });
    expect(res.status).toBe(202);
    const imp = await json(res);
    importId = imp.id;
    expect(imp).toMatchObject({ status: "ready", rowsTotal: 5, rowsValid: 1, rowsInvalid: 4, createdProductIds: [] });
    const fields = (row: number) => imp.errors.filter((e: Json) => e.row === row).map((e: Json) => e.field);
    expect(fields(1)).toEqual([]);
    expect(fields(2)).toEqual(expect.arrayContaining(["description", "images", "lead_time_days"]));
    expect(imp.errors.find((e: Json) => e.row === 2)).toMatchObject({ product: "Draft Only Tee" });
    expect(fields(3)).toEqual(["attr:fabric"]);
    expect(fields(4)).toEqual(["images"]);
    expect(fields(5)).toEqual(["images"]);
    expect(imp.warnings).toEqual([{ row: 0, product: null, field: "colour", message: expect.any(String) }]);
    // PRD-13 returns the same report.
    const read = await json(await call(getImport, `${I}/${importId}`, { jar: A.owner.jar, params: { importId } }));
    expect(read.errors).toEqual(imp.errors);
    expect(read.warnings).toEqual(imp.warnings);
  });

  it("PRD-14 creates valid rows in Pending Review via the submit path (audit, queue, flag hits) once; another tenant 404; a repeat 409", async () => {
    expect((await call(commitImport, `${I}/${importId}/commit`, { jar: B.owner.jar, params: { importId } })).status).toBe(404);
    const res = await call(commitImport, `${I}/${importId}/commit`, { jar: A.owner.jar, params: { importId } });
    expect(res.status).toBe(200);
    const imp = await json(res);
    expect(imp.status).toBe("committed");
    expect(imp.createdProductIds).toHaveLength(1);
    const p = await db.product.findFirstOrThrow({ where: { publicId: imp.createdProductIds[0] }, include: { images: true } });
    expect(p).toMatchObject({ status: "pending_review", name: "Basic Tee", sku: "SKU-1", moq: 100, leadTimeDays: 30, supplierId: A.company.id });
    expect(p.incoterms).toEqual(["FOB", "CIF"]);
    expect(Number(p.priceMinMinor)).toBe(250);
    expect(p.images).toHaveLength(3);
    // Audit: created as a draft, then the status-machine submit (draft -> pending_review) with the flag-hit list.
    const rows = await db.auditLog.findMany({ where: { entityId: p.id }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["product.created", "product.submitted"]);
    expect(rows[1]!.metadata).toMatchObject({ flagHits: [] });
    // Moderation queue (MOD-01) lists it as a new submission.
    const q = await json(await call(queue, `/api/v1/admin/moderation/queue?supplierId=${A.company.publicId}&limit=100`, { jar: moderator.jar }));
    expect(q.items.find((i: Json) => i.productId === p.publicId)).toMatchObject({ kind: "new" });
    const again = await call(commitImport, `${I}/${importId}/commit`, { jar: A.owner.jar, params: { importId } });
    expect(again.status).toBe(409);
    expect(await db.auditLog.count({ where: { action: "product_import.committed", entityId: importId } })).toBe(1);
  });

  it("caps a file at 500 rows: 500 accepted for validation, 501 fails the whole file", async () => {
    const head = "name,moq,unit";
    const body = (n: number) => [head, ...Array.from({ length: n }, (_, k) => `Item ${k + 1},10,pieces`)].join("\r\n");
    const ok = await json(
      await call(createImport, I, { jar: A.owner.jar, body: { uploadId: (await csvUpload(A.owner.id, A.company.id, body(500))).id, categoryId: category.id } }),
    );
    expect(ok.rowsTotal).toBe(500);
    expect(ok.errors.some((e: Json) => e.row === 0)).toBe(false);
    const big = await json(
      await call(createImport, I, { jar: A.owner.jar, body: { uploadId: (await csvUpload(A.owner.id, A.company.id, body(501))).id, categoryId: category.id } }),
    );
    expect(big).toMatchObject({ status: "failed", rowsTotal: 0, rowsValid: 0 });
    expect(big.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect(big.errors[0].message).toContain("500");
  }, 60_000);

  it("an unverified company imports products for review only with FF_UNVERIFIED_SUPPLIER_LISTING (B-09); off → 403 supplier_not_verified", async () => {
    const U = await verifiedSupplier({ level: "unverified" });
    // Off branch, kept for production (approved flags stay off there, D-31).
    await withFlag("FF_UNVERIFIED_SUPPLIER_LISTING", false, async () => {
      const f = await csvUpload(U.owner.id, U.company.id, await submitCsv(U.owner.id, U.company.id));
      const res = await call(createImport, I, { jar: U.owner.jar, body: { uploadId: f.id, categoryId: category.id } });
      expect(res.status).toBe(403);
      expect((await json(res)).error.details.reason).toBe("supplier_not_verified");
    });
    // On (B-09 approved, the default outside production): unverified suppliers may submit products for moderation.
    const f = await csvUpload(U.owner.id, U.company.id, await submitCsv(U.owner.id, U.company.id));
    const res = await call(createImport, I, { jar: U.owner.jar, body: { uploadId: f.id, categoryId: category.id } });
    expect(res.status).toBe(202);
    expect(await json(res)).toMatchObject({ status: "ready", rowsTotal: 5, rowsValid: 1 });
  });

  it("a file with no valid rows fails; a missing header fails; another user's upload is 422; sales 403; 401", async () => {
    const bad = await csvUpload(A.owner.id, A.company.id, "title,moq\r\nTee,10\r\n");
    const r1 = await json(await call(createImport, I, { jar: A.owner.jar, body: { uploadId: bad.id, categoryId: category.id } }));
    expect(r1.status).toBe("failed");
    expect(r1.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect((await call(commitImport, `${I}/${r1.id}/commit`, { jar: A.owner.jar, params: { importId: r1.id } })).status).toBe(409);
    const theirs = await csvUpload(B.owner.id, B.company.id, CSV);
    expect((await call(createImport, I, { jar: A.owner.jar, body: { uploadId: theirs.id, categoryId: category.id } })).status).toBe(422);
    expect((await call(createImport, I, { jar: A.owner.jar, body: { uploadId: theirs.id } })).status).toBe(422);
    expect((await call(createImport, I, { jar: sales.jar, body: { uploadId: theirs.id, categoryId: category.id } })).status).toBe(403);
    expect((await call(createImport, I, { body: { uploadId: theirs.id, categoryId: category.id } })).status).toBe(401);
  });

  it("all import endpoints are 404 while FF_PRODUCT_CSV_IMPORT is off", async () => {
    await withFlag("FF_PRODUCT_CSV_IMPORT", false, async () => {
      const f = await csvUpload(A.owner.id, A.company.id, CSV);
      expect((await call(createImport, I, { jar: A.owner.jar, body: { uploadId: f.id, categoryId: category.id } })).status).toBe(404);
      expect((await call(getImport, `${I}/${importId}`, { jar: A.owner.jar, params: { importId } })).status).toBe(404);
      expect((await call(commitImport, `${I}/${importId}/commit`, { jar: A.owner.jar, params: { importId } })).status).toBe(404);
    });
  });
});

describe("PRD-16 appeal, MOD-08 list, MOD-09 decide", () => {
  async function rejected() {
    const body = await completeProductBody(A.owner.id, A.company.id, category.id);
    const p = await json(await call(createProduct, "/api/v1/supplier/products", { jar: A.owner.jar, body }));
    await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: A.owner.jar, params: { productId: p.id } });
    const r = await call(reject, `/api/v1/admin/moderation/products/${p.id}/reject`, {
      jar: moderator.jar,
      params: { productId: p.id },
      body: { reasonCode: "ip_concern", note: "Brand logo visible." },
    });
    expect(r.status).toBe(200);
    return p as Json;
  }
  const appealPath = (id: string) => `/api/v1/supplier/products/${id}/appeals`;

  it("opens an appeal on a rejected product (back to the queue), once; a draft is 409; other tenant 404", async () => {
    const p = await rejected();
    const doc = await productUpload(A.owner.id, A.company.id, "product_document");
    const res = await call(appealProduct, appealPath(p.id), {
      jar: sales.jar,
      params: { productId: p.id },
      body: { message: "We hold the trademark licence; see attached letter.", uploadIds: [doc.id] },
    });
    expect(res.status).toBe(201);
    const a = await json(res);
    expect(a).toMatchObject({ status: "open", product: { id: p.id }, supplier: { id: A.company.publicId }, originalReason: "ip_concern" });
    const mine = await json(await call(getProduct, `/api/v1/supplier/products/${p.id}`, { jar: A.owner.jar, params: { productId: p.id } }));
    expect(mine.status).toBe("pending_review");
    const twice = await call(appealProduct, appealPath(p.id), { jar: A.owner.jar, params: { productId: p.id }, body: { message: "Second appeal message" } });
    expect(twice.status).toBe(409);
    // MOD-03 refuses while the appeal is open.
    const direct = await call(approve, `/api/v1/admin/moderation/products/${p.id}/approve`, { jar: moderator.jar, params: { productId: p.id }, body: {} });
    expect(direct.status).toBe(409);
    expect((await json(direct)).error.details.reason).toBe("appeal_pending");

    const draft = await json(await call(createProduct, "/api/v1/supplier/products", { jar: A.owner.jar, body: { name: "Draft only", categoryId: category.id } }));
    const r409 = await call(appealProduct, appealPath(draft.id), { jar: A.owner.jar, params: { productId: draft.id }, body: { message: "Please review this draft." } });
    expect(r409.status).toBe(409);
    expect((await json(r409)).error.details.reason).toBe("invalid_state_transition");
    expect((await call(appealProduct, appealPath(p.id), { jar: B.owner.jar, params: { productId: p.id }, body: { message: "Not my product at all" } })).status).toBe(404);
  });

  it("422 short message or foreign upload, 401, 403 viewer, 404 with the flag off", async () => {
    const p = await rejected();
    expect((await call(appealProduct, appealPath(p.id), { jar: A.owner.jar, params: { productId: p.id }, body: { message: "short" } })).status).toBe(422);
    const foreign = await productUpload(B.owner.id, B.company.id, "product_document");
    expect(
      (await call(appealProduct, appealPath(p.id), { jar: A.owner.jar, params: { productId: p.id }, body: { message: "Long enough message", uploadIds: [foreign.id] } })).status,
    ).toBe(422);
    expect((await call(appealProduct, appealPath(p.id), { params: { productId: p.id }, body: { message: "Long enough message" } })).status).toBe(401);
    const viewer = await memberOf(A.company.id, "viewer", "appeal-viewer");
    expect((await call(appealProduct, appealPath(p.id), { jar: viewer.jar, params: { productId: p.id }, body: { message: "Long enough message" } })).status).toBe(403);
    await withFlag("FF_MODERATION_APPEALS", false, async () => {
      expect((await call(appealProduct, appealPath(p.id), { jar: A.owner.jar, params: { productId: p.id }, body: { message: "Long enough message" } })).status).toBe(404);
      expect((await call(listAppeals, "/api/v1/admin/moderation/appeals", { jar: moderator.jar })).status).toBe(404);
    });
  });

  it("MOD-08 lists open appeals; MOD-09 uphold keeps the rejection, overturn puts the product live; repeat 409", async () => {
    const p1 = await rejected();
    const p2 = await rejected();
    const a1 = await json(await call(appealProduct, appealPath(p1.id), { jar: A.owner.jar, params: { productId: p1.id }, body: { message: "Appeal number one, please." } }));
    const a2 = await json(await call(appealProduct, appealPath(p2.id), { jar: A.owner.jar, params: { productId: p2.id }, body: { message: "Appeal number two, please." } }));
    const list = await call(listAppeals, "/api/v1/admin/moderation/appeals?status=open&limit=100", { jar: support.jar });
    expect(list.status).toBe(200);
    const ids = (await json(list)).items.map((x: Json) => x.id);
    expect(ids).toEqual(expect.arrayContaining([a1.id, a2.id]));
    expect((await call(listAppeals, "/api/v1/admin/moderation/appeals?status=pending", { jar: support.jar })).status).toBe(422);
    expect((await call(listAppeals, "/api/v1/admin/moderation/appeals", { jar: A.owner.jar })).status).toBe(403);

    const D = (id: string) => `/api/v1/admin/moderation/appeals/${id}/decide`;
    expect((await call(decideAppeal, D(a1.id), { jar: support.jar, params: { appealId: a1.id }, body: { decision: "uphold", note: "No" } })).status).toBe(403);
    expect((await call(decideAppeal, D(a1.id), { jar: moderator.jar, params: { appealId: a1.id }, body: { decision: "maybe", note: "Hmm" } })).status).toBe(422);
    const up = await call(decideAppeal, D(a1.id), { jar: moderator.jar, params: { appealId: a1.id }, body: { decision: "uphold", note: "Logo still visible." } });
    expect(up.status).toBe(200);
    expect((await json(up)).status).toBe("upheld");
    expect((await db.product.findFirstOrThrow({ where: { publicId: p1.id } })).status).toBe("rejected");
    const over = await call(decideAppeal, D(a2.id), { jar: moderator.jar, params: { appealId: a2.id }, body: { decision: "overturn", note: "Licence verified." } });
    expect(over.status).toBe(200);
    const p2row = await db.product.findFirstOrThrow({ where: { publicId: p2.id } });
    expect(p2row.status).toBe("approved");
    expect(p2row.publishedAt).not.toBeNull();
    expect(await db.notification.count({ where: { userId: A.owner.id, type: "product.appeal_overturned" } })).toBeGreaterThan(0);
    expect(await db.auditLog.count({ where: { action: "moderation_appeal.decided", entityPublicId: { in: [p1.id, p2.id] } } })).toBe(2);
    const again = await call(decideAppeal, D(a2.id), { jar: moderator.jar, params: { appealId: a2.id }, body: { decision: "uphold", note: "Changed mind" } });
    expect(again.status).toBe(409);
    const unknown = randomUUID();
    expect((await call(decideAppeal, D(unknown), { jar: moderator.jar, params: { appealId: unknown }, body: { decision: "uphold", note: "None" } })).status).toBe(404);
    expect((await call(decideAppeal, D(a2.id), { params: { appealId: a2.id }, body: { decision: "uphold", note: "anon" } })).status).toBe(401);
  });
});

describe("HS-01..07 HS code mapping", () => {
  const H = "/api/v1/admin/hs-codes";
  let hsId: string;
  const code = `61${String(Math.floor(Math.random() * 90) + 10)}`;

  it("HS-02 creates (201), a duplicate is 409, a bad code 422; suppliers and staff without 2FA 403; 401", async () => {
    const res = await call(createHs, H, {
      jar: moderator.jar,
      body: { code: `${code}.10`, description: "T-shirts, singlets, knitted, of cotton", notes: "Informational only", dutyNotes: { eu: "12%", us: "16.5%" }, categoryIds: [category.id] },
    });
    expect(res.status).toBe(201);
    const h = await json(res);
    hsId = h.id;
    expect(h).toMatchObject({ code: `${code}.10`, notes: "Informational only", categoryIds: [category.id], dutyNotes: { eu: "12%", us: "16.5%" } });
    expect((await call(createHs, H, { jar: moderator.jar, body: { code: `${code}10`, description: "Same digits" } })).status).toBe(409);
    expect((await call(createHs, H, { jar: moderator.jar, body: { code: "61", description: "Too short" } })).status).toBe(422);
    expect((await call(createHs, H, { jar: A.owner.jar, body: { code: "6201", description: "Supplier" } })).status).toBe(403);
    const half = await staffWithout2fa("moderator");
    expect((await call(createHs, H, { jar: half.jar, body: { code: "6201", description: "No 2FA" } })).status).toBe(403);
    expect((await call(createHs, H, { jar: support.jar, body: { code: "6201", description: "Support" } })).status).toBe(403);
    expect((await call(createHs, H, { body: { code: "6201", description: "Anon" } })).status).toBe(401);
    expect(await db.auditLog.count({ where: { action: "hs_code.created", entityId: hsId } })).toBe(1);
  });

  it("HS-01 lists and HS-06 suggests for the product form; a product may then use the code", async () => {
    const list = await json(await call(listHs, `${H}?q=${code}&limit=10`, { jar: moderator.jar }));
    expect(list.items.map((x: Json) => x.id)).toContain(hsId);
    expect((await call(listHs, `${H}?cursor=zz`, { jar: moderator.jar })).status).toBe(422);
    const s = await call(searchHs, `/api/v1/hs-codes?categoryId=${category.id}`, { jar: sales.jar });
    expect(s.status).toBe(200);
    expect((await json(s)).items.map((x: Json) => x.id)).toContain(hsId);
    expect((await call(searchHs, "/api/v1/hs-codes", { jar: moderator.jar })).status).toBe(403);
    expect((await call(searchHs, "/api/v1/hs-codes")).status).toBe(401);
    const withHs = await call(createProduct, "/api/v1/supplier/products", { jar: A.owner.jar, body: { name: "HS Tee", categoryId: category.id, hsCode: `${code}10` } });
    expect(withHs.status).toBe(201);
    expect((await call(createProduct, "/api/v1/supplier/products", { jar: A.owner.jar, body: { name: "Bad HS", categoryId: category.id, hsCode: "9999.99" } })).status).toBe(422);
  });

  it("HS-03 updates; HS-05 replaces a category mapping and returns the category; 404 unknown", async () => {
    const upd = await call(patchHs, `${H}/${hsId}`, { method: "PATCH", jar: moderator.jar, params: { hsCodeId: hsId }, body: { description: "Knitted cotton T-shirts", notes: null, dutyNotes: { eu: null } } });
    expect(upd.status).toBe(200);
    expect(await json(upd)).toMatchObject({ description: "Knitted cotton T-shirts", notes: null, dutyNotes: { eu: null, us: "16.5%" } });
    expect((await call(patchHs, `${H}/${hsId}`, { method: "PATCH", jar: moderator.jar, params: { hsCodeId: hsId }, body: {} })).status).toBe(422);
    const unknown = randomUUID();
    expect((await call(patchHs, `${H}/${unknown}`, { method: "PATCH", jar: moderator.jar, params: { hsCodeId: unknown }, body: { description: "Nope" } })).status).toBe(404);
    const other = await makeCategory();
    const map = await call(mapHs, `/api/v1/admin/categories/${other.id}/hs-codes`, { method: "PUT", jar: moderator.jar, params: { categoryId: other.id }, body: { hsCodeIds: [hsId] } });
    expect(map.status).toBe(200);
    expect(await json(map)).toMatchObject({ id: other.id, slug: other.slug, visibility: "visible", children: [] });
    expect(await db.categoryHsCode.count({ where: { categoryId: other.id, hsCodeId: hsId } })).toBe(1);
    expect((await call(mapHs, `/api/v1/admin/categories/${unknown}/hs-codes`, { method: "PUT", jar: moderator.jar, params: { categoryId: unknown }, body: { hsCodeIds: [] } })).status).toBe(404);
    expect((await call(mapHs, `/api/v1/admin/categories/${other.id}/hs-codes`, { method: "PUT", jar: moderator.jar, params: { categoryId: other.id }, body: { hsCodeIds: [unknown] } })).status).toBe(422);
    expect((await call(mapHs, `/api/v1/admin/categories/${other.id}/hs-codes`, { method: "PUT", jar: support.jar, params: { categoryId: other.id }, body: { hsCodeIds: [] } })).status).toBe(403);
    expect(await db.auditLog.count({ where: { action: "category.hs_codes_set", entityId: other.id } })).toBe(1);
  });

  it("HS-07 imports rows: dry run counts, invalid rows and unknown slugs reported, skip_existing / upsert", async () => {
    const fresh = `62${String(Math.floor(Math.random() * 90) + 10)}`;
    const rows = [
      { code: fresh, description: "Woven garments", categorySlugs: [category.slug] },
      { code: `${code}.10`, description: "Updated via import" },
      { code: "12", description: "Bad code" },
      { code: `${fresh}.20`, description: "Unknown slug", categorySlugs: ["no-such-category"] },
    ];
    const dry = await json(await call(importHs, `${H}/import`, { jar: moderator.jar, body: { rows, dryRun: true } }));
    expect(dry).toMatchObject({ dryRun: true, created: 1, updated: 0, skipped: 1 });
    expect(dry.errors.map((e: Json) => e.row).sort()).toEqual([3, 4]);
    expect(await db.hsCode.count({ where: { code: fresh } })).toBe(0);
    const up = await json(await call(importHs, `${H}/import`, { jar: moderator.jar, body: { rows, mode: "upsert" } }));
    expect(up).toMatchObject({ dryRun: false, created: 1, updated: 1, skipped: 0 });
    expect((await db.hsCode.findUniqueOrThrow({ where: { id: hsId } })).description).toBe("Updated via import");
    expect(await db.auditLog.count({ where: { action: "hs_code.imported" } })).toBeGreaterThan(0);
    expect((await call(importHs, `${H}/import`, { jar: moderator.jar, body: { rows: [] } })).status).toBe(422);
    expect((await call(importHs, `${H}/import`, { jar: support.jar, body: { rows } })).status).toBe(403);
  });

  it("HS-04 deletes (204, then 404); every HS endpoint is 404 while FF_HS_CODE_MAPPING is off", async () => {
    await withFlag("FF_HS_CODE_MAPPING", false, async () => {
      expect((await call(listHs, H, { jar: moderator.jar })).status).toBe(404);
      expect((await call(createHs, H, { jar: moderator.jar, body: { code: "6301", description: "Blankets" } })).status).toBe(404);
      expect((await call(patchHs, `${H}/${hsId}`, { method: "PATCH", jar: moderator.jar, params: { hsCodeId: hsId }, body: { description: "Off" } })).status).toBe(404);
      expect((await call(deleteHs, `${H}/${hsId}`, { method: "DELETE", jar: moderator.jar, params: { hsCodeId: hsId } })).status).toBe(404);
      expect((await call(importHs, `${H}/import`, { jar: moderator.jar, body: { rows: [{ code: "6301", description: "Off" }] } })).status).toBe(404);
      expect((await call(mapHs, `/api/v1/admin/categories/${category.id}/hs-codes`, { method: "PUT", jar: moderator.jar, params: { categoryId: category.id }, body: { hsCodeIds: [] } })).status).toBe(404);
      expect((await call(searchHs, "/api/v1/hs-codes", { jar: sales.jar })).status).toBe(404);
    });
    expect((await call(deleteHs, `${H}/${hsId}`, { method: "DELETE", jar: support.jar, params: { hsCodeId: hsId } })).status).toBe(403);
    expect((await call(deleteHs, `${H}/${hsId}`, { method: "DELETE", jar: moderator.jar, params: { hsCodeId: hsId } })).status).toBe(204);
    expect((await call(deleteHs, `${H}/${hsId}`, { method: "DELETE", jar: moderator.jar, params: { hsCodeId: hsId } })).status).toBe(404);
    expect(await db.auditLog.count({ where: { action: "hs_code.deleted", entityId: hsId } })).toBe(1);
  });
});
