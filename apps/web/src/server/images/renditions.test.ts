// T4-F7: WebP renditions of public images (widths, no upscaling, WebP, no metadata, key derivation, failure fallback).
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StorageDriver, StoredObjectRef } from "../storage";
import {
  generateRenditions,
  hasRenditions,
  readRendition,
  removeRenditions,
  renderRenditions,
  renditionKey,
  renditionWidthsFor,
} from "./renditions";

const photo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 120, g: 80, b: 40 } } })
    .withExif({ IFD0: { Make: "FictionalCam", ImageDescription: "GPS 23.8103N 90.4125E" } })
    .jpeg()
    .toBuffer();

/** An in-memory storage driver (the local and Blob drivers have their own tests). */
function memoryDriver(opts: { failWrites?: boolean } = {}) {
  const store = new Map<string, { bytes: Uint8Array; type: string }>();
  const driver: StorageDriver = {
    name: "local",
    createUploadTarget: () => Promise.reject(new Error("unused")),
    downloadUrl: () => Promise.reject(new Error("unused")),
    read: async (ref) => store.get(ref.storageKey)?.bytes ?? null,
    remove: async (ref) => void store.delete(ref.storageKey),
    overwrite: async (ref, bytes, type) => {
      if (opts.failWrites && store.size > 0) throw new Error("storage down");
      store.set(ref.storageKey, { bytes, type });
    },
  };
  return { driver, store };
}

const ref: StoredObjectRef = { id: "0190a1b2-0000-7000-8000-000000000001", storageKey: "public/product_image/0190a1b2-0000-7000-8000-000000000001.jpg", access: "public" };

afterEach(() => vi.restoreAllMocks());

describe("rendition keys and widths", () => {
  it("derives keys from the original's storage key, replacing the extension", () => {
    expect(renditionKey("public/product_image/abc.png", 320)).toBe("public/product_image/abc.w320.webp");
    expect(renditionKey("public/company_cover/abc.jpeg", 1200)).toBe("public/company_cover/abc.w1200.webp");
    expect(renditionKey("public/v1.2/abc", 640)).toBe("public/v1.2/abc.w640.webp");
  });

  it("never upscales: only widths strictly below the original's", () => {
    expect(renditionWidthsFor(4000)).toEqual([320, 640, 1200]);
    expect(renditionWidthsFor(1200)).toEqual([320, 640]);
    expect(renditionWidthsFor(800)).toEqual([320, 640]);
    expect(renditionWidthsFor(400)).toEqual([320]);
    expect(renditionWidthsFor(320)).toEqual([]);
  });

  it("only public image purposes get renditions; private purposes and documents never do", () => {
    for (const purpose of ["product_image", "company_logo", "company_cover", "company_photo", "category_image"]) {
      expect(hasRenditions({ purpose, visibility: "public", mime: "image/png" })).toBe(true);
    }
    expect(hasRenditions({ purpose: "product_document", visibility: "public", mime: "application/pdf" })).toBe(false);
    expect(hasRenditions({ purpose: "company_catalog", visibility: "public", mime: "image/jpeg" })).toBe(false);
    expect(hasRenditions({ purpose: "verification_document", visibility: "private", mime: "image/jpeg" })).toBe(false);
    expect(hasRenditions({ purpose: "inquiry_attachment", visibility: "private", mime: "image/png" })).toBe(false);
    // A public purpose stored private (never happens today) still gets none: visibility is checked too.
    expect(hasRenditions({ purpose: "product_image", visibility: "private", mime: "image/png" })).toBe(false);
    expect(hasRenditions({ purpose: null, visibility: "public", mime: "image/png" })).toBe(false);
  });
});

describe("renderRenditions", () => {
  it("renders WebP at 320 / 640 / 1200 px wide, aspect kept, without metadata", async () => {
    const out = await renderRenditions(await photo(2400, 1800));
    expect(out.map((r) => r.width)).toEqual([320, 640, 1200]);
    for (const r of out) {
      const meta = await sharp(r.bytes).metadata();
      expect(meta.format).toBe("webp");
      expect([meta.width, meta.height]).toEqual([r.width, (r.width * 3) / 4]);
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(Buffer.from(r.bytes).includes(Buffer.from("FictionalCam"))).toBe(false);
    }
    // Each step is smaller than the next one up.
    expect(out[0]!.bytes.byteLength).toBeLessThan(out[1]!.bytes.byteLength);
    expect(out[1]!.bytes.byteLength).toBeLessThan(out[2]!.bytes.byteLength);
  });

  it("skips widths at or above the original's and applies EXIF orientation first", async () => {
    expect((await renderRenditions(await photo(1000, 1000))).map((r) => r.width)).toEqual([320, 640]);
    expect(await renderRenditions(await photo(300, 300))).toEqual([]);
    // 1200×900 with orientation 6 is a 900×1200 portrait: 1200 is not below its width, so 320 and 640 only.
    const rotated = await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#123456" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const out = await renderRenditions(rotated);
    expect(out.map((r) => r.width)).toEqual([320, 640]);
    const m = await sharp(out[1]!.bytes).metadata();
    expect([m.width, m.height]).toEqual([640, 853]);
  });

  it("renders only the requested widths", async () => {
    expect((await renderRenditions(await photo(2000, 1000), [640])).map((r) => r.width)).toEqual([640]);
  });
});

describe("generate / read / remove", () => {
  it("stores the renditions as image/webp next to the original and reads them back", async () => {
    const { driver, store } = memoryDriver();
    const widths = await generateRenditions(driver, ref, await photo(1600, 1200));
    expect(widths).toEqual([320, 640, 1200]);
    expect([...store.keys()].sort()).toEqual([
      "public/product_image/0190a1b2-0000-7000-8000-000000000001.w1200.webp",
      "public/product_image/0190a1b2-0000-7000-8000-000000000001.w320.webp",
      "public/product_image/0190a1b2-0000-7000-8000-000000000001.w640.webp",
    ]);
    expect([...store.values()].every((v) => v.type === "image/webp")).toBe(true);
    expect((await sharp((await readRendition(driver, ref, 640))!).metadata()).width).toBe(640);
    await removeRenditions(driver, ref);
    expect(store.size).toBe(0);
    expect(await readRendition(driver, ref, 640)).toBeNull();
  });

  it("a failure never throws: partial renditions are removed and nothing is returned (the original is served)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = memoryDriver({ failWrites: true });
    expect(await generateRenditions(failing.driver, ref, await photo(1600, 1200))).toEqual([]);
    expect(failing.store.size).toBe(0);
    const ok = memoryDriver();
    expect(await generateRenditions(ok.driver, ref, new Uint8Array([1, 2, 3]))).toEqual([]);
    expect(ok.store.size).toBe(0);
  });

  it("readRendition answers null when the storage read throws", async () => {
    const { driver } = memoryDriver();
    driver.read = () => Promise.reject(new Error("network"));
    expect(await readRendition(driver, ref, 320)).toBeNull();
  });
});
