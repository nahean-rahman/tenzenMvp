// Review M0 B3: UPL-01 needs the permission key of the upload purpose in the caller's active workspace
// (ROLES_AND_PERMISSIONS "Upload purposes"); UPL-02 / UPL-06 are limited to the uploader or a holder of that key in
// the upload's company. A supplier Viewer may read company files but not create public, product or verification
// uploads, and cannot delete a colleague's upload.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { POST as createIntent } from "../../apps/web/src/app/api/v1/uploads/route";
import { GET as getUpload, DELETE as deleteUpload } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { GET as listUploads } from "../../apps/web/src/app/api/v1/uploads/route";
import { buyerTeam } from "./_buyer";
import { call, createBuyer, createSupplier, createUser, db, json, signIn, uniqueEmail, type Jar } from "./_helpers";
import { PNG } from "./_images";

afterAll(async () => db.$disconnect());

const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
// A real PNG: UPL-02 re-encodes images (security L-2), so magic bytes followed by junk no longer pass.

/** A signed-in member of an existing company with the given role. */
async function member(kind: "buyer" | "supplier", companyId: string, role: string, tag: string) {
  const u = await createUser({ email: uniqueEmail(tag) });
  await db.membership.create({
    data: {
      id: randomUUID(),
      userId: u.id,
      companyKind: kind,
      ...(kind === "buyer" ? { buyerCompanyId: companyId } : { supplierCompanyId: companyId }),
      role: role as "viewer",
    },
  });
  const { jar } = await signIn(u.email);
  return { ...u, jar };
}

const intent = (jar: Jar, purpose: string, contentType: string, bytes: Buffer, fileName = "f.bin") =>
  call(createIntent, "/api/v1/uploads", {
    jar,
    body: { purpose, fileName, contentType, sizeBytes: bytes.byteLength },
  });

async function uploaded(jar: Jar, purpose: string, contentType: string, bytes: Buffer) {
  const res = await intent(jar, purpose, contentType, bytes);
  expect(res.status).toBe(201);
  const i = await json(res);
  const put = await call(localPut, i.uploadUrl, {
    method: "PUT",
    params: { uploadId: i.uploadId },
    rawBody: Uint8Array.from(bytes).buffer,
    origin: null,
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": contentType },
  });
  expect(put.status).toBe(200);
  return i.uploadId as string;
}

describe("UPL-01 permission per purpose (B3)", () => {
  it("a supplier Viewer cannot create product, company or verification uploads (403 missing_permission)", async () => {
    const owner = await createSupplier("uplperm");
    const viewer = await member("supplier", owner.company.id, "viewer", "uplviewer");
    for (const [purpose, type, bytes] of [
      ["product_image", "image/png", PNG],
      ["product_document", "application/pdf", PDF],
      ["company_logo", "image/png", PNG],
      ["company_catalog", "application/pdf", PDF],
      ["verification_document", "application/pdf", PDF],
      ["certification", "application/pdf", PDF],
      ["quotation_attachment", "application/pdf", PDF],
      ["shipment_document", "application/pdf", PDF],
    ] as const) {
      const r = await intent(viewer.jar, purpose, type, bytes);
      expect(r.status, purpose).toBe(403);
      expect((await json(r)).error.details.reason, purpose).toBe("missing_permission");
    }
    expect(await db.fileObject.count({ where: { ownerId: viewer.id } })).toBe(0);
    // The Viewer still attaches files to their own support tickets (support.tickets.own).
    expect((await intent(viewer.jar, "ticket_attachment", "application/pdf", PDF)).status).toBe(201);
  });

  it("an Owner may create every supplier purpose; Sales gets products but not verification documents", async () => {
    const owner = await createSupplier("uplowner");
    for (const [purpose, type, bytes] of [
      ["product_image", "image/png", PNG],
      ["company_logo", "image/png", PNG],
      ["verification_document", "application/pdf", PDF],
      ["quotation_attachment", "application/pdf", PDF],
      ["shipment_document", "application/pdf", PDF],
    ] as const) {
      expect((await intent(owner.jar, purpose, type, bytes)).status, purpose).toBe(201);
    }
    const sales = await createSupplier("uplsales", "sales");
    expect((await intent(sales.jar, "product_image", "image/png", PNG)).status).toBe(201);
    expect((await intent(sales.jar, "verification_document", "application/pdf", PDF)).status).toBe(403);
    expect((await intent(sales.jar, "company_logo", "image/png", PNG)).status).toBe(403);
  });

  it("a buyer Viewer cannot attach files to RFQs or disputes; the buyer Owner can", async () => {
    const owner = await createBuyer("uplbuyer");
    const viewer = await member("buyer", owner.company.id, "viewer", "uplbviewer");
    for (const purpose of ["rfq_attachment", "inquiry_attachment", "dispute_evidence", "order_document"]) {
      expect((await intent(viewer.jar, purpose, "application/pdf", PDF)).status, purpose).toBe(403);
      expect((await intent(owner.jar, purpose, "application/pdf", PDF)).status, purpose).toBe(201);
    }
  });
});

describe("UPL-02 / UPL-06 uploader or key holder only (B3)", () => {
  it("a Viewer cannot complete or delete a colleague's upload (403); the Owner and a Manager can", async () => {
    const owner = await createSupplier("upldel");
    const viewer = await member("supplier", owner.company.id, "viewer", "upldelviewer");
    const manager = await member("supplier", owner.company.id, "manager", "upldelmgr");

    const pending = await uploaded(owner.jar, "verification_document", "application/pdf", PDF);
    const c = await call(complete, "/x", { jar: viewer.jar, body: {}, params: { uploadId: pending } });
    expect(c.status).toBe(403);
    expect((await json(c)).error.details.reason).toBe("missing_permission");
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: pending } })).status).toBe("pending");
    // A teammate holding supplier.verification.documents.write may complete it.
    expect((await call(complete, "/x", { jar: manager.jar, body: {}, params: { uploadId: pending } })).status).toBe(200);

    // The Viewer still reads company files (upload.company_id = active company) but cannot delete them.
    expect((await call(getUpload, "/x", { jar: viewer.jar, params: { uploadId: pending } })).status).toBe(200);
    const d = await call(deleteUpload, "/x", { method: "DELETE", jar: viewer.jar, params: { uploadId: pending } });
    expect(d.status).toBe(403);
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: pending } })).deletedAt).toBeNull();
    expect(await db.auditLog.count({ where: { entityId: pending, action: "upload.deleted" } })).toBe(0);

    // The Manager (key holder, not the uploader) may delete it.
    expect((await call(deleteUpload, "/x", { method: "DELETE", jar: manager.jar, params: { uploadId: pending } })).status).toBe(204);

    // The uploader may always complete and delete their own upload (here the Viewer's own ticket attachment).
    const own = await uploaded(viewer.jar, "ticket_attachment", "application/pdf", PDF);
    expect((await call(complete, "/x", { jar: viewer.jar, body: {}, params: { uploadId: own } })).status).toBe(200);
    expect((await call(deleteUpload, "/x", { method: "DELETE", jar: viewer.jar, params: { uploadId: own } })).status).toBe(204);
  });

  it("a Sales member cannot delete a colleague's verification document but can delete a colleague's product image", async () => {
    const owner = await createSupplier("uplsalesdel");
    const sales = await member("supplier", owner.company.id, "sales", "uplsalesdel2");
    const doc = await uploaded(owner.jar, "verification_document", "application/pdf", PDF);
    const img = await uploaded(owner.jar, "product_image", "image/png", PNG);
    expect((await call(deleteUpload, "/x", { method: "DELETE", jar: sales.jar, params: { uploadId: doc } })).status).toBe(403);
    expect((await call(deleteUpload, "/x", { method: "DELETE", jar: sales.jar, params: { uploadId: img } })).status).toBe(204);
  });

  it("another company still gets 404, never 403 (no enumeration)", async () => {
    const owner = await createSupplier("upl404");
    const other = await createSupplier("upl404b");
    const id = await uploaded(owner.jar, "product_image", "image/png", PNG);
    expect((await call(deleteUpload, "/x", { method: "DELETE", jar: other.jar, params: { uploadId: id } })).status).toBe(404);
    expect((await call(complete, "/x", { jar: other.jar, body: {}, params: { uploadId: id } })).status).toBe(404);
  });
});

describe("security review M2 L-3: personal uploads are owner-only (BR-TKT-13)", () => {
  it("a buyer Viewer cannot read, list, complete or delete the Owner's ticket attachment (404); company files stay shared", async () => {
    const { company, owner, viewer } = await buyerTeam();
    const ticketFile = await uploaded(owner.jar, "ticket_attachment", "application/pdf", PDF);
    expect((await call(complete, "/x", { jar: owner.jar, body: {}, params: { uploadId: ticketFile } })).status).toBe(200);
    // The row carries the Owner's company, so only the purpose rule keeps the Viewer out.
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: ticketFile } })).toMatchObject({
      companyKind: "buyer",
      companyId: company.id,
      ownerId: owner.id,
    });

    expect((await call(content, "/x", { jar: viewer.jar, params: { uploadId: ticketFile } })).status).toBe(404);
    expect((await call(getUpload, "/x", { jar: viewer.jar, params: { uploadId: ticketFile } })).status).toBe(404);
    const d = await call(deleteUpload, "/x", { method: "DELETE", jar: viewer.jar, params: { uploadId: ticketFile } });
    expect(d.status).toBe(404);
    const list = await json(await call(listUploads, "/api/v1/uploads?purpose=ticket_attachment", { jar: viewer.jar }));
    expect(list.items.map((i: { id: string }) => i.id)).not.toContain(ticketFile);
    expect(await db.auditLog.count({ where: { entityId: ticketFile, action: "upload.accessed", actorId: viewer.id } })).toBe(0);

    // The Owner still reads it.
    expect((await call(content, "/x", { jar: owner.jar, params: { uploadId: ticketFile } })).status).toBe(302);
    // A company-scoped purpose stays readable by the Viewer through the shared company.
    const inquiryFile = await uploaded(owner.jar, "inquiry_attachment", "application/pdf", PDF);
    expect((await call(getUpload, "/x", { jar: viewer.jar, params: { uploadId: inquiryFile } })).status).toBe(200);
  });
});
