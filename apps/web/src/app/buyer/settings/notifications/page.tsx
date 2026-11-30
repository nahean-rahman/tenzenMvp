import type { Metadata } from "next";
import { NotificationSettings } from "@/components/buyer/notification-settings";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";

export const metadata: Metadata = { title: "Notifications | Account Settings | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-029 `/buyer/settings/notifications` (NPREF-01/02). Server guard: `account.notifications.manage`; the API checks the same key and ownership on every call. */
export default async function Page() {
  const r = await guardBuyerPage("account.notifications.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied")
    return <BuyerPageDenied resource="notification settings" headingLevel={2} />;
  return <NotificationSettings />;
}
