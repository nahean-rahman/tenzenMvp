import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { orderIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { OrderConfirmation } from "@/components/buyer/orders/checkout/confirmation";
import { getFlags } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderId: string }>;
}): Promise<Metadata> {
  const { orderId } = await params;
  return privateMetadata(
    orderIdSchema.safeParse(orderId).success ? `${orderId} · Order placed` : "Order placed",
  );
}

/**
 * WF-023 `/buyer/orders/:id/confirmation` (ORD-06; T4-23). Server guard: `buyer.orders.view` (Owner, Manager,
 * Viewer); another company's order is 404 from the API (ownership) and renders the not-found state. "Download Receipt"
 * only with FF_PAYMENT_RECEIPTS (BR-FIN-09 approved D-31, B-19).
 */
export default async function Page({ params }: { params: Promise<{ orderId: string }> }) {
  const r = await guardBuyerPage("buyer.orders.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="orders" />;
  const { orderId } = await params;
  if (!orderIdSchema.safeParse(orderId).success) notFound();
  const flags = await getFlags();
  return <OrderConfirmation orderId={orderId} receipts={flags.FF_PAYMENT_RECEIPTS} />;
}
