// Upload rules (D-25 J5 approved; BR-FILE-01/02/03/05/06; OpenAPI UploadIntentRequest / UploadPurpose).
// Images jpg/png/webp <= 10 MB; documents pdf <= 20 MB; text/csv only for product_import_csv behind the D-10
// flag FF_PRODUCT_CSV_IMPORT; XLSX spreadsheets <= 20 MB for inquiry attachments (BR-FILE-03, INQ-01). The server
// sniffs the content; the declared type must match it.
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
  "dispute_evidence",
  "ticket_attachment",
  "kb_attachment",
  "category_image",
  "product_import_csv",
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
   * The same key lets a teammate who is not the uploader complete or delete the upload (UPL-02, UPL-06).
   */
  permissions: Readonly<Partial<Record<UploadWorkspaceKind, PermissionKey>>>;
  /** Uploads allowed before the caller has any workspace (support ticket attachments; SELF ownership). */
  allowWithoutWorkspace?: boolean;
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
  rfq_attachment: { contentTypes: DOC_OR_IMG, visibility: "private", permissions: { buyer: "buyer.rfqs.write" } },
  // BR-FILE-03 (approved): inquiry attachments are PDF, JPG or XLSX (PNG / WEBP kept from the M0 image set).
  inquiry_attachment: {
    contentTypes: [...DOC_OR_IMG, ...SPREADSHEET_TYPES],
    visibility: "private",
    permissions: { buyer: "buyer.inquiries.write", supplier: "supplier.inquiries.write" },
  },
  quotation_attachment: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { supplier: "supplier.quotations.write" },
  },
  order_document: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { buyer: "buyer.orders.place", supplier: "supplier.orders.update", admin: "admin.orders.intervene" },
  },
  shipment_document: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { supplier: "supplier.shipments.write", admin: "admin.shipments.manage" },
  },
  delivery_photo: {
    contentTypes: IMG,
    visibility: "private",
    permissions: { buyer: "buyer.orders.confirm_delivery", admin: "admin.shipments.manage" },
  },
  dispute_evidence: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    permissions: { buyer: "buyer.disputes.manage", supplier: "supplier.disputes.respond", admin: "admin.disputes.manage" },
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

/** The permission key an upload of `purpose` needs in a workspace of `kind`, or null when not allowed there. */
export function uploadPermissionFor(purpose: UploadPurpose, kind: UploadWorkspaceKind): PermissionKey | null {
  return PURPOSE_RULES[purpose].permissions[kind] ?? null;
}

/** Private purposes whose downloads are audit-logged (UPL-05 description). */
export const AUDITED_DOWNLOAD_PURPOSES: readonly UploadPurpose[] = [
  "verification_document",
  "order_document",
  "shipment_document",
  "dispute_evidence",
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

function containsAscii(bytes: Uint8Array, text: string): boolean {
  const needle = [...text].map((c) => c.charCodeAt(0));
  const first = needle[0]!;
  for (let i = bytes.indexOf(first); i !== -1 && i <= bytes.length - needle.length; i = bytes.indexOf(first, i + 1)) {
    let k = 1;
    while (k < needle.length && bytes[i + k] === needle[k]) k++;
    if (k === needle.length) return true;
  }
  return false;
}

/**
 * An XLSX workbook: a ZIP whose entry names (local headers and central directory, both stored uncompressed) include the
 * OOXML content-types part and `xl/workbook.xml`, and no VBA project (macro-enabled `.xlsm` is refused). Pass the whole
 * file: the central directory sits at the end.
 */
export function isXlsxWorkbook(bytes: Uint8Array): boolean {
  return (
    isZip(bytes) &&
    containsAscii(bytes, "[Content_Types].xml") &&
    containsAscii(bytes, "xl/workbook.xml") &&
    !containsAscii(bytes, "vbaProject.bin")
  );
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
