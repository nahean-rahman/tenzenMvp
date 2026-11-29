import { describe, expect, it } from "vitest";
import { MB, formatBytes, validateFile } from "./file-validation";

const f = (name: string, type: string, size: number) => ({ name, type, size });

describe("validateFile (D-25 J5)", () => {
  it("accepts jpg, png, webp images up to 10 MB", () => {
    expect(validateFile(f("a.jpg", "image/jpeg", 10 * MB)).ok).toBe(true);
    expect(validateFile(f("a.png", "image/png", 1)).ok).toBe(true);
    expect(validateFile(f("a.webp", "image/webp", 2 * MB)).ok).toBe(true);
  });
  it("rejects images over 10 MB", () => {
    const r = validateFile(f("a.jpg", "image/jpeg", 10 * MB + 1));
    expect(r).toMatchObject({ ok: false, code: "too_large" });
  });
  it("accepts PDFs up to 20 MB and rejects larger", () => {
    expect(validateFile(f("a.pdf", "application/pdf", 20 * MB)).ok).toBe(true);
    const r = validateFile(f("a.pdf", "application/pdf", 20 * MB + 1));
    expect(r).toMatchObject({ ok: false, code: "too_large" });
    if (!r.ok) expect(r.message).toContain("20 MB");
  });
  it("rejects unsupported types with a helpful message", () => {
    const r = validateFile(f("certificate-scan.tiff", "image/tiff", 1000));
    expect(r).toMatchObject({ ok: false, code: "unsupported_type" });
    if (!r.ok) expect(r.message).toContain("JPG, PNG, WebP or PDF");
  });
  it("rejects a type/extension mismatch and empty files", () => {
    expect(validateFile(f("a.pdf", "image/png", 5)).ok).toBe(false);
    expect(validateFile(f("a.pdf", "application/pdf", 0))).toMatchObject({ code: "empty" });
  });
  it("formats sizes", () => {
    expect(formatBytes(640 * 1024)).toBe("640 KB");
    expect(formatBytes(Math.round(2.4 * MB))).toBe("2.4 MB");
  });
});
