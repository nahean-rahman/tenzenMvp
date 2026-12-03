import type { Metadata } from "next";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { ShipmentList } from "@/components/buyer/orders/shipments";
import { searchText, shipmentTab } from "@/components/buyer/orders/labels";

export const metadata: Metadata = { title: "Shipments | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/buyer/shipments` (CTO D9; BSHP-03): the WF-027 "All Shipments" list and the buyer sidebar target. Server guard:
 * `buyer.shipments.view` (Owner, Manager, Viewer). `?tab=` / `?q=` hold the view. Reached directly until T4-36.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.shipments.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="shipments" />;
  const sp = await searchParams;
  const tab = shipmentTab(sp.tab);
  const q = searchText(sp.q);
  return <ShipmentList key={`${tab}|${q}`} tab={tab} q={q} />;
}
