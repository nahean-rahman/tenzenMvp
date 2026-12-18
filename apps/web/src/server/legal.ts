// SEO-17 / D-19: the approval state of the /legal/* texts, read on the server only. Until the founder approves the
// texts (LEGAL_TEXT_APPROVED=true), every legal page keeps its DRAFT banner in every environment (production included),
// is `noindex, follow` and is left out of the sitemap. No legal wording lives here.
import type { Metadata } from "next";
import { getEnv } from "@/env";
import { publicMetadata } from "./seo/metadata";

/**
 * The policy version recorded with the supplier registration consents (05 §1 step 8). This is the only place it is
 * set: replace it with the founder-approved version when the final terms land. The fictional seed keeps its own copy
 * (`CONSENT_POLICY_VERSION` in packages/db/seed/data/supply.ts, a package that does not depend on the app), and
 * legal.test.ts fails if the two differ.
 */
export const SUPPLIER_TERMS_POLICY_VERSION = "2026-11-draft";

/** True once the founder has approved the legal texts (env LEGAL_TEXT_APPROVED, default false). */
export function legalTextApproved(): boolean {
  return getEnv().LEGAL_TEXT_APPROVED;
}

/** Metadata for a /legal/* page: "(Draft)" in the title and `noindex, follow` until the texts are approved. */
export function legalMetadata(
  meta: { title: string; description: string; canonicalPath: string },
  approved: boolean = legalTextApproved(),
): Metadata {
  return publicMetadata({
    ...meta,
    title: approved ? meta.title : `${meta.title} (Draft)`,
    noindexFollow: !approved,
  });
}
