import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { ImageDecodeError, reencodeImage } from "./reencode";

const base = () => sharp({ create: { width: 12, height: 6, channels: 3, background: { r: 10, g: 120, b: 60 } } });

describe("image re-encode (security L-2)", () => {
  it("removes EXIF from JPEG and applies the orientation", async () => {
    const input = await base().withExif({ IFD0: { Make: "FictionalCam" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const out = Buffer.from(await reencodeImage(input, "image/jpeg"));
    expect(out.includes(Buffer.from("FictionalCam"))).toBe(false);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.exif).toBeUndefined();
    expect([meta.width, meta.height]).toEqual([6, 12]);
  });

  it("re-encodes PNG and WEBP, dropping trailing payloads", async () => {
    for (const [mime, buf] of [
      ["image/png", await base().png().toBuffer()],
      ["image/webp", await base().webp().toBuffer()],
    ] as const) {
      const out = Buffer.from(await reencodeImage(Buffer.concat([buf, Buffer.from("<script>x</script>")]), mime));
      expect(out.includes(Buffer.from("<script>"))).toBe(false);
      expect((await sharp(out).metadata()).format).toBe(mime.slice(6));
    }
  });

  it("refuses undecodable bytes and a format that differs from the declared one", async () => {
    await expect(reencodeImage(Buffer.from("not an image"), "image/png")).rejects.toBeInstanceOf(ImageDecodeError);
    const png = await base().png().toBuffer();
    await expect(reencodeImage(png, "image/jpeg")).rejects.toBeInstanceOf(ImageDecodeError);
  });
});
