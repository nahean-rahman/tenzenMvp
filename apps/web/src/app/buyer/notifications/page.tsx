import type { Metadata } from "next";
import { NotificationCentre } from "@/components/notifications/notification-centre";
import { BUYER_NOTIFICATION_TYPES } from "@/components/notifications/types";
import { requireWorkspace } from "@/server/guards";

export const metadata: Metadata = { title: "Notifications | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/buyer/notifications` notification centre (03 §C, WF-114 as a page; F-NOT-01; M5 scope §9 D10). NTF-01…04 are the
 * caller's own notifications only (notification.user_id = caller), so the page needs the buyer workspace and no
 * further key; the layout renders the denial for callers without it.
 */
export default async function BuyerNotificationsPage() {
  const r = await requireWorkspace("buyer");
  if (!r.ok) return null;
  return (
    <NotificationCentre
      workspace="buyer"
      types={BUYER_NOTIFICATION_TYPES}
      homeHref="/buyer"
      settingsHref="/buyer/settings/notifications"
      readOnly={Boolean(r.ctx.impersonation)}
    />
  );
}
