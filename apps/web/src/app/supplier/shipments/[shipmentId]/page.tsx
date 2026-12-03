import type { Metadata } from "next";
import { can, shipmentIdSchema } from "@tenzen/shared";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { ShipmentDetailScreen } from "@/components/supplier/shipments/shipment-detail";
import { privateMetadata } from "@/server/seo/metadata";

/** A11Y-10: the record id in the tab title, e.g. "SHP-7731 · Shipment". */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ shipmentId: string }>;
}): Promise<Metadata> {
  const { shipmentId } = await params;
  const id = decodeURIComponent(shipmentId);
  return privateMetadata(shipmentIdSchema.safeParse(id).success ? `${id} · Shipment` : "Shipment");
}
export const dynamic = "force-dynamic";

/**
 * WF-052 `/supplier/shipments/:id` (SSHP-03; SSHP-04…07 for writers; CARR-01; D-02 manual tracking). Server guard:
 * `supplier.shipments.view` (all six supplier roles). Every write needs `supplier.shipments.write` (Owner, Manager,
 * Logistics) and the server's `actions`; view-as sessions are read-only. The API checks the key and the company:
 * another company's shipment is 404.
 */
export default async function Page({ params }: { params: Promise<{ shipmentId: string }> }) {
  const r = await guardSupplierPage("supplier.shipments.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="shipments" />;
  const { shipmentId } = await params;
  return (
    <ShipmentDetailScreen
      shipmentId={decodeURIComponent(shipmentId).slice(0, 40)}
      canWrite={can(r.ctx.principal, "supplier.shipments.write")}
      readOnly={!!r.ctx.impersonation}
      workspaceKey={supplierWorkspaceKey(r.ctx)}
    />
  );
}
