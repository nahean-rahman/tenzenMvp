import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { AdminDisputesScreen } from "@/components/disputes/admin-list-screen";
import { DISPUTE_STATUS_TABS, fromSupport, type DisputeStatusTab } from "@/components/disputes/views";

export const metadata: Metadata = { title: "Disputes | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-072 / WF-106 dispute list and case board (ADSP-01; spec 06 §12; D-13 one implementation, `?view=board`). View:
 * admin.disputes.view (Super Admin, Operations, Finance, Disputes, Support; scope §1). Amounts are masked by the API
 * without admin.finance.amounts.view (BR-FIN-11).
 */
export default async function AdminDisputesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess("admin.disputes.view", [
    "admin.dashboard.view",
    "console.support.access",
  ] as const);
  if (!access.ok) return <DeniedPage resource="Disputes" />;
  const sp = await searchParams;
  const view = param(sp.view) === "board" ? "board" : "list";
  const s = param(sp.status);
  const statusTab: DisputeStatusTab =
    s && (DISPUTE_STATUS_TABS as readonly string[]).includes(s) ? (s as DisputeStatusTab) : "all";
  const q = param(sp.q);
  return (
    <AdminDisputesScreen
      key={`${view}|${statusTab}`}
      view={view}
      statusTab={statusTab}
      initialQ={q}
      userId={access.userId}
      fromSupport={fromSupport(access.caps)}
    />
  );
}
