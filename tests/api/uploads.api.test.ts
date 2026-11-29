// UPL-01 … UPL-09 with the local storage driver (no BLOB_READ_WRITE_TOKEN in test): J5 limits, magic-byte
// sniffing, ownership (cross-tenant 404), private download through a short-lived URL with an audit row, the
// token-authorised local-content endpoints (UPL-07/08) and the cached public file route (UPL-09).
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { POST as createIntent, GET as listUploads } from "../../apps/web/src/app/api/v1/uploads/route";
import { GET as getUpload, DELETE as deleteUpload } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { GET as localGet, PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { call, createBuyer, createSupplier, createUser, db, json, signIn, uniqueEmail, type Jar } from "./_helpers";

afterEach(() => resetClock());
afterAll(async () => db.$disconnect());

const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

async function upload(jar: Jar, purpose: string, contentType: string, bytes: Buffer, fileName = "file.bin") {
  const intent = await call(createIntent, "/api/v1/uploads", {
    jar,
    body: { purpose, fileName, contentType, sizeBytes: bytes.byteLength },
  });
  expect(intent.status).toBe(201);
  const i = await json(intent);
  const put = await call(localPut, i.uploadUrl, {
    method: "PUT",
    params: { uploadId: i.uploadId },
    rawBody: Uint8Array.from(bytes).buffer,
    origin: null,
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": contentType },
  });
  expect(put.status).toBe(200);
  return i as { uploadId: string; clientToken: string; uploadUrl: string };
}

describe("upload lifecycle", () => {
  it("intent → PUT bytes → complete (sha256) → list → download → delete, with audit", async () => {
    const b = await createBuyer("upl");
    const i = await upload(b.jar, "rfq_attachment", "application/pdf", PDF, "../../Spec sheet.pdf");
    expect(i).toMatchObject({ method: "local-put", access: "private", visibility: "private", contentType: "application/pdf" });

    const done = await call(complete, `/api/v1/uploads/${i.uploadId}/complete`, { jar: b.jar, body: {}, params: { uploadId: i.uploadId } });
    expect(done.status).toBe(200);
    const up = await json(done);
    expect(up).toMatchObject({
      id: i.uploadId,
      purpose: "rfq_attachment",
      fileName: "Spec sheet.pdf",
      status: "ready",
      sizeBytes: PDF.byteLength,
      contentUrl: `/api/v1/uploads/${i.uploadId}/content`,
      attachedTo: null,
    });
    const row = await db.fileObject.findUniqueOrThrow({ where: { id: i.uploadId } });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(row.companyId).toBe(b.company.id);

    const twice = await call(complete, `/api/v1/uploads/${i.uploadId}/complete`, { jar: b.jar, body: {}, params: { uploadId: i.uploadId } });
    expect(twice.status).toBe(409);

    const list = await json(await call(listUploads, "/api/v1/uploads?purpose=rfq_attachment", { jar: b.jar }));
    expect(list.items.map((x: { id: string }) => x.id)).toContain(i.uploadId);
    expect(list.nextCursor).toBeNull();

    const dl = await call(content, `/api/v1/uploads/${i.uploadId}/content`, { jar: b.jar, params: { uploadId: i.uploadId } });
    expect(dl.status).toBe(302);
    const location = dl.headers.get("location")!;
    expect(location).toMatch(/local-content\?token=/);
    const bytes = await call(localGet, location, { params: { uploadId: i.uploadId } });
    expect(bytes.status).toBe(200);
    expect(Buffer.from(await bytes.arrayBuffer()).equals(PDF)).toBe(true);
    // A tampered token gets nothing.
    const forged = await call(localGet, location.replace(/token=[^&]+/, "token=1.abc"), { params: { uploadId: i.uploadId } });
    expect(forged.status).toBe(404);

    const del = await call(deleteUpload, `/api/v1/uploads/${i.uploadId}`, { method: "DELETE", jar: b.jar, params: { uploadId: i.uploadId } });
    expect(del.status).toBe(204);
    expect((await call(getUpload, `/api/v1/uploads/${i.uploadId}`, { jar: b.jar, params: { uploadId: i.uploadId } })).status).toBe(404);
    const actions = (await db.auditLog.findMany({ where: { entityId: i.uploadId } })).map((a) => a.action).sort();
    expect(actions).toEqual(["upload.accessed", "upload.completed", "upload.deleted"]);
  });

  it("rejects a MIME spoof: declared PNG, actually a PDF (422, blob deleted)", async () => {
    const s = await createSupplier("spoof");
    const i = await upload(s.jar, "product_image", "image/png", PDF, "photo.png");
    const res = await call(complete, `/api/v1/uploads/${i.uploadId}/complete`, { jar: s.jar, body: {}, params: { uploadId: i.uploadId } });
    expect(res.status).toBe(422);
    const err = await json(res);
    expect(err.error.details.issues[0]).toMatchObject({ path: "contentType", code: "content_mismatch" });
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: i.uploadId } })).deletedAt).not.toBeNull();
  });

  it("rejects oversize files at intent time and bytes beyond the declared size at upload time (J5)", async () => {
    const s = await createSupplier("big");
    const tooBig = await call(createIntent, "/api/v1/uploads", {
      jar: s.jar,
      body: { purpose: "product_image", fileName: "huge.jpg", contentType: "image/jpeg", sizeBytes: 10 * 1024 * 1024 + 1 },
    });
    expect(tooBig.status).toBe(422);
    expect((await json(tooBig)).error.details.issues[0]).toMatchObject({ path: "sizeBytes", code: "too_big", maxBytes: 10485760 });
    const overDoc = await call(createIntent, "/api/v1/uploads", {
      jar: s.jar,
      body: { purpose: "verification_document", fileName: "huge.pdf", contentType: "application/pdf", sizeBytes: 20971521 },
    });
    expect(overDoc.status).toBe(422);
    const wrongType = await call(createIntent, "/api/v1/uploads", {
      jar: s.jar,
      body: { purpose: "product_image", fileName: "x.pdf", contentType: "application/pdf", sizeBytes: 100 },
    });
    expect(wrongType.status).toBe(422);

    const intent = await json(
      await call(createIntent, "/api/v1/uploads", {
        jar: s.jar,
        body: { purpose: "product_image", fileName: "small.png", contentType: "image/png", sizeBytes: 16 },
      }),
    );
    const put = await call(localPut, intent.uploadUrl, {
      method: "PUT",
      params: { uploadId: intent.uploadId },
      rawBody: Uint8Array.from(PNG).buffer,
      origin: null,
      headers: { authorization: `Bearer ${intent.clientToken}`, "content-type": "image/png" },
    });
    expect(put.status).toBe(422);
  });

  it("only allows purposes of the caller's workspace", async () => {
    const b = await createBuyer("purpose");
    const r = await call(createIntent, "/api/v1/uploads", {
      jar: b.jar,
      body: { purpose: "product_image", fileName: "p.png", contentType: "image/png", sizeBytes: 100 },
    });
    expect(r.status).toBe(403);
    expect((await json(r)).error.details.reason).toBe("purpose_not_allowed");
    // No workspace yet: only ticket attachments.
    const u = await createUser({ email: uniqueEmail("nows") });
    const { jar } = await signIn(u.email);
    expect(
      (await call(createIntent, "/api/v1/uploads", {
        jar,
        body: { purpose: "ticket_attachment", fileName: "t.pdf", contentType: "application/pdf", sizeBytes: 100 },
      })).status,
    ).toBe(201);
  });
});

describe("cross-tenant access (IDOR)", () => {
  it("another company cannot read, download, complete or delete a private upload (404)", async () => {
    const owner = await createSupplier("victim");
    const i = await upload(owner.jar, "verification_document", "application/pdf", PDF, "licence.pdf");
    await call(complete, `/x`, { jar: owner.jar, body: {}, params: { uploadId: i.uploadId } });

    const attacker = await createSupplier("attacker");
    const p = { params: { uploadId: i.uploadId }, jar: attacker.jar };
    expect((await call(getUpload, "/x", p)).status).toBe(404);
    expect((await call(content, "/x", p)).status).toBe(404);
    expect((await call(complete, "/x", { ...p, body: {} })).status).toBe(404);
    expect((await call(deleteUpload, "/x", { ...p, method: "DELETE" })).status).toBe(404);
    const list = await json(await call(listUploads, "/api/v1/uploads", { jar: attacker.jar }));
    expect(list.items.map((x: { id: string }) => x.id)).not.toContain(i.uploadId);
    // A teammate in the same supplier company may read it (upload.company_id = active company).
    const mate = await createUser({ email: uniqueEmail("mate") });
    await db.membership.create({
      data: { userId: mate.id, companyKind: "supplier", supplierCompanyId: owner.company.id, role: "viewer" },
    });
    const { jar } = await signIn(mate.email);
    expect((await call(getUpload, "/x", { jar, params: { uploadId: i.uploadId } })).status).toBe(200);
    // Private files are never served by the public file route.
    expect((await call(publicFile, "/x", { params: { uploadId: i.uploadId } })).status).toBe(404);
    // Unauthenticated: 401; malformed id: 404.
    expect((await call(getUpload, "/x", { params: { uploadId: i.uploadId } })).status).toBe(401);
    expect((await call(getUpload, "/x", { jar, params: { uploadId: "not-a-uuid" } })).status).toBe(404);
  });

  it("serves a ready public image through the public file route", async () => {
    const s = await createSupplier("pubimg");
    const i = await upload(s.jar, "product_image", "image/png", PNG, "bag.png");
    expect((await call(publicFile, "/x", { params: { uploadId: i.uploadId } })).status).toBe(404); // still pending
    await call(complete, "/x", { jar: s.jar, body: {}, params: { uploadId: i.uploadId } });
    const res = await call(publicFile, "/x", { params: { uploadId: i.uploadId } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
  });
});

describe("local storage endpoints (UPL-07 PUT, UPL-08 GET; dev/test only, signed tokens)", () => {
  it("PUT needs this upload's client token, the declared type, and a pending upload", async () => {
    const b = await createBuyer("localput");
    const intent = async (fileName: string) =>
      json(
        await call(createIntent, "/api/v1/uploads", {
          jar: b.jar,
          body: { purpose: "rfq_attachment", fileName, contentType: "application/pdf", sizeBytes: PDF.byteLength },
        }),
      );
    const a = await intent("a.pdf");
    const other = await intent("b.pdf");
    const put = (id: string, headers: Record<string, string>) =>
      call(localPut, `/api/v1/uploads/${id}/local-content`, {
        method: "PUT",
        params: { uploadId: id },
        rawBody: Uint8Array.from(PDF).buffer,
        origin: null,
        headers,
      });
    const pdf = { "content-type": "application/pdf" };

    const none = await put(a.uploadId, pdf);
    expect(none.status).toBe(401);
    expect((await json(none)).error.details.reason).toBe("invalid_upload_token");
    // Another upload's token (same owner) does not open this one.
    expect((await put(a.uploadId, { ...pdf, authorization: `Bearer ${other.clientToken}` })).status).toBe(401);
    expect(
      (await put(a.uploadId, { authorization: `Bearer ${a.clientToken}`, "content-type": "image/png" })).status,
    ).toBe(422);
    // Unknown or malformed ids are 404.
    expect((await put("00000000-0000-4000-8000-000000000000", { ...pdf, authorization: `Bearer ${a.clientToken}` })).status).toBe(404);
    expect((await put("nope", { ...pdf, authorization: `Bearer ${a.clientToken}` })).status).toBe(404);

    const ok = await put(a.uploadId, { ...pdf, authorization: `Bearer ${a.clientToken}` });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ size: PDF.byteLength });
    await call(complete, "/x", { jar: b.jar, body: {}, params: { uploadId: a.uploadId } });
    const again = await put(a.uploadId, { ...pdf, authorization: `Bearer ${a.clientToken}` });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("invalid_state_transition");

    // The client token expires (60 min, injectable clock).
    advanceClock(61 * 60_000);
    expect((await put(other.uploadId, { ...pdf, authorization: `Bearer ${other.clientToken}` })).status).toBe(401);
  });

  it("GET serves bytes only for a valid, unexpired token of this upload, never cached", async () => {
    const owner = await createSupplier("localget");
    const i = await upload(owner.jar, "verification_document", "application/pdf", PDF, "licence.pdf");
    const j = await upload(owner.jar, "verification_document", "application/pdf", PDF, "tin.pdf");
    for (const id of [i.uploadId, j.uploadId]) await call(complete, "/x", { jar: owner.jar, body: {}, params: { uploadId: id } });
    const dl = await call(content, "/x", { jar: owner.jar, params: { uploadId: i.uploadId } });
    const location = dl.headers.get("location")!;

    const res = await call(localGet, location, { params: { uploadId: i.uploadId } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="licence.pdf"');

    // Cross-upload (IDOR): upload i's token does not open upload j; no token is 404 too.
    expect((await call(localGet, location.replace(i.uploadId, j.uploadId), { params: { uploadId: j.uploadId } })).status).toBe(404);
    expect((await call(localGet, `/api/v1/uploads/${i.uploadId}/local-content`, { params: { uploadId: i.uploadId } })).status).toBe(404);
    // The download URL is short-lived (5 min).
    advanceClock(6 * 60_000);
    expect((await call(localGet, location, { params: { uploadId: i.uploadId } })).status).toBe(404);
  });
});

describe("public file route (UPL-09)", () => {
  it("serves only ready public files, with long-lived caching and a content ETag", async () => {
    const s = await createSupplier("pubcache");
    const i = await upload(s.jar, "product_image", "image/png", PNG, "tote.png");
    await call(complete, "/x", { jar: s.jar, body: {}, params: { uploadId: i.uploadId } });
    const row = await db.fileObject.findUniqueOrThrow({ where: { id: i.uploadId } });
    const res = await call(publicFile, `/api/v1/files/${i.uploadId}`, { params: { uploadId: i.uploadId } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=86400, immutable");
    expect(res.headers.get("etag")).toBe(`"${row.sha256}"`);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);

    // Deleted, unknown and malformed ids are 404 (no session needed, nothing revealed).
    await call(deleteUpload, "/x", { method: "DELETE", jar: s.jar, params: { uploadId: i.uploadId } });
    expect((await call(publicFile, "/x", { params: { uploadId: i.uploadId } })).status).toBe(404);
    expect((await call(publicFile, "/x", { params: { uploadId: "00000000-0000-4000-8000-000000000000" } })).status).toBe(404);
    expect((await call(publicFile, "/x", { params: { uploadId: "../etc/passwd" } })).status).toBe(404);
  });
});
