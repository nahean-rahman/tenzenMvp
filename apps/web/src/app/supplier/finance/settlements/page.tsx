import type { Metadata } from "next";
import { SupplierFinanceDenied } from "@/components/finance/ui";
import { SupplierSettlementsScreen } from "@/components/finance/supplier/settlements-screen";
import { privateMetadata } from "@/server/seo/metadata";
import { supplierFinanceAccess } from "../guard";

export const metadata: Metadata = privateMetadata("Settlements");
export const dynamic = "force-dynamic";

/** Supplier settlement history (SFIN-03; WF-053). Key supplier.finance.view (BR-FIN-20). */
export default async function SupplierSettlementsPage() {
  const r = await supplierFinanceAccess();
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierFinanceDenied />;
  return <SupplierSettlementsScreen platformFee={r.platformFee} />;
}
