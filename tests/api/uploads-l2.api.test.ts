// Security L-2 (T1-19): UPL-02 re-encodes images (EXIF/metadata stripped, orientation applied, polyglot payloads
// dropped, undecodable "images" rejected and deleted) and UPL-05 / served files use Content-Disposition attachment for
// everything except the re-encoded image types, with a sandboxing CSP on bytes served from this origin.
import { afterAll, describe, expect, it } from "vitest";
import { POST as createIntent } from "../../apps/web/src/app/api/v1/uploads/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { GET as localGet, PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { call, createBuyer, createSupplier, db, json, type Jar } from "./_helpers";
import { JPEG_WITH_EXIF, PNG, sharp } from "./_images";
import { makeCategory } from "./_supplier";

afterAll(async () => db.$disconnect());

async function put(jar: Jar, purpose: string, contentType: string, bytes: Buffer, fileName: string) {
  const i = await json(await call(createIntent, "/api/v1/uploads", { jar, body: { purpose, fileName, contentType, sizeBytes: bytes.byteLength } }));
  const r = await call(localPut, i.uploadUrl, {
    method: "PUT",
    params: { uploadId: i.uploadId },
    rawBody: Uint8Array.from(bytes).buffer,
    origin: null,
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": contentType },
  });
  expect(r.status).toBe(200);
  return i.uploadId as string;
}

async function download(jar: Jar, id: string) {
  const dl = await call(content, "/x", { jar, params: { uploadId: id } });
  expect(dl.status).toBe(302);
  return call(localGet, dl.headers.get("location")!, { params: { uploadId: id } });
}

describe("UPL-02 image re-encode", () => {
  it("strips EXIF from a JPEG, applies its orientation and stores the clean bytes (hash and size updated)", async () => {
    const s = await createSupplier("l2-jpeg");
    expect(JPEG_WITH_EXIF.includes(Buffer.from("FictionalCam"))).toBe(true);
    const id = await put(s.jar, "product_image", "image/jpeg", JPEG_WITH_EXIF, "bag.jpg");
    const done = await call(complete, "/x", { jar: s.jar, body: {}, params: { uploadId: id } });
    expect(done.status).toBe(200);
    const row = await db.fileObject.findUniqueOrThrow({ where: { id } });
    const res = await download(s.jar, id);
    expect(res.headers.get("content-disposition")).toMatch(/^inline;/);
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.byteLength).toBe(row.sizeBytes);
    expect(bytes.includes(Buffer.from("FictionalCam"))).toBe(false);
    expect(bytes.includes(Buffer.from("GPS 23.8103N"))).toBe(false);
    const meta = await sharp(bytes).metadata();
    expect(meta.exif).toBeUndefined();
    // Orientation 6 (rotate 90°) was applied to the pixels: 1200×900 became 900×1200.
    expect([meta.width, meta.height]).toEqual([900, 1200]);
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: id, action: "upload.completed" } });
    expect(audit.after).toMatchObject({ reencoded: true, sha256: row.sha256 });
  });

  it("drops a payload appended after the image (polyglot) and rejects bytes that only look like a PNG", async () => {
    const s = await createSupplier("l2-poly");
    const payload = Buffer.from("<html><script>alert(document.cookie)</script></html>");
    const polyglot = Buffer.concat([PNG, payload]);
    const id = await put(s.jar, "product_image", "image/png", polyglot, "poly.png");
    expect((await call(complete, "/x", { jar: s.jar, body: {}, params: { uploadId: id } })).status).toBe(200);
    const bytes = Buffer.from(await (await download(s.jar, id)).arrayBuffer());
    expect(bytes.includes(payload)).toBe(false);

    const fake = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    const bad = await put(s.jar, "product_image", "image/png", fake, "fake.png");
    const r = await call(complete, "/x", { jar: s.jar, body: {}, params: { uploadId: bad } });
    expect(r.status).toBe(422);
    expect((await json(r)).error.details.issues[0].code).toBe("content_mismatch");
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: bad } })).deletedAt).not.toBeNull();
    expect(await db.auditLog.count({ where: { entityId: bad, action: "upload.rejected" } })).toBe(1);
  });
});

describe("UPL-05 Content-Disposition", () => {
  it("private PDFs download as attachments with a sandboxing CSP and nosniff", async () => {
    const b = await createBuyer("l2-pdf");
    const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
    const id = await put(b.jar, "rfq_attachment", "application/pdf", PDF, "spec.pdf");
    await call(complete, "/x", { jar: b.jar, body: {}, params: { uploadId: id } });
    const res = await download(b.jar, id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="spec.pdf"/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });
});

describe("UPL-09 serves a public file only while its owner entity is public", () => {
  async function attached(type: "Product" | "SupplierCompany" | "Category" | "Document", attachedId: string) {
    const s = await createSupplier("l2-pub");
    const id = await put(s.jar, "product_image", "image/png", PNG, "pub.png");
    await call(complete, "/x", { jar: s.jar, body: {}, params: { uploadId: id } });
    await db.fileObject.update({ where: { id }, data: { status: "attached", attachedType: type, attachedId } });
    return id;
  }
  const serve = (id: string) => call(publicFile, `/api/v1/files/${id}`, { params: { uploadId: id } });

  it("product images: approved only (draft, pending, rejected, changes requested, archived, deleted → 404)", async () => {
    const s = await createSupplier("l2-prod");
    const cat = await makeCategory();
    const p = await db.product.create({
      data: { id: crypto.randomUUID(), supplierId: s.company.id, categoryId: cat.id, name: "Fictional bag", slug: `bag-${crypto.randomUUID().slice(0, 8)}`, moq: 10, unit: "pcs", status: "draft" },
    });
    const id = await attached("Product", p.id);
    for (const status of ["draft", "pending_review", "rejected", "changes_requested"] as const) {
      await db.product.update({ where: { id: p.id }, data: { status } });
      expect((await serve(id)).status, status).toBe(404);
    }
    await db.product.update({ where: { id: p.id }, data: { status: "archived", archivedAt: new Date(), archivedFromStatus: "approved" } });
    expect((await serve(id)).status).toBe(404);
    await db.product.update({ where: { id: p.id }, data: { status: "approved", archivedAt: null, archivedFromStatus: null } });
    expect((await serve(id)).status).toBe(200);
    await db.product.update({ where: { id: p.id }, data: { deletedAt: new Date() } });
    expect((await serve(id)).status).toBe(404);
    // An approved product of a suspended supplier is not public either.
    await db.product.update({ where: { id: p.id }, data: { deletedAt: null } });
    await db.supplierCompany.update({ where: { id: s.company.id }, data: { status: "suspended" } });
    expect((await serve(id)).status).toBe(404);
  });

  it("company assets need an active supplier, category images an active visible category; other owners are 404", async () => {
    const s = await createSupplier("l2-co");
    const coFile = await attached("SupplierCompany", s.company.id);
    expect((await serve(coFile)).status).toBe(200);
    await db.supplierCompany.update({ where: { id: s.company.id }, data: { status: "pending" } });
    expect((await serve(coFile)).status).toBe(404);

    const cat = await makeCategory();
    const catFile = await attached("Category", cat.id);
    expect((await serve(catFile)).status).toBe(200);
    await db.category.update({ where: { id: cat.id }, data: { visibility: "hidden" } });
    expect((await serve(catFile)).status).toBe(404);
    await db.category.update({ where: { id: cat.id }, data: { visibility: "public", status: "archived", archivedAt: new Date() } });
    expect((await serve(catFile)).status).toBe(404);

    const doc = await attached("Document", crypto.randomUUID());
    expect((await serve(doc)).status).toBe(404);
  });
});
