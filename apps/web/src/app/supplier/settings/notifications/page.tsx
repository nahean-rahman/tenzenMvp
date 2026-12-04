import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { SupplierNotificationSettings } from "@/components/notifications/supplier-notification-settings";
import { SupplierSettingsFrame } from "@/components/notifications/supplier-settings-frame";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { getFlags } from "@/server/flags";

export const metadata: Metadata = { title: "Notifications | Settings | Supplier Portal | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-055 `/supplier/settings/notifications` (NPREF-01/02 on the caller's own account; every supplier role). Server
 * guard: `account.notifications.manage`; the API checks the same key and ownership on every call. The auto-cancel
 * warning wording follows FF_NOTIFY_EXTRA (BR-NOT-19, B-36).
 */
export default async function Page() {
  const r = await guardSupplierPage("account.notifications.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="notification settings" />;
  const flags = await getFlags();
  const readOnly = Boolean(r.ctx.impersonation);
  return (
    <SupplierSettingsFrame showTeam={can(r.ctx.principal, "supplier.team.manage")} readOnly={readOnly}>
      <SupplierNotificationSettings autoCancelWarning={flags.FF_NOTIFY_EXTRA} readOnly={readOnly} />
    </SupplierSettingsFrame>
  );
}
