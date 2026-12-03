import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { isPermissionKey, roleGrants } from "./permissions";
import {
  DOCUMENT_MAX_BYTES,
  IMAGE_MAX_BYTES,
  MB,
  AUDITED_DOWNLOAD_PURPOSES,
  PURPOSE_RULES,
  VIEW_KEYED_PURPOSES,
  XLSX_TYPE,
  UPLOAD_PURPOSES,
  checkUploadPolicy,
  isXlsxWorkbook,
  productImageDimensionIssue,
  sanitizeFileName,
  sniffContentType,
  uploadLimits,
  uploadPermissionsFor,
  uploadViewPermissionFor,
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

describe("upload purpose → permission key (review M0 B3, ROLES_AND_PERMISSIONS 'Upload purposes')", () => {
  const doc = readFileSync(new URL("../../../docs/ROLES_AND_PERMISSIONS.md", import.meta.url), "utf8");
  const start = doc.indexOf("## Upload purposes");
  const next = doc.indexOf("\n## ", start + 3);
  const rows = doc
    .slice(start, next < 0 ? undefined : next)
    .split("\n")
    .filter((l) => l.startsWith("| `"))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  // A cell is "—" or one or more keys joined by " or " (the caller needs any one of them).
  const cell = (c: string) =>
    c === "—" ? [] : c.split(" or ").map((k) => /^`([^`]+)`$/.exec(k.trim())![1]!);
  const KINDS = ["buyer", "supplier", "admin", "support"] as const;

  it("the doc table lists every purpose exactly once", () => {
    expect(rows.map((r) => /^`([^`]+)`/.exec(r[0]!)![1]).sort()).toEqual([...UPLOAD_PURPOSES].sort());
  });

  it.each(UPLOAD_PURPOSES.map((p) => [p]))("%s: code matches the doc and every key exists", (purpose) => {
    const row = rows.find((r) => r[0]!.startsWith(`\`${purpose}\``))!;
    KINDS.forEach((kind, i) => {
      expect([...uploadPermissionsFor(purpose, kind)], `${purpose} ${kind}`).toEqual(cell(row[i + 1]!));
      for (const key of uploadPermissionsFor(purpose, kind)) expect(isPermissionKey(key), key).toBe(true);
    });
  });

  it("a supplier Viewer holds none of the supplier upload keys; an Owner holds all of them", () => {
    for (const purpose of UPLOAD_PURPOSES) {
      for (const key of uploadPermissionsFor(purpose, "supplier")) {
        if (key === "support.tickets.own") continue;
        expect(roleGrants("supplier.viewer", key), `${purpose} viewer`).toBe(false);
        expect(roleGrants("supplier.owner", key), `${purpose} owner`).toBe(true);
      }
    }
    expect(roleGrants("supplier.viewer", uploadPermissionsFor("ticket_attachment", "supplier")[0]!)).toBe(true);
  });
});

describe("BR-PRD-04 productImageDimensionIssue (1:1 or 4:3, min 800 px shortest side, ±2%)", () => {
  it("accepts square and 4:3 (landscape and portrait) at 800 px and above", () => {
    for (const [w, h] of [[800, 800], [1200, 900], [900, 1200], [1067, 800], [1600, 1200], [2000, 2000], [1200, 898], [812, 800]]) {
      expect(productImageDimensionIssue(w!, h!), `${w}×${h}`).toBeNull();
    }
  });
  it("refuses a shortest side under 800 px", () => {
    for (const [w, h] of [[799, 799], [8, 8], [1000, 750], [750, 1000]]) {
      expect(productImageDimensionIssue(w!, h!)?.code, `${w}×${h}`).toBe("image_too_small");
    }
  });
  it("refuses other ratios beyond the 2% tolerance", () => {
    for (const [w, h] of [[1600, 900], [1000, 800], [900, 1600], [830, 800]]) {
      expect(productImageDimensionIssue(w!, h!)?.code, `${w}×${h}`).toBe("image_ratio");
    }
  });
  it("explains the rule with the actual size", () => {
    expect(productImageDimensionIssue(640, 480)?.message).toContain("640×480 px");
    expect(productImageDimensionIssue(0, 0)?.code).toBe("image_too_small");
  });
});

describe("BR-FILE-03 XLSX inquiry attachments", () => {
  // Real ZIP archives (security review M2 M-1: the check now parses the package, so a byte string with the entry
  // names is no longer enough to pass for a workbook).
  const zipWith = (...names: string[]) =>
    zipSync(Object.fromEntries(names.map((n) => [n, strToU8(n === "[Content_Types].xml" ? "<Types/>" : "<x/>")])));
  it("recognises an OOXML workbook by its entry names; refuses macro workbooks and other ZIPs", () => {
    expect(sniffContentType(zipWith("[Content_Types].xml", "xl/workbook.xml"))).toBe(XLSX_TYPE);
    expect(isXlsxWorkbook(zipWith("[Content_Types].xml", "xl/workbook.xml", "xl/vbaProject.bin"))).toBe(false);
    expect(sniffContentType(zipWith("[Content_Types].xml", "word/document.xml"))).toBeNull();
    expect(sniffContentType(zipWith("readme.txt"))).toBeNull();
  });
  it("only message attachments (inquiry and, from M4, order threads) accept XLSX, within the 20 MB document limit", () => {
    // BR-FILE-03 covers message attachments; M4 adds order_message_attachment (scope §6 S10, T4-08).
    const messagePurposes = ["inquiry_attachment", "order_message_attachment"] as const;
    for (const p of messagePurposes) {
      expect(checkUploadPolicy(p, XLSX_TYPE, 20 * MB), p).toBeNull();
      expect(checkUploadPolicy(p, XLSX_TYPE, 20 * MB + 1)?.code, p).toBe("too_big");
      expect(PURPOSE_RULES[p].visibility, p).toBe("private");
    }
    for (const p of UPLOAD_PURPOSES.filter((x) => !(messagePurposes as readonly string[]).includes(x))) {
      expect(checkUploadPolicy(p, XLSX_TYPE, 100)?.code, p).toBe("content_type_not_allowed");
    }
  });
});

describe("M4 order upload purposes (scope §6 S10; ADR-009 item 3 as amended by T4-07)", () => {
  const ORDER_PURPOSES = [
    "order_document",
    "shipment_document",
    "delivery_photo",
    "order_message_attachment",
    "delivery_evidence",
  ] as const;

  it("the purpose list matches the contract's UploadPurpose enum", () => {
    const spec = readFileSync(new URL("../../../docs/api/openapi.yaml", import.meta.url), "utf8");
    const m = /\n {4}UploadPurpose:\n {6}type: string\n {6}enum:\n((?: {8}- \S+\n)+)/.exec(spec);
    expect(m).not.toBeNull();
    expect([...UPLOAD_PURPOSES]).toEqual(m![1]!.trim().split("\n").map((l) => l.replace(/^\s*- /, "")));
  });

  it("all five are private and audited on every UPL-05 read", () => {
    for (const p of ORDER_PURPOSES) {
      expect(PURPOSE_RULES[p].visibility, p).toBe("private");
      expect(AUDITED_DOWNLOAD_PURPOSES, p).toContain(p);
    }
  });

  it("view keys per company kind; delivery_evidence has no company path", () => {
    const expected: Record<(typeof ORDER_PURPOSES)[number], [string | null, string | null]> = {
      order_document: ["buyer.orders.view", "supplier.orders.view"],
      shipment_document: [null, "supplier.shipments.view"],
      delivery_photo: ["buyer.orders.view", null],
      order_message_attachment: ["buyer.orders.view", "supplier.orders.view"],
      delivery_evidence: [null, null],
    };
    for (const p of ORDER_PURPOSES) {
      expect(VIEW_KEYED_PURPOSES, p).toContain(p);
      expect(uploadViewPermissionFor(p, "buyer"), `${p} buyer`).toBe(expected[p][0]);
      expect(uploadViewPermissionFor(p, "supplier"), `${p} supplier`).toBe(expected[p][1]);
    }
  });

  it("upload keys follow the attaching endpoint; viewers and logistics cannot upload order messages", () => {
    expect(uploadPermissionsFor("order_message_attachment", "buyer")).toEqual(["buyer.orders.place"]);
    expect(uploadPermissionsFor("order_message_attachment", "supplier")).toEqual(["supplier.orders.update"]);
    expect(uploadPermissionsFor("order_message_attachment", "admin")).toEqual([]);
    expect(uploadPermissionsFor("delivery_evidence", "admin")).toEqual(["admin.shipments.manage"]);
    for (const kind of ["buyer", "supplier", "support"] as const) expect(uploadPermissionsFor("delivery_evidence", kind)).toEqual([]);
    expect(roleGrants("buyer.viewer", "buyer.orders.place")).toBe(false);
    expect(roleGrants("supplier.logistics", "supplier.orders.update")).toBe(false);
    expect(roleGrants("supplier.sales", "supplier.orders.update")).toBe(true);
    // T4-35b: order documents take either supplier key (SORD-08 decides per kind), so Logistics uploads shipping papers.
    expect(uploadPermissionsFor("order_document", "supplier")).toEqual(["supplier.orders.update", "supplier.shipments.write"]);
    expect(roleGrants("supplier.logistics", "supplier.shipments.write")).toBe(true);
    expect(roleGrants("supplier.viewer", "supplier.shipments.write")).toBe(false);
    expect(checkUploadPolicy("delivery_evidence", "application/pdf", 100)).toBeNull();
    expect(checkUploadPolicy("delivery_evidence", "text/csv", 100)?.code).toBe("content_type_not_allowed");
  });
});
