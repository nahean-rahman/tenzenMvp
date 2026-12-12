// Server guard of the supplier finance pages (T5-15): `supplier.finance.view` (Owner, Manager, Finance); other supplier
// roles get the BR-FIN-20 "Finance is restricted" state. Flags: FF_PLATFORM_FEE (fee lines, B-17) and, for the export,
// FF_EXTRA_EXPORTS with `supplier.finance.manage`, outside a staff view-as session (read-only, BR-FIN-11); the WF-053
// ledger (SFIN-06) with FF_BANK_RECONCILIATION (B-18, approved D-31).
import { can } from "@tenzen/shared";
import { guardSupplierPage } from "@/components/supplier/page-guard";
import { getFlags } from "@/server/flags";

export async function supplierFinanceAccess() {
  const r = await guardSupplierPage("supplier.finance.view");
  if (r.status !== "ok") return r;
  const flags = await getFlags();
  return {
    status: "ok" as const,
    platformFee: flags.FF_PLATFORM_FEE,
    ledger: flags.FF_BANK_RECONCILIATION,
    canExport:
      flags.FF_EXTRA_EXPORTS &&
      can(r.ctx.principal, "supplier.finance.manage") &&
      !r.ctx.impersonation,
  };
}
