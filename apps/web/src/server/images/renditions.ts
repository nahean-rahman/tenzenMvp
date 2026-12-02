// T4-F7 (carry-over T3-PERF-S4, performance review M2 S4): WebP renditions of public images.
// UPL-02 re-encodes an image (security L-2, ./reencode.ts) and then writes up to three renditions next to the original,
// 320 / 640 / 1200 px wide, so a 164 px card no longer downloads a full-size photo. UPL-09 `?w=` serves them through the
// same visibility check as the original (the rendition keys are never exposed), UPL-06 removes them with the original.
// - Only the public image purposes UPL-09 serves get renditions; private purposes never do.
// - Aspect ratio is kept and nothing is upscaled: a width at or above the original's is not created (the original
//   is served for it).
// - sharp writes no metadata unless asked, so renditions carry no EXIF / XMP / ICC, like the L-2 original.
// - Keys are derived from the original's storage key (`public/product_image/<id>.png` → `…/<id>.w640.webp`), so no
//   schema column is needed; a missing rendition simply falls back to the original.
// - A failed rendition never fails the upload.
import sharp from "sharp";
import { IMAGE_RENDITION_WIDTHS, type ImageRenditionWidth, type UploadPurpose } from "@tenzen/shared";
import type { StorageDriver, StoredObjectRef } from "../storage";
import { MAX_INPUT_PIXELS, REENCODABLE } from "./reencode";

export const RENDITION_MIME = "image/webp";

/** The public image purposes UPL-09 serves (PURPOSE_RULES visibility `public`, image content types). */
export const RENDITION_PURPOSES: ReadonlySet<UploadPurpose> = new Set<UploadPurpose>([
  "product_image",
  "company_logo",
  "company_cover",
  "company_photo",
  "category_image",
]);

/** WebP quality for renditions: visually close to the q88 original at a fraction of the bytes. */
const WEBP_QUALITY = 80;

export interface RenditionSubject {
  purpose: string | null;
  visibility: string;
  mime: string;
}

/** True when a file gets renditions: a public image purpose with a re-encodable image type. */
export function hasRenditions(f: RenditionSubject): boolean {
  return (
    f.visibility === "public" &&
    f.purpose !== null &&
    RENDITION_PURPOSES.has(f.purpose as UploadPurpose) &&
    REENCODABLE.has(f.mime)
  );
}

/** `public/product_image/<id>.png` → `public/product_image/<id>.w640.webp` (the extension is replaced). */
export function renditionKey(storageKey: string, width: ImageRenditionWidth): string {
  const slash = storageKey.lastIndexOf("/");
  const dot = storageKey.lastIndexOf(".");
  const base = dot > slash ? storageKey.slice(0, dot) : storageKey;
  return `${base}.w${width}.webp`;
}

export function renditionRef(ref: StoredObjectRef, width: ImageRenditionWidth): StoredObjectRef {
  return { ...ref, storageKey: renditionKey(ref.storageKey, width) };
}

/** The widths an image of `originalWidth` px gets: strictly narrower than the original (never upscaled). */
export function renditionWidthsFor(originalWidth: number): ImageRenditionWidth[] {
  return IMAGE_RENDITION_WIDTHS.filter((w) => w < originalWidth);
}

export interface Rendition {
  width: ImageRenditionWidth;
  bytes: Uint8Array;
}

/**
 * Renders the renditions of an image (all widths below its own, or only `only` of them). Orientation is applied
 * first, like the L-2 re-encode, so already re-encoded input is unchanged by it. Throws when the input does not decode.
 */
export async function renderRenditions(
  bytes: Uint8Array,
  only?: readonly ImageRenditionWidth[],
): Promise<Rendition[]> {
  const input = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", animated: false }).rotate();
  const meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  // Orientations 5–8 swap width and height once applied.
  const width = (meta.orientation ?? 1) >= 5 ? (meta.height ?? 0) : (meta.width ?? 0);
  const widths = renditionWidthsFor(width).filter((w) => !only || only.includes(w));
  const out: Rendition[] = [];
  for (const w of widths) {
    const buf = await input
      .clone()
      .resize({ width: w, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();
    out.push({ width: w, bytes: new Uint8Array(buf) });
  }
  return out;
}

/** Stores rendered renditions next to the original. */
export async function storeRenditions(driver: StorageDriver, ref: StoredObjectRef, renditions: readonly Rendition[]) {
  for (const r of renditions) await driver.overwrite(renditionRef(ref, r.width), r.bytes, RENDITION_MIME);
}

/**
 * UPL-02: renders and stores the renditions of a (re-encoded) public image. Never throws: on any failure the
 * renditions written so far are removed and the original stays the only served file. Returns the widths written.
 */
export async function generateRenditions(
  driver: StorageDriver,
  ref: StoredObjectRef,
  bytes: Uint8Array,
): Promise<ImageRenditionWidth[]> {
  try {
    const renditions = await renderRenditions(bytes);
    await storeRenditions(driver, ref, renditions);
    return renditions.map((r) => r.width);
  } catch (e) {
    console.error("image renditions failed; the original is served", ref.id, e);
    await removeRenditions(driver, ref);
    return [];
  }
}

/** The stored rendition bytes, or null when that width does not exist (UPL-09 then serves the original). */
export async function readRendition(
  driver: StorageDriver,
  ref: StoredObjectRef,
  width: ImageRenditionWidth,
): Promise<Uint8Array | null> {
  try {
    return await driver.read(renditionRef(ref, width));
  } catch {
    return null;
  }
}

/** UPL-06 (and fixture resets): removes every rendition key of a file. Best effort, never throws. */
export async function removeRenditions(driver: StorageDriver, ref: StoredObjectRef): Promise<void> {
  for (const w of IMAGE_RENDITION_WIDTHS) {
    try {
      await driver.remove(renditionRef(ref, w));
    } catch (e) {
      console.error("image rendition delete failed", ref.id, w, e);
    }
  }
}
