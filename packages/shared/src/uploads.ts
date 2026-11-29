// Upload rules (D-25 J5 approved; BR-FILE-01/02/05/06; OpenAPI UploadIntentRequest / UploadPurpose).
// Images jpg/png/webp <= 10 MB; documents pdf <= 20 MB; text/csv only for product_import_csv behind the D-10
// flag FF_PRODUCT_CSV_IMPORT. The server sniffs magic bytes; the declared type must match the content.

export const MB = 1024 * 1024;
export const IMAGE_MAX_BYTES = 10 * MB; // 10485760
export const DOCUMENT_MAX_BYTES = 20 * MB; // 20971520
export const CSV_MAX_BYTES = 20 * MB;

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const DOCUMENT_TYPES = ["application/pdf"] as const;
export const CSV_TYPES = ["text/csv"] as const;
export const UPLOAD_CONTENT_TYPES = [...IMAGE_TYPES, ...DOCUMENT_TYPES, ...CSV_TYPES] as const;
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
  /** Workspaces whose active context may upload this purpose ("purpose must be allowed for caller workspace"). */
  workspaces: readonly UploadWorkspaceKind[];
  /** Uploads allowed before the caller has any workspace (e.g. support ticket attachments). */
  allowWithoutWorkspace?: boolean;
  /** Feature flag that must be on. */
  flag?: string;
}

const IMG = IMAGE_TYPES;
const DOC_OR_IMG = [...DOCUMENT_TYPES, ...IMAGE_TYPES] as const;
const ANY_WS = ["buyer", "supplier", "admin", "support"] as const;

export const PURPOSE_RULES: Record<UploadPurpose, PurposeRule> = {
  product_image: { contentTypes: IMG, visibility: "public", workspaces: ["supplier"] },
  product_document: { contentTypes: DOCUMENT_TYPES, visibility: "public", workspaces: ["supplier"] },
  company_logo: { contentTypes: IMG, visibility: "public", workspaces: ["supplier"] },
  company_cover: { contentTypes: IMG, visibility: "public", workspaces: ["supplier"] },
  company_photo: { contentTypes: IMG, visibility: "public", workspaces: ["supplier"] },
  company_catalog: { contentTypes: DOCUMENT_TYPES, visibility: "public", workspaces: ["supplier"] },
  verification_document: { contentTypes: DOC_OR_IMG, visibility: "private", workspaces: ["supplier"] },
  certification: { contentTypes: DOC_OR_IMG, visibility: "private", workspaces: ["supplier"] },
  rfq_attachment: { contentTypes: DOC_OR_IMG, visibility: "private", workspaces: ["buyer"] },
  inquiry_attachment: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    workspaces: ["buyer", "supplier"],
  },
  quotation_attachment: { contentTypes: DOC_OR_IMG, visibility: "private", workspaces: ["supplier"] },
  order_document: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    workspaces: ["buyer", "supplier", "admin"],
  },
  shipment_document: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    workspaces: ["supplier", "admin"],
  },
  delivery_photo: { contentTypes: IMG, visibility: "private", workspaces: ["buyer", "admin"] },
  dispute_evidence: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    workspaces: ["buyer", "supplier", "admin"],
  },
  ticket_attachment: {
    contentTypes: DOC_OR_IMG,
    visibility: "private",
    workspaces: ANY_WS,
    allowWithoutWorkspace: true,
  },
  kb_attachment: { contentTypes: DOC_OR_IMG, visibility: "private", workspaces: ["support", "admin"] },
  category_image: { contentTypes: IMG, visibility: "public", workspaces: ["admin"] },
  product_import_csv: {
    contentTypes: CSV_TYPES,
    visibility: "private",
    workspaces: ["supplier"],
    flag: "FF_PRODUCT_CSV_IMPORT",
  },
};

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
