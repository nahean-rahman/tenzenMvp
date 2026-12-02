import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { QuotationDetailScreen } from "@/components/admin/trade/detail-screens";

export const metadata: Metadata = { title: "Quotation Monitoring | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-067 Quotation detail (ATRD-06; spec 06 §8). View: admin.trade.view; flag / clear flag: admin.trade.flag; assign,
 * notes: admin.trade.manage (the API's `actions` decide what shows).
 */
export default async function AdminQuotationDetailPage({ params }: { params: Promise<{ quotationId: string }> }) {
  const access = await adminPageAccess("admin.trade.view", ["admin.users.view", "admin.users.suspend"] as const);
  if (!access.ok) return <DeniedPage resource="Trade Monitoring" />;
  const { quotationId } = await params;
  if (!/^QT-\d{1,12}$/.test(quotationId)) notFound();
  return (
    <QuotationDetailScreen
      quotationId={quotationId}
      caps={{
        userId: access.userId,
        canViewUsers: access.caps["admin.users.view"],
        canSuspendUsers: access.caps["admin.users.suspend"],
      }}
    />
  );
}
