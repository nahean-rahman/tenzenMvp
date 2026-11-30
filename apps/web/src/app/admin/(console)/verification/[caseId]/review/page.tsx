import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CaseWorkspace } from "@/components/verification/case-workspace";
import { verificationPageAccess } from "@/components/verification/page-guard";

export const metadata: Metadata = { title: "Company Verification Review | Admin Console | Tenzen.shop" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * WF-086 Company Verification Review (compliance view): inline document viewer, data match, legal-field re-review
 * diff, checklist, decision, compliance notes and history (VCASE-03..11, UPL-05).
 */
export default async function VerificationCompliancePage({ params }: { params: Promise<{ caseId: string }> }) {
  const access = await verificationPageAccess("this verification case");
  if (!access.ok) return access.element;
  const { caseId } = await params;
  if (!UUID.test(caseId)) notFound();
  return (
    <CaseWorkspace
      caseId={caseId}
      variant="compliance"
      viewer={access.viewer}
      exit={{ href: "/admin/verification", label: "Back to the verification queue" }}
    />
  );
}
