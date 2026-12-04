import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeniedPage } from "@/components/admin/common/ui";
import { SettlementDetailScreen } from "@/components/finance/admin/settlement-detail";
import { financePageAccess } from "../../access";

export const dynamic = "force-dynamic";

const ID = /^STL-\d{1,12}$/;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ settlementId: string }>;
}): Promise<Metadata> {
  const { settlementId } = await params;
  const id = ID.test(settlementId) ? settlementId : "Settlement";
  return { title: `${id} | Settlements | Admin Console | Tenzen.shop` };
}

/**
 * WF-102 settlement record (STL-03…07): approvals with the two-person rule (BR-FIN-04/05), mark paid / failed, retry.
 * View admin.finance.view; the action buttons follow the API's `actions`.
 */
export default async function AdminSettlementPage({
  params,
}: {
  params: Promise<{ settlementId: string }>;
}) {
  const access = await financePageAccess();
  if (!access.ok) return <DeniedPage resource="Finance" />;
  const { settlementId } = await params;
  if (!ID.test(settlementId)) notFound();
  return (
    <SettlementDetailScreen
      settlementId={settlementId}
      viewerId={access.userId}
      platformFee={access.platformFee}
    />
  );
}
