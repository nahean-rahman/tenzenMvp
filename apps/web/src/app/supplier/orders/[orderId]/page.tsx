import type { Metadata } from "next";
import { can, orderIdSchema } from "@tenzen/shared";
import { Breadcrumbs } from "@tenzen/ui";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { SupplierOrderDetail } from "@/components/supplier/orders/order-detail";
import { getFlags } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

/** The record id in the tab title ("ORD-24031 · Order"); the screen adds the buyer once loaded. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderId: string }>;
}): Promise<Metadata> {
  const { orderId } = await params;
  const id = decodeURIComponent(orderId);
  return privateMetadata(orderIdSchema.safeParse(id).success ? `${id} · Order` : "Order");
}
export const dynamic = "force-dynamic";

/**
 * WF-050 `/supplier/orders/:id`, served by the `ORD-…` public id (SORD-02…12, SSHP-02). Server guard:
 * `supplier.orders.view` (all six supplier roles). Every action follows the server's `actions` (decide: Owner,
 * Manager; update: Owner, Manager, Sales; ship: Owner, Manager, Logistics); view-as sessions are read-only. The API
 * checks the key and the company on every call: another company's order is 404.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.orders.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="orders" />;
  const [{ orderId }, sp] = await Promise.all([params, searchParams]);
  const id = decodeURIComponent(orderId).slice(0, 40);
  // M5 entry points (T5-19, FF_RELEASE_M5_MONEY_SUPPORT): Report issue / dispute links; Payment History for finance.
  const money = (await getFlags()).FF_RELEASE_M5_MONEY_SUPPORT;
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/supplier" },
          { label: "Orders", href: "/supplier/orders" },
          { label: id },
        ]}
      />
      <SupplierOrderDetail
        key={id}
        orderId={id}
        readOnly={!!r.ctx.impersonation}
        workspaceKey={supplierWorkspaceKey(r.ctx)}
        openShipment={sp.ship === "1"}
        disputeLinks={money}
        financeHref={
          money && can(r.ctx.principal, "supplier.finance.view")
            ? "/supplier/finance/payouts"
            : null
        }
      />
    </div>
  );
}
