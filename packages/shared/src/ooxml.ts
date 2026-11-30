// BR-FILE-03 XLSX inquiry attachments: macro-free workbook check (security review M2 M-1).
// An XLSX is an OPC package (ECMA-376 Part 2): a ZIP whose `[Content_Types].xml` and `*.rels` parts decide what each
// part is. Part names are case-insensitive (§9.1.1.1) and Excel finds a VBA project through a relationship and a
// content type, not through its name, so a byte search for `vbaProject.bin` is not enough. This module reads the ZIP
// central directory, inflates only the content-types part and the relationship parts (with a byte budget, so a
// decompression bomb cannot exhaust memory) and refuses, fail-closed:
// - anything that is not a well-formed, unencrypted, non-ZIP64 archive with unique (case-insensitive) part names whose
//   local headers agree with the central directory;
// - macro-enabled, binary or add-in workbooks, VBA projects, ActiveX controls, OLE objects and embedded packages,
//   whether declared by content type (Default or Override), by relationship type, or present under a well-known name.
// A main workbook part must exist (the `officeDocument` relationship target, else `xl/workbook.xml`); when its
// content type is declared it must be the plain SpreadsheetML workbook type.
import { Inflate } from "fflate";

export type OoxmlRefusal =
  | "not_zip"
  | "zip_malformed"
  | "zip_unsupported"
  | "duplicate_part"
  | "no_content_types"
  | "no_workbook"
  | "part_too_large"
  | "unreadable_part"
  | "macro_or_active_content"
  | "not_a_workbook";

export interface OoxmlInspection {
  ok: boolean;
  refusal: OoxmlRefusal | null;
  /** The main workbook part name as stored in the archive (for tests and diagnostics). */
  workbookPart: string | null;
}

const MAIN_WORKBOOK_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const OFFICE_DOCUMENT_REL = /\/relationships\/officedocument$/i;
/** Content-type markers of active content or of non-XLSX workbooks (macro-enabled, binary, add-in, template). */
const FORBIDDEN_CONTENT_TYPE =
  /macroenabled|vbaproject|vbadata|vba(?:project)?signature|activex|oleobject|ms-office\.vba|sheet\.binary|\.addin|spreadsheetml\.template|ms-excel\.(?:intl)?macrosheet|ms-excel\.controlproperties\+xml/i;
/** Relationship type last segments that bring in code or embedded objects. */
const FORBIDDEN_REL_TYPES = new Set([
  "vbaproject",
  "vbaprojectsignature",
  "vbaprojectsignatureagile",
  "vbaprojectsignaturev3",
  "wordvbadata",
  "keymapcustomizations",
  "attachedtoolbars",
  "activexcontrol",
  "activexcontrolbinary",
  "control",
  "ctrlprop",
  "oleobject",
  "package",
  "macrosheet",
  "intlmacrosheet",
  "xlmacrosheet",
  "xlintlmacrosheet",
]);
/** Well-known part locations of active content, matched case-insensitively anywhere in a part name. */
const FORBIDDEN_PART_NAME = /vbaproject|vbadata|(?:^|\/)activex\/|(?:^|\/)embeddings\/|(?:^|\/)macrosheets\/|(?:^|\/)ctrlprops\//i;

/** Per-part and total inflate budgets for the parts that are read (content types and relationships). */
const MAX_XML_PART_BYTES = 2 * 1024 * 1024;
const MAX_XML_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_ENTRIES = 10_000;

interface Entry {
  name: string;
  lower: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

class Refuse extends Error {
  constructor(readonly refusal: OoxmlRefusal) {
    super(refusal);
  }
}

const u16 = (b: Uint8Array, o: number) => {
  if (o + 2 > b.length) throw new Refuse("zip_malformed");
  return b[o]! | (b[o + 1]! << 8);
};
const u32 = (b: Uint8Array, o: number) => {
  if (o + 4 > b.length) throw new Refuse("zip_malformed");
  return (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16)) + b[o + 3]! * 0x1000000;
};

function decodeName(raw: Uint8Array, utf8: boolean): string {
  if (utf8) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      throw new Refuse("zip_malformed");
    }
  }
  // CP437 names: ASCII decodes the same; any high byte is refused (OOXML part names are ASCII or flagged UTF-8).
  for (const v of raw) if (v > 0x7e || v < 0x20) throw new Refuse("zip_malformed");
  return String.fromCharCode(...raw);
}

function readCentralDirectory(b: Uint8Array): Entry[] {
  // End of central directory: the last `PK\x05\x06` within the final 22 + 65535 bytes.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Refuse("zip_malformed");
  const disk = u16(b, eocd + 4);
  const cdDisk = u16(b, eocd + 6);
  const count = u16(b, eocd + 10);
  const cdSize = u32(b, eocd + 12);
  const cdOffset = u32(b, eocd + 16);
  if (disk !== 0 || cdDisk !== 0) throw new Refuse("zip_unsupported");
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Refuse("zip_unsupported");
  if (count > MAX_ENTRIES) throw new Refuse("zip_unsupported");
  if (cdOffset + cdSize > eocd) throw new Refuse("zip_malformed");

  const entries: Entry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) throw new Refuse("zip_malformed");
    const flags = u16(b, p + 8);
    const method = u16(b, p + 10);
    const compressedSize = u32(b, p + 20);
    const size = u32(b, p + 24);
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const localOffset = u32(b, p + 42);
    if (p + 46 + nameLen > b.length) throw new Refuse("zip_malformed");
    const name = decodeName(b.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0);
    if (flags & 0x1) throw new Refuse("zip_unsupported"); // encrypted
    if (method !== 0 && method !== 8) throw new Refuse("zip_unsupported");
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw new Refuse("zip_unsupported");
    }
    entries.push({ name, lower: name.replace(/^\/+/, "").toLowerCase(), method, flags, compressedSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (p > eocd) throw new Refuse("zip_malformed");
  return entries;
}

/** The entry's compressed bytes, after checking its local header names the same part as the central directory. */
function entryData(b: Uint8Array, e: Entry): Uint8Array {
  const o = e.localOffset;
  if (u32(b, o) !== 0x04034b50) throw new Refuse("zip_malformed");
  const nameLen = u16(b, o + 26);
  const extraLen = u16(b, o + 28);
  const localName = decodeName(b.subarray(o + 30, o + 30 + nameLen), (u16(b, o + 6) & 0x800) !== 0);
  if (localName !== e.name) throw new Refuse("zip_malformed");
  const start = o + 30 + nameLen + extraLen;
  const end = start + e.compressedSize;
  if (end > b.length) throw new Refuse("zip_malformed");
  return b.subarray(start, end);
}

/** Inflates (or copies) a part, refusing once its output passes `budget` bytes. */
function readPart(b: Uint8Array, e: Entry, budget: number): Uint8Array {
  const data = entryData(b, e);
  if (e.method === 0) {
    if (data.length > budget) throw new Refuse("part_too_large");
    return data;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  let ended = false;
  const inflater = new Inflate((chunk, final) => {
    total += chunk.length;
    if (total > budget) throw new Refuse("part_too_large");
    chunks.push(chunk);
    if (final) ended = true;
  });
  try {
    // Small input slices bound the output of any single push (DEFLATE expands at most ~1032:1).
    const STEP = 1024;
    for (let i = 0; i < data.length; i += STEP) {
      inflater.push(data.subarray(i, Math.min(data.length, i + STEP)), i + STEP >= data.length);
    }
    if (data.length === 0) inflater.push(new Uint8Array(0), true);
  } catch (err) {
    if (err instanceof Refuse) throw err;
    throw new Refuse("unreadable_part");
  }
  if (!ended) throw new Refuse("unreadable_part");
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** XML text of a part (UTF-8, or UTF-16 with a BOM), with character and the five predefined entity references decoded. */
function xmlText(bytes: Uint8Array): string {
  let text: string;
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes.subarray(2));
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder("utf-16be", { fatal: true }).decode(bytes.subarray(2));
    else text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Refuse("unreadable_part");
  }
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d: string) => safeChar(parseInt(d, 10)))
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, n: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[n]!);
}
const safeChar = (cp: number) => (cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "�");

/** `name="value"` / `name='value'` attributes of every `<prefix:Tag …>` element in `xml`. */
function elements(xml: string, tag: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const re = new RegExp(`<(?:[A-Za-z_][\\w.-]*:)?${tag}\\b([^>]*)>`, "g");
  for (const m of xml.matchAll(re)) {
    const attrs: Record<string, string> = {};
    for (const a of m[1]!.matchAll(/([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[a[1]!.replace(/^.*:/, "")] = (a[2] ?? a[3] ?? "").trim();
    }
    out.push(attrs);
  }
  return out;
}

/** Resolves a relationship target against the source part's folder (ECMA-376-2 §9.3). */
function resolveTarget(relsPart: string, target: string): string {
  // `_rels/.rels` → package root; `xl/_rels/workbook.xml.rels` → `xl/`.
  const base = relsPart.replace(/(^|\/)_rels\/[^/]*$/, "$1");
  const raw = target.startsWith("/") ? target.slice(1) : base + target;
  const parts: string[] = [];
  for (const seg of raw.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  let decoded = parts.join("/");
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep the raw target; it will simply not match a part
  }
  return decoded.toLowerCase();
}

/**
 * Inspects an XLSX candidate. Pass the whole file. Never throws: any parse failure is a refusal.
 */
export function inspectXlsx(bytes: Uint8Array): OoxmlInspection {
  try {
    if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
      throw new Refuse("not_zip");
    }
    const entries = readCentralDirectory(bytes);
    const byName = new Map<string, Entry>();
    for (const e of entries) {
      if (byName.has(e.lower)) throw new Refuse("duplicate_part");
      byName.set(e.lower, e);
    }
    for (const e of entries) {
      if (FORBIDDEN_PART_NAME.test(e.lower)) throw new Refuse("macro_or_active_content");
    }

    let spent = 0;
    const read = (e: Entry) => {
      const remaining = Math.min(MAX_XML_PART_BYTES, MAX_XML_TOTAL_BYTES - spent);
      if (e.size > remaining) throw new Refuse("part_too_large");
      const out = readPart(bytes, e, remaining);
      spent += out.length;
      return xmlText(out);
    };

    // [Content_Types].xml: every Default and Override content type.
    const ctEntry = byName.get("[content_types].xml");
    if (!ctEntry) throw new Refuse("no_content_types");
    const ct = read(ctEntry);
    if (!/<(?:[A-Za-z_][\w.-]*:)?Types\b/.test(ct)) throw new Refuse("no_content_types");
    if (FORBIDDEN_CONTENT_TYPE.test(ct)) throw new Refuse("macro_or_active_content");
    const defaults = new Map<string, string>();
    for (const d of elements(ct, "Default")) {
      if (d.Extension) defaults.set(d.Extension.toLowerCase(), (d.ContentType ?? "").toLowerCase());
    }
    const overrides = new Map<string, string>();
    for (const o of elements(ct, "Override")) {
      if (o.PartName) overrides.set(o.PartName.replace(/^\/+/, "").toLowerCase(), (o.ContentType ?? "").toLowerCase());
    }

    // Every relationship part: no code or embedded-object relationships; find the main document.
    let mainPart: string | null = null;
    for (const e of entries) {
      if (!e.lower.endsWith(".rels")) continue;
      const rels = read(e);
      if (!/<(?:[A-Za-z_][\w.-]*:)?Relationships\b/.test(rels)) throw new Refuse("unreadable_part");
      for (const r of elements(rels, "Relationship")) {
        const type = (r.Type ?? "").replace(/\/+$/, "");
        const last = type.slice(type.lastIndexOf("/") + 1).toLowerCase();
        if (FORBIDDEN_REL_TYPES.has(last) || FORBIDDEN_CONTENT_TYPE.test(type)) {
          throw new Refuse("macro_or_active_content");
        }
        if (e.lower === "_rels/.rels" && OFFICE_DOCUMENT_REL.test(type) && r.Target && !/^external$/i.test(r.TargetMode ?? "")) {
          mainPart = resolveTarget(e.lower, r.Target);
        }
      }
    }

    const workbook = mainPart ?? "xl/workbook.xml";
    const wbEntry = byName.get(workbook);
    if (!wbEntry) throw new Refuse("no_workbook");
    const ext = workbook.slice(workbook.lastIndexOf(".") + 1);
    const declared = overrides.get(workbook) ?? defaults.get(ext);
    if (declared !== undefined && declared !== MAIN_WORKBOOK_TYPE) throw new Refuse("not_a_workbook");
    if (declared === undefined && workbook !== "xl/workbook.xml") throw new Refuse("not_a_workbook");
    return { ok: true, refusal: null, workbookPart: wbEntry.name };
  } catch (err) {
    if (err instanceof Refuse) return { ok: false, refusal: err.refusal, workbookPart: null };
    return { ok: false, refusal: "zip_malformed", workbookPart: null };
  }
}
