import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { VerificationCenter } from "@/components/supplier/verification/verification-center";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";

export const metadata: Metadata = { title: "Verification Center | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-034 `/supplier/verification`. Server guard: supplier.verification.view (every supplier role); document uploads
 * need supplier.verification.documents.write (Owner, Manager) and submit needs supplier.verification.submit (Owner).
 * The API enforces the same keys; the flags only decide which actions the page offers.
 */
export default async function VerificationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.verification.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="the verification center" />;
  const sp = await searchParams;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <VerificationCenter
        canWrite={can(r.ctx.principal, "supplier.verification.documents.write")}
        canSubmit={can(r.ctx.principal, "supplier.verification.submit")}
        workspaceKey={supplierWorkspaceKey(r.ctx)}
        justSubmitted={sp.submitted === "1"}
      />
    </div>
  );
}
