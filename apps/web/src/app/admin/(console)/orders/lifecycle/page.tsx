import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { LifecycleScreen } from "@/components/admin/orders/lifecycle-screen";

export const metadata: Metadata = { title: "Order Lifecycle Map | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-091 Order Lifecycle Map (AORD-03; spec 08 §B; B-16 fixed rules). View: admin.orders.view. */
export default async function AdminOrderLifecyclePage() {
  const access = await adminPageAccess("admin.orders.view", [] as const);
  if (!access.ok) return <DeniedPage resource="Order Operations" />;
  return <LifecycleScreen />;
}
