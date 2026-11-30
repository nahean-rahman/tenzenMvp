import type { Metadata } from "next";
import { Suspense } from "react";
import { VerificationDashboardView } from "@/components/verification/dashboard";
import { verificationPageAccess } from "@/components/verification/page-guard";
import { PageSkeleton } from "@/components/verification/states";

export const metadata: Metadata = { title: "Verification Dashboard | Admin Console | Tenzen.shop" };

/** WF-085 Verification Dashboard (spec 06 §5): KPIs, queue tabs and expiring documents (VCASE-01, VCASE-02, VCASE-12). */
export default async function VerificationDashboardPage() {
  const access = await verificationPageAccess("the verification console");
  if (!access.ok) return access.element;
  return (
    <Suspense fallback={<PageSkeleton label="Loading the verification dashboard" />}>
      <VerificationDashboardView />
    </Suspense>
  );
}
