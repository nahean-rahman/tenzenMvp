import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { disputeIdSchema } from "@tenzen/shared";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { AdminDisputeScreen } from "@/components/disputes/admin-detail-screen";
import { DISPUTE_TABS, fromSupport, type DisputeTab } from "@/components/disputes/views";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ disputeId: string }>;
}): Promise<Metadata> {
  const { disputeId } = await params;
  const id = disputeIdSchema.safeParse(disputeId).success ? disputeId : "Dispute";
  return { title: `${id} | Disputes | Admin Console | Tenzen.shop` };
}

/**
 * WF-073 / WF-107 dispute detail and case actions, WF-108 mediation (`?tab=mediation`), WF-109 resolution
 * (`?tab=resolution`) (ADSP-02…12; spec 06 §12). View: admin.disputes.view; every action follows the API's `actions`
 * (admin.disputes.manage: Super Admin, Disputes). Escalation targets only with FF_ESCALATION_ROUTING (B-96).
 */
export default async function AdminDisputeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ disputeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess(
    "admin.disputes.view",
    ["admin.dashboard.view", "console.support.access"] as const,
    ["FF_ESCALATION_ROUTING"] as const,
  );
  if (!access.ok) return <DeniedPage resource="Disputes" />;
  const [{ disputeId }, sp] = await Promise.all([params, searchParams]);
  if (!disputeIdSchema.safeParse(disputeId).success) notFound();
  const t = param(sp.tab);
  const tab: DisputeTab =
    t && (DISPUTE_TABS as readonly string[]).includes(t) ? (t as DisputeTab) : "case";
  return (
    <AdminDisputeScreen
      key={disputeId}
      id={disputeId}
      tab={tab}
      escalationRouting={access.flags.FF_ESCALATION_ROUTING}
      fromSupport={fromSupport(access.caps)}
    />
  );
}
