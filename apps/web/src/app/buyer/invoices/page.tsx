import type { Metadata } from "next";
import { can, orderIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { BuyerInvoicesScreen } from "@/components/finance/buyer/invoices-screen";
import { getFlags } from "@/server/flags";

export const metadata: Metadata = { title: "Invoices | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-028 Invoices & Payment Receipts (INV-05, INV-06; INV-09 / INV-10 receipts only with FF_PAYMENT_RECEIPTS, BR-FIN-09
 * approved D-31, B-19). Key buyer.finance.view (buyer Owner, Manager, Viewer); the upload form needs
 * buyer.finance.manage and is hidden in a view-as session (the server refuses the write anyway). `?orderId=` pre-fills
 * the order (WF-023 "Upload Payment Receipt").
 */
export default async function BuyerInvoicesPage({ searchParams }: { searchParams: Promise<{ orderId?: string | string[] }> }) {
  const r = await guardBuyerPage("buyer.finance.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="invoices" />;
  const flags = await getFlags();
  const sp = await searchParams;
  const raw = typeof sp.orderId === "string" ? sp.orderId : "";
  return (
    <BuyerInvoicesScreen
      receipts={flags.FF_PAYMENT_RECEIPTS}
      canUpload={can(r.ctx.principal, "buyer.finance.manage") && !r.ctx.impersonation}
      workspaceKey={buyerWorkspaceKey(r.ctx)}
      initialOrderId={orderIdSchema.safeParse(raw).success ? raw : ""}
    />
  );
}
