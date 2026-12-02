import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { Breadcrumbs } from "@tenzen/ui";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { orderTab, searchText } from "@/components/supplier/orders/labels";
import { OrderList } from "@/components/supplier/orders/order-list";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("Orders");
export const dynamic = "force-dynamic";

/**
 * WF-049 `/supplier/orders` (SORD-01; spec 05 §10). Server guard: `supplier.orders.view` (all six supplier roles;
 * buyer-only and staff users see the layout's denial). "Create Shipment" is offered to roles holding
 * `supplier.shipments.write` (Owner, Manager, Logistics) outside view-as sessions; SSHP-02 enforces the same key and
 * the company. Reachable directly while FF_RELEASE_M4_ORDERS is off: the switch only hides the entry points (nav
 * links, T4-36), ADR-007 §8.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.orders.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="orders" />;
  const sp = await searchParams;
  const tab = orderTab(sp.tab);
  const q = searchText(sp.q);
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/supplier" }, { label: "Orders" }]} />
      <OrderList
        key={`${tab}|${q}`}
        tab={tab}
        q={q}
        canShip={can(r.ctx.principal, "supplier.shipments.write") && !r.ctx.impersonation}
      />
    </div>
  );
}
