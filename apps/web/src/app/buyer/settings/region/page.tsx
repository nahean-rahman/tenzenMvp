import type { Metadata } from "next";
import { RegionSettings } from "@/components/buyer/region-settings";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";

export const metadata: Metadata = { title: "Language & Region | Account Settings | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-029 `/buyer/settings/region` (ME-01, ME-03). Server guard: `account.profile.manage`; the API checks the same key and ownership on every call. */
export default async function Page() {
  const r = await guardBuyerPage("account.profile.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied")
    return <BuyerPageDenied resource="language and region settings" headingLevel={2} />;
  return <RegionSettings />;
}
