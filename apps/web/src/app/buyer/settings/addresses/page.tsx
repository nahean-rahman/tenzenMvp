import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { AddressesSettings } from "@/components/buyer/addresses-settings";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { countryOptions } from "@/lib/countries";

export const metadata: Metadata = { title: "Addresses | Account Settings | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-029 `/buyer/settings/addresses` (BUY-03..06). Server guard: `buyer.company.view`; the edit actions show only for
 * `buyer.company.manage` (Owner, BR-ACC-14), which the API enforces on every write.
 */
export default async function Page() {
  const r = await guardBuyerPage("buyer.company.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="your addresses" headingLevel={2} />;
  return (
    <AddressesSettings
      canEdit={can(r.ctx.principal, "buyer.company.manage")}
      countries={countryOptions()}
    />
  );
}
