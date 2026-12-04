import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can, orderIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { OrderDetail } from "@/components/buyer/orders/order-detail";
import { getFlags } from "@/server/flags";

/** A11Y-03 / A11Y-10: the record id in the tab title ("ORD-24018 · Order"). */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderId: string }>;
}): Promise<Metadata> {
  const { orderId } = await params;
  return {
    title: orderIdSchema.safeParse(orderId).success ? `${orderId} · Order | Tenzen.shop` : "Order | Tenzen.shop",
  };
}
export const dynamic = "force-dynamic";

/**
 * WF-026 `/buyer/orders/:id` with the WF-095 confirm-delivery view (ORD-06..13, UPL-01/02/05). Server guard:
 * `buyer.orders.view` (Owner, Manager, Viewer); another company's order is 404 from the API (ownership) and renders
 * the not-found state; a malformed id is a 404 page. Actions follow the API's `actions` (viewers get none; the server
 * enforces `buyer.orders.place` / `buyer.orders.confirm_delivery`); impersonation is read-only. M5 entry points (T5-19,
 * FF_RELEASE_M5_MONEY_SUPPORT): "Report a problem" and dispute links, and Invoices for `buyer.finance.view`.
 */
export default async function Page({ params }: { params: Promise<{ orderId: string }> }) {
  const r = await guardBuyerPage("buyer.orders.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="orders" />;
  const { orderId } = await params;
  if (!orderIdSchema.safeParse(orderId).success) notFound();
  const money = (await getFlags()).FF_RELEASE_M5_MONEY_SUPPORT;
  return (
    <OrderDetail
      orderId={orderId}
      readOnly={!!r.ctx.impersonation}
      workspaceKey={buyerWorkspaceKey(r.ctx)}
      disputeLinks={money}
      invoicesHref={money && can(r.ctx.principal, "buyer.finance.view") ? "/buyer/invoices" : null}
    />
  );
}
