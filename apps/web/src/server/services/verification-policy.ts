// VPOL-01: public verification criteria (WF-089, WF-034). Read-only in V1 (BR-ADM-12, proposed: "Edit Policy" not
// built). Levels and required documents are fixed by BR-VER-03; policy wording is a DRAFT placeholder in every
// environment, production included, until the founder approves it (D-19, SEO-17: LEGAL_TEXT_APPROVED). An optional `verification.criteria` system setting may override the level descriptions.
import {
  DOCUMENT_KIND_LABELS,
  LEVEL_DESCRIPTIONS,
  VERIFICATION_EXPIRY_WARNING_DAYS,
  VERIFICATION_LEVEL_LABELS,
  requiredDocumentKinds,
} from "@tenzen/shared";
import { db } from "../db";
import { legalTextApproved } from "../legal";

/** Date the BR-VER-03 criteria were approved (spec 05 §4); used when no setting row exists. */
const CRITERIA_APPROVED_AT = new Date("2026-11-29T00:00:00.000Z");
const LEVELS = ["verified", "verified_exporter", "audited"] as const;

export async function verificationCriteria() {
  const row = await db().systemSetting.findUnique({
    where: { key: "verification.criteria" },
    select: { value: true, updatedAt: true },
  });
  const overrides = (row?.value as { descriptions?: Record<string, string> } | null)?.descriptions ?? {};
  return {
    levels: LEVELS.map((level) => ({
      level,
      label: VERIFICATION_LEVEL_LABELS[level],
      description: typeof overrides[level] === "string" ? overrides[level] : LEVEL_DESCRIPTIONS[level],
      requiredDocuments: requiredDocumentKinds(level).map((kind) => ({ kind, label: DOCUMENT_KIND_LABELS[kind] ?? kind })),
    })),
    expiryWarningDays: VERIFICATION_EXPIRY_WARNING_DAYS,
    // SEO-17: was `APP_ENV !== "production"`, which showed unapproved wording as final in production.
    draft: !legalTextApproved(),
    updatedAt: (row?.updatedAt ?? CRITERIA_APPROVED_AT).toISOString(),
  };
}
