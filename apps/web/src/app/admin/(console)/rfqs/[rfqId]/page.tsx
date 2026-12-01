import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { RfqDetailScreen } from "@/components/admin/trade/detail-screens";

export const metadata: Metadata = { title: "RFQ Monitoring | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-067 RFQ detail (ATRD-04, ATRD-11; spec 06 §8). View: admin.trade.view; flag / clear flag: admin.trade.flag; assign,
 * notes, remove: admin.trade.manage (the API's `actions` decide what shows).
 */
export default async function AdminRfqDetailPage({ params }: { params: Promise<{ rfqId: string }> }) {
  const access = await adminPageAccess("admin.trade.view", ["admin.users.view", "admin.users.suspend"] as const);
  if (!access.ok) return <DeniedPage resource="Trade Monitoring" />;
  const { rfqId } = await params;
  if (!/^RFQ-\d{1,12}$/.test(rfqId)) notFound();
  return (
    <RfqDetailScreen
      rfqId={rfqId}
      caps={{
        userId: access.userId,
        canViewUsers: access.caps["admin.users.view"],
        canSuspendUsers: access.caps["admin.users.suspend"],
      }}
    />
  );
}
