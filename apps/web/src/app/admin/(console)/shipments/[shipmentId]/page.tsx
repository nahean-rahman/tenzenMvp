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
 * WF-098 shipment detail (ASHP-02…07; spec 06 §10). With FF_SHIPMENT_INCIDENTS on (B-32) it also shows the EXC-
 * incident records (type, severity, impact, evidence, timeline); off, only the shipment and its Exception flag. View:
 * admin.shipments.view; every action follows the API's `actions` (T4-35b): nudge / note / mark delivered / set and
 * resolve exception (admin.shipments.manage) and Put order on hold (`hold`, admin.orders.hold, AORD-06).
 */
export default async function AdminShipmentDetailPage({
  params,
}: {
  params: Promise<{ shipmentId: string }>;
}) {
  const access = await adminPageAccess("admin.shipments.view", [] as const);
  if (!access.ok) return <DeniedPage resource="Shipment Monitoring" />;
  const { shipmentId } = await params;
  if (!/^SHP-\d{1,12}$/.test(shipmentId)) notFound();
  return <ShipmentDetailScreen shipmentId={shipmentId} />;
}
