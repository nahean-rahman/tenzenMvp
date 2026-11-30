import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { ResubmitForm } from "@/components/supplier/verification/resubmit-form";

export const metadata: Metadata = { title: "Verification Resubmission | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-087 `/supplier/verification/resubmit`. Server guard: supplier.verification.view; replacing documents needs
 * supplier.verification.documents.write and resubmitting needs supplier.verification.submit (enforced by VER-03/05).
 */
export default async function ResubmitPage() {
  const r = await guardSupplierPage("supplier.verification.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="verification resubmission" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <ResubmitForm
        canWrite={can(r.ctx.principal, "supplier.verification.documents.write")}
        canSubmit={can(r.ctx.principal, "supplier.verification.submit")}
        workspaceKey={supplierWorkspaceKey(r.ctx)}
      />
    </div>
  );
}
