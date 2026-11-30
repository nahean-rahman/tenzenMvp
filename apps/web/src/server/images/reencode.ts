// Security L-2 (BR-FILE-05/06): every accepted image is decoded and re-encoded server-side at UPL-02. The output holds
// only pixels: EXIF (GPS, device), XMP, IPTC, ICC comments and any trailing or embedded payload (JPEG/PDF/HTML/ZIP
// polyglots) are dropped, and EXIF orientation is applied to the pixels first. Bytes that do not decode as the
// declared format are refused. sharp (libvips) is a maintained native module that Next.js itself uses for image
// optimisation and that runs on Vercel's Node.js runtime.
import sharp from "sharp";

export type ReencodableImage = "image/jpeg" | "image/png" | "image/webp";
export const REENCODABLE: ReadonlySet<string> = new Set<ReencodableImage>(["image/jpeg", "image/png", "image/webp"]);

/** Decompression-bomb guard: refuse images above 40 megapixels (a 20 MB upload never needs more). */
export const MAX_INPUT_PIXELS = 40_000_000;

const FORMAT: Record<ReencodableImage, "jpeg" | "png" | "webp"> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

export class ImageDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageDecodeError";
  }
}

/** Re-encodes `bytes` as the same format without metadata. Throws ImageDecodeError for undecodable input. */
export async function reencodeImage(bytes: Uint8Array, mime: ReencodableImage): Promise<Uint8Array> {
  const format = FORMAT[mime];
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).metadata();
  } catch {
    throw new ImageDecodeError("The image could not be read.");
  }
  if (meta.format !== format) {
    throw new ImageDecodeError("The image content does not match its type.");
  }
  try {
    const img = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", animated: false }).rotate();
    // sharp writes no metadata unless withMetadata()/keepMetadata() is called.
    const out =
      format === "jpeg"
        ? img.jpeg({ quality: 88, mozjpeg: true })
        : format === "png"
          ? img.png({ compressionLevel: 9 })
          : img.webp({ quality: 88 });
    return new Uint8Array(await out.toBuffer());
  } catch {
    throw new ImageDecodeError("The image could not be processed.");
  }
}

/**
 * Pixel size of an image (header only). Used on `reencodeImage` output, whose pixels already have the EXIF
 * orientation applied, so width and height are what a viewer sees (BR-PRD-04 product image check at UPL-02).
 */
export async function imageSize(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  try {
    const meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    return { width: meta.width ?? 0, height: meta.height ?? 0 };
  } catch {
    throw new ImageDecodeError("The image could not be read.");
  }
}
