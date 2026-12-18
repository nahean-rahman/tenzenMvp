// Display labels for the supplier enums (docs/api/openapi.yaml components; spec 05 §1). Labels only: the values
// themselves come from @tenzen/shared so the forms and the server validate the same set.
import {
  type ANNUAL_EXPORT_RANGES,
  DOCUMENT_KIND_LABELS,
  type EMPLOYEE_RANGES,
  type SUPPLIER_COMPANY_TYPES,
  VERIFICATION_LEVEL_LABELS,
  type VerificationLevelValue,
} from "@tenzen/shared";

export const COMPANY_TYPE_LABELS: Record<(typeof SUPPLIER_COMPANY_TYPES)[number], string> = {
  manufacturer: "Manufacturer",
  trader: "Trader",
  manufacturer_exporter: "Manufacturer & Exporter",
  buying_house: "Buying house",
};

export const EMPLOYEE_RANGE_LABELS: Record<(typeof EMPLOYEE_RANGES)[number], string> = {
  "1-50": "1 to 50 employees",
  "51-200": "51 to 200 employees",
  "201-500": "201 to 500 employees",
  "501-1000": "501 to 1,000 employees",
  "1001-5000": "1,001 to 5,000 employees",
  "5000+": "More than 5,000 employees",
};

export const EXPORT_RANGE_LABELS: Record<(typeof ANNUAL_EXPORT_RANGES)[number], string> = {
  "<100k": "Under $100,000",
  "100k-500k": "$100,000 to $500,000",
  "500k-1m": "$500,000 to $1 million",
  "1m-5m": "$1 million to $5 million",
  "5m-20m": "$5 million to $20 million",
  ">20m": "Over $20 million",
};

/** The eight administrative divisions of Bangladesh (reference data; spec 05 §1 address division/district). */
export const BD_DIVISIONS = [
  "Barishal",
  "Chattogram",
  "Dhaka",
  "Khulna",
  "Mymensingh",
  "Rajshahi",
  "Rangpur",
  "Sylhet",
] as const;

/** Capacity units offered for monthly capacity (free text on the API, max 20 characters). */
export const CAPACITY_UNITS = [
  "pieces",
  "kg",
  "metric tons",
  "metres",
  "sets",
  "pairs",
  "cartons",
] as const;

export const levelLabel = (level: string): string =>
  level === "verified_exporter"
    ? "Verified Exporter (ERC)"
    : (VERIFICATION_LEVEL_LABELS[level as VerificationLevelValue] ?? level);

export const docLabel = (kind: string): string => DOCUMENT_KIND_LABELS[kind] ?? kind;

/** Supplier-facing wording for a verification case timeline event type (VER-01 timeline[].type). */
export function timelineAction(type: string): string {
  const map: Record<string, string> = {
    created: "Application started",
    submitted: "Submitted for review",
    resubmitted: "Resubmitted for review",
    assigned: "Review started",
    in_review: "Review started",
    info_requested: "More information requested",
    escalated: "Escalated for a second opinion",
    approved: "Verification approved",
    rejected: "Verification rejected",
    reopened: "Review reopened",
    status_changed: "Status changed",
    legal_field_changed: "Legal details sent for re-review",
    document_uploaded: "Document uploaded",
    document_replaced: "Document replaced",
    document_deleted: "Document removed",
    document_approved: "Document approved",
    document_rejected: "Document rejected",
    document_info_requested: "Document needs more information",
    document_expiring: "Document expiring soon",
    document_expired: "Document expired",
  };
  return map[type] ?? type.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Dashboard recent activity: audit action → plain sentence. */
export function activityLabel(action: string): string {
  const map: Record<string, string> = {
    "supplier_company.created": "Started the supplier registration",
    "supplier_company.onboarding_step_saved": "Saved a registration step",
    "supplier_company.onboarding_completed": "Completed the registration",
    "supplier_company.updated": "Updated the company profile",
    "supplier_company.legal_updated": "Changed legal details",
    "supplier_company.level_changed": "Verification level changed",
    "supplier_bank_account.updated": "Updated the bank account",
    "supplier_bank_account.accessed": "Viewed the bank account",
    "supplier_bank_account.reauth_failed": "A bank account change was refused: wrong password",
    "membership.created": "Joined the team",
    "verification_case.created": "Opened a verification case",
    "verification_case.submitted": "Submitted verification for review",
    "verification_case.resubmitted": "Resubmitted verification",
    "verification_case.approved": "Verification approved",
    "verification_case.rejected": "Verification rejected",
    "verification_case.info_requested": "Verification needs more information",
    "verification_case.status_changed": "Verification status changed",
  };
  return (
    map[action] ??
    action
      .replace(/^[a-z_]+\./, "")
      .replace(/_/g, " ")
      .replace(/^\w/, (c) => c.toUpperCase())
  );
}
