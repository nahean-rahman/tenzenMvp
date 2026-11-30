// Real image fixtures for upload tests. Since security L-2 (T1-19) UPL-02 decodes and re-encodes every image, a buffer
// that only starts with the PNG magic bytes is (correctly) rejected; tests that need an accepted image use these.
import { createRequire } from "node:module";
// Types from the same package (the repo root has no sharp of its own).
import type sharpType from "../../apps/web/node_modules/sharp";

// sharp is a dependency of @tenzen/web (not of the repo root), so resolve it from there.
export const sharp = createRequire(new URL("../../apps/web/package.json", import.meta.url))("sharp") as typeof sharpType;

/** A solid-colour PNG of `width`×`height` (BR-PRD-04 product image checks). */
export const pngOf = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 15, g: 76, b: 92 } } })
    .png()
    .toBuffer();

/** A valid 800×800 PNG: the smallest square product image BR-PRD-04 accepts (also fine for every other purpose). */
export const PNG = await sharp({ create: { width: 800, height: 800, channels: 3, background: { r: 15, g: 76, b: 92 } } })
  .png()
  .toBuffer();

/**
 * A valid 1200×900 (4:3, BR-PRD-04) JPEG carrying EXIF (camera make, GPS-like comment and orientation 6 = rotate
 * 90°, so viewers see it as a 900×1200 portrait).
 */
export const JPEG_WITH_EXIF = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 200, g: 30, b: 30 } } })
  .withExif({ IFD0: { Make: "FictionalCam", Model: "Tenzen Test 1", ImageDescription: "GPS 23.8103N 90.4125E" } })
  .withMetadata({ orientation: 6 })
  .jpeg()
  .toBuffer();
