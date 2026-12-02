import type { Metadata } from "next";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { OrderList } from "@/components/buyer/orders/order-list";
import { ordersHref, orderFiltersFrom } from "@/components/buyer/orders/labels";

export const metadata: Metadata = { title: "Orders | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-025 `/buyer/orders` (ORD-05; spec 04 §11). Server guard: `buyer.orders.view` (buyer Owner, Manager, Viewer;
 * supplier-only and staff users see the layout's denial). Filters live in the URL (`status`, `supplier`, `from`, `to`,
 * `q`). Reached directly until T4-36 turns FF_RELEASE_M4_ORDERS on and adds the nav links (ADR-007 §8).
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.orders.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="orders" />;
  const filters = orderFiltersFrom(await searchParams);
  return <OrderList key={ordersHref(filters)} filters={filters} />;
}
