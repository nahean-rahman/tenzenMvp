import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { CurrencySettingsScreen } from "@/components/finance/admin/currency-screen";

export const metadata: Metadata = { title: "Payments & FX | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-103 Payment Methods & Currency Rates (FX-02, FX-03). Key admin.settings.fx_rates (Super Admin, Finance); the
 * Finance section links show for admin.finance.view holders.
 */
export default async function AdminCurrencySettingsPage() {
  const access = await adminPageAccess("admin.settings.fx_rates", ["admin.finance.view"] as const);
  if (!access.ok) return <DeniedPage resource="Payments & FX" />;
  return <CurrencySettingsScreen showFinanceNav={access.caps["admin.finance.view"]} />;
}
