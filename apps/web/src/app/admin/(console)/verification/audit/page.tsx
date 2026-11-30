import type { Metadata } from "next";
import { Suspense } from "react";
import { VerificationAuditTrail } from "@/components/verification/audit-trail";
import { verificationPageAccess } from "@/components/verification/page-guard";
import { PageSkeleton } from "@/components/verification/states";

export const metadata: Metadata = { title: "Verification Audit Trail | Admin Console | Tenzen.shop" };

/**
 * WF-088 Verification Audit Trail (CTO decision 1, 30 Nov 2026): the cross-supplier trail over VCASE-13; "Export CSV"
 * is VCASE-14 behind FF_EXTRA_EXPORTS (proposed, off by default) and needs `admin.audit.export`.
 */
export default async function VerificationAuditPage() {
  const access = await verificationPageAccess("the verification audit trail");
  if (!access.ok) return access.element;
  return (
    <Suspense fallback={<PageSkeleton label="Loading the verification audit trail" />}>
      <VerificationAuditTrail exportEnabled={access.exportsEnabled} canExport={access.canExport} />
    </Suspense>
  );
}
