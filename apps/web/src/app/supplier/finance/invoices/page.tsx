import type { Metadata } from "next";
import { SupplierFinanceDenied } from "@/components/finance/ui";
import { SupplierInvoicesScreen } from "@/components/finance/supplier/invoices-screen";
import { privateMetadata } from "@/server/seo/metadata";
import { supplierFinanceAccess } from "../guard";

export const metadata: Metadata = privateMetadata("Invoices");
export const dynamic = "force-dynamic";

/** Supplier invoices (INV-07, INV-08; WF-053). Key supplier.finance.view (BR-FIN-20). */
export default async function SupplierInvoicesPage() {
  const r = await supplierFinanceAccess();
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierFinanceDenied />;
  return <SupplierInvoicesScreen />;
}
