import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { TemplatesScreen } from "@/components/admin/settings/templates-screen";

export const metadata: Metadata = { title: "Notification Templates | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/admin/settings/notifications` (06 §14 Notifications; F-ADM-33; NTPL-01/02). Server guard
 * `admin.settings.notifications` (Super Admin); NTPL-01/02 check the same key and validate placeholders.
 */
export default async function AdminNotificationTemplatesPage() {
  const access = await adminPageAccess("admin.settings.notifications", [] as const);
  if (!access.ok) {
    return (
      <DeniedPage resource="Notification Templates" hint="Only Super Admins edit notification templates. Ask a Super Admin if you need access." />
    );
  }
  return <TemplatesScreen />;
}
