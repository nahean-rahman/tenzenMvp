// Upload rules (D-25 J5 approved; BR-FILE-01/02/03/05/06; OpenAPI UploadIntentRequest / UploadPurpose).
// Images jpg/png/webp <= 10 MB; documents pdf <= 20 MB; text/csv only for product_import_csv behind the D-10
// flag FF_PRODUCT_CSV_IMPORT; XLSX spreadsheets <= 20 MB for inquiry attachments (BR-FILE-03, INQ-01). The server
// sniffs the content; the declared type must match it.
import { inspectXlsx } from "./ooxml";
import type { PermissionKey } from "./permissions";

export const MB = 1024 * 1024;
export const IMAGE_MAX_BYTES = 10 * MB; // 10485760
export const DOCUMENT_MAX_BYTES = 20 * MB; // 20971520
export const CSV_MAX_BYTES = 20 * MB;

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const DOCUMENT_TYPES = ["application/pdf"] as const;
export const CSV_TYPES = ["text/csv"] as const;
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" as const;
/** BR-FILE-03 message attachments: PDF, JPG, XLSX (Office Open XML workbook; macro-enabled workbooks are refused). */
export const SPREADSHEET_TYPES = [XLSX_TYPE] as const;
export const UPLOAD_CONTENT_TYPES = [...IMAGE_TYPES, ...DOCUMENT_TYPES, ...CSV_TYPES, ...SPREADSHEET_TYPES] as const;
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number];

export const UPLOAD_PURPOSES = [
  "product_image",
  "product_document",
  "company_logo",
  "company_cover",
  "company_photo",
  "company_catalog",
  "verification_document",
  "certification",
  "rfq_attachment",
  "inquiry_attachment",
  "quotation_attachment",
  "order_document",
  "shipment_document",
  "delivery_photo",
  "order_message_attachment",
  "delivery_evidence",
  "dispute_evidence",
  "invoice_document",
  "ticket_attachment",
  "kb_attachment",
  "category_image",
  "product_import_csv",
  "payment_receipt",
] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

export type UploadWorkspaceKind = "buyer" | "supplier" | "admin" | "support";

export interface PurposeRule {
  contentTypes: readonly UploadContentType[];
  /** Public assets (product/company images, catalogs) vs private files served only through UPL-05. */
  visibility: "public" | "private";
  /**
   * Workspaces whose active context may upload this purpose ("purpose must be allowed for caller workspace"), each
   * with the permission key the caller must hold there (docs/ROLES_AND_PERMISSIONS.md "Upload purposes"). Buyer and
   * supplier keys are checked against the active company (OWN_BUYER / OWN_SUPPLIER); staff keys are STAFF_GLOBAL.
   * A list means any one of the keys (`order_document` in the supplier workspace: the SORD-08 kind → key rule decides
   * per kind at attach time, T4-35b). The same key(s) let a teammate who is not the uploader complete or delete the
   * upload (UPL-02, UPL-06).
   */
  permissions: Readonly<Partial<Record<UploadWorkspaceKind, PermissionKey | readonly PermissionKey[]>>>;
  /** Uploads allowed before the caller has any workspace (support ticket attachments; SELF ownership). */
  allowWithoutWorkspace?: boolean;
  /**
   * Personal files (security review M2 L-3; BR-TKT-13 "only the requester sees their tickets"): readable through the
   * uploader's own ownership only, never through a shared company membership. Staff reach them later through the
   * attached entity's read check (UPL-05), not through the company.
   */
  ownerOnly?: boolean;
  /**
   * ADR-009 item 3 (security M1/M2 L-3): the purpose's **view** key per company kind. A teammate who is not the
   * uploader reaches the file through the upload's company only while holding this key for that company. Purposes
   * without it keep the plain company path (M4/M5 purposes must declare one when they ship).
   */
  view?: Readonly<Partial<Record<"buyer" | "supplier", PermissionKey>>>;
  /** Feature flag that must be on. */
  flag?: string;
}

const IMG = IMAGE_TYPES;
const DOC_OR_IMG = [...DOCUMENT_TYPES, ...IMAGE_TYPES] as const;

export const PURPOSE_RULES: Record<UploadPurpose, PurposeRule> = {
  product_image: { contentTypes: IMG, visibility: "public", permissions: { supplier: "supplier.products.write" } },
  product_document: {
    contentTypes: DOCUMENT_TYPES,
    visibility: "public",
    permissions: { supplier: "supplier.products.write" },
  },
  company_logo: { contentTypes: IMG, visibility: "public", permissions: { supplier: "supplier.company.edit" } },
  company_cover: { contentTypes: IMG, visibility: "public", permissions: { supplier: "supplier.company.edit" } },
  company_photo: { contentTypes: IMG, visibility: "public", permissions: { supplier: "supplier.company.edit" } },
  company_catalog: {
    contentTypes: DOCUMENT_TYPES,
    visibility: "public",
    permissions: { supplier: "supplier.company.edit" },
  },
  verification_document: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { supplier: "supplier.verification.documents.write" },
  },
  certification: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { supplier: "supplier.verification.documents.write" },
  },
  rfq_attachment: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { buyer: "buyer.rfqs.write" },
    view: { buyer: "buyer.rfqs.view" },
  },
  // BR-FILE-03 (approved): inquiry attachments are PDF, JPG or XLSX (PNG / WEBP kept from the M0 image set).
  inquiry_attachment: {
    contentTypes: [...DOC_OR_IMG, ...SPREADSHEET_TYPES],
    visibility: "private",
    permissions: { buyer: "buyer.inquiries.write", supplier: "supplier.inquiries.write" },
    view: { buyer: "buyer.inquiries.view", supplier: "supplier.inquiries.view" },
  },
  quotation_attachment: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { supplier: "supplier.quotations.write" },
    view: { supplier: "supplier.quotations.view" },
  },
  // M4 order purposes (scope §6 S10; ADR-009 item 3 as amended by T4-07; entity path ADR-010 item 9, T4-10).
  order_document: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    // Supplier: order papers (PI, CI, inspection) need supplier.orders.update, shipping papers (packing list, B/L, AWB,
    // CoO) supplier.shipments.write (SORD-08 kind → key rule, re-checked per kind when the file is attached), so
    // either key may upload (T4-35b: Logistics uploads shipping documents on WF-050).
    permissions: {
      buyer: "buyer.orders.place",
      supplier: ["supplier.orders.update", "supplier.shipments.write"],
      admin: "admin.orders.intervene",
    },
    view: { buyer: "buyer.orders.view", supplier: "supplier.orders.view" },
  },
  shipment_document: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { supplier: "supplier.shipments.write", admin: "admin.shipments.manage" },
    // Supplier uploads only; the buyer reads shipment documents through the entity path (the shipment's order).
    view: { supplier: "supplier.shipments.view" },
  },
  delivery_photo: {
    contentTypes: IMG,
    visibility: "private",
    permissions: { buyer: "buyer.orders.confirm_delivery", admin: "admin.shipments.manage" },
    view: { buyer: "buyer.orders.view" },
  },
  // BR-FILE-03 (approved): order message attachments are PDF, JPG or XLSX, as inquiry attachments (ORD-10, SORD-05/12).
  order_message_attachment: {
    contentTypes: [...DOC_OR_IMG, ...SPREADSHEET_TYPES],
    visibility: "private",
    permissions: { buyer: "buyer.orders.place", supplier: "supplier.orders.update" },
    view: { buyer: "buyer.orders.view", supplier: "supplier.orders.view" },
  },
  // BR-ORD-15 Ops delivery evidence (ASHP-05; ASHP-06/07 while their flags are on). Staff uploads carry no company:
  // an empty `view` means no company path at all, so only the uploader and staff with admin.shipments.view through
  // the shipment read it (ADR-010 sign-off point 3).
  delivery_evidence: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { admin: "admin.shipments.manage" },
    view: {},
  },
  // M5 purposes (scope §9 D15; ADR-009 item 3 as amended by T5-06; entity paths in the ADR-011 access modules).
  // Dispute evidence (DSP-01/02/07/08, ADSP-12): a teammate of the uploader reads it through the company only with the
  // dispute view key of that side; both parties and `admin.disputes.view` staff read it through the dispute (UPL-05).
  dispute_evidence: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { buyer: "buyer.disputes.manage", supplier: "supplier.disputes.respond", admin: "admin.disputes.manage" },
    view: { buyer: "buyer.disputes.manage", supplier: "supplier.disputes.view" },
  },
  // Invoice PDFs (INV-04, D6; PDF <= 20 MB). Finance uploads carry no company: no company path; buyers and suppliers
  // of the invoice's order (`buyer.finance.view` / `supplier.finance.view`) and `admin.finance.view` staff read it
  // through the invoice (UPL-05 `Invoice` case, INV-03/06/08).
  invoice_document: {
    contentTypes: DOCUMENT_TYPES,
    visibility: "private",
    permissions: { admin: "admin.finance.clear" },
    view: {},
  },
  // WF-028 buyer payment receipt (INV-10; BR-FIN-09 approved D-31, B-19): a bank SWIFT copy or L/C advice, PDF or
  // image, uploaded by `buyer.finance.manage` with FF_PAYMENT_RECEIPTS on. Teammates read it through the company with
  // `buyer.finance.view`; once attached, the company's finance viewers and `admin.finance.view` staff read it through
  // the receipt (UPL-05 `PaymentReceipt` case).
  payment_receipt: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { buyer: "buyer.finance.manage" },
    view: { buyer: "buyer.finance.view" },
    flag: "FF_PAYMENT_RECEIPTS",
  },
  ticket_attachment: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: {
      buyer: "support.tickets.own",
      supplier: "support.tickets.own",
      admin: "support.tickets.work",
      support: "support.tickets.work",
    },
    allowWithoutWorkspace: true,
    ownerOnly: true,
  },
  kb_attachment: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { support: "support.kb.manage", admin: "support.kb.manage" },
  },
  category_image: { contentTypes: IMG, visibility: "public", permissions: { admin: "admin.categories.manage" } },
  product_import_csv: {
    contentTypes: CSV_TYPES,
    visibility: "private",
    permissions: { supplier: "supplier.products.manage" },
    flag: "FF_PRODUCT_CSV_IMPORT",
  },
};

/**
 * The permission keys an upload of `purpose` accepts in a workspace of `kind` (the caller needs any one of them); empty
 * when the purpose is not allowed there.
 */
export function uploadPermissionsFor(purpose: UploadPurpose, kind: UploadWorkspaceKind): readonly PermissionKey[] {
  const k = PURPOSE_RULES[purpose].permissions[kind];
  return k === undefined ? [] : typeof k === "string" ? [k] : k;
}

/** Purposes that declare a view key (ADR-009 item 3). */
export const VIEW_KEYED_PURPOSES: readonly UploadPurpose[] = UPLOAD_PURPOSES.filter((p) => PURPOSE_RULES[p].view !== undefined);

/**
 * ADR-009 item 3: the view key a teammate of a `kind` company needs to read a file of `purpose` through the company;
 * `undefined` when the purpose declares none (plain company path), `null` when it declares keys but none for `kind`
 * (no company path at all).
 */
export function uploadViewPermissionFor(purpose: UploadPurpose, kind: "buyer" | "supplier"): PermissionKey | null | undefined {
  const view = PURPOSE_RULES[purpose].view;
  if (!view) return undefined;
  return view[kind] ?? null;
}

/** Purposes whose files only their uploader reaches by ownership (security review M2 L-3). */
export const OWNER_ONLY_PURPOSES: readonly UploadPurpose[] = UPLOAD_PURPOSES.filter((p) => PURPOSE_RULES[p].ownerOnly === true);

/** Private purposes whose downloads are audit-logged (UPL-05 description; the M4 order and M5 purposes, ADR-009 item 3). */
export const AUDITED_DOWNLOAD_PURPOSES: readonly UploadPurpose[] = [
  "verification_document",
  "order_document",
  "shipment_document",
  "delivery_photo",
  "order_message_attachment",
  "delivery_evidence",
  "dispute_evidence",
  "invoice_document",
  "payment_receipt",
  "ticket_attachment",
];

export function maxBytesFor(contentType: UploadContentType): number {
  if ((IMAGE_TYPES as readonly string[]).includes(contentType)) return IMAGE_MAX_BYTES;
  if ((CSV_TYPES as readonly string[]).includes(contentType)) return CSV_MAX_BYTES;
  return DOCUMENT_MAX_BYTES;
}

export interface UploadLimit {
  purpose: UploadPurpose;
  contentTypes: string[];
  maxBytes: number;
}

/** CFG-01 `uploadLimits` (largest allowed size per purpose; per-type limits apply on top). */
export function uploadLimits(flags: Record<string, boolean>): UploadLimit[] {
  return UPLOAD_PURPOSES.filter((p) => {
    const flag = PURPOSE_RULES[p].flag;
    return !flag || flags[flag] === true;
  }).map((purpose) => {
    const rule = PURPOSE_RULES[purpose];
    return {
      purpose,
      contentTypes: [...rule.contentTypes],
      maxBytes: Math.max(...rule.contentTypes.map(maxBytesFor)),
    };
  });
}

export type UploadPolicyError =
  | { code: "content_type_not_allowed"; message: string; path: "contentType" }
  | { code: "too_big"; message: string; path: "sizeBytes"; maxBytes: number };

/** Purpose × content type × size check for an upload intent (UPL-01). Returns null when allowed. */
export function checkUploadPolicy(
  purpose: UploadPurpose,
  contentType: UploadContentType,
  sizeBytes: number,
): UploadPolicyError | null {
  const rule = PURPOSE_RULES[purpose];
  if (!rule.contentTypes.includes(contentType)) {
    return {
      code: "content_type_not_allowed",
      path: "contentType",
      message: `${contentType} is not allowed for ${purpose}. Allowed: ${rule.contentTypes.join(", ")}.`,
    };
  }
  const max = maxBytesFor(contentType);
  if (sizeBytes > max) {
    return {
      code: "too_big",
      path: "sizeBytes",
      maxBytes: max,
      message: `File is larger than ${Math.round(max / MB)} MB.`,
    };
  }
  return null;
}

/**
 * Detects the real type from the first bytes (BR-FILE-05). Returns null for anything unsupported.
 * CSV has no magic number: accepted when the sample is text (no NUL / control bytes) and valid UTF-8.
 */
export function sniffContentType(bytes: Uint8Array): UploadContentType | null {
  const b = (i: number) => bytes[i] ?? -1;
  const ascii = (start: number, text: string) =>
    [...text].every((ch, i) => b(start + i) === ch.charCodeAt(0));
  if (isZip(bytes)) return isXlsxWorkbook(bytes) ? XLSX_TYPE : null;
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b(i) === v)
  )
    return "image/png";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(0, "%PDF-")) return "application/pdf";
  if (bytes.length > 0 && looksLikeText(bytes)) return "text/csv";
  return null;
}

/** ZIP local file header `PK\x03\x04` (XLSX and every other Office Open XML file). */
export function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/**
 * An XLSX workbook (security review M2 M-1): a well-formed OPC package whose `[Content_Types].xml` and relationship
 * parts declare a plain SpreadsheetML workbook and no VBA project, ActiveX control, OLE object or embedded package
 * (part names compared case-insensitively; see `inspectXlsx`). Macro-enabled `.xlsm`, binary `.xlsb`, add-ins and
 * templates are refused. Pass the whole file: the central directory sits at the end.
 */
export function isXlsxWorkbook(bytes: Uint8Array): boolean {
  return isZip(bytes) && inspectXlsx(bytes).ok;
}

function looksLikeText(bytes: Uint8Array): boolean {
  for (const v of bytes) {
    if (v === 0) return false;
    if (v < 0x09 || (v > 0x0d && v < 0x20 && v !== 0x1b)) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    // A sample cut mid-character is still text; retry without the last 3 bytes.
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, Math.max(0, bytes.length - 3)));
      return true;
    } catch {
      return false;
    }
  }
}

/** A safe display name: strips paths and control characters, keeps the extension. */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "_").trim();
  return (cleaned || "file").slice(0, 255);
}

/** The canonical file extension of each upload type; the first is the one appended (security review M2 M-1). */
export const EXTENSIONS_BY_TYPE: Record<UploadContentType, readonly string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
  "text/csv": [".csv"],
  [XLSX_TYPE]: [".xlsx"],
};

/**
 * The stored and downloaded file name, bound to the verified content type (security review M2 M-1): the name keeps
 * its extension only when that extension belongs to `contentType`; otherwise its last extension is replaced (or one
 * is appended). `Quote.xlsm` stored as XLSX downloads as `Quote.xlsx`, `photo.html` stored as JPEG as `photo.jpg`.
 * Unknown types fall back to the sanitised name.
 */
export function bindFileExtension(name: string, contentType: string): string {
  const safe = sanitizeFileName(name);
  const allowed = (EXTENSIONS_BY_TYPE as Record<string, readonly string[] | undefined>)[contentType];
  if (!allowed) return safe;
  const lower = safe.toLowerCase();
  if (allowed.some((ext) => lower.endsWith(ext) && lower.length > ext.length)) return safe;
  const dot = safe.lastIndexOf(".");
  const stem = (dot > 0 ? safe.slice(0, dot) : safe).replace(/[.\s]+$/, "") || "file";
  return `${stem.slice(0, 255 - allowed[0]!.length)}${allowed[0]}`;
}

// ---- BR-PRD-04 product image dimensions (spec 05 §6: "1:1 or 4:3, min 800px") ------------------------------------
// Checked by UPL-02 on the decoded pixels of a `product_image` upload (after EXIF orientation). "Min 800px" is read as
// the shortest side (a 4:3 photo is then at least 1067×800). 4:3 may be landscape or portrait (3:4). A ±2% tolerance
// on the ratio absorbs cropping by a pixel or two (e.g. 1200×900 is exact; 1200×898 passes).

export const PRODUCT_IMAGE_MIN_SIDE_PX = 800;
export const PRODUCT_IMAGE_RATIOS = [1, 4 / 3, 3 / 4] as const;
export const PRODUCT_IMAGE_RATIO_TOLERANCE = 0.02;
/** Supplier-facing wording of the rule (product form, WF-042 image card, 422 messages). */
export const PRODUCT_IMAGE_RULE_TEXT = "Square (1:1) or 4:3 photos, at least 800 px on the shortest side.";

export interface ImageDimensionIssue {
  code: "image_too_small" | "image_ratio";
  message: string;
}

/** BR-PRD-04: the issue with a product image of `width`×`height` pixels, or null when it meets the rule. */
export function productImageDimensionIssue(width: number, height: number): ImageDimensionIssue | null {
  if (!(width > 0) || !(height > 0)) {
    return { code: "image_too_small", message: "The image size could not be read. Upload a real JPG, PNG or WEBP photo." };
  }
  if (Math.min(width, height) < PRODUCT_IMAGE_MIN_SIDE_PX) {
    return {
      code: "image_too_small",
      message: `This image is ${width}×${height} px. Product images need at least ${PRODUCT_IMAGE_MIN_SIDE_PX} px on the shortest side.`,
    };
  }
  const ratio = width / height;
  if (!PRODUCT_IMAGE_RATIOS.some((r) => Math.abs(ratio / r - 1) <= PRODUCT_IMAGE_RATIO_TOLERANCE)) {
    return {
      code: "image_ratio",
      message: `This image is ${width}×${height} px. Product images must be square (1:1) or 4:3 (landscape or portrait).`,
    };
  }
  return null;
}
