import type { Metadata } from "next";
import { NotificationCentre } from "@/components/notifications/notification-centre";
import { SUPPLIER_TYPES } from "@/components/notifications/types";
import { requireWorkspace } from "@/server/guards";

export const metadata: Metadata = { title: "Notifications | Supplier Portal | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-055 `/supplier/notifications` (03 §D; F-NOT-01; M5 scope §9 D10). The 05 §13 type filter: Verification · Products
 * · Inquiries · RFQs · Orders · Shipments · Payments. Every supplier role sees its own notifications (NTF ownership:
 * notification.user_id = caller); the layout renders the denial for callers without the supplier workspace.
 */
export default async function SupplierNotificationsPage() {
  const r = await requireWorkspace("supplier");
  if (!r.ok) return null;
  return (
    <NotificationCentre
      workspace="supplier"
      types={SUPPLIER_TYPES}
      homeHref="/supplier"
      settingsHref="/supplier/settings/notifications"
      readOnly={Boolean(r.ctx.impersonation)}
    />
  );
}
