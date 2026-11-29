import { describe, expect, it } from "vitest";
import {
  DOCUMENT_MAX_BYTES,
  IMAGE_MAX_BYTES,
  PURPOSE_RULES,
  checkUploadPolicy,
  sanitizeFileName,
  sniffContentType,
  uploadLimits,
} from "./uploads";

const bytes = (...v: number[]) => new Uint8Array(v);
const text = (s: string) => new TextEncoder().encode(s);

describe("D-25 J5 upload policy", () => {
  it.each([
    ["product_image", "image/jpeg", IMAGE_MAX_BYTES, null],
    ["product_image", "image/png", IMAGE_MAX_BYTES + 1, "too_big"],
    ["product_image", "application/pdf", 1000, "content_type_not_allowed"],
    ["verification_document", "application/pdf", DOCUMENT_MAX_BYTES, null],
    ["verification_document", "application/pdf", DOCUMENT_MAX_BYTES + 1, "too_big"],
    ["verification_document", "image/webp", IMAGE_MAX_BYTES + 1, "too_big"],
    ["rfq_attachment", "text/csv", 10, "content_type_not_allowed"],
    ["product_import_csv", "text/csv", 10, null],
  ] as const)("%s %s %d bytes → %s", (purpose, type, size, expected) => {
    expect(checkUploadPolicy(purpose, type, size)?.code ?? null).toBe(expected);
  });

  it("csv import appears in config limits only while its flag is on", () => {
    expect(uploadLimits({}).map((l) => l.purpose)).not.toContain("product_import_csv");
    expect(uploadLimits({ FF_PRODUCT_CSV_IMPORT: true }).map((l) => l.purpose)).toContain(
      "product_import_csv",
    );
    const img = uploadLimits({}).find((l) => l.purpose === "product_image")!;
    expect(img).toEqual({
      purpose: "product_image",
      contentTypes: ["image/jpeg", "image/png", "image/webp"],
      maxBytes: 10485760,
    });
  });

  it("product and company images are public, verification files private", () => {
    expect(PURPOSE_RULES.product_image.visibility).toBe("public");
    expect(PURPOSE_RULES.verification_document.visibility).toBe("private");
    expect(PURPOSE_RULES.dispute_evidence.visibility).toBe("private");
  });
});

describe("magic-byte sniffing (BR-FILE-05)", () => {
  it.each([
    [bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10), "image/jpeg"],
    [bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0), "image/png"],
    [text("RIFF\u0000\u0000\u0000\u0000WEBPVP8 "), "image/webp"],
    [text("%PDF-1.7\n"), "application/pdf"],
    [text("sku,name,price\nA1,Jute bag,2.10\n"), "text/csv"],
    [bytes(0x4d, 0x5a, 0x90, 0x00, 0x03), null], // Windows executable
    [bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00), null], // zip / xlsx
    [bytes(), null],
  ])("%#", (sample, expected) => {
    expect(sniffContentType(sample)).toBe(expected);
  });

  it("a text file renamed to .png is detected as text, not an image", () => {
    expect(sniffContentType(text("<script>alert(1)</script>"))).toBe("text/csv");
  });
});

describe("sanitizeFileName", () => {
  it("strips directories and control characters", () => {
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("C:\\fakepath\\spec sheet.pdf")).toBe("spec sheet.pdf");
    expect(sanitizeFileName('a"<b>\u0007.pdf')).toBe("a__b__.pdf");
  });
});
