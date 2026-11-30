import { can } from "@tenzen/shared";
import { SupplierDashboard } from "@/components/supplier/dashboard";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";

/**
 * WF-035 Supplier dashboard (SUP-05). Every page guards itself (docs/SYSTEM_ARCHITECTURE.md): the workspace guard
 * (the layout shows its own denial) and supplier.company.view, which every supplier role holds.
 */
export default async function SupplierDashboardPage() {
  const r = await guardSupplierPage("supplier.company.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="the supplier dashboard" />;
  const m = r.ctx.memberships.find((x) => x.companyKind === "supplier");
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <SupplierDashboard
        firstName={r.ctx.user.name.split(/\s+/)[0] || r.ctx.user.name}
        companyName={m?.companyName ?? "your company"}
        canAddProduct={can(r.ctx.principal, "supplier.products.write")}
      />
    </div>
  );
}
