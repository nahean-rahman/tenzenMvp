import type { Metadata } from "next";
import { ProfileSettings } from "@/components/buyer/profile-settings";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";

export const metadata: Metadata = { title: "My Details | Account Settings | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-029 `/buyer/settings/profile` (ME-01, ME-03). Server guard: `account.profile.manage`; the API checks the same key and ownership on every call. */
export default async function Page() {
  const r = await guardBuyerPage("account.profile.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="your details" headingLevel={2} />;
  return <ProfileSettings />;
}
