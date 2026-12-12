import type { Metadata } from "next";
import { param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { SettlementsScreen } from "@/components/finance/admin/settlements-screen";
import { financePageAccess } from "../access";

export const metadata: Metadata = { title: "Settlements | Finance | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-102 Settlements (STL-01…07; with FF_BANK_RECONCILIATION on also the bank lines STL-13…16, B-18). `?status=` and
 * `?awaiting=1` come from the Finance dashboard. View admin.finance.view; actions admin.finance.settle.
 */
export default async function AdminSettlementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await financePageAccess();
  if (!access.ok) return <DeniedPage resource="Finance" />;
  const sp = await searchParams;
  const status = param(sp.status);
  const awaiting = param(sp.awaiting) === "1";
  return (
    <SettlementsScreen
      key={`${status ?? ""}|${awaiting}`}
      caps={access.caps}
      viewerId={access.userId}
      showCurrency={access.showCurrency}
      initialStatus={status}
      initialAwaiting={awaiting}
    />
  );
}
