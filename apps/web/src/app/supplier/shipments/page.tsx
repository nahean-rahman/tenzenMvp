import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { Breadcrumbs } from "@tenzen/ui";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { searchText, shipmentTab } from "@/components/supplier/shipments/labels";
import { ShipmentDashboard } from "@/components/supplier/shipments/shipment-dashboard";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("Shipping");
export const dynamic = "force-dynamic";

/**
 * WF-051 `/supplier/shipments` (SSHP-01; SSHP-02, SSHP-05, SORD-09 row actions). Server guard: `supplier.shipments.view`
 * (all six supplier roles; buyer-only and staff users see the layout's denial). Create shipment, Mark shipped and Add
 * tracking number need `supplier.shipments.write` (Owner, Manager, Logistics); Mark ready takes `supplier.orders.update`
 * or `supplier.shipments.write` (SORD-09). View-as sessions are read-only. The API enforces the same keys and the
 * company on every call. Reachable directly while FF_RELEASE_M4_ORDERS is off: the switch and nav links are T4-36.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.shipments.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="shipments" />;
  const sp = await searchParams;
  const tab = shipmentTab(sp.tab);
  const q = searchText(sp.q);
  const writable = !r.ctx.impersonation;
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/supplier" }, { label: "Shipping" }]} />
      <ShipmentDashboard
        key={`${tab}|${q}`}
        tab={tab}
        q={q}
        canWrite={writable && can(r.ctx.principal, "supplier.shipments.write")}
        canMarkReady={
          writable &&
          (can(r.ctx.principal, "supplier.shipments.write") ||
            can(r.ctx.principal, "supplier.orders.update"))
        }
        workspaceKey={supplierWorkspaceKey(r.ctx)}
      />
    </div>
  );
}
