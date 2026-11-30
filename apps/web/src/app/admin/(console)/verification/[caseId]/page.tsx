import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CaseWorkspace } from "@/components/verification/case-workspace";
import { verificationPageAccess } from "@/components/verification/page-guard";

export const metadata: Metadata = { title: "Verification Review | Admin Console | Tenzen.shop" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** WF-062 Supplier Verification Queue — Detail: triage and decision on one case (VCASE-03..09, UPL-05). */
export default async function VerificationCasePage({ params }: { params: Promise<{ caseId: string }> }) {
  const access = await verificationPageAccess("this verification case");
  if (!access.ok) return access.element;
  const { caseId } = await params;
  if (!UUID.test(caseId)) notFound();
  return (
    <CaseWorkspace
      caseId={caseId}
      variant="triage"
      viewer={access.viewer}
      exit={{ href: "/admin/verification", label: "Back to the verification queue" }}
    />
  );
}
