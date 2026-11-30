// BR-PRD-04 (spec 05 §6 "1:1 or 4:3, min 800px"): UPL-02 refuses product_image uploads under 800 px on the shortest
// side or outside 1:1 / 4:3 (landscape or portrait, ±2%) with 422 and a per-file message; the file is rejected and
// deleted. Other image purposes (logos, verification photos) are not covered by the rule. Real handlers, local
// storage driver, real PostgreSQL; fictional data only. Includes the role (403) and cross-tenant (404) negatives.
import { afterAll, describe, expect, it } from "vitest";
import { POST as createIntent } from "../../apps/web/src/app/api/v1/uploads/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { call, createSupplier, db, json, type Jar } from "./_helpers";
import { memberOf } from "./_supplier";
import { pngOf, sharp } from "./_images";

afterAll(async () => db.$disconnect());

async function put(jar: Jar, purpose: string, bytes: Buffer, contentType = "image/png", fileName = "photo.png") {
  const intent = await call(createIntent, "/api/v1/uploads", { jar, body: { purpose, fileName, contentType, sizeBytes: bytes.byteLength } });
  expect(intent.status).toBe(201);
  const i = await json(intent);
  const res = await call(localPut, i.uploadUrl, {
    method: "PUT",
    params: { uploadId: i.uploadId },
    rawBody: Uint8Array.from(bytes).buffer,
    origin: null,
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": contentType },
  });
  expect(res.status).toBe(200);
  return i.uploadId as string;
}
const finish = (jar: Jar, id: string) => call(complete, `/api/v1/uploads/${id}/complete`, { jar, body: {}, params: { uploadId: id } });

describe("BR-PRD-04 product image size and ratio at UPL-02", () => {
  it("800×800, 1200×900 and 900×1200 are accepted (ready)", async () => {
    const s = await createSupplier("img-ok");
    for (const [w, h] of [[800, 800], [1200, 900], [900, 1200]] as const) {
      const id = await put(s.jar, "product_image", await pngOf(w, h));
      const r = await finish(s.jar, id);
      expect(r.status, `${w}×${h}`).toBe(200);
      expect((await db.fileObject.findUniqueOrThrow({ where: { id } })).status).toBe("ready");
    }
    // A JPEG works the same way.
    const jpg = await sharp({ create: { width: 1067, height: 800, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer();
    expect((await finish(s.jar, await put(s.jar, "product_image", jpg, "image/jpeg", "photo.jpg"))).status).toBe(200);
  });

  it("too small → 422 image_too_small; the file is rejected, deleted and audited", async () => {
    const s = await createSupplier("img-small");
    const id = await put(s.jar, "product_image", await pngOf(799, 799));
    const r = await finish(s.jar, id);
    expect(r.status).toBe(422);
    const issue = (await json(r)).error.details.issues[0];
    expect(issue).toMatchObject({
      path: "file",
      code: "image_too_small",
      message: "This image is 799×799 px. Product images need at least 800 px on the shortest side.",
    });
    expect((await db.fileObject.findUniqueOrThrow({ where: { id } })).deletedAt).not.toBeNull();
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: id, action: "upload.rejected" } });
    expect(audit.after).toMatchObject({ issues: ["image_too_small"] });
    // 4:3 with a 750 px short side is too small as well.
    expect((await json(await finish(s.jar, await put(s.jar, "product_image", await pngOf(1000, 750))))).error.details.issues[0].code).toBe(
      "image_too_small",
    );
  });

  it("wrong ratio → 422 image_ratio (16:9 and 5:4)", async () => {
    const s = await createSupplier("img-ratio");
    for (const [w, h] of [[1600, 900], [1000, 800]] as const) {
      const r = await finish(s.jar, await put(s.jar, "product_image", await pngOf(w, h)));
      expect(r.status, `${w}×${h}`).toBe(422);
      expect((await json(r)).error.details.issues[0]).toMatchObject({ path: "file", code: "image_ratio" });
    }
  });

  it("other image purposes are not covered: a small company logo is accepted", async () => {
    const s = await createSupplier("img-logo");
    expect((await finish(s.jar, await put(s.jar, "company_logo", await pngOf(200, 100)))).status).toBe(200);
  });

  it("a Viewer can't start a product image upload (403); another company's member can't complete it (404)", async () => {
    const s = await createSupplier("img-perm");
    const viewer = await memberOf(s.company.id, "viewer", "img-viewer");
    const bytes = await pngOf(800, 800);
    const denied = await call(createIntent, "/api/v1/uploads", {
      jar: viewer.jar,
      body: { purpose: "product_image", fileName: "p.png", contentType: "image/png", sizeBytes: bytes.byteLength },
    });
    expect(denied.status).toBe(403);
    const id = await put(s.jar, "product_image", bytes);
    const other = await createSupplier("img-other");
    expect((await finish(other.jar, id)).status).toBe(404);
    expect((await db.fileObject.findUniqueOrThrow({ where: { id } })).status).toBe("pending");
  });
});
