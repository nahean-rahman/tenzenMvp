import type { Metadata } from "next";
import { CompanySettings } from "@/components/buyer/company-settings";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { getCategories } from "@/components/shell/session";
import { countryOptions } from "@/lib/countries";

export const metadata: Metadata = { title: "Company | Account Settings | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-029 `/buyer/settings/company` (BUY-01, BUY-02). Server guard: `buyer.company.view` (every buyer role); editing is
 * Owner-only (`buyer.company.manage`, BR-ACC-14), which the API enforces and reports as `canEdit`.
 */
export default async function Page() {
  const r = await guardBuyerPage("buyer.company.view");
  if (r.status === "layout") return null;
  if (r.status === "denied")
    return <BuyerPageDenied resource="your company profile" headingLevel={2} />;
  const cats = await getCategories();
  return (
    <CompanySettings
      countries={countryOptions()}
      categories={cats.ok ? cats.data.map((c) => ({ id: c.id, name: c.name })) : null}
    />
  );
}
