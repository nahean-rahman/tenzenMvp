import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SupplierFinanceDenied } from "@/components/finance/ui";
import { SupplierSettlementDetail } from "@/components/finance/supplier/settlement-detail";
import { privateMetadata } from "@/server/seo/metadata";
import { supplierFinanceAccess } from "../../guard";

export const metadata: Metadata = privateMetadata("Settlement");
export const dynamic = "force-dynamic";

/** Supplier settlement (SFIN-04; WF-053 / WF-050 "View settlement"). Key supplier.finance.view; own company only. */
export default async function SupplierSettlementPage({
  params,
}: {
  params: Promise<{ settlementId: string }>;
}) {
  const r = await supplierFinanceAccess();
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierFinanceDenied />;
  const { settlementId } = await params;
  if (!/^STL-\d{1,12}$/.test(settlementId)) notFound();
  return <SupplierSettlementDetail settlementId={settlementId} platformFee={r.platformFee} />;
}
