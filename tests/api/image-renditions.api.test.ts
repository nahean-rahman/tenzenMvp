// T4-F7 (carry-over T3-PERF-S4, performance review M2 S4): WebP renditions of public images.
// UPL-02 writes 320 / 640 / 1200 px renditions for public image purposes only, UPL-09 `?w=` serves them through the
// unchanged visibility check (falling back to the original), other `w` values are 422, UPL-06 removes them, and the
// backfill is idempotent.
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { POST as createIntent } from "../../apps/web/src/app/api/v1/uploads/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { DELETE as deleteUpload } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { backfillRenditions } from "../../apps/web/src/server/images/backfill";
import { renditionKey } from "../../apps/web/src/server/images/renditions";
import { localUploadRoot } from "../../apps/web/src/server/storage";
import { call, createBuyer, createSupplier, db, json, type Jar } from "./_helpers";
import { sharp } from "./_images";

afterAll(async () => db.$disconnect());

/** A fictional "photo": a gradient JPEG with EXIF (so the renditions are not trivially tiny and metadata is tested). */
const photo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 140, g: 90, b: 50 } } })
    .composite([{ input: Buffer.from(`<svg width="${width}" height="${height}"><defs><linearGradient id="g"><stop offset="0" stop-color="#0f4c5c"/><stop offset="1" stop-color="#e36414"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 3}" fill="#fb8b24"/></svg>`) }])
    .withExif({ IFD0: { Make: "FictionalCam", ImageDescription: "GPS 23.8103N 90.4125E" } })
    .jpeg({ quality: 92 })
    .toBuffer();

async function upload(jar: Jar, purpose: string, bytes: Buffer, contentType = "image/jpeg") {
  const i = await json(
    await call(createIntent, "/api/v1/uploads", { jar, body: { purpose, fileName: "photo.jpg", contentType, sizeBytes: bytes.byteLength } }),
  );
  expect(i.uploadId, JSON.stringify(i)).toBeTruthy();
  const r = await call(localPut, i.uploadUrl, {
    method: "PUT",
    params: { uploadId: i.uploadId },
    rawBody: Uint8Array.from(bytes).buffer,
    origin: null,
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": contentType },
  });
  expect(r.status).toBe(200);
  const done = await call(complete, "/x", { jar, body: {}, params: { uploadId: i.uploadId } });
  expect(done.status).toBe(200);
  return i.uploadId as string;
}

const storageKeyOf = async (id: string) => (await db.fileObject.findUniqueOrThrow({ where: { id } })).storageKey;
const onDisk = (key: string) => existsSync(join(localUploadRoot(), key));
const renditionsOnDisk = async (id: string) => {
  const key = await storageKeyOf(id);
  return ([320, 640, 1200] as const).filter((w) => onDisk(renditionKey(key, w)));
};
const serve = (id: string, query = "") => call(publicFile, `/api/v1/files/${id}${query}`, { params: { uploadId: id } });
const attach = (id: string, attachedType: string, attachedId: string) =>
  db.fileObject.update({ where: { id }, data: { status: "attached", attachedType, attachedId } });

describe("UPL-02 renditions (T4-F7)", () => {
  it("writes 320 / 640 / 1200 WebP renditions for a public image purpose, without metadata", async () => {
    const s = await createSupplier("rend-gen");
    const id = await upload(s.jar, "product_image", await photo(1600, 1200));
    expect(await renditionsOnDisk(id)).toEqual([320, 640, 1200]);
    const key = await storageKeyOf(id);
    expect(key).toMatch(/^public\/product_image\/.+\.jpg$/);
    for (const w of [320, 640, 1200] as const) {
      const meta = await sharp(join(localUploadRoot(), renditionKey(key, w))).metadata();
      expect(meta.format).toBe("webp");
      expect([meta.width, meta.height]).toEqual([w, (w * 3) / 4]);
      expect(meta.exif).toBeUndefined();
    }
  });

  it("never upscales: a 400 px logo gets 320 only, a 1000 px cover 320 and 640", async () => {
    const s = await createSupplier("rend-small");
    const logo = await upload(s.jar, "company_logo", await photo(400, 400));
    expect(await renditionsOnDisk(logo)).toEqual([320]);
    const cover = await upload(s.jar, "company_cover", await photo(1000, 250));
    expect(await renditionsOnDisk(cover)).toEqual([320, 640]);
  });

  it("private purposes never get renditions", async () => {
    const b = await createBuyer("rend-private");
    const id = await upload(b.jar, "rfq_attachment", await photo(1600, 1200));
    expect((await db.fileObject.findUniqueOrThrow({ where: { id } })).visibility).toBe("private");
    expect(await renditionsOnDisk(id)).toEqual([]);
  });
});

describe("UPL-09 ?w= (T4-F7)", () => {
  it("serves the rendition as image/webp with the public cache headers; no w serves the original", async () => {
    const s = await createSupplier("rend-serve");
    const id = await upload(s.jar, "company_cover", await photo(1600, 400));
    await attach(id, "SupplierCompany", s.company.id);
    const row = await db.fileObject.findUniqueOrThrow({ where: { id } });

    const original = await serve(id);
    expect(original.status).toBe(200);
    expect(original.headers.get("content-type")).toBe("image/jpeg");
    expect(original.headers.get("etag")).toBe(`"${row.sha256}"`);
    const originalBytes = (await original.arrayBuffer()).byteLength;
    expect(originalBytes).toBe(row.sizeBytes);

    let previous = 0;
    for (const w of [320, 640, 1200]) {
      const r = await serve(id, `?w=${w}`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/webp");
      expect(r.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=3600");
      expect(r.headers.get("etag")).toBe(`"${row.sha256}-w${w}"`);
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("content-security-policy")).toContain("sandbox");
      expect(r.headers.get("content-disposition")).toMatch(new RegExp(`^inline; filename="photo-${w}w\\.webp"`));
      const bytes = Buffer.from(await r.arrayBuffer());
      expect(Number(r.headers.get("content-length"))).toBe(bytes.byteLength);
      const meta = await sharp(bytes).metadata();
      expect([meta.format, meta.width]).toEqual(["webp", w]);
      expect(bytes.byteLength).toBeGreaterThan(previous);
      expect(bytes.byteLength).toBeLessThan(originalBytes);
      previous = bytes.byteLength;
    }
  });

  it("falls back to the original when the width does not exist (narrow image, or renditions missing)", async () => {
    const s = await createSupplier("rend-fallback");
    const id = await upload(s.jar, "company_logo", await photo(400, 400));
    await attach(id, "SupplierCompany", s.company.id);
    const row = await db.fileObject.findUniqueOrThrow({ where: { id } });
    for (const w of [640, 1200]) {
      const r = await serve(id, `?w=${w}`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/jpeg");
      expect(r.headers.get("etag")).toBe(`"${row.sha256}"`);
      expect((await r.arrayBuffer()).byteLength).toBe(row.sizeBytes);
    }
    expect((await serve(id, "?w=320")).headers.get("content-type")).toBe("image/webp");
    // Rendition removed from storage (e.g. never backfilled): the original, not an error.
    await rm(join(localUploadRoot(), renditionKey(row.storageKey, 320)));
    const r = await serve(id, "?w=320");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/jpeg");
  });

  it.each([["?w=100"], ["?w=0"], ["?w=abc"], ["?w="], ["?w=640.0"], ["?w=320&w=640"]])(
    "%s is 422 VALIDATION_FAILED",
    async (query) => {
      const s = await createSupplier("rend-422");
      const id = await upload(s.jar, "company_logo", await photo(400, 400));
      await attach(id, "SupplierCompany", s.company.id);
      const r = await serve(id, query);
      expect(r.status).toBe(422);
      expect((await json(r)).error.code).toBe("VALIDATION_FAILED");
    },
  );

  it("w never makes a non-public file reachable: unattached, non-public owner, private and deleted files stay 404", async () => {
    const s = await createSupplier("rend-404");
    const id = await upload(s.jar, "company_cover", await photo(1600, 400));
    expect(await renditionsOnDisk(id)).toEqual([320, 640, 1200]);
    // Ready but unattached.
    expect((await serve(id, "?w=640")).status).toBe(404);
    // Attached to a supplier that is not public.
    await attach(id, "SupplierCompany", s.company.id);
    await db.supplierCompany.update({ where: { id: s.company.id }, data: { status: "suspended" } });
    expect((await serve(id, "?w=640")).status).toBe(404);
    expect((await serve(id)).status).toBe(404);
    // Private purpose, even attached.
    const b = await createBuyer("rend-404b");
    const priv = await upload(b.jar, "rfq_attachment", await photo(1600, 1200));
    await attach(priv, "Rfq", crypto.randomUUID());
    expect((await serve(priv, "?w=320")).status).toBe(404);
    // Unknown id.
    expect((await serve(crypto.randomUUID(), "?w=320")).status).toBe(404);
  });
});

describe("UPL-06 removes renditions (T4-F7)", () => {
  it("deleting an image removes the original and every rendition", async () => {
    const s = await createSupplier("rend-del");
    const id = await upload(s.jar, "product_image", await photo(1600, 1200));
    const key = await storageKeyOf(id);
    expect(await renditionsOnDisk(id)).toEqual([320, 640, 1200]);
    const r = await call(deleteUpload, `/api/v1/uploads/${id}`, { method: "DELETE", jar: s.jar, params: { uploadId: id } });
    expect(r.status).toBe(204);
    expect(onDisk(key)).toBe(false);
    expect(await renditionsOnDisk(id)).toEqual([]);
  });

  it("an attached image cannot be deleted, so its renditions stay", async () => {
    const s = await createSupplier("rend-del-att");
    const id = await upload(s.jar, "company_logo", await photo(800, 800));
    await attach(id, "SupplierCompany", s.company.id);
    const r = await call(deleteUpload, `/api/v1/uploads/${id}`, { method: "DELETE", jar: s.jar, params: { uploadId: id } });
    expect(r.status).toBe(409);
    expect(await renditionsOnDisk(id)).toEqual([320, 640]);
  });
});

describe("backfill (T4-F7)", () => {
  it("creates missing renditions for existing public images, is idempotent, and a dry run writes nothing", async () => {
    const s = await createSupplier("rend-backfill");
    const id = await upload(s.jar, "product_image", await photo(1600, 1200));
    const priv = await upload((await createBuyer("rend-backfill-b")).jar, "rfq_attachment", await photo(1600, 1200));
    const key = await storageKeyOf(id);
    // As if stored before T4-F7: no renditions.
    for (const w of [320, 640, 1200] as const) await rm(join(localUploadRoot(), renditionKey(key, w)));
    expect(await renditionsOnDisk(id)).toEqual([]);

    const dry = await backfillRenditions({ dryRun: true, batchSize: 7 });
    expect(dry.updated).toBeGreaterThanOrEqual(1);
    expect(await renditionsOnDisk(id)).toEqual([]);

    const lines: string[] = [];
    const first = await backfillRenditions({ batchSize: 7, log: (l) => lines.push(l) });
    expect(first.updated).toBeGreaterThanOrEqual(1);
    expect(lines).toContain(`wrote ${id}: w320, w640, w1200`);
    expect(await renditionsOnDisk(id)).toEqual([320, 640, 1200]);
    expect(await renditionsOnDisk(priv)).toEqual([]);
    expect(first.scanned).toBeGreaterThan(first.updated);

    // Only one width missing: only that one is written.
    await rm(join(localUploadRoot(), renditionKey(key, 640)));
    const partial: string[] = [];
    await backfillRenditions({ log: (l) => partial.push(l) });
    expect(partial).toContain(`wrote ${id}: w640`);

    const second = await backfillRenditions();
    expect(second).toMatchObject({ updated: 0, renditionsWritten: 0 });
    expect(second.complete).toBeGreaterThanOrEqual(1);
    // The backfill scans every public image in the shared API test database, which (once any file has run the seed)
    // holds the D-29 sample photos: 183 real JPEGs at 1200 px to render, where the old placeholders were tiny PNGs.
    // The first pass over them took > 30 s in CI, so this test gets a budget sized for that work.
  }, 180_000);
});
