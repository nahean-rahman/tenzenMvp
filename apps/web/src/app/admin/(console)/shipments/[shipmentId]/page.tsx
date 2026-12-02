import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { ShipmentDetailScreen } from "@/components/admin/shipments/detail-screen";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ shipmentId: string }>;
}): Promise<Metadata> {
  const { shipmentId } = await params;
  const id = /^SHP-\d{1,12}$/.test(shipmentId) ? shipmentId : "Shipment";
  return { title: `${id} | Shipment Monitoring | Admin Console | Tenzen.shop` };
}

/**
 * WF-098 shipment detail (ASHP-02…05; spec 06 §10). With FF_SHIPMENT_INCIDENTS off (B-32) this is the shipment detail,
 * not an EXC- incident. View: admin.shipments.view; nudge / note / mark delivered follow the API's `actions`
 * (admin.shipments.manage); Put order on hold needs admin.orders.hold (AORD-06).
 */
export default async function AdminShipmentDetailPage({
  params,
}: {
  params: Promise<{ shipmentId: string }>;
}) {
  const access = await adminPageAccess("admin.shipments.view", ["admin.orders.hold"] as const);
  if (!access.ok) return <DeniedPage resource="Shipment Monitoring" />;
  const { shipmentId } = await params;
  if (!/^SHP-\d{1,12}$/.test(shipmentId)) notFound();
  return (
    <ShipmentDetailScreen shipmentId={shipmentId} canHold={access.caps["admin.orders.hold"]} />
  );
}
