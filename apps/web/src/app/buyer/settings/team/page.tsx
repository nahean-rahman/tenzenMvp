import type { Metadata } from "next";
import { TeamSettings } from "@/components/buyer/team-settings";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";

export const metadata: Metadata = { title: "Team | Account Settings | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-029 `/buyer/settings/team` (BTEAM-01..06, CTO decision D5). Every buyer role views; the Owner manages. Server guard: `buyer.company.view`; the API checks the same key and ownership on every call. */
export default async function Page() {
  const r = await guardBuyerPage("buyer.company.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="your team" headingLevel={2} />;
  return <TeamSettings currentUserId={r.ctx.user.id} />;
}
