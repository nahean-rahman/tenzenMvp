// Security review M2 M-1: the XLSX check parses the OPC package instead of searching for `vbaProject.bin`.
import { strToU8, zipSync, type Zippable } from "fflate";
import { describe, expect, it } from "vitest";
import { inspectXlsx } from "./ooxml";
import { XLSX_TYPE, bindFileExtension, isXlsxWorkbook, sniffContentType } from "./uploads";

const MAIN = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const MACRO_MAIN = "application/vnd.ms-excel.sheet.macroEnabled.main+xml";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const contentTypes = (overrides: Record<string, string>, defaults: Record<string, string> = {}) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
${Object.entries(defaults)
  .map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`)
  .join("\n")}
${Object.entries(overrides)
  .map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`)
  .join("\n")}
</Types>`;

const rels = (...r: { id: string; type: string; target: string; mode?: string }[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${r.map((x) => `<Relationship Id="${x.id}" Type="${x.type}" Target="${x.target}"${x.mode ? ` TargetMode="${x.mode}"` : ""}/>`).join("\n")}
</Relationships>`;

/** A workbook package as Excel writes it (deflated), with optional extra or replaced parts. */
function workbook(extra: Record<string, string | Uint8Array> = {}, opts: { level?: 0 | 6 } = {}): Uint8Array {
  const parts: Record<string, string | Uint8Array> = {
    "[Content_Types].xml": contentTypes({
      "/xl/workbook.xml": MAIN,
      "/xl/worksheets/sheet1.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
    }),
    "_rels/.rels": rels({ id: "rId1", type: `${R}/officeDocument`, target: "xl/workbook.xml" }),
    "xl/workbook.xml": `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Quantities" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": rels({ id: "rId1", type: `${R}/worksheet`, target: "worksheets/sheet1.xml" }),
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`,
    ...extra,
  };
  const z: Zippable = {};
  for (const [k, v] of Object.entries(parts)) z[k] = [typeof v === "string" ? strToU8(v) : v, { level: opts.level ?? 6 }];
  return zipSync(z);
}

describe("inspectXlsx (security review M2 M-1)", () => {
  it("accepts a plain deflated or stored workbook", () => {
    expect(inspectXlsx(workbook())).toEqual({ ok: true, refusal: null, workbookPart: "xl/workbook.xml" });
    expect(inspectXlsx(workbook({}, { level: 0 })).ok).toBe(true);
    expect(sniffContentType(workbook())).toBe(XLSX_TYPE);
  });

  it("refuses a VBA project renamed to any case or any name (relationship + content type, not the file name)", () => {
    // Renamed part in another case: the name check is case-insensitive.
    expect(inspectXlsx(workbook({ "xl/VBAPROJECT.BIN": new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]) })).refusal).toBe(
      "macro_or_active_content",
    );
    // Renamed to an innocent name and wired up the way Excel finds it.
    const renamed = workbook({
      "[Content_Types].xml": contentTypes({ "/xl/workbook.xml": MAIN }, { bin: "application/vnd.ms-office.vbaProject" }),
      "xl/_rels/workbook.xml.rels": rels(
        { id: "rId1", type: `${R}/worksheet`, target: "worksheets/sheet1.xml" },
        { id: "rId9", type: "http://schemas.microsoft.com/office/2006/relationships/vbaProject", target: "x.bin" },
      ),
      "xl/x.bin": new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    });
    expect(inspectXlsx(renamed)).toMatchObject({ ok: false, refusal: "macro_or_active_content" });
    expect(sniffContentType(renamed)).toBeNull();
    // Only the relationship declares it (content type left generic): still refused.
    const relOnly = workbook({
      "xl/_rels/workbook.xml.rels": rels(
        { id: "rId1", type: `${R}/worksheet`, target: "worksheets/sheet1.xml" },
        { id: "rId9", type: "http://schemas.microsoft.com/office/2006/relationships/vbaProject", target: "data.dat" },
      ),
      "xl/data.dat": "x",
    });
    expect(inspectXlsx(relOnly).refusal).toBe("macro_or_active_content");
  });

  it("refuses a macro-enabled main part, also when the marker is hidden behind XML character references", () => {
    expect(inspectXlsx(workbook({ "[Content_Types].xml": contentTypes({ "/xl/workbook.xml": MACRO_MAIN }) })).ok).toBe(false);
    const hidden = contentTypes({ "/xl/workbook.xml": "application/vnd.ms-excel.sheet.&#109;acro&#x45;nabled.main+xml" });
    expect(inspectXlsx(workbook({ "[Content_Types].xml": hidden })).refusal).toBe("macro_or_active_content");
  });

  it("refuses ActiveX controls and OLE objects (by name, relationship or content type)", () => {
    const activeX = workbook({
      "[Content_Types].xml": contentTypes({
        "/xl/workbook.xml": MAIN,
        "/xl/ctl/c1.xml": "application/vnd.ms-office.activeX+xml",
      }),
      "xl/ctl/c1.xml": "<ax:ocx/>",
    });
    expect(inspectXlsx(activeX).refusal).toBe("macro_or_active_content");
    expect(inspectXlsx(workbook({ "xl/activeX/activeX1.xml": "<ax:ocx/>" })).refusal).toBe("macro_or_active_content");
    const ole = workbook({
      "xl/worksheets/_rels/sheet1.xml.rels": rels({ id: "rId1", type: `${R}/oleObject`, target: "../objects/o1.dat" }),
      "xl/objects/o1.dat": new Uint8Array([1, 2, 3]),
    });
    expect(inspectXlsx(ole).refusal).toBe("macro_or_active_content");
    expect(inspectXlsx(workbook({ "xl/Embeddings/oleObject1.bin": new Uint8Array([1]) })).refusal).toBe(
      "macro_or_active_content",
    );
    const pkg = workbook({
      "xl/worksheets/_rels/sheet1.xml.rels": rels({ id: "rId1", type: `${R}/package`, target: "../x/doc.docx" }),
      "xl/x/doc.docx": new Uint8Array([1]),
    });
    expect(inspectXlsx(pkg).refusal).toBe("macro_or_active_content");
  });

  it("refuses binary workbooks, templates and archives that are not workbooks", () => {
    const xlsb = workbook({
      "[Content_Types].xml": contentTypes({ "/xl/workbook.bin": "application/vnd.ms-excel.sheet.binary.macroEnabled.main" }),
    });
    expect(inspectXlsx(xlsb).ok).toBe(false);
    const template = workbook({
      "[Content_Types].xml": contentTypes({
        "/xl/workbook.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml",
      }),
    });
    expect(inspectXlsx(template).ok).toBe(false);
    const docx = zipSync({
      "[Content_Types].xml": strToU8(contentTypes({ "/word/document.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" })),
      "_rels/.rels": strToU8(rels({ id: "rId1", type: `${R}/officeDocument`, target: "word/document.xml" })),
      "word/document.xml": strToU8("<w:document/>"),
    });
    expect(inspectXlsx(docx).refusal).toBe("not_a_workbook");
    expect(inspectXlsx(zipSync({ "readme.txt": strToU8("hi") })).refusal).toBe("no_content_types");
  });

  it("follows the officeDocument relationship to the main part", () => {
    const moved = workbook({
      "[Content_Types].xml": contentTypes({ "/xl/book.xml": MAIN }),
      "_rels/.rels": rels({ id: "rId1", type: `${R}/officeDocument`, target: "/xl/book.xml" }),
      "xl/book.xml": "<workbook/>",
    });
    expect(inspectXlsx(moved)).toMatchObject({ ok: true, workbookPart: "xl/book.xml" });
    const missing = workbook({ "_rels/.rels": rels({ id: "rId1", type: `${R}/officeDocument`, target: "xl/none.xml" }) });
    expect(inspectXlsx(missing).refusal).toBe("no_workbook");
  });

  it("refuses duplicate part names differing only in case, truncated archives and decompression bombs", () => {
    const dup = zipSync({
      "[Content_Types].xml": strToU8(contentTypes({ "/xl/workbook.xml": MAIN })),
      "xl/workbook.xml": strToU8("<workbook/>"),
      "XL/WORKBOOK.XML": strToU8("<workbook/>"),
    });
    expect(inspectXlsx(dup).refusal).toBe("duplicate_part");
    const ok = workbook();
    expect(inspectXlsx(ok.subarray(0, ok.length - 30)).ok).toBe(false);
    expect(inspectXlsx(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])).ok).toBe(false);
    // 8 MB of spaces deflates to a few KB; the relationship budget (2 MB per part) refuses it without inflating it all.
    const bomb = workbook({ "xl/_rels/big.xml.rels": `<Relationships>${" ".repeat(8 * 1024 * 1024)}</Relationships>` });
    expect(bomb.length).toBeLessThan(100_000);
    expect(inspectXlsx(bomb).refusal).toBe("part_too_large");
  });

  it("isXlsxWorkbook agrees with inspectXlsx", () => {
    expect(isXlsxWorkbook(workbook())).toBe(true);
    expect(isXlsxWorkbook(workbook({ "xl/vbaProject.bin": new Uint8Array([1]) }))).toBe(false);
  });
});

describe("bindFileExtension (security review M2 M-1: download name follows the sniffed type)", () => {
  it("replaces a foreign extension with the type's own", () => {
    expect(bindFileExtension("Quote.xlsm", XLSX_TYPE)).toBe("Quote.xlsx");
    expect(bindFileExtension("Quote.XLSM", XLSX_TYPE)).toBe("Quote.xlsx");
    expect(bindFileExtension("photo.html", "image/jpeg")).toBe("photo.jpg");
    expect(bindFileExtension("spec.pdf.exe", "application/pdf")).toBe("spec.pdf.pdf");
    expect(bindFileExtension("price list", "application/pdf")).toBe("price list.pdf");
    expect(bindFileExtension("a.xlsm.", XLSX_TYPE)).toBe("a.xlsm.xlsx");
  });
  it("keeps a matching extension (any case, either JPEG spelling) and still sanitises", () => {
    expect(bindFileExtension("Quantities.XLSX", XLSX_TYPE)).toBe("Quantities.XLSX");
    expect(bindFileExtension("tote.jpeg", "image/jpeg")).toBe("tote.jpeg");
    expect(bindFileExtension("../../x/tote.png", "image/png")).toBe("tote.png");
    expect(bindFileExtension(".pdf", "application/pdf")).toBe(".pdf.pdf");
    expect(bindFileExtension("rows.csv", "text/csv")).toBe("rows.csv");
  });
  it("caps the result at 255 characters with the extension intact", () => {
    const out = bindFileExtension(`${"a".repeat(300)}.xlsm`, XLSX_TYPE);
    expect(out.length).toBeLessThanOrEqual(255);
    expect(out.endsWith(".xlsx")).toBe(true);
  });
});
