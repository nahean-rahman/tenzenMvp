// Verification levels and required documents (BR-VER-03, approved; BR-VER-16 bank certificate optional, proposed).
// Shared by SUP-05 (dashboard progress), VPOL-01 (public criteria page), VER-01 checklist and VCASE approve
// (BR-VER-04). Levels are cumulative: a level needs its own documents and those of every lower level.

export const VERIFICATION_LEVEL_ORDER = ["unverified", "verified", "verified_exporter", "audited"] as const;
export type VerificationLevelValue = (typeof VERIFICATION_LEVEL_ORDER)[number];

export const VERIFICATION_LEVEL_LABELS: Record<VerificationLevelValue, string> = {
  unverified: "Unverified",
  verified: "Verified",
  verified_exporter: "Verified Exporter",
  audited: "Audited Factory",
};

/** Documents each level adds on top of the lower levels (BR-VER-03). */
export const LEVEL_OWN_DOCUMENTS = {
  unverified: [],
  verified: ["trade_license", "tin_bin", "ownership", "factory_evidence"],
  verified_exporter: ["erc"],
  audited: ["audit_report"],
} as const satisfies Record<VerificationLevelValue, readonly string[]>;

export type RequiredDocumentKind = (typeof LEVEL_OWN_DOCUMENTS)[keyof typeof LEVEL_OWN_DOCUMENTS][number];

export const DOCUMENT_KIND_LABELS: Record<string, string> = {
  trade_license: "Trade License",
  tin_bin: "TIN / BIN certificate",
  ownership: "Ownership proof",
  factory_evidence: "Factory evidence (photos or lease)",
  erc: "Export Registration Certificate (ERC)",
  irc: "Import Registration Certificate (IRC)",
  audit_report: "Third-party factory audit report",
  certification: "Certification (optional)",
  bank_certificate: "Bank certificate (optional)",
};

export const LEVEL_DESCRIPTIONS: Record<Exclude<VerificationLevelValue, "unverified">, string> = {
  verified: "The business is registered in Bangladesh and operates the declared factory or office.",
  verified_exporter: "Verified, plus a valid Export Registration Certificate.",
  audited: "Verified Exporter, plus a recent third-party factory audit report.",
};

/** Every document kind required for `level` (its own and all lower levels), in display order. */
export function requiredDocumentKinds(level: VerificationLevelValue): RequiredDocumentKind[] {
  const idx = VERIFICATION_LEVEL_ORDER.indexOf(level);
  const out: RequiredDocumentKind[] = [];
  for (const l of VERIFICATION_LEVEL_ORDER.slice(0, idx + 1)) out.push(...LEVEL_OWN_DOCUMENTS[l]);
  return out;
}

/**
 * BR-PRD-14 / B-39 (FF_PRODUCT_LIFECYCLE_EXT, approved D-31): factory photos (image `factory_evidence` documents)
 * a supplier needs to finish registration (SONB-04, WF-033 "Factory photos (min. 4)").
 */
export const MIN_REGISTRATION_FACTORY_PHOTOS = 4;

/** Days before expiry at which a document is "Expiring" (BR-VER-10). */
export const VERIFICATION_EXPIRY_WARNING_DAYS = 30;

/** Case statuses during which legal fields are locked (BR-VER-08, SUP-02 contract). */
export const LEGAL_LOCK_CASE_STATUSES = [
  "submitted",
  "in_review",
  "info_requested",
  "resubmitted",
  "escalated",
] as const;

/**
 * Document statuses that count as "provided" for progress and the to-do list. Not Uploaded, Rejected, Info Requested
 * and Expired need the supplier to act, so they are missing.
 */
export const PROVIDED_DOCUMENT_STATUSES = ["pending_review", "approved", "expiring"] as const;
