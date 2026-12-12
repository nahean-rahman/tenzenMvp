// Pure copy and formatting helpers for the verification console (no React, unit tested in labels.test.ts).
import { DOCUMENT_KIND_LABELS, VERIFICATION_LEVEL_LABELS, formatDate } from "@tenzen/shared";

export function levelLabel(level: string | null | undefined): string {
  if (!level) return "Not chosen";
  return (VERIFICATION_LEVEL_LABELS as Record<string, string>)[level] ?? level;
}

export function docKindLabel(kind: string): string {
  return DOCUMENT_KIND_LABELS[kind] ?? kind.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Spec 06 §5 reason codes (components/schemas/DocumentRejectReason). */
export const REJECT_REASON_LABELS: Record<string, string> = {
  illegible: "Illegible",
  expired: "Expired",
  name_mismatch: "Name mismatch",
  wrong_document: "Wrong document",
  suspected_tampering: "Suspected tampering",
  other: "Other",
};

/** VerificationAuditAction → past-tense event text for WF-088 and the per-case history. */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "verification_case.created": "Case opened",
  "verification_case.submitted": "Submitted for review",
  "verification_case.resubmitted": "Resubmitted",
  "verification_case.assigned": "Assigned",
  "verification_case.info_requested": "More information requested",
  "verification_case.escalated": "Escalated",
  "verification_case.approved": "Approved",
  "verification_case.rejected": "Rejected",
  "verification_case.reopened": "Reopened for re-review",
  "verification_case.data_match_updated": "Data match updated",
  "verification_document.uploaded": "Document uploaded",
  "verification_document.replaced": "Document replaced",
  "verification_document.deleted": "Document deleted",
  "verification_document.approved": "Document approved",
  "verification_document.rejected": "Document rejected",
  "verification_document.info_requested": "Document information requested",
  "verification_document.expiring": "Expiry warning sent",
  "verification_document.expired": "Document expired",
  "supplier_company.level_changed": "Level changed",
  "supplier_company.suspended": "Supplier suspended",
  "supplier_company.reactivated": "Supplier reactivated",
  "supplier_company.legal_updated": "Legal details changed",
  "internal_note.created": "Compliance note added",
};

export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** WF-088 "Event" filter groups (wireframe: All, Approved, Rejected, Resubmission requested, Level change, Expiry). */
export const AUDIT_EVENT_FILTERS: { value: string; label: string }[] = [
  { value: "verification_case.approved", label: "Approved" },
  { value: "verification_case.rejected", label: "Rejected" },
  { value: "verification_case.info_requested", label: "More information requested" },
  { value: "verification_case.resubmitted", label: "Resubmitted" },
  { value: "verification_case.escalated", label: "Escalated" },
  { value: "verification_case.assigned", label: "Assigned" },
  { value: "verification_case.reopened", label: "Reopened for re-review" },
  { value: "supplier_company.level_changed", label: "Level change" },
  { value: "supplier_company.legal_updated", label: "Legal details changed" },
  { value: "verification_document.approved", label: "Document approved" },
  { value: "verification_document.rejected", label: "Document rejected" },
  { value: "verification_document.expiring", label: "Expiry warning" },
  { value: "verification_document.expired", label: "Document expired" },
  { value: "internal_note.created", label: "Compliance note" },
];

/** BR-VER-18: decision target, shown next to every case age. */
export const TURNAROUND_TARGET_DAYS = 3;

/**
 * Case age for the queue (BR-VER-18). Days are whole calendar days since submission: the business-day calendar is
 * not approved yet (B-30 proposes one for tickets only), so the badge compares calendar days with the 3-day target.
 */
export function caseAge(ageHours: number): { days: number; text: string; tone: "neutral" | "warning" | "error"; overTarget: boolean } {
  const days = Math.max(0, Math.floor(ageHours / 24));
  const text = days === 0 ? "Under 1 day" : `${days} day${days === 1 ? "" : "s"}`;
  const overTarget = days >= TURNAROUND_TARGET_DAYS;
  const tone = overTarget ? "error" : days >= TURNAROUND_TARGET_DAYS - 1 ? "warning" : "neutral";
  return { days, text, tone, overTarget };
}

/** "2.4 days" / "18 hours" for VCASE-01 avgDecisionHours. */
export function durationText(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return "No decisions yet";
  if (hours < 24) return `${Math.round(hours)} hour${Math.round(hours) === 1 ? "" : "s"}`;
  const d = Math.round((hours / 24) * 10) / 10;
  return `${d} day${d === 1 ? "" : "s"}`;
}

/** Date-only API values (`2026-11-24`) and timestamps, both as `24 Nov 2026`. */
export function dateText(value: string | null | undefined): string {
  if (!value) return "Not set";
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  try {
    return formatDate(iso);
  } catch {
    return "Not set";
  }
}

/** `24 Nov 2026, 10:20 UTC` for audit rows (dates per spec, time in UTC so it never depends on the viewer). */
export function dateTimeText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${formatDate(d)}, ${hh}:${mm} UTC`;
}

/** Labels for the legal fields that can be held for re-review (SUP-02 keys: `legalName`, `legal.<field>`). */
const LEGAL_FIELD_LABELS: Record<string, string> = {
  legalName: "Legal name",
  "legal.registrationNumber": "Registration number",
  "legal.tradeLicense": "Trade License",
  "legal.erc": "Export Registration Certificate (ERC)",
  "legal.irc": "Import Registration Certificate (IRC)",
  "legal.tinBin": "TIN / BIN",
};

export function legalFieldLabel(key: string): string {
  if (LEGAL_FIELD_LABELS[key]) return LEGAL_FIELD_LABELS[key];
  const tail = key.replace(/^legal\./, "");
  return tail.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^\w/, (c) => c.toUpperCase());
}

/** Plain-text rendering of a pending-change value (strings, numbers or a LicenseInfo object). */
export function legalValueText(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof o.number === "string") parts.push(o.number);
    if (typeof o.issuingAuthority === "string") parts.push(o.issuingAuthority);
    if (typeof o.expiresAt === "string") parts.push(`expires ${dateText(o.expiresAt)}`);
    if (parts.length) return parts.join(" · ");
  }
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** Message templates for "Request more information" (spec 06 §4: template + custom message; text stays editable). */
export const INFO_TEMPLATES: { value: string; label: string; message: string }[] = [
  {
    value: "document_unclear",
    label: "Document unclear or cut off",
    message: "One or more documents are hard to read or cut off. Please upload a clear copy showing all pages.",
  },
  {
    value: "document_expired",
    label: "Document expired",
    message: "A document has expired. Please upload the renewed document.",
  },
  {
    value: "details_mismatch",
    label: "Details don't match",
    message: "The details on a document don't match your company profile. Please upload a matching document or explain the difference.",
  },
  { value: "custom", label: "Custom message", message: "" },
];

/** Checks the first bytes of a fetched file so only real PDFs / images are rendered in the page (never HTML). */
export function sniffPreviewKind(bytes: Uint8Array): "pdf" | "png" | "jpeg" | "webp" | null {
  const b = bytes;
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "pdf";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  )
    return "webp";
  return null;
}

export const PREVIEW_MIME = { pdf: "application/pdf", png: "image/png", jpeg: "image/jpeg", webp: "image/webp" } as const;

/** Human file size: `2.0 MB`, `640 KB`. */
export function fileSizeText(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
