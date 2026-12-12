import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { ShipmentMonitorScreen } from "@/components/admin/shipments/list-screen";
import { SHIPMENT_TABS } from "@/components/admin/orders/views";
import type { AdminShipmentTab } from "@/components/admin/orders/api";

export const metadata: Metadata = { title: "Shipment Monitoring | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-070 Shipment Monitoring (ASHP-01; spec 06 §10; CTO D3). View: admin.shipments.view (Super Admin, Operations,
 * Finance, Disputes, Support). The on-time chart shows while FF_SUPPLIER_METRICS is on (B-23, approved D-31).
 */
export default async function AdminShipmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess("admin.shipments.view", [] as const);
  if (!access.ok) return <DeniedPage resource="Shipment Monitoring" />;
  const sp = await searchParams;
  const t = param(sp.tab);
  const tab: AdminShipmentTab =
    t && (SHIPMENT_TABS as readonly string[]).includes(t) ? (t as AdminShipmentTab) : "all";
  return <ShipmentMonitorScreen key={tab} tab={tab} initialQ={param(sp.q)} />;
}
