import type { Metadata } from "next";
import { param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import type { ClearanceView } from "@/components/finance/api";
import { CLEARANCE_VIEWS } from "@/components/finance/format";
import { FinanceDashboardScreen } from "@/components/finance/admin/dashboard-screen";
import { FinanceOperationsScreen } from "@/components/finance/admin/operations-screen";
import { financePageAccess } from "./access";

export const metadata: Metadata = { title: "Finance | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-099 Finance Dashboard (PAY-01) and, with `?tab=operations`, WF-071 Settlement Operations (PAY-02…09, STL-01…07,
 * STL-10; `?view=eligible|upcoming|blocked` picks the clearance queue view). View: admin.finance.view (Super Admin,
 * Finance); the actions follow the caller's finance keys and the server checks again.
 */
export default async function AdminFinancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await financePageAccess();
  if (!access.ok) return <DeniedPage resource="Finance" />;
  const sp = await searchParams;
  if (param(sp.tab) === "operations") {
    const v = param(sp.view);
    const view: ClearanceView =
      v && (CLEARANCE_VIEWS as readonly string[]).includes(v) ? (v as ClearanceView) : "all";
    return (
      <FinanceOperationsScreen
        key={view}
        view={view}
        caps={access.caps}
        viewerId={access.userId}
        platformFee={access.platformFee}
        showCurrency={access.showCurrency}
      />
    );
  }
  return <FinanceDashboardScreen caps={access.caps} showCurrency={access.showCurrency} />;
}
