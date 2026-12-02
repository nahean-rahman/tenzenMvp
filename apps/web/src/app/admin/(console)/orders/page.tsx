import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { OrderMonitorScreen } from "@/components/admin/orders/monitor-screen";
import { ORDER_VIEWS, type OrderView } from "@/components/admin/orders/views";
import { countryOptions } from "@/lib/countries";

export const metadata: Metadata = { title: "Order Operations | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-068 Order Operations Monitor (AORD-01; spec 06 §9; CTO D3). View: admin.orders.view (all seven staff roles);
 * flag / clear flag: admin.orders.intervene. Reached directly until T4-36 adds the console sidebar entry.
 */
export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess(
    "admin.orders.view",
    ["admin.orders.intervene"] as const,
    ["FF_ORDER_EXCEPTION_RULES", "FF_DELIVERY_CONDITION_ALERTS"] as const,
  );
  if (!access.ok) return <DeniedPage resource="Order Operations" />;
  const sp = await searchParams;
  const tab = param(sp.tab);
  const view: OrderView =
    tab && (ORDER_VIEWS as readonly string[]).includes(tab) ? (tab as OrderView) : "all";
  const q = param(sp.q);
  const status = param(sp.status);
  return (
    <OrderMonitorScreen
      key={`${view}|${status ?? ""}`}
      view={view}
      canFlag={access.caps["admin.orders.intervene"]}
      exceptionRules={access.flags.FF_ORDER_EXCEPTION_RULES}
      deliveryAlerts={access.flags.FF_DELIVERY_CONDITION_ALERTS}
      countries={countryOptions()}
      initialQ={q}
      initialStatus={status}
    />
  );
}
