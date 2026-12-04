import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { OrderDetailScreen } from "@/components/admin/orders/detail-screen";
import { getFlags } from "@/server/flags";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderId: string }>;
}): Promise<Metadata> {
  const { orderId } = await params;
  const id = /^ORD-\d{1,12}$/.test(orderId) ? orderId : "Order";
  return { title: `${id} | Order Operations | Admin Console | Tenzen.shop` };
}

/**
 * WF-069 admin order detail (AORD-02, AORD-04…08, AORD-10/11/13; spec 06 §9). View: admin.orders.view; interventions
 * follow the API's `actions` (admin.orders.intervene; hold / release / notes admin.orders.hold). Payment amounts are
 * masked by the API without admin.finance.amounts.view (BR-FIN-11). Linked disputes / tickets (only those the caller may
 * open, AORD-02) link to their pages while FF_RELEASE_M5_MONEY_SUPPORT is on (T5-19).
 */
export default async function AdminOrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const access = await adminPageAccess("admin.orders.view", [] as const);
  if (!access.ok) return <DeniedPage resource="Order Operations" />;
  const { orderId } = await params;
  if (!/^ORD-\d{1,12}$/.test(orderId)) notFound();
  const money = (await getFlags()).FF_RELEASE_M5_MONEY_SUPPORT;
  return <OrderDetailScreen orderId={orderId} linkRecords={money} />;
}
