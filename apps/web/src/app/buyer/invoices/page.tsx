import type { Metadata } from "next";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { BuyerInvoicesScreen } from "@/components/finance/buyer/invoices-screen";
import { getFlags } from "@/server/flags";

export const metadata: Metadata = { title: "Invoices | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-028 Invoices & Payment Receipts (INV-05, INV-06; INV-09 receipts only with FF_PAYMENT_RECEIPTS, B-19). Key
 * buyer.finance.view (buyer Owner, Manager, Viewer).
 */
export default async function BuyerInvoicesPage() {
  const r = await guardBuyerPage("buyer.finance.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="invoices" />;
  const flags = await getFlags();
  return <BuyerInvoicesScreen receipts={flags.FF_PAYMENT_RECEIPTS} />;
}
