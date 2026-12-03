import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { shipmentIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { ShipmentDetail } from "@/components/buyer/orders/shipments";

/** A11Y-03 / A11Y-10: the record id in the tab title ("SHP-7741 · Shipment tracking"). */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ shipmentId: string }>;
}): Promise<Metadata> {
  const { shipmentId } = await params;
  return {
    title: shipmentIdSchema.safeParse(shipmentId).success
      ? `${shipmentId} · Shipment tracking | Tenzen.shop`
      : "Shipment tracking | Tenzen.shop",
  };
}
export const dynamic = "force-dynamic";

/**
 * WF-027 `/buyer/shipments/:id` (BSHP-01/02). Server guard: `buyer.shipments.view`; another company's shipment is 404
 * from the API (ownership) and renders the not-found state; a malformed id is a 404 page. Remind supplier and confirm
 * delivery follow the API's `actions` (owner, manager); impersonation is read-only.
 */
export default async function Page({ params }: { params: Promise<{ shipmentId: string }> }) {
  const r = await guardBuyerPage("buyer.shipments.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="shipments" />;
  const { shipmentId } = await params;
  if (!shipmentIdSchema.safeParse(shipmentId).success) notFound();
  return <ShipmentDetail shipmentId={shipmentId} readOnly={!!r.ctx.impersonation} />;
}
