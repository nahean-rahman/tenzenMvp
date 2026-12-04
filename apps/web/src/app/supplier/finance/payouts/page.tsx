import type { Metadata } from "next";
import { SupplierFinanceDenied } from "@/components/finance/ui";
import { SupplierPayoutsScreen } from "@/components/finance/supplier/settlements-screen";
import { privateMetadata } from "@/server/seo/metadata";
import { supplierFinanceAccess } from "../guard";

export const metadata: Metadata = privateMetadata("Payment History");
export const dynamic = "force-dynamic";

/** WF-054 Payment History (SFIN-02, SFIN-03): tracking only, no payout request (D-03). Key supplier.finance.view. */
export default async function SupplierPayoutsPage() {
  const r = await supplierFinanceAccess();
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierFinanceDenied />;
  return <SupplierPayoutsScreen platformFee={r.platformFee} />;
}
