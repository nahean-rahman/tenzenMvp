import type { Metadata } from "next";
import { param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { FinanceExceptionsScreen } from "@/components/finance/admin/exceptions-screen";
import { financePageAccess } from "../access";

export const metadata: Metadata = { title: "Finance Exceptions | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** `/admin/finance/exceptions` (03 §E; STL-09). View admin.finance.view; payment actions follow the finance keys. */
export default async function AdminFinanceExceptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await financePageAccess();
  if (!access.ok) return <DeniedPage resource="Finance" />;
  const sp = await searchParams;
  const kind = param(sp.kind);
  return (
    <FinanceExceptionsScreen
      key={kind ?? ""}
      caps={access.caps}
      platformFee={access.platformFee}
      showCurrency={access.showCurrency}
      initialKind={kind}
    />
  );
}
