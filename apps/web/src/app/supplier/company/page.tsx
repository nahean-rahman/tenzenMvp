import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { getCategories } from "@/components/shell/session";
import { CompanyProfile } from "@/components/supplier/company-profile";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { countryOptions } from "@/lib/countries";

export const metadata: Metadata = { title: "Company Profile | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-036 `/supplier/company` (SUP-01 / SUP-02). Server guard: supplier.company.view (every supplier role). Editing
 * needs supplier.company.edit (Owner, Manager); legal fields need supplier.company.legal.manage (Owner); "Submit
 * profile for review" is VER-05 (Owner). The API enforces the same keys.
 */
export default async function CompanyProfilePage() {
  const r = await guardSupplierPage("supplier.company.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="the company profile" />;
  const p = r.ctx.principal;
  const cats = await getCategories();
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <CompanyProfile
        canEdit={can(p, "supplier.company.edit")}
        canEditLegal={can(p, "supplier.company.legal.manage")}
        canSubmit={can(p, "supplier.verification.submit")}
        workspaceKey={supplierWorkspaceKey(r.ctx)}
        categories={cats.ok ? cats.data.map((c) => ({ id: c.id, name: c.name })) : null}
        countries={countryOptions()}
      />
    </div>
  );
}
