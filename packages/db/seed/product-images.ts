// Stored placeholder images for every non-draft seeded product (UX review M1 UX-25, BR-PRD-04, D-20 / G-07).
//
// Earlier seeds wrote two `is_sample` product_images rows per product that point at a static SVG and have no
// file_objects row, so the supplier and moderation screens (which serve images through UPL-05 / UPL-09 by upload id)
// showed "No images". This step gives each seeded product its own stored PNG files, put through the environment's
// storage driver exactly like an uploaded `product_image` (public visibility, attached to the Product), and points the
// image rows at them:
// - positions 0..n-1, n = 3 (BR-PRD-04 minimum), except PRD-6305 whose seeded "changes requested" review asks for a
//   third image (2 stored images keep that story true);
// - draft products keep their unserved sample rows (nothing is required of a draft);
// - every image meets the BR-PRD-04 rule (>= 800 px on the shortest side, 1:1 or 4:3), see productImageVariants().
// Idempotent and insert-only in spirit: a product is touched only while its image rows are still the seed rows
// (sample rows without a file, or rows already on their deterministic seed file). A product whose images were edited
// through the app (writeChildren replaces the rows) is left alone. Without a storage driver nothing changes.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { M2_PRODUCTS } from "./data/discovery";
import { M1_PRODUCTS } from "./data/supply";
import { PRODUCTS } from "./data/products";
import { putSeedFile, seedStorageDriver } from "./files";
import { log, uid, type Db } from "./helpers";
import { supplierUser } from "./trade";

/** BR-PRD-04 as stated in packages/shared/src/uploads.ts (the seed package does not depend on @tenzen/shared). */
const MIN_SIDE_PX = 800;
const RATIOS = [1, 4 / 3, 3 / 4];
const RATIO_TOLERANCE = 0.02;

export function meetsProductImageRule(width: number, height: number): boolean {
  if (Math.min(width, height) < MIN_SIDE_PX) return false;
  return RATIOS.some((r) => Math.abs(width / height / r - 1) <= RATIO_TOLERANCE);
}

// ---- tiny PNG writer with a 5x7 bitmap font (no image dependency in @tenzen/db) -----------------------------------

const FONT: Record<string, string[]> = {
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  G: ["01111", "10000", "10000", "10011", "10001", "10001", "01111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

type Rgb = [number, number, number];
const BG: Rgb[] = [
  [0xe3, 0xe9, 0xec],
  [0xe8, 0xed, 0xf0],
  [0xdd, 0xe4, 0xe8],
];
const INK: Rgb = [0x7a, 0x8b, 0x95];
const TEXT: Rgb = [0x4b, 0x5a, 0x63];

function png(width: number, height: number, pixel: (x: number, y: number) => Rgb): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * stride + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A neutral placeholder: border, picture glyph, "SAMPLE IMAGE n/3" and "FICTIONAL". Unmistakably not a photo. */
function placeholder(width: number, height: number, n: number, of: number): Buffer {
  return labelledPlaceholder(width, height, `SAMPLE IMAGE ${n}/${of}`, n - 1);
}

/**
 * The same neutral placeholder with any label made of the glyphs above (A C E F G H I L M N O P R S T V, 1-3, "/", space), used for
 * supplier logos, covers and factory photos too (M2). `shade` picks one of the three background tints.
 */
export function labelledPlaceholder(width: number, height: number, label: string, shade = 0): Buffer {
  for (const ch of label) if (!FONT[ch]) throw new Error(`seed: placeholder glyph "${ch}" missing`);
  const bg = BG[shade % BG.length]!;
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height * 0.4);
  const fw = Math.floor(Math.min(width, height) * 0.3);
  const fh = Math.floor(fw * 0.75);
  const fx = cx - Math.floor(fw / 2);
  const fy = cy - Math.floor(fh / 2);
  const t = Math.max(6, Math.floor(fw / 40));
  // UX-35: a glyph cell is 6 px wide at scale 1, so the scale is also capped by the text width: the label keeps a
  // 24 px margin inside the 12 px border on each side instead of running past the image edges.
  const fit = (text: string, preferred: number) =>
    Math.max(1, Math.min(preferred, Math.floor((width - 48) / (text.length * 6))));
  const lines: { text: string; scale: number; y: number }[] = [
    { text: label, scale: fit(label, Math.floor(Math.min(width, height) / 90)), y: fy + fh + Math.floor(height * 0.08) },
  ];
  lines.push({
    text: "FICTIONAL",
    scale: fit("FICTIONAL", Math.floor(Math.min(width, height) / 150)),
    y: lines[0]!.y + lines[0]!.scale * 7 + Math.floor(height * 0.04),
  });
  const textAt = (x: number, y: number): boolean => {
    for (const l of lines) {
      const w = l.text.length * 6 * l.scale - l.scale;
      const x0 = cx - Math.floor(w / 2);
      if (y < l.y || y >= l.y + 7 * l.scale || x < x0 || x >= x0 + w) continue;
      const col = Math.floor((x - x0) / l.scale);
      const ch = l.text[Math.floor(col / 6)] ?? " ";
      const gx = col % 6;
      if (gx === 5) return false;
      return FONT[ch]?.[Math.floor((y - l.y) / l.scale)]?.[gx] === "1";
    }
    return false;
  };
  return png(width, height, (x, y) => {
    const border = x < 12 || y < 12 || x >= width - 12 || y >= height - 12;
    const inFrame = x >= fx && x < fx + fw && y >= fy && y < fy + fh;
    const frame = inFrame && (x < fx + t || x >= fx + fw - t || y < fy + t || y >= fy + fh - t);
    const sun = (x - (fx + fw * 0.3)) ** 2 + (y - (fy + fh * 0.32)) ** 2 <= (fw * 0.08) ** 2;
    const mid = fx + fw / 2;
    const hill = inFrame && y >= fy + fh - t - (fw / 2 - Math.abs(x - mid)) * 0.8;
    if (textAt(x, y)) return TEXT;
    return border || frame || sun || hill ? INK : bg;
  });
}

export interface ImageVariant {
  width: number;
  height: number;
  bytes: Buffer;
  sha256: string;
}

let cache: ImageVariant[] | null = null;

/** Position 0: 4:3 landscape 1200x900; 1: square 1000x1000; 2: 3:4 portrait 900x1200. All satisfy BR-PRD-04. */
export function productImageVariants(): ImageVariant[] {
  if (cache) return cache;
  const sizes: [number, number][] = [
    [1200, 900],
    [1000, 1000],
    [900, 1200],
  ];
  cache = sizes.map(([w, h], i) => {
    if (!meetsProductImageRule(w, h)) throw new Error(`seed: product image ${w}x${h} breaks BR-PRD-04`);
    const bytes = placeholder(w, h, i + 1, sizes.length);
    return { width: w, height: h, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  return cache;
}

// ---- sample photos (D-20 amendment, 3 Dec 2026) ----------------------------------------------------------------

/**
 * Pexels sample photos for the seed (database/seed/assets/photos, credits.json), fetched once by
 * scripts/fetch-seed-photos.mjs at exactly the sizes above and tagged "Sample · Photo: <name> / Pexels". A slot without
 * a photo falls back to the generated placeholder, so the seed never depends on the photo set being complete.
 */
const PHOTO_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..", "database", "seed", "assets", "photos");

export interface SeedImage {
  bytes: Buffer;
  sha256: string;
  mime: "image/jpeg" | "image/png";
  ext: "jpg" | "png";
}

/** The committed photo at `relPath` (e.g. "products/PRD-5101-0.jpg"), else `fallback` as a PNG. */
export function seedPhotoOr(relPath: string, fallback: () => Buffer): SeedImage {
  const file = join(PHOTO_DIR, relPath);
  const photo = existsSync(file);
  const bytes = photo ? readFileSync(file) : fallback();
  return {
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    mime: photo ? "image/jpeg" : "image/png",
    ext: photo ? "jpg" : "png",
  };
}

// ---- seeding ------------------------------------------------------------------------------------------------------

/** Products whose "changes requested" review asks for more images keep fewer (see header). */
const IMAGE_COUNT_OVERRIDES: Record<string, number> = { "PRD-6305": 2 };

interface SeedProduct {
  id: string;
  supplier: string;
  name: string;
}

function seededProducts(): SeedProduct[] {
  return [
    ...PRODUCTS.map((p) => ({ id: p.id, supplier: p.supplier, name: p.name })),
    ...M1_PRODUCTS.filter((p) => p.status !== "draft").map((p) => ({ id: p.id, supplier: p.supplier, name: p.name })),
    ...M2_PRODUCTS.map((p) => ({ id: p.id, supplier: p.supplier, name: p.name })),
  ];
}

export const productImageFileId = (productId: string, n: number): string => uid(`file:img:${productId}:${n}`);

export async function seedProductImageFiles(db: Db): Promise<void> {
  const driver = seedStorageDriver();
  if (!driver) {
    console.log("seed: product image files skipped (no storage driver: set BLOB_READ_WRITE_TOKEN on staging)");
    return;
  }
  const variants = productImageVariants();
  let products = 0;
  let skipped = 0;
  let rowsChanged = 0;
  for (const p of seededProducts()) {
    const productId = uid(p.id);
    const n = IMAGE_COUNT_OVERRIDES[p.id] ?? 3;
    const seedRowIds = Array.from({ length: n }, (_, k) => uid(`img:${p.id}:${k}`));
    const seedFileIds = Array.from({ length: n }, (_, k) => productImageFileId(p.id, k));
    const product = await db.product.findUnique({ where: { id: productId }, select: { id: true, createdAt: true } });
    if (!product) continue;
    const rows = await db.productImage.findMany({ where: { productId }, select: { id: true, fileObjectId: true } });
    const untouched = rows.every((r) => {
      const k = seedRowIds.indexOf(r.id);
      return k >= 0 && (r.fileObjectId === null || r.fileObjectId === seedFileIds[k]);
    });
    if (!untouched) {
      skipped += 1;
      continue;
    }
    products += 1;
    const owner = supplierUser(p.supplier);
    for (let k = 0; k < n; k++) {
      const v = variants[k]!;
      const img = seedPhotoOr(`products/${p.id}-${k}.jpg`, () => v.bytes);
      const fileId = seedFileIds[k]!;
      const storageKey = `public/product_image/${fileId}.${img.ext}`;
      const put = await putSeedFile(driver, storageKey, img.bytes, img.mime);
      await db.fileObject.createMany({
        skipDuplicates: true,
        data: [
          {
            id: fileId,
            storageKey,
            driver,
            visibility: "public",
            mime: img.mime,
            sizeBytes: img.bytes.length,
            sha256: img.sha256,
            originalName: `sample-image-${k + 1}.${img.ext}`,
            purpose: "product_image",
            status: "attached",
            ownerId: owner,
            companyKind: "supplier",
            companyId: uid(p.supplier),
            attachedType: "Product",
            attachedId: productId,
            createdAt: product.createdAt,
            updatedAt: product.createdAt,
          },
        ],
      });
      if (put === "written") {
        // The stored bytes were (re)written, e.g. after the UX-35 label change or the move from the PNG placeholder to
        // the sample photo (new key, so no stale renditions): keep this seed file's own row in step. The row is the
        // seed's own (deterministic id, product untouched in the app, checked above), so it is safe to repoint.
        await db.fileObject.updateMany({
          where: { id: fileId, NOT: { sha256: img.sha256 } },
          data: { storageKey, mime: img.mime, sha256: img.sha256, sizeBytes: img.bytes.length, originalName: `sample-image-${k + 1}.${img.ext}` },
        });
      }
      const url = `/api/v1/files/${fileId}`;
      const existing = rows.find((r) => r.id === seedRowIds[k]);
      if (existing) {
        if (existing.fileObjectId === null) {
          rowsChanged += (
            await db.productImage.updateMany({
              where: { id: existing.id, fileObjectId: null },
              data: { fileObjectId: fileId, url },
            })
          ).count;
        }
      } else {
        rowsChanged += (
          await db.productImage.createMany({
            skipDuplicates: true,
            data: [
              {
                id: seedRowIds[k]!,
                productId,
                fileObjectId: fileId,
                url,
                position: k,
                alt: `Sample image ${k + 1} for ${p.name}`,
                isSample: true,
                createdAt: product.createdAt,
                updatedAt: product.createdAt,
              },
            ],
          })
        ).count;
      }
    }
  }
  log(`product image files (${driver})`, products);
  if (rowsChanged) log("product image rows stored", rowsChanged);
  if (skipped) log("product images left as edited", skipped);
}
